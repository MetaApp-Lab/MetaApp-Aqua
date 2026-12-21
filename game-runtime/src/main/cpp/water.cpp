#include "water.h"
#include <bit>
#include <cstdint>

namespace {
float clamp(float x, float lo, float hi) { return x < lo ? lo : x > hi ? hi : x; }
bool finite(float x) { return (std::bit_cast<uint32_t>(x) & 0x7f800000u) != 0x7f800000u; }
float magnitude(float x) { return std::bit_cast<float>(std::bit_cast<uint32_t>(x) & 0x7fffffffu); }
float sane(float x) { return finite(x) ? x : 0.f; }
float flux(float speed, float left, float right) { return speed * (speed > 0 ? left : right); }
constexpr float gravity = 9.81f, waterDensity = 1000.f, pi = 3.14159265f;
float rootUnit(float x) {
    // Square roots here are only used on [0, 1]. Fixed iterations also keep
    // the solver independent of the host math library in the interpreter tests.
    float r = x > .25f ? .75f : .25f;
    for (int i = 0; i < 8; ++i) r = .5f * (r + x / r);
    return x > 0.f ? r : 0.f;
}
struct Profile { float a, b, c, density, drag, bounce; };
constexpr Profile profiles[] = {
    {.123f, .100f, .090f, 2540.f, .54f, .21f},
    {.152f, .122f, .111f, 2710.f, .84f, .16f},
    {.168f, .112f, .054f, 2770.f, 1.25f, .10f},
};
}

void Water::reset() {
    for (float& value : h) value = rest;
    for (float& value : u) value = 0.f;
    for (float& value : v) value = 0.f;
    elapsed = 0;
    stoneCount = 0;
    duckActive = false;
}

void Water::advance(float seconds, float gx, float gy) {
    elapsed += clamp(sane(seconds), 0.f, .05f);
    gx = clamp(sane(gx), -2.6f, 2.6f);
    gy = clamp(sane(gy), -2.6f, 2.6f);
    while (elapsed + 1.e-7f >= dt) {
        if (stoneCount) stepStones(gx, gy);
        step(gx, gy);
        if (duckActive) stepDuck(gx, gy);
        elapsed -= dt;
    }
}

float Water::levelAt(float x, float y) const {
    const float fx = clamp((x + width * .5f) / dx - .5f, 0.f, nx - 1.f);
    const float fy = clamp((y + length * .5f) / dy - .5f, 0.f, ny - 1.f);
    const int i = static_cast<int>(fx), j = static_cast<int>(fy);
    const int r = i + (i < nx - 1), t = j + (j < ny - 1);
    const float a = h[j * nx + i] + (fx - i) * (h[j * nx + r] - h[j * nx + i]);
    const float b = h[t * nx + i] + (fx - i) * (h[t * nx + r] - h[t * nx + i]);
    return clamp(a + (fy - j) * (b - a), 0.f, .947f);
}

void Water::setDuck(bool active) {
    if (active && !duckActive) {
        constexpr float x = .16f, y = .23f;
        duck = {x, y, levelAt(x, y) + .075f, 0, 0, 0, 0, 0, 0, 0};
    }
    duckActive = active;
}

