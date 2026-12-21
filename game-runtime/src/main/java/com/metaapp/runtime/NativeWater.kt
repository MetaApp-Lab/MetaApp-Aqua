package com.metaapp.runtime

import java.nio.ByteBuffer

object NativeWater {
    init { System.loadLibrary("meta_runtime") }

    const val WIDTH = 48
    const val HEIGHT = 76
    const val MAX_STONES = 4
    const val STONE_STRIDE = 8
    external fun create(): Long
    external fun destroy(handle: Long)
    external fun reset(handle: Long)
    external fun poke(handle: Long, x: Float, y: Float, vx: Float, vy: Float, power: Float)
    external fun drop(handle: Long, kind: Int)
    external fun setDuck(handle: Long, active: Boolean)
    external fun frame(handle: Long, dt: Float, gx: Float, gy: Float, buffer: ByteBuffer, stones: FloatArray, duck: FloatArray): Int
}
