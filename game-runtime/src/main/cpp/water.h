#pragma once
struct Water {
    static constexpr int nx = 48, ny = 76, count = nx * ny;
    static constexpr float width = 2.f, length = 3.16f, rest = .34f;
    static constexpr float dx = width / nx, dy = length / ny, dt = 1.f / 240.f;
    static constexpr int maxStones = 4;
    static constexpr int stoneStride = 8;
    struct Stone {
        float x, y, z, vx, vy, vz, angle, spin;
        int kind;
    };
    Stone stones[maxStones];
    int stoneCount;
    static constexpr float duckDraft = .059f;
    struct Duck { float x, y, z, vx, vy, vz, sx, sy, tiltX, tiltY; };
    Duck duck;
    bool duckActive;
    void setDuck(bool active);
    void encodeDuck(float* data) const;
    float h[count];
    float u[(nx + 1) * ny];
    float v[nx * (ny + 1)];
    float elapsed;
    void reset();
    void poke(float x, float y, float vx, float vy, float power);
    void advance(float seconds, float gx, float gy);
    void encode(unsigned char* rgba) const;
    bool drop(int kind);
    void encodeStones(float* data) const;
    static float immersed(float plane);
private:
    void step(float gx, float gy);
    void stepStones(float gx, float gy);
    void stepDuck(float gx, float gy);
    float levelAt(float x, float y) const;
    void disturbance(float x, float y, float vx, float vy, float impulse, float radius);
};
