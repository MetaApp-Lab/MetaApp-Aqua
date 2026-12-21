#include "water.h"
#include <cstdio>
#include <cstdlib>

#define VERIFY(condition) do { if (!(condition)) { std::printf("FAIL line %d: %s\n", __LINE__, #condition); std::exit(1); } } while (false)

float absValue(float x) { return x < 0 ? -x : x; }

int main() {
    std::setvbuf(stdout, nullptr, _IONBF, 0);
    Water w;
    w.reset();
    VERIFY(Water::immersed(-2.f) == 0.f && Water::immersed(0.f) == .5f && Water::immersed(2.f) == 1.f);
    VERIFY(!w.drop(-1) && !w.drop(3) && w.drop(1));
    for (int i = 0; i < 4; ++i) w.advance(.05f, 0.f, 0.f);
    VERIFY(absValue(w.stones[0].vz + 1.962f) < .012f);
    VERIFY(absValue(w.stones[0].z - 1.024f) < .010f);
    std::puts("PASS: submerged volume and 9.81 m/s^2 free fall");

    float fastest = 0.f;
    for (int i = 0; i < 10; ++i) {
        w.advance(.05f, 0.f, 0.f);
        if (w.stones[0].vz < fastest) fastest = w.stones[0].vz;
    }
    VERIFY(fastest < -3.3f && w.stones[0].vz > fastest + 1.f);
    float sum = 0.f, minDepth = 1.f, maxDepth = 0.f;
    for (float h : w.h) {
        VERIFY(h >= 0.f && h < 1.5f);
        sum += h;
        if (h < minDepth) minDepth = h;
        if (h > maxDepth) maxDepth = h;
    }
    VERIFY(maxDepth - minDepth > .022f && absValue(sum - Water::count * .34f) < .025f);
    for (int i = 0; i < 3; ++i) w.advance(.05f, 0.f, 0.f);
    VERIFY(absValue(w.stones[0].z - .111f) < .003f && absValue(w.stones[0].vz) < .11f);
    std::puts("PASS: water entry slows stone, impact raises waves, volume conserved, floor contact");

    VERIFY(w.drop(2) && w.drop(0) && w.drop(1) && !w.drop(2));
    float packed[Water::maxStones * Water::stoneStride];
    w.encodeStones(packed);
    VERIFY(packed[3] == 1.f && packed[11] == 2.f && packed[19] == 0.f);
    VERIFY(packed[14] < packed[6] && packed[12] > packed[4]);
    w.stones[1].x = w.stones[0].x; w.stones[1].y = w.stones[0].y;
    w.stones[1].z = w.stones[0].z + .08f;
    w.advance(Water::dt, 0.f, 0.f);
    VERIFY(w.stones[1].z - w.stones[0].z > .16f);
    w.stones[1].x = .829f; w.stones[1].vx = 2.f;
    w.advance(Water::dt, 2.6f, 0.f);
    VERIFY(w.stones[1].x < .84f && w.stones[1].vx < 0.f);
    w.reset();
    VERIFY(w.stoneCount == 0 && w.drop(0));
    std::puts("PASS: three shapes, capacity, stone/stone and wall contact, reset");
}
