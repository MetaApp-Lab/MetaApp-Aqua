package com.metaapp.runtime

/** Owns one native core. All public operations serialize lifetime and calls. */
class NativeClock : AutoCloseable {
    private var handle = nativeCreate().also { check(it != 0L) { "Native core allocation failed" } }
    @Synchronized fun advance(seconds: Float): Float {
        check(handle != 0L) { "Runtime is closed" }
        return nativeAdvance(handle, seconds)
    }
    @Synchronized fun reset() {
        check(handle != 0L) { "Runtime is closed" }
        nativeReset(handle)
    }
    @Synchronized override fun close() {
        if (handle != 0L) { nativeDestroy(handle); handle = 0L }
    }
    private external fun nativeCreate(): Long
    private external fun nativeAdvance(handle: Long, seconds: Float): Float
    private external fun nativeReset(handle: Long)
    private external fun nativeDestroy(handle: Long)
    companion object { init { System.loadLibrary("meta_runtime") } }
}
