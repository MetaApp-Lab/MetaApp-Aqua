package com.example.helloworld

import android.content.res.AssetManager
import android.graphics.BitmapFactory
import android.opengl.GLES30 as GL
import android.opengl.GLUtils
import android.opengl.GLSurfaceView
import android.util.Log
import com.metaapp.runtime.NativeWater
import java.nio.ByteBuffer
import java.util.ArrayDeque
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.opengles.GL10
import kotlin.math.floor

internal data class Tilt(val x: Float = 0f, val y: Float = 0f)
internal data class Poke(val x: Float, val y: Float, val vx: Float, val vy: Float, val power: Float)

internal class WaterRenderer(private val assets: AssetManager, private val onError: () -> Unit) : GLSurfaceView.Renderer {
    private companion object {
        const val LIGHT_WIDTH = 96
        const val LIGHT_HEIGHT = 152
        const val LIGHT_SLICES = 9
    }

    @Volatile var tilt = Tilt()
    @Volatile var camera = OrbitCamera()
    private var handle = NativeWater.create()
    private val buffer = ByteBuffer.allocateDirect(NativeWater.WIDTH * NativeWater.HEIGHT * 4)
    private val pending = ArrayDeque<Poke>()
    private val drops = ArrayDeque<Int>()
    private var stoneCount = 0
    private val stones = FloatArray(NativeWater.MAX_STONES * NativeWater.STONE_STRIDE)
    private var stoneUniform = -1
    private var stoneCountUniform = -1
    private val duck = FloatArray(8)
    private var duckUniform = -1
    private val duckTextures = IntArray(4)
    private var duckWanted = false
    private var resetPending = false
    private var lastFrame = 0L
    private var time = 0f
    private var program = 0
    private var texture = 0
    private var lightProgram = 0
    private var lightTexture = 0
    private var lightFramebuffer = 0
    private var lightClock = -1
    private var viewport = -1
    private var clock = -1
    private var eye = -1
    private var forward = -1
    private var right = -1
    private var up = -1
    private var spread = -1
    private var width = 0
    private var height = 0
    private var encoded = false

    @Synchronized fun poke(p: Poke) {
        if (pending.size == 12) pending.removeFirst()
        pending.addLast(p)
    }

    @Synchronized fun hitWater(x: Float, y: Float, w: Int, h: Int): Point3? =
        camera.frame().hitWater(x, y, w, h, ::depthAt)

    private fun depthAt(x: Float, y: Float): Float {
        if (!encoded) return .34f
        val tx = ((x + 1f) * .5f * NativeWater.WIDTH - .5f).coerceIn(0f, NativeWater.WIDTH - 1f)
        val ty = ((y / 1.58f + 1f) * .5f * NativeWater.HEIGHT - .5f).coerceIn(0f, NativeWater.HEIGHT - 1f)
        val ix = floor(tx).toInt()
        val iy = floor(ty).toInt()
        val nextX = minOf(ix + 1, NativeWater.WIDTH - 1)
        val nextY = minOf(iy + 1, NativeWater.HEIGHT - 1)
        fun depth(col: Int, row: Int): Float {
            val p = (row * NativeWater.WIDTH + col) * 4
            return ((buffer.get(p).toInt() and 255) * 256 + (buffer.get(p + 1).toInt() and 255)) * (1.65f / 65535f)
        }
        fun blend(a: Float, b: Float, t: Float) = a + (b - a) * t
        return blend(blend(depth(ix, iy), depth(nextX, iy), tx - ix),
            blend(depth(ix, nextY), depth(nextX, nextY), tx - ix), ty - iy)
    }

    @Synchronized fun drop(kind: Int): Boolean {
        if ((if (resetPending) 0 else stoneCount) + drops.size >= NativeWater.MAX_STONES) return false
        drops.addLast(kind)
        return true
    }

    @Synchronized fun showDuck(show: Boolean) { duckWanted = show }
    @Synchronized fun reset() { pending.clear(); drops.clear(); duckWanted = false; resetPending = true }
    @Synchronized fun pauseClock() { lastFrame = 0L; pending.clear() }
    @Synchronized fun close() {
        if (handle != 0L) NativeWater.destroy(handle)
        handle = 0L
    }

