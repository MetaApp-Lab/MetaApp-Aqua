#include "runtime_core.h"

namespace metaapp {
void reset(RuntimeCore& core) { core = {0.0, 0.0, 0}; }
float advance(RuntimeCore& core, float seconds) {
    // Reject NaN, infinities and negatives. Clamp stalls to six 60 Hz steps.
    if (!(seconds >= 0.0f) || seconds > 10000.0f) return static_cast<float>(core.angle);
    const double elapsed = seconds > 0.1f ? 0.1 : seconds;
    core.accumulator += elapsed;
    constexpr double step = 1.0 / 60.0;
    unsigned count = 0;
    while (core.accumulator + 1e-9 >= step && count < 6) {
        core.accumulator -= step;
        core.angle += 20.0 * step;
        if (core.angle >= 360.0) core.angle -= 360.0;
        ++core.steps;
        ++count;
    }
    return static_cast<float>(core.angle);
}
}
