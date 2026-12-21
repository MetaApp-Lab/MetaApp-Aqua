package com.example.helloworld

import kotlin.math.PI
import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OrbitCameraTest {
    private fun dot(a: Point3, b: Point3) = a.x * b.x + a.y * b.y + a.z * b.z
    private val calm: (Float, Float) -> Float = { _, _ -> .34f }

    @Test fun orbitWrapsAndElevationStaysAboveTheTank() {
        val initial = OrbitCamera()
        val turned = initial.orbit((2 * PI).toFloat(), 0f)
        assertEquals(initial.frame().eye.x, turned.frame().eye.x, .00001f)
        assertEquals(initial.frame().eye.y, turned.frame().eye.y, .00001f)
        assertEquals(OrbitCamera.MIN_PITCH, initial.orbit(0f, -100f).pitch, 0f)
        assertEquals(OrbitCamera.TOP, initial.orbit(0f, 100f).pitch, 0f)
    }

    @Test fun zoomChangesSpreadWithoutMovingTheEye() {
        val initial = OrbitCamera()
        val near = initial.magnify(100f)
        val far = initial.magnify(.01f)
        assertEquals(2.1f, near.zoom, 0f)
        assertEquals(.68f, far.zoom, 0f)
        assertTrue(near.frame().spread < initial.frame().spread)
        assertEquals(initial.frame().eye, near.frame().eye)
    }

    @Test fun tapsMatchProjectedWaterAtAllThreePresets() {
        for ((width, height) in listOf(360 to 680, 680 to 360)) {
            for (camera in OrbitCamera.presets) {
                val frame = camera.frame()
                val target = Point3(.15f, -.20f, .29f)
                val aim = target + frame.eye * -1f
                val plane = dot(aim, frame.forward) * frame.spread * 2f / minOf(width, height)
                val px = width * .5f + dot(aim, frame.right) / plane
                val py = height * .5f - dot(aim, frame.up) / plane
                val hit = frame.hitWater(px, py, width, height, calm)
                assertNotNull(hit)
                assertTrue(hit!!.z <= .3405f)
                assertEquals(0f, dot(hit + frame.eye * -1f, frame.right) / dot(hit + frame.eye * -1f, frame.forward) - dot(aim, frame.right) / dot(aim, frame.forward), .0001f)
                assertNull(frame.hitWater(0f, 0f, width, height, calm))
            }
        }
    }

    @Test fun hitHeightFollowsTheCurrentSurfaceAndTiltFollowsTheView() {
        val yaw = (PI / 2).toFloat()
        val view = OrbitCamera(yaw, OrbitCamera.TOP).frame()
        val point = view.hitWater(180f, 200f, 360, 400) { _, _ -> .58f }
        assertEquals(.58f, point!!.z, .0005f)
        assertTrue(abs(point.x) < .0001f && abs(point.y) < .0001f)
        val right = view.worldTilt(Tilt(1f, 0f))
        val forward = view.worldTilt(Tilt(0f, 1f))
        assertEquals(-1f, right.y, .0001f)
        assertEquals(1f, forward.x, .0001f)
    }
}
