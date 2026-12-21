#pragma once

namespace metaapp {
// Phase 1 fixed-step clock, not a physics engine. Per-instance state; seconds/degrees.
struct RuntimeCore {
    double accumulator;
    double angle;
    unsigned long long steps;
};
void reset(RuntimeCore& core);
float advance(RuntimeCore& core, float seconds);
}
