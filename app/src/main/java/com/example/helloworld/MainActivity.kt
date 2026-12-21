package com.example.helloworld

import android.app.Activity
import android.app.Dialog
import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.opengl.GLSurfaceView
import android.os.Bundle
import android.view.Choreographer
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.Surface
import android.view.View
import android.view.ViewConfiguration
import android.widget.LinearLayout
import android.widget.FrameLayout
import android.widget.TextView
import android.widget.Toast
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.sqrt

class MainActivity : Activity(), SensorEventListener, Choreographer.FrameCallback {
    private lateinit var water: WaterRenderer
    private lateinit var surface: GLSurfaceView
    private lateinit var sensors: SensorManager
    private var hint = R.string.hint_touch
    private var sensor: Sensor? = null
    private var running = false
    private var drawFailed = false
    private var nextFrame = 0L
    private var direction: Vec? = null
    private var right: Vec? = null
    private var down: Vec? = null
    private var lastSensorTime = 0L
    private var lastRotation = -1
    private lateinit var zoomDetector: ScaleGestureDetector
    private var preset = 0
    private var mode = Gesture.PENDING
    private var initialX = 0f
    private var initialY = 0f
    private var lastX = 0f
    private var lastY = 0f
    private var lastWaveTime = 0L
    private var lastWaterHit: Point3? = null
    private var clickHit: Point3? = null
    private var touchSlop = 0
    private var selectedStone = 0
    private var panel: Dialog? = null
    private var duckShown = false

    private enum class Gesture { PENDING, ORBIT, STIR, PINCH }