    override fun onSurfaceCreated(gl: GL10?, config: EGLConfig?) {
        GL.glClearColor(7f / 255f, 12f / 255f, 17f / 255f, 1f)
        program = 0
        pauseClock()
        try {
            check(handle != 0L) { "Water allocation failed" }
            val vertexSource = source("water.vert")
            val fragmentSource = source("water.frag")
            val versionEnd = fragmentSource.indexOf('\n') + 1
            val lightSource = fragmentSource.substring(0, versionEnd) + "#define LIGHT_PASS 1\n" +
                fragmentSource.substring(versionEnd)
            val linked = link(vertexSource, fragmentSource, "scene")
            lightProgram = link(vertexSource, lightSource, "underwater light")
            GL.glUseProgram(linked)
            viewport = GL.glGetUniformLocation(linked, "viewport")
            clock = GL.glGetUniformLocation(linked, "clockTime")
            eye = GL.glGetUniformLocation(linked, "eye")
            forward = GL.glGetUniformLocation(linked, "cameraForward")
            right = GL.glGetUniformLocation(linked, "cameraRight")
            up = GL.glGetUniformLocation(linked, "cameraUp")
            spread = GL.glGetUniformLocation(linked, "cameraSpread")
            stoneCountUniform = GL.glGetUniformLocation(linked, "stoneCount")
            stoneUniform = GL.glGetUniformLocation(linked, "stoneState[0]")
            duckUniform = GL.glGetUniformLocation(linked, "duckState[0]")
            GL.glUniform1i(GL.glGetUniformLocation(linked, "field"), 0)
            GL.glUniform1i(GL.glGetUniformLocation(linked, "lightVolume"), 1)
            setLightGrid(linked)
            GL.glUseProgram(lightProgram)
            GL.glUniform1i(GL.glGetUniformLocation(lightProgram, "field"), 0)
            lightClock = GL.glGetUniformLocation(lightProgram, "clockTime")
            setLightGrid(lightProgram)
            GL.glDisable(GL.GL_DITHER)
            texture = linearTexture(NativeWater.WIDTH, NativeWater.HEIGHT)
            lightTexture = linearTexture(LIGHT_WIDTH, LIGHT_HEIGHT * LIGHT_SLICES)
            loadDuck(linked)
            val ids = IntArray(1)
            GL.glGenFramebuffers(1, ids, 0)
            lightFramebuffer = ids[0]
            GL.glBindFramebuffer(GL.GL_FRAMEBUFFER, lightFramebuffer)
            GL.glFramebufferTexture2D(GL.GL_FRAMEBUFFER, GL.GL_COLOR_ATTACHMENT0, GL.GL_TEXTURE_2D, lightTexture, 0)
            val complete = GL.glCheckFramebufferStatus(GL.GL_FRAMEBUFFER) == GL.GL_FRAMEBUFFER_COMPLETE
            GL.glBindFramebuffer(GL.GL_FRAMEBUFFER, 0)
            check(complete && GL.glGetError() == GL.GL_NO_ERROR) { "Water light texture setup failed" }
            program = linked
        } catch (e: Exception) {
            Log.e("WaterRenderer", "Could not initialize water renderer", e)
            onError()
        }
    }

    private fun setLightGrid(shader: Int) {
        GL.glUniform3f(GL.glGetUniformLocation(shader, "lightGrid"), LIGHT_WIDTH.toFloat(),
            LIGHT_HEIGHT.toFloat(), LIGHT_SLICES.toFloat())
    }

