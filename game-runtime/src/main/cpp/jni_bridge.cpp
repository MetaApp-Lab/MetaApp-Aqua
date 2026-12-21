#include "runtime_core.h"
#include <stdlib.h>
#include <stdint.h>

// Scalar-only JNI ABI entrypoints. JNIEnv*/jobject are opaque and never dereferenced.
// No Java strings, arrays, callbacks or JNI function-table calls in this bootstrap.
// int64_t and float match Android ARM64 jlong and jfloat respectively.
static_assert(sizeof(int64_t) == 8 && sizeof(float) == 4 && sizeof(void*) == 8);
#define JNI_ENTRY extern "C" __attribute__((visibility("default")))

JNI_ENTRY int64_t Java_com_metaapp_runtime_NativeClock_nativeCreate(void*, void*) {
    auto* core = static_cast<metaapp::RuntimeCore*>(malloc(sizeof(metaapp::RuntimeCore)));
    if (core) metaapp::reset(*core);
    return reinterpret_cast<int64_t>(core);
}
JNI_ENTRY float Java_com_metaapp_runtime_NativeClock_nativeAdvance(void*, void*, int64_t handle, float dt) {
    return metaapp::advance(*reinterpret_cast<metaapp::RuntimeCore*>(handle), dt);
}
JNI_ENTRY void Java_com_metaapp_runtime_NativeClock_nativeReset(void*, void*, int64_t handle) {
    metaapp::reset(*reinterpret_cast<metaapp::RuntimeCore*>(handle));
}
JNI_ENTRY void Java_com_metaapp_runtime_NativeClock_nativeDestroy(void*, void*, int64_t handle) {
    free(reinterpret_cast<void*>(handle));
}