void Water::stepDuck(float gx, float gy) {
    Duck& d = duck;
    constexpr float span = .12f, hullRadius = .127f;
    const float l = levelAt(d.x - span, d.y), r = levelAt(d.x + span, d.y);
    const float f = levelAt(d.x, d.y - span), b = levelAt(d.x, d.y + span);
    const float surface = .50f * levelAt(d.x, d.y) + .125f * (l + r + f + b);
    const float slopeX = (r - l) / (2.f * span), slopeY = (b - f) / (2.f * span);
    // Archimedes on a rounded hull; the dry mass is calibrated to its designed draft.
    const float massFraction = immersed((duckDraft - hullRadius) / hullRadius);
    const float fraction = immersed((surface - d.z) / hullRadius);
    const float gz = gravity * rootUnit(1.f - (gx * gx + gy * gy) / (gravity * gravity));
    d.vz += dt * gz * (fraction - massFraction) / (massFraction + .40f * fraction);
    d.vz /= 1.f + dt * (0.30f + 26.f * fraction);
    d.z += dt * d.vz;
    if (d.z < hullRadius) { d.z = hullRadius; if (d.vz < 0.f) d.vz = 0.f; }

    const int i = static_cast<int>(clamp((d.x + width * .5f) / dx, 0, nx - 1));
    const int j = static_cast<int>(clamp((d.y + length * .5f) / dy, 0, ny - 1));
    const int at = j * nx + i;
    const float flowX = .5f * (u[at + j] + u[at + j + 1]);
    const float flowY = .5f * (v[at] + v[at + nx]);
    const float afloat = clamp(fraction / massFraction, 0.f, 1.f);
    const float drag = 5.8f * afloat;
    d.vx += dt * (clamp((gx - gz * slopeX) * .40f, -2.f, 2.f) + drag * flowX - (drag + .9f) * d.vx);
    d.vy += dt * (clamp((gy - gz * slopeY) * .40f, -2.f, 2.f) + drag * flowY - (drag + .9f) * d.vy);
    d.x += dt * d.vx;
    d.y += dt * d.vy;
    constexpr float xLimit = .67f, yLimit = 1.25f;
    if (magnitude(d.x) > xLimit) { d.x = clamp(d.x, -xLimit, xLimit); d.vx *= -.24f; }
    if (magnitude(d.y) > yLimit) { d.y = clamp(d.y, -yLimit, yLimit); d.vy *= -.24f; }
    d.sx += dt * (34.f * (clamp(slopeX * .69f + d.vx * .10f, -.34f, .34f) - d.tiltX) - 7.5f * d.sx);
    d.sy += dt * (34.f * (clamp(slopeY * .69f + d.vy * .10f, -.34f, .34f) - d.tiltY) - 7.5f * d.sy);
    d.tiltX += dt * d.sx;
    d.tiltY += dt * d.sy;
}

void Water::encodeDuck(float* data) const {
    data[0] = duckActive ? 1.f : 0.f;
    if (!duckActive) return;
    data[1] = duck.x; data[2] = duck.y; data[3] = duck.z;
    data[4] = duck.tiltX; data[5] = duck.tiltY;
    data[6] = duck.vx; data[7] = duck.vy;
}

void Water::step(float gx, float gy) {
    // The velocity limit bounds the volume each cell can export in one step (CFL).
    constexpr float friction = 1.f - .92f * dt, maxSpeed = 2.65f;
    for (int y = 0; y < ny; ++y) {
        for (int x = 1; x < nx; ++x) {
            const int i = y * nx + x, j = i + y;
            u[j] = clamp(friction * u[j] + dt * (gx - gravity * (h[i] - h[i - 1]) / dx), -maxSpeed, maxSpeed);
        }
    }
    for (int y = 1; y < ny; ++y) {
        for (int x = 0; x < nx; ++x) {
            const int i = y * nx + x;
            v[i] = clamp(friction * v[i] + dt * (gy - gravity * (h[i] - h[i - nx]) / dy), -maxSpeed, maxSpeed);
        }
    }
    // Accumulate from the old depths, distributing every flux with opposite signs.
    float delta[count]{};
    for (int y = 0; y < ny; ++y) {
        for (int x = 0; x < nx; ++x) {
            const int i = y * nx + x;
            if (x > 0) {
                const float f = (dt / dx) * flux(u[i + y], h[i - 1], h[i]);
                delta[i] += f; delta[i - 1] -= f;
            }
            if (y > 0) {
                const float f = (dt / dy) * flux(v[i], h[i - nx], h[i]);
                delta[i] += f; delta[i - nx] -= f;
            }
        }
    }
    for (int i = 0; i < count; ++i) h[i] += delta[i];
}

void Water::poke(float x, float y, float vx, float vy, float power) {
    if (!finite(x) || !finite(y) || x < -1.f || x > 1.f ||
        y < -length / 2 || y > length / 2) return;
    power = clamp(sane(power), 0.f, 1.f);
    vx = clamp(sane(vx), -1.f, 1.f);
    vy = clamp(sane(vy), -1.f, 1.f);
    disturbance(x, y, vx, vy, power, .31f);
}

