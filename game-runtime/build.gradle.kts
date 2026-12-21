plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.metaapp.runtime"
    compileSdk = 34
    defaultConfig {
        minSdk = 24
        ndk { abiFilters += "arm64-v8a" }
        consumerProguardFiles("consumer-rules.pro")
    }
    sourceSets["main"].jniLibs.srcDir(layout.buildDirectory.dir("generated/jniLibs"))
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

// Local Android/ARM64 clang fallback: no SDK/NDK installation or environment changes.
val buildNative by tasks.registering(Exec::class) {
    inputs.files(fileTree("src/main/cpp"), rootProject.file("tools/build-runtime-native.sh"))
    outputs.file(layout.buildDirectory.file("generated/jniLibs/arm64-v8a/libmeta_runtime.so"))
    workingDir(rootProject.projectDir)
    commandLine("sh", "tools/build-runtime-native.sh", "library")
}
tasks.named("preBuild") { dependsOn(buildNative) }
tasks.withType<Test>().configureEach {
    dependsOn(buildNative)
    jvmArgs("-Djava.library.path=${layout.buildDirectory.dir("generated/jniLibs/arm64-v8a").get().asFile}")
}

dependencies {
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