    private data class Vec(val x: Float, val y: Float, val z: Float) {
        operator fun times(k: Float) = Vec(x*k, y*k, z*k)
        operator fun plus(other: Vec) = Vec(x+other.x, y+other.y, z+other.z)
        fun dot(other: Vec) = x*other.x + y*other.y + z*other.z
        fun cross(other: Vec) = Vec(y*other.z-z*other.y, z*other.x-x*other.z, x*other.y-y*other.x)
        fun normalize(): Vec = this * (1f / sqrt(dot(this)).coerceAtLeast(.00001f))
    }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        setContentView(R.layout.activity_main)
        val controls = findViewById<LinearLayout>(R.id.tools_bar)
        val choices = resources.getStringArray(R.array.stone_names)
        duckShown = state?.getBoolean("duckShown") == true
        selectedStone = (state?.getInt("stoneKind") ?: 0).coerceIn(choices.indices)
        touchSlop = ViewConfiguration.get(this).scaledTouchSlop
        sensors = getSystemService(Context.SENSOR_SERVICE) as SensorManager
        sensor = sensors.getDefaultSensor(Sensor.TYPE_GRAVITY) ?: sensors.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
        water = WaterRenderer(assets) { runOnUiThread {
            drawFailed = true
            findViewById<TextView>(R.id.render_error).visibility = View.VISIBLE
            for (i in 0 until controls.childCount) controls.getChildAt(i).isEnabled = false
        } }
        water.showDuck(duckShown)
        if (state?.containsKey("cameraYaw") == true) {
            water.camera = OrbitCamera(state.getFloat("cameraYaw"), state.getFloat("cameraPitch"), state.getFloat("cameraZoom"))
            preset = state.getInt("cameraPreset").coerceIn(0, OrbitCamera.presets.lastIndex)
        }
        zoomDetector = ScaleGestureDetector(this, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
            override fun onScale(detector: ScaleGestureDetector): Boolean {
                val factor = detector.scaleFactor
                if (factor.isFinite() && factor > 0f) water.camera = water.camera.magnify(factor)
                return true
            }
        }).apply { isQuickScaleEnabled = false; isStylusScaleEnabled = false }
        surface = GLSurfaceView(this).apply {
            setEGLContextClientVersion(3)
            setEGLConfigChooser(8, 8, 8, 0, 0, 0)
            preserveEGLContextOnPause = true
            setRenderer(water)
            renderMode = GLSurfaceView.RENDERMODE_WHEN_DIRTY
            isClickable = true
            contentDescription = getString(R.string.water_surface)
            // Accessibility services may activate the same ripple without a touch gesture.
            setOnClickListener {
                val p = clickHit
                water.poke(Poke(p?.x ?: 0f, p?.y ?: 0f, 0f, 0f, 1f))
            }
            setOnTouchListener { _, event -> onWaterTouch(event) }
            addOnLayoutChangeListener { _, l, t, r, b, oldL, oldT, oldR, oldB ->
                val w = r - l
                val h = b - t
                if (w > 0 && h > 0 && (w != oldR - oldL || h != oldB - oldT)) {
                    val scale = (1000f / max(w, h)).coerceAtMost(1f)
                    holder.setFixedSize((w * scale).roundToInt().coerceAtLeast(1), (h * scale).roundToInt().coerceAtLeast(1))
                }
            }
        }
        findViewById<FrameLayout>(R.id.water_stage).addView(surface, 0,
            FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        val duck = findViewById<View>(R.id.duck_toggle)
        val stones = findViewById<View>(R.id.stone_choice)
        fun updateTools() {
            duck.isSelected = duckShown
            duck.contentDescription = getString(if (duckShown) R.string.duck_remove else R.string.duck_add)
            stones.contentDescription = getString(R.string.selected_stone, choices[selectedStone])
        }
        updateTools()
        for (i in 0 until controls.childCount) {
            controls.getChildAt(i).setOnLongClickListener {
                Toast.makeText(this, it.contentDescription, Toast.LENGTH_SHORT).show()
                true
            }
        }
        duck.setOnClickListener {
            duckShown = !duckShown
            water.showDuck(duckShown)
            updateTools()
        }
        stones.setOnClickListener {
            panel = AquaPanel(this, R.string.choose_stone).apply {
                val samples = intArrayOf(R.drawable.sample_river, R.drawable.sample_granite, R.drawable.sample_slate)
                choices.forEachIndexed { index, name ->
                    choice(samples[index], name, index == selectedStone) {
                        selectedStone = index
                        updateTools()
                    }
                }
                show()
            }
        }
        findViewById<View>(R.id.stone_drop).setOnClickListener {
            if (!water.drop(selectedStone)) Toast.makeText(this, R.string.stone_limit, Toast.LENGTH_SHORT).show()
        }
        findViewById<View>(R.id.perspective).setOnClickListener { switchView() }
        findViewById<View>(R.id.level).setOnClickListener {
            calibrate()
            water.reset()
            duckShown = false
            updateTools()
        }
        findViewById<View>(R.id.guide).setOnClickListener {
            panel = AquaPanel(this, R.string.guide).apply {
                introduction(hint)
                instruction(R.drawable.ic_duck, R.string.guide_duck)
                instruction(R.drawable.ic_stones, R.string.choose_stone)
                instruction(R.drawable.ic_drop, R.string.guide_drop)
                instruction(R.drawable.ic_view, R.string.guide_view)
                instruction(R.drawable.ic_reset, R.string.reset_note)
                show()
            }
        }
    }

    private fun switchView() {
            preset = if (water.camera == OrbitCamera.presets[preset]) (preset + 1) % OrbitCamera.presets.size else 0
            water.camera = OrbitCamera.presets[preset]
            val label = when (preset) {
                1 -> R.string.view_side
                2 -> R.string.view_top
                else -> R.string.view_oblique
            }
            surface.announceForAccessibility(getString(label))
    }

    override fun onSaveInstanceState(outState: Bundle) {
        val camera = water.camera
        outState.putFloat("cameraYaw", camera.yaw)
        outState.putFloat("cameraPitch", camera.pitch)
        outState.putFloat("cameraZoom", camera.zoom)
        outState.putInt("cameraPreset", preset)
        outState.putInt("stoneKind", selectedStone)
        outState.putBoolean("duckShown", duckShown)
        super.onSaveInstanceState(outState)
    }

    override fun onResume() {
        super.onResume()
        running = true
        lastSensorTime = 0L
        direction = null
        calibrate()
        hint = if (sensor?.let { sensors.registerListener(this, it, SensorManager.SENSOR_DELAY_GAME) } == true)
            R.string.hint_tilt else R.string.hint_touch
        surface.onResume()
        nextFrame = 0L
        Choreographer.getInstance().postFrameCallback(this)
    }

    override fun doFrame(timeNanos: Long) {
        if (!running || drawFailed) return
        if (timeNanos + 1_000_000L >= nextFrame) {
            nextFrame = (nextFrame + 16_666_667L).coerceAtLeast(timeNanos + 8_000_000L)
            surface.requestRender()
        }
        Choreographer.getInstance().postFrameCallback(this)
    }

    override fun onPause() {
        running = false
        Choreographer.getInstance().removeFrameCallback(this)
        sensors.unregisterListener(this)
        surface.onPause()
        water.pauseClock()
        super.onPause()
    }

    override fun onDestroy() {
        panel?.dismiss()
        water.close()
        super.onDestroy()
    }

    private fun calibrate() {
        val normal = direction
        right = normal?.let {
            val axis = if (kotlin.math.abs(it.x) < .94f) Vec(1f, 0f, 0f) else Vec(0f, 0f, 1f)
            (axis + it * -it.dot(axis)).normalize()
        }
        down = if (normal != null) right?.cross(normal)?.normalize() else null
        water.tilt = Tilt()
    }

    override fun onSensorChanged(event: SensorEvent) {
        val x = -event.values[0]
        val y = event.values[1]
        val z = -event.values[2]
        val magnitude = x*x + y*y + z*z
        if (magnitude !in 9f..490f) return
        @Suppress("DEPRECATION")
        val rotation = surface.display?.rotation ?: Surface.ROTATION_0
        if (rotation != lastRotation) {
            direction = null
            lastRotation = rotation
        }
        val sample = when (rotation) {
            Surface.ROTATION_90 -> Vec(-y, x, z)
            Surface.ROTATION_180 -> Vec(-x, -y, z)
            Surface.ROTATION_270 -> Vec(y, -x, z)
            else -> Vec(x, y, z)
        }
        val previous = direction
        val dt = ((event.timestamp - lastSensorTime) * 1e-9f).coerceIn(0f, .12f)
        lastSensorTime = event.timestamp
        val smoothing = if (event.sensor.type == Sensor.TYPE_ACCELEROMETER) .085f else .028f
        val gain = dt / (dt + smoothing)
        val filtered = (if (previous == null) sample else previous * (1f-gain) + sample.normalize() * gain).normalize()
        direction = filtered
        if (previous == null || right == null || down == null) calibrate()
        water.tilt = Tilt(4.5f * filtered.dot(right ?: return), 4.5f * filtered.dot(down ?: return))
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit

    @Suppress("ClickableViewAccessibility")
    private fun onWaterTouch(event: MotionEvent): Boolean {
        if (drawFailed || surface.width == 0 || surface.height == 0) return false
        zoomDetector.onTouchEvent(event)
        val x = event.x
        val y = event.y
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                mode = Gesture.PENDING
                initialX = x
                initialY = y
                lastX = x
                lastY = y
                lastWaterHit = null
                lastWaveTime = 0L
            }
            MotionEvent.ACTION_POINTER_DOWN -> mode = Gesture.PINCH
            MotionEvent.ACTION_MOVE -> {
                if (mode == Gesture.PINCH || event.pointerCount != 1) return true
                if (mode == Gesture.PENDING) {
                    val dx = x - initialX
                    val dy = y - initialY
                    if (dx * dx + dy * dy < touchSlop * touchSlop) return true
                    val held = event.eventTime - event.downTime >= ViewConfiguration.getLongPressTimeout()
                    mode = if (held && hitWater(initialX, initialY) != null) Gesture.STIR else Gesture.ORBIT
                }
                if (mode == Gesture.ORBIT) {
                    val scale = 4.5f / minOf(surface.width, surface.height)
                    water.camera = water.camera.orbit((x - lastX) * scale, (y - lastY) * scale)
                    lastX = x
                    lastY = y
                } else if (event.eventTime - lastWaveTime >= 24) {
                    val p = hitWater(x, y)
                    val before = lastWaterHit
                    if (p != null) water.poke(Poke(p.x, p.y,
                        if (before != null) (p.x - before.x) * 8f else 0f,
                        if (before != null) (p.y - before.y) * 8f else 0f, .68f))
                    lastWaterHit = p
                    lastWaveTime = event.eventTime
                }
            }
            MotionEvent.ACTION_UP -> {
                if (mode == Gesture.PENDING) {
                    val hit = hitWater(x, y)
                    if (hit != null) {
                        clickHit = hit
                        surface.performClick()
                        clickHit = null
                    }
                }
            }
        }
        return true
    }

    private fun hitWater(x: Float, y: Float) = water.hitWater(x, y, surface.width, surface.height)
}
