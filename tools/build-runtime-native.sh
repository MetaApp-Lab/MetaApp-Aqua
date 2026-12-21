#!/bin/sh
set -eu
compiler="${CXX:-clang++}"
target="$("$compiler" -dumpmachine)"
case "$target" in
    aarch64*android*) ;;
    *) echo "Expected native Android ARM64 compiler; got $target. Use the NDK CMake route on other hosts." >&2; exit 1 ;;
esac
source=game-runtime/src/main/cpp
output=game-runtime/build
mkdir -p "$output/generated/jniLibs/arm64-v8a" "$output/native-tests"
case "${1:-library}" in
    library)
        # Compile with the installed toolchain, but link explicitly: the Termux clang
        # driver otherwise embeds its private RUNPATH into an exported Android SO.
        for unit in runtime_core jni_bridge water water_jni; do
            "$compiler" -std=c++20 -O2 -fPIC -fvisibility=hidden -fno-exceptions -fno-rtti \
                -Wall -Wextra -Werror -c "$source/$unit.cpp" -o "$output/native-tests/$unit.o"
        done
        "${LD_LLD:-ld.lld}" -shared --no-undefined -soname libmeta_runtime.so -z now -z relro -z max-page-size=16384 \
            "$output/native-tests/runtime_core.o" "$output/native-tests/jni_bridge.o" \
            "$output/native-tests/water.o" "$output/native-tests/water_jni.o" \
            "$("$compiler" -print-file-name=libc.so)" \
            -o "$output/generated/jniLibs/arm64-v8a/libmeta_runtime.so"
        ;;
    test)
        "$compiler" -std=c++20 -O2 -nostdlib++ -Wall -Wextra -Werror \
            "$source/runtime_core.cpp" game-runtime/src/test/cpp/runtime_core_test.cpp \
            -o "$output/native-tests/runtime_core_test"
        "$output/native-tests/runtime_core_test"
        echo "Native core: 6 checks passed"
        ;;
    water-test|stone-test)
        testname=water_test
        if [ "$1" = stone-test ]; then testname=stone_test; fi
        "$compiler" -std=c++20 -O0 -ffp-contract=off -Wall -Wextra -Werror \
            -I "$source" -include "$source/water.cpp" -emit-llvm -c "game-runtime/src/test/cpp/$testname.cpp" \
            -o "$output/native-tests/$testname.bc"
        lli --force-interpreter "$output/native-tests/$testname.bc"
        ;;
    *) echo "Usage: $0 library|test|water-test|stone-test" >&2; exit 1 ;;
esac
