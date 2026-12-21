#include "../../main/cpp/water.h"

#include <cstdio>
#include <cstdlib>

#define CHECK(expression) do { if (!(expression)) { \
    std::printf("FAIL line %d: %s\n", __LINE__, #expression); std::exit(1); } } while (false)

namespace {
double mass(const Water& water) {
    double total = 0;
    for (float depth : water.h) {
        CHECK(depth >= 0.f && depth < 1.65f);
        total += depth;
    }
    return total;
}
void balance(const Water& w, float& x, float& y) {
    x = y = 0.f;
    for (int j = 0; j < Water::ny; ++j)
        for (int i = 0; i < Water::nx; ++i) {
            const float h = w.h[j * Water::nx + i];
            x += (i + .5f - Water::nx / 2.f) * Water::dx * h;
            y += (j + .5f - Water::ny / 2.f) * Water::dy * h;
        }
    x /= Water::count;
    y /= Water::count;
}
}

int main() {
    std::setvbuf(stdout, nullptr, _IONBF, 0);
    Water w;
    w.reset();
    const double initial = mass(w);
    for (int i = 0; i < 6; ++i) w.advance(1.f / 60.f, 0, 0);
    for (float h : w.h) CHECK(h == Water::rest);
    std::puts("PASS: calm water stays flat");

    float x, y;
    for (int i = 0; i < 35; ++i) w.advance(1.f / 60.f, 1.5f, -1.6f);
    balance(w, x, y);
    CHECK(x > .02f && y < -.03f);
    bool returned = false;
    for (int i = 0; i < 110; ++i) {
        w.advance(1.f / 60.f, 0, 0);
        balance(w, x, y);
        if (x < -.006f) { returned = true; break; }
    }
    CHECK(returned);
    std::puts("PASS: both tilt axes and reflected slosh");

    w.reset();
    w.poke(0, 0, 0, 0, 1);
    w.advance(.11f, 0, 0);
    CHECK(w.h[(Water::ny / 2) * Water::nx + Water::nx / 2] < Water::rest - .03f);
    for (int i = 0; i < 72; ++i) {
        if (i % 11 == 0) w.poke(.89f, -1.44f, 1.f, -.8f, 1.f);
        w.advance(i % 2 ? .012f : .036f, i % 48 < 24 ? 2.6f : -2.6f, i % 60 < 30 ? -2.6f : 2.6f);
        const double ratio = mass(w) / initial;
        CHECK(ratio > .99999 && ratio < 1.00001);
    }
    std::puts("PASS: touch, varying frame time, stability and mass conservation");

    w.reset();
    unsigned char rgba[4 * Water::count];
    w.encode(rgba);
    for (int i = 0; i < Water::count; ++i) {
        const auto* p = rgba + 4*i;
        const float depth = (p[0]*256 + p[1]) * (1.65f / 65535.f);
        CHECK(depth > Water::rest - .00002f && depth < Water::rest + .00002f);
        CHECK(p[2] == 0 && p[3] == 255);
    }
    std::puts("PASS: reset and texture encoding");

    w.setDuck(true);
    const float release = w.duck.z;
    for (int i = 0; i < 20; ++i) w.advance(.05f, 0.f, 0.f);
    const float equilibrium = Water::rest + .127f - Water::duckDraft;
    CHECK(release > w.duck.z && w.duck.z > equilibrium - .003f && w.duck.z < equilibrium + .003f);
    CHECK(w.duck.vz > -.025f && w.duck.vz < .025f);
    const float startX = w.duck.x;
    for (int i = 0; i < 8; ++i) w.advance(.05f, 2.0f, 0.f);
    CHECK(w.duck.x > startX + .006f && w.duck.x <= .67f);
    CHECK(w.duck.tiltX > .001f);
    float pose[8]{};
    w.encodeDuck(pose);
    CHECK(pose[0] == 1.f && pose[3] == w.duck.z && pose[4] == w.duck.tiltX);
    w.setDuck(false);
    w.encodeDuck(pose);
    CHECK(pose[0] == 0.f);
    w.setDuck(true);
    w.reset();
    CHECK(!w.duckActive);
    std::puts("PASS: duck equilibrium, drift and pitch, render state and reset");
    return 0;
}
