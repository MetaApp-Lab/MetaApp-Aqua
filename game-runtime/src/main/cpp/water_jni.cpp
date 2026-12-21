#include "water.h"
#include <jni.h>
#include <cstdlib>
#include <new>

extern "C" JNIEXPORT jlong JNICALL
Java_com_metaapp_runtime_NativeWater_create(JNIEnv*, jobject) {
    void* memory = std::malloc(sizeof(Water));
    if (!memory) return 0;
    Water* water = new (memory) Water;
    water->reset();
    return reinterpret_cast<jlong>(water);
}

extern "C" JNIEXPORT void JNICALL
Java_com_metaapp_runtime_NativeWater_destroy(JNIEnv*, jobject, jlong handle) {
    std::free(reinterpret_cast<Water*>(handle));
}

extern "C" JNIEXPORT void JNICALL
Java_com_metaapp_runtime_NativeWater_reset(JNIEnv*, jobject, jlong handle) {
    reinterpret_cast<Water*>(handle)->reset();
}

extern "C" JNIEXPORT void JNICALL
Java_com_metaapp_runtime_NativeWater_poke(JNIEnv*, jobject, jlong handle, jfloat x, jfloat y,
                                         jfloat vx, jfloat vy, jfloat power) {
    reinterpret_cast<Water*>(handle)->poke(x, y, vx, vy, power);
}

extern "C" JNIEXPORT void JNICALL
Java_com_metaapp_runtime_NativeWater_drop(JNIEnv*, jobject, jlong handle, jint kind) {
    reinterpret_cast<Water*>(handle)->drop(kind);
}

extern "C" JNIEXPORT jint JNICALL
Java_com_metaapp_runtime_NativeWater_frame(JNIEnv* env, jobject, jlong handle, jfloat dt, jfloat gx,
                                          jfloat gy, jobject buffer, jfloatArray stones, jfloatArray duck) {
    auto* bytes = static_cast<unsigned char*>(env->GetDirectBufferAddress(buffer));
    if (!bytes || env->GetDirectBufferCapacity(buffer) < Water::count * 4 ||
        !stones || env->GetArrayLength(stones) < Water::maxStones * Water::stoneStride ||
        !duck || env->GetArrayLength(duck) < 8) return 0;
    auto& water = *reinterpret_cast<Water*>(handle);
    water.advance(dt, gx, gy);
    water.encode(bytes);
    jfloat duckState[8]{};
    water.encodeDuck(duckState);
    env->SetFloatArrayRegion(duck, 0, 8, duckState);
    if (water.stoneCount) {
        jfloat values[Water::maxStones * Water::stoneStride];
        water.encodeStones(values);
        env->SetFloatArrayRegion(stones, 0, water.stoneCount * Water::stoneStride, values);
    }
    return water.stoneCount;
}

extern "C" JNIEXPORT void JNICALL
Java_com_metaapp_runtime_NativeWater_setDuck(JNIEnv*, jobject, jlong handle, jboolean active) {
    reinterpret_cast<Water*>(handle)->setDuck(active == JNI_TRUE);
}
