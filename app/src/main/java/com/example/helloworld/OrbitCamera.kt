package com.example.helloworld

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin

internal data class Point3(val x: Float, val y: Float, val z: Float) {
    operator fun times(k: Float) = Point3(x * k, y * k, z * k)
    operator fun plus(p: Point3) = Point3(x + p.x, y + p.y, z + p.z)
}

internal data class OrbitCamera(val yaw: Float = .55f, val pitch: Float = .59f, val zoom: Float = 1f) {
    fun orbit(dx: Float, dy: Float) = copy(
        yaw = (yaw - dx) % (2f * PI.toFloat()),
        pitch = (pitch + dy).coerceIn(MIN_PITCH, TOP)
    )

    fun magnify(factor: Float) = copy(zoom = (zoom * factor).coerceIn(.68f, 2.1f))

    fun frame(): CameraFrame {
        val c = cos(yaw)
        val s = sin(yaw)
        val p = sin(pitch)
        val q = cos(pitch)
        val towardEye = Point3(s * q, c * q, p)
        return CameraFrame(
            Point3(0f, 0f, .39f) + towardEye * DISTANCE, towardEye * -1f,
            Point3(c, -s, 0f), Point3(-s * p, -c * p, q), 2.19f / DISTANCE / zoom,
            s, c
        )
    }

    companion object {
        private const val DISTANCE = 6.8f
        const val MIN_PITCH = .075f
        const val TOP = (PI / 2).toFloat()
        val presets = listOf(OrbitCamera(), OrbitCamera(yaw = 1.39f, pitch = MIN_PITCH), OrbitCamera(0f, TOP))
    }
}

internal data class CameraFrame(
    val eye: Point3, val forward: Point3, val right: Point3, val up: Point3,
    val spread: Float, private val sinYaw: Float, private val cosYaw: Float
) {
    fun worldTilt(tilt: Tilt) = Tilt(cosYaw * tilt.x + sinYaw * tilt.y, -sinYaw * tilt.x + cosYaw * tilt.y)

    fun ray(x: Float, y: Float, width: Int, height: Int): Point3 {
        val scale = spread / min(width, height)
        return forward + right * ((2f * x - width) * scale) + up * ((height - 2f * y) * scale)
    }

    fun hitWater(x: Float, y: Float, width: Int, height: Int, depthAt: (Float, Float) -> Float): Point3? {
        if (width <= 0 || height <= 0) return null
        val d = ray(x, y, width, height)
        var start = 0f
        var end = 50f
        fun clip(origin: Float, direction: Float, low: Float, high: Float): Boolean {
            if (abs(direction) < .00001f) return origin in low..high
            val a = (low - origin) / direction
            val b = (high - origin) / direction
            start = maxOf(start, minOf(a, b))
            end = minOf(end, maxOf(a, b))
            return start <= end
        }
        if (!clip(eye.x, d.x, -1f, 1f) || !clip(eye.y, d.y, -1.58f, 1.58f) ||
            !clip(eye.z, d.z, 0f, .947f)) return null
        fun wet(t: Float): Boolean {
            val q = eye + d * t
            return q.z <= depthAt(q.x, q.y).coerceAtMost(.947f)
        }
        fun point(t: Float): Point3 {
            val p = eye + d * t
            return Point3(p.x.coerceIn(-.999f, .999f), p.y.coerceIn(-1.579f, 1.579f), p.z)
        }
        if (wet(start)) return point(start)
        var lo = start
        for (i in 1..24) {
            var hi = start + (end - start) * (i / 24f)
            if (wet(hi)) {
                repeat(8) {
                    val mid = (hi + lo) * .5f
                    if (wet(mid)) hi = mid else lo = mid
                }
                return point(hi)
            }
            lo = hi
        }
        return null
    }
}