void Water::disturbance(float x, float y, float vx, float vy, float strength, float radius) {
    int i0 = static_cast<int>(clamp((x - radius + width / 2) / dx, 0, nx - 1));
    int i1 = static_cast<int>(clamp((x + radius + width / 2) / dx + 1, 0, nx - 1));
    int j0 = static_cast<int>(clamp((y - radius + length / 2) / dy, 0, ny - 1));
    int j1 = static_cast<int>(clamp((y + radius + length / 2) / dy + 1, 0, ny - 1));
    auto impulse = [=](float a, float b, float direction, bool axisX) {
        const float px = a - x, py = b - y;
        const float w = clamp(1.f - (px * px + py * py) / (radius * radius), 0.f, 1.f);
        return strength * w * w * (direction * .48f + (1.612f / radius) * (axisX ? px : py));
    };
    for (int j = j0; j <= j1; ++j)
        for (int i = i0 > 0 ? i0 : 1; i <= i1; ++i) {
            float& speed = u[j * (nx + 1) + i];
            speed = clamp(speed + impulse(i * dx - 1.f, (j + .5f) * dy - length / 2, vx, true), -2.65f, 2.65f);
        }
    for (int j = j0 > 0 ? j0 : 1; j <= j1; ++j)
        for (int i = i0; i <= i1; ++i) {
            float& speed = v[j * nx + i];
            speed = clamp(speed + impulse((i + .5f) * dx - 1.f, j * dy - length / 2, vy, false), -2.65f, 2.65f);
        }
}

bool Water::drop(int kind) {
    if (kind < 0 || kind > 2 || stoneCount >= maxStones) return false;
    // Space launch points so a second tap never teleports a rock into another.
    constexpr float px[] = {0.f, -.42f, .38f, -.07f};
    constexpr float py[] = {0.f, .39f, -.40f, -.66f};
    stones[stoneCount] = {px[stoneCount], py[stoneCount], 1.22f, 0.f, 0.f, 0.f,
                          .46f + 1.71f * stoneCount, kind == 2 ? .71f : 1.35f, kind};
    ++stoneCount;
    return true;
}

float Water::immersed(float plane) {
    const float t = clamp(plane, -1.f, 1.f);
    return .5f + .75f * t - .25f * t * t * t;
}

