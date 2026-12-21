#include "../../main/cpp/runtime_core.h"

int main() {
    metaapp::RuntimeCore core;
    metaapp::reset(core);
    if (core.steps != 0 || core.angle != 0) return 1;
    metaapp::advance(core, 1.0f / 120.0f);
    if (core.steps != 0) return 2;
    metaapp::advance(core, 1.0f / 120.0f);
    if (core.steps != 1) return 3;
    metaapp::advance(core, -1.0f);
    if (core.steps != 1) return 4;
    metaapp::reset(core);
    metaapp::advance(core, 10.0f);
    if (core.steps != 6) return 5;
    metaapp::RuntimeCore other;
    metaapp::reset(other);
    if (other.steps != 0 || core.steps != 6) return 6;
    return 0;
}