    private fun loadDuck(shader: Int) {
        val mesh = assets.open("duck/mesh.bin").use { it.readBytes() }
        val header = ByteBuffer.wrap(mesh).order(java.nio.ByteOrder.LITTLE_ENDIAN)
        val w = header.int
        val h = header.int
        val nodes = header.int
        val triangles = header.int
        check(w == 256 && h in 1..2048 && nodes in 1..8191 && triangles > 0 &&
            2L * nodes + 6L * triangles <= w * h && mesh.size == 16 + w * h * 16)
        val pixels = ByteBuffer.allocateDirect(mesh.size - 16)
        pixels.put(mesh, 16, mesh.size - 16).position(0)
        GL.glUseProgram(shader)
        GL.glUniform1i(GL.glGetUniformLocation(shader, "duckNodes"), nodes)
        GL.glGenTextures(duckTextures.size, duckTextures, 0)
        val uniforms = arrayOf("duckMesh", "duckAlbedo", "duckNormal", "duckRoughness")
        val maps = arrayOf("albedo", "normal", "roughness")
        for (i in duckTextures.indices) {
            val unit = i + 2
            GL.glActiveTexture(GL.GL_TEXTURE0 + unit)
            GL.glBindTexture(GL.GL_TEXTURE_2D, duckTextures[i])
            GL.glUniform1i(GL.glGetUniformLocation(shader, uniforms[i]), unit)
            GL.glTexParameteri(GL.GL_TEXTURE_2D, GL.GL_TEXTURE_MIN_FILTER, if (i == 0) GL.GL_NEAREST else GL.GL_LINEAR_MIPMAP_LINEAR)
            GL.glTexParameteri(GL.GL_TEXTURE_2D, GL.GL_TEXTURE_MAG_FILTER, if (i == 0) GL.GL_NEAREST else GL.GL_LINEAR)
            if (i == 0) {
                GL.glTexImage2D(GL.GL_TEXTURE_2D, 0, GL.GL_RGBA32F, w, h, 0, GL.GL_RGBA, GL.GL_FLOAT, pixels)
            } else {
                val options = BitmapFactory.Options().apply { inSampleSize = 2; inScaled = false }
                val bitmap = assets.open("duck/${maps[i - 1]}.jpg").use { BitmapFactory.decodeStream(it, null, options) }
                    ?: error("Duck texture decode failed: ${maps[i - 1]}")
                try {
                    GLUtils.texImage2D(GL.GL_TEXTURE_2D, 0, bitmap, 0)
                    GL.glGenerateMipmap(GL.GL_TEXTURE_2D)
                } finally {
                    bitmap.recycle()
                }
            }
        }
        GL.glActiveTexture(GL.GL_TEXTURE0)
    }

    private fun linearTexture(w: Int, h: Int): Int {
        val ids = IntArray(1)
        GL.glGenTextures(1, ids, 0)
        GL.glActiveTexture(GL.GL_TEXTURE0)
        GL.glBindTexture(GL.GL_TEXTURE_2D, ids[0])
        GL.glTexParameteri(GL.GL_TEXTURE_2D, GL.GL_TEXTURE_MIN_FILTER, GL.GL_LINEAR)
        GL.glTexParameteri(GL.GL_TEXTURE_2D, GL.GL_TEXTURE_MAG_FILTER, GL.GL_LINEAR)
        GL.glTexParameteri(GL.GL_TEXTURE_2D, GL.GL_TEXTURE_WRAP_S, GL.GL_CLAMP_TO_EDGE)
        GL.glTexParameteri(GL.GL_TEXTURE_2D, GL.GL_TEXTURE_WRAP_T, GL.GL_CLAMP_TO_EDGE)
        GL.glTexStorage2D(GL.GL_TEXTURE_2D, 1, GL.GL_RGBA8, w, h)
        return ids[0]
    }

    private fun source(file: String) = assets.open("shaders/$file").bufferedReader().use { it.readText() }

    private fun link(vertex: String, fragment: String, name: String): Int {
        val vs = shader(GL.GL_VERTEX_SHADER, vertex, "$name vertex")
        val fs = shader(GL.GL_FRAGMENT_SHADER, fragment, "$name fragment")
        val linked = GL.glCreateProgram()
        GL.glAttachShader(linked, vs)
        GL.glAttachShader(linked, fs)
        GL.glLinkProgram(linked)
        GL.glDeleteShader(vs)
        GL.glDeleteShader(fs)
        val status = IntArray(1)
        GL.glGetProgramiv(linked, GL.GL_LINK_STATUS, status, 0)
        check(status[0] == GL.GL_TRUE) { "$name: ${GL.glGetProgramInfoLog(linked)}" }
        return linked
    }