void Water::stepStones(float gx, float gy) {
    const float gz = gravity * rootUnit(1.f - (gx * gx + gy * gy) / (gravity * gravity));
    for (int n = 0; n < stoneCount; ++n) {
        Stone& s = stones[n];
        const Profile& p = profiles[s.kind];
        const int i = static_cast<int>(clamp((s.x + width * .5f) / dx, 0, nx - 1));
        const int j = static_cast<int>(clamp((s.y + length * .5f) / dy, 0, ny - 1));
        const int at = j * nx + i;
        const float depth = clamp(h[at], 0.f, .947f);
        const float plane = (depth - s.z) / p.c;
        const float volume = (4.f / 3.f) * pi * p.a * p.b * p.c;
        const float mass = p.density * volume;
        const float submerged = immersed(plane);
        const float buoyancy = waterDensity * submerged / p.density;
        const float added = .55f * waterDensity * volume;
        const float vDown = clamp(-s.vz, 0.f, 7.f);
        const float increasing = immersed(plane + vDown * dt / p.c) - submerged;
        const float beforeImpact = s.vz;
        s.vz *= (mass + added * submerged) / (mass + added * (submerged + increasing));
        const float wetArea = clamp((plane + 1.f) * .68f, 0.f, 1.f);
        const float axialK = .5f * (1.225f + waterDensity * wetArea) * p.drag * pi * p.a * p.b /
                             (mass + added * submerged);
        s.vz -= gz * (1.f - buoyancy) * dt;
        s.vz /= 1.f + axialK * magnitude(s.vz) * dt;

        const float ux = .5f * wetArea * (u[at + j] + u[at + j + 1]);
        const float uy = .5f * wetArea * (v[at] + v[at + nx]);
        float vx = s.vx + gx * (1.f - buoyancy) * dt - ux;
        float vy = s.vy + gy * (1.f - buoyancy) * dt - uy;
        const float sideK = axialK * p.c / p.a;
        s.vx = ux + vx / (1.f + sideK * magnitude(vx) * dt);
        s.vy = uy + vy / (1.f + sideK * magnitude(vy) * dt);
        if (increasing > 0.f && vDown > .24f) {
            const float reaction = mass * clamp(s.vz - beforeImpact + gz * (1.f - buoyancy) * dt, 0.f, 1.f);
            disturbance(s.x, s.y, s.vx, s.vy, clamp(.13f * reaction + 2.2f * increasing, 0.f, .6f), p.a * 1.95f);
        }
        s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
        s.spin /= 1.f + (0.06f + 5.4f * submerged) * dt;
        s.angle += s.spin * dt;
        if (s.angle >= 2.f * pi) s.angle -= 2.f * pi;
        const float wall = p.a * 1.08f;
        if (magnitude(s.x) > width * .5f - wall) {
            s.x = clamp(s.x, wall - width * .5f, width * .5f - wall); s.vx *= -.26f;
        }
        if (magnitude(s.y) > length * .5f - wall) {
            s.y = clamp(s.y, wall - length * .5f, length * .5f - wall); s.vy *= -.26f;
        }
        if (s.z < p.c) {
            s.z = p.c;
            s.vz = s.vz < -.15f ? -s.vz * p.bounce * (1.f - .50f * submerged) : 0.f;
            const float stop = dt * gz * .48f * (1.f - buoyancy);
            s.vx -= clamp(s.vx, -stop, stop); s.vy -= clamp(s.vy, -stop, stop);
            s.spin *= .91f;
        }
    }
    for (int i = 0; i < stoneCount; ++i) for (int j = i + 1; j < stoneCount; ++j) {
        Stone& a = stones[i]; Stone& b = stones[j];
        const Profile& pa = profiles[a.kind]; const Profile& pb = profiles[b.kind];
        const float ax = b.x - a.x, ay = b.y - a.y, az = b.z - a.z;
        const float horizontal = (ax*ax + ay*ay) / ((pa.a + pb.a) * (pa.a + pb.a));
        const float vertical = pa.c + pb.c;
        if (horizontal >= 1.f || az*az >= vertical*vertical*(1.f - horizontal)) continue;
        const float support = vertical * rootUnit(1.f - horizontal);
        Stone& upper = az >= 0.f ? b : a;
        Stone& lower = az >= 0.f ? a : b;
        upper.z = lower.z + support;
        if (upper.vz < lower.vz) upper.vz = lower.vz + (lower.vz - upper.vz) * .12f;
        // Off-center contacts make a stacked stone slide away from the crown.
        const float sign = az >= 0.f ? 1.f : -1.f;
        upper.vx += sign * ax * 22.f * dt; upper.vy += sign * ay * 22.f * dt;
    }
}

void Water::encodeStones(float* data) const {
    for (int i = 0; i < stoneCount; ++i) {
        const Stone& s = stones[i];
        const Profile& p = profiles[s.kind];
        float* row = data + i * stoneStride;
        row[0] = s.x; row[1] = s.y; row[2] = s.z; row[3] = static_cast<float>(s.kind);
        row[4] = p.a; row[5] = p.b; row[6] = p.c; row[7] = s.angle;
    }
}

void Water::encode(unsigned char* rgba) const {
    for (int y = 0; y < ny; ++y) {
        for (int x = 0; x < nx; ++x) {
            const int i = y * nx + x, j = i + y;
            const auto depth = static_cast<unsigned>(clamp(h[i] / 1.65f, 0.f, 1.f) * 65535.f + .5f);
            const float speed = magnitude(u[j] + u[j + 1]) + magnitude(v[i] + v[i + nx]);
            rgba[4 * i] = static_cast<unsigned char>(depth >> 8);
            rgba[4 * i + 1] = static_cast<unsigned char>(depth);
            rgba[4 * i + 2] = static_cast<unsigned char>(clamp(speed * .32f, 0.f, 1.f) * 255.f);
            rgba[4 * i + 3] = 255;
        }
    }
}