    private fun shader(kind: Int, source: String, name: String): Int {
        val shader = GL.glCreateShader(kind)
        GL.glShaderSource(shader, source)
        GL.glCompileShader(shader)
        val status = IntArray(1)
        GL.glGetShaderiv(shader, GL.GL_COMPILE_STATUS, status, 0)
        check(status[0] == GL.GL_TRUE) { "$name: ${GL.glGetShaderInfoLog(shader)}" }
        return shader
    }

    override fun onSurfaceChanged(gl: GL10?, w: Int, h: Int) {
        width = w
        height = h
        GL.glViewport(0, 0, w, h)
    }

    @Synchronized override fun onDrawFrame(gl: GL10?) {
        if (program == 0 || handle == 0L || width == 0 || height == 0) {
            GL.glClear(GL.GL_COLOR_BUFFER_BIT)
            return
        }
        if (resetPending) {
            NativeWater.reset(handle)
            resetPending = false
        }
        while (drops.isNotEmpty()) NativeWater.drop(handle, drops.removeFirst())
        while (pending.isNotEmpty()) {
            val p = pending.removeFirst()
            NativeWater.poke(handle, p.x, p.y, p.vx, p.vy, p.power)
        }
        val now = System.nanoTime()
        val dt = if (lastFrame == 0L) 0f else ((now - lastFrame) * 1e-9f).coerceIn(0f, .05f)
        lastFrame = now
        time += dt
        val view = camera.frame()
        val acceleration = view.worldTilt(tilt)
        NativeWater.setDuck(handle, duckWanted)
        stoneCount = NativeWater.frame(handle, dt, acceleration.x, acceleration.y, buffer, stones, duck)
        encoded = true
        GL.glActiveTexture(GL.GL_TEXTURE0)
        GL.glBindTexture(GL.GL_TEXTURE_2D, texture)
        GL.glTexSubImage2D(GL.GL_TEXTURE_2D, 0, 0, 0, NativeWater.WIDTH, NativeWater.HEIGHT,
            GL.GL_RGBA, GL.GL_UNSIGNED_BYTE, buffer)
        GL.glBindFramebuffer(GL.GL_FRAMEBUFFER, lightFramebuffer)
        GL.glViewport(0, 0, LIGHT_WIDTH, LIGHT_HEIGHT * LIGHT_SLICES)
        GL.glUseProgram(lightProgram)
        GL.glUniform1f(lightClock, time)
        GL.glDrawArrays(GL.GL_TRIANGLES, 0, 3)

        GL.glBindFramebuffer(GL.GL_FRAMEBUFFER, 0)
        GL.glViewport(0, 0, width, height)
        GL.glActiveTexture(GL.GL_TEXTURE1)
        GL.glBindTexture(GL.GL_TEXTURE_2D, lightTexture)
        GL.glUseProgram(program)
        GL.glUniform2f(viewport, width.toFloat(), height.toFloat())
        GL.glUniform1f(clock, time)
        GL.glUniform3f(eye, view.eye.x, view.eye.y, view.eye.z)
        GL.glUniform3f(forward, view.forward.x, view.forward.y, view.forward.z)
        GL.glUniform3f(right, view.right.x, view.right.y, view.right.z)
        GL.glUniform3f(up, view.up.x, view.up.y, view.up.z)
        GL.glUniform1f(spread, view.spread)
        GL.glUniform1i(stoneCountUniform, stoneCount)
        GL.glUniform4fv(duckUniform, 2, duck, 0)
        if (stoneCount > 0) GL.glUniform4fv(stoneUniform, stoneCount * 2, stones, 0)
        GL.glDrawArrays(GL.GL_TRIANGLES, 0, 3)
        GL.glBindTexture(GL.GL_TEXTURE_2D, 0)
    }
}
