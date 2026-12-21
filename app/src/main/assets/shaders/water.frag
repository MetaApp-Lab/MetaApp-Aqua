#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

uniform vec2 viewport;
uniform float clockTime;
uniform sampler2D field;
uniform highp sampler2D lightVolume;
// Width, height of one slice, count. Shared by both shader variants.
uniform vec3 lightGrid;
uniform vec3 eye;
uniform vec3 cameraForward;
uniform vec3 cameraRight;
uniform vec3 cameraUp;
uniform float cameraSpread;
out vec4 pixel;

const vec2 tank = vec2(1.0, 1.58);
const float rimZ = 0.96;
const vec3 innerLow = vec3(-1.0, -1.58, 0.0);
const vec3 innerHigh = vec3(1.0, 1.58, rimZ);
const vec3 outerLow = vec3(-1.046, -1.626, -0.108);
const vec3 outerHigh = vec3(1.046, 1.626, rimZ);
const vec3 shellCenter = (outerLow + outerHigh) * 0.5;
const float polishRadius = 0.014;
const vec3 shellCore = (outerHigh - outerLow) * 0.5 - vec3(polishRadius);
const float pmma = 1.490;
const float waterIor = 1.333;
const vec3 acrylicLoss = vec3(0.073, 0.050, 0.041);
const vec3 waterAbsorption = vec3(0.94, 0.23, 0.073);
const vec3 waterScattering = vec3(0.065, 0.111, 0.161);
const vec3 waterLoss = waterAbsorption + waterScattering;
const float lightEncoding = 4.0;
const vec3 keyPosition = vec3(-1.83, -2.65, 3.75);
const vec3 keyRadiance = vec3(3.76, 3.56, 3.27);
const vec2 cell = vec2(2.0 / 48.0, 3.16 / 76.0);
const float eps = 0.0001;

vec2 spanBox(vec3 origin, vec3 dir, vec3 lo, vec3 hi) {
    vec3 safeDir = mix(vec3(-1.0), vec3(1.0), greaterThanEqual(dir, vec3(0.0))) * max(abs(dir), vec3(0.000001));
    vec3 a = (lo - origin) / safeDir;
    vec3 b = (hi - origin) / safeDir;
    vec3 nearT = min(a, b), farT = max(a, b);
    return vec2(max(max(nearT.x, nearT.y), nearT.z), min(min(farT.x, farT.y), farT.z));
}

vec3 boxNormal(vec3 p, vec3 lo, vec3 hi) {
    vec3 d = min(abs(p - lo), abs(p - hi));
    vec3 s = sign(p - (lo + hi) * 0.5);
    if (d.x <= min(d.y, d.z)) return vec3(s.x, 0.0, 0.0);
    if (d.y <= d.z) return vec3(0.0, s.y, 0.0);
    return vec3(0.0, 0.0, s.z);
}

// The flat faces retain the fast slab intersection. Only a ray in the small
// rounded corner region needs refinement. All rays here have unit length.
float polishedEntry(vec3 p, vec3 d, vec2 bounds) {
    float t = bounds.x;
    for (int i = 0; i < 18; ++i) {
        vec3 corner = max(abs(p + d * t - shellCenter) - shellCore, vec3(0.0));
        float gap = length(corner) - polishRadius;
        if (gap <= eps * 0.35) return t;
        t += gap;
        if (t > bounds.y) break;
    }
    return -1.0;
}

vec3 polishedNormal(vec3 p) {
    vec3 local = p - shellCenter;
    vec3 offset = local - clamp(local, -shellCore, shellCore);
    return normalize(offset);
}

vec2 readField(vec2 p) {
    vec3 s = texture(field, (p / tank + 1.0) * 0.5).rgb;
    return vec2(min(dot(s.rg, vec2(256.0, 1.0)) / 257.0 * 1.65, rimZ - 0.013), s.b);
}

float roundedBox(vec2 p, vec2 size, float r) {
    vec2 d = abs(p) - size + r;
    return min(max(d.x, d.y), 0.0) + length(max(d, 0.0)) - r;
}

float softbox(vec2 p, vec2 center, vec2 halfSize, float softness) {
    vec2 v = abs(p - center) - halfSize;
    return 1.0 - smoothstep(-softness, softness, max(v.x, v.y));
}

float panel(vec3 p, vec3 ray, vec3 center, vec2 size, float angularBlur) {
    if (ray.z <= 0.025 || p.z >= center.z) return 0.0;
    float travel = (center.z - p.z) / ray.z;
    float blur = min(0.52, 0.065 + travel * angularBlur);
    return softbox(p.xy + ray.xy * travel, center.xy, size, blur);
}

vec3 ambientSky(vec3 ray) {
    float ceiling = smoothstep(-0.13, 0.63, ray.z);
    return mix(vec3(0.014, 0.022, 0.033), vec3(0.098, 0.127, 0.172), ceiling);
}

vec3 studio(vec3 p, vec3 ray, float angularBlur) {
    vec3 ambient = ambientSky(ray);
    float key = panel(p, ray, keyPosition, vec2(1.33, 0.91), angularBlur);
    float fill = panel(p, ray, vec3(0.27, -0.24, 4.55), vec2(0.87, 0.48), angularBlur);
    float strip = panel(p, ray, vec3(1.65, 1.20, 3.45), vec2(0.19, 1.12), angularBlur);
    return ambient + key * keyRadiance + fill * vec3(2.24, 2.41, 2.56) + strip * vec3(0.63, 0.90, 1.17);
}

// Unpolarized dielectric reflectance. The zero transmitted direction returned
// by refract() and the unit reflectance here describe the same critical angle.
float dielectric(float cosIn, float fromIor, float toIor) {
    float a = clamp(cosIn, 0.0, 1.0);
    float eta = fromIor / toIor;
    float sinOut2 = eta * eta * (1.0 - a * a);
    if (sinOut2 >= 1.0) return 1.0;
    float b = sqrt(1.0 - sinOut2);
    float s = (fromIor * a - toIor * b) / (fromIor * a + toIor * b);
    float p = (toIor * a - fromIor * b) / (toIor * a + fromIor * b);
    return 0.5 * (s * s + p * p);
}

float hairline(vec2 uv, float footprint) {
    vec2 cellId = floor(uv * vec2(32.0, 7.0));
    vec2 st = fract(uv * vec2(32.0, 7.0));
    vec3 hash = fract(vec3(cellId.xyx) * vec3(0.1031, 0.1030, 0.0973));
    hash += dot(hash, hash.yzx + 33.33);
    vec2 seed = fract((hash.xx + hash.yz) * hash.zy);
    float stroke = abs(st.x - 0.20 - 0.60 * seed.x - (st.y - 0.5) * 0.19);
    float filterWidth = max(0.012, 18.0 * footprint);
    float fade = 1.0 - smoothstep(0.045, 0.23, filterWidth);
    float body = 1.0 - smoothstep(0.04, 0.28, abs(st.y - 0.5));
    return (1.0 - smoothstep(0.0, filterWidth, stroke)) * body * fade * step(0.987, seed.y);
}

vec3 acrylicReflection(vec3 p, vec3 d, vec3 n, float footprint) {
    vec3 r = reflect(d, n);
    vec3 clean = studio(p, r, 0.008);
    // Fixed to the acrylic face, filtered in world space, and visible only in a highlight.
    vec2 uv = abs(n.z) > 0.65 ? p.xy : vec2(abs(n.x) > abs(n.y) ? p.y : p.x, p.z);
    float marks = hairline(uv, footprint);
    return clean * (1.0 + marks * 0.055 * (1.0 - abs(dot(d, n))));
}

// A small capillary height field. Analytic first and second derivatives keep the
// fine reflected ripples and the refracted light pattern in the same phase.
void capillary(vec2 p, float motion, out vec2 slope, out vec3 curvature) {
    vec2 k1 = vec2(32.0, 19.0), k2 = vec2(-19.0, 37.0), k3 = vec2(14.0, -27.0);
    vec3 phase = vec3(dot(p, k1), dot(p, k2), dot(p, k3)) + clockTime * vec3(-5.1, 6.3, -4.4);
    vec3 amplitude = vec3(1.0, 0.76, 0.58) * (0.00055 + motion * 0.00105);
    vec3 g = cos(phase) * amplitude, h = -sin(phase) * amplitude;
    slope = g.x * k1 + g.y * k2 + g.z * k3;
    curvature = h.x * vec3(k1.x * k1.x, k1.y * k1.y, k1.x * k1.y)
              + h.y * vec3(k2.x * k2.x, k2.y * k2.y, k2.x * k2.y)
              + h.z * vec3(k3.x * k3.x, k3.y * k3.y, k3.x * k3.y);
}

vec3 waveCurvature(vec2 p, float height) {
    vec2 x = vec2(cell.x * 1.60, 0.0), y = vec2(0.0, cell.y * 1.60);
    float xx = (readField(p + x).x + readField(p - x).x - 2.0 * height) / (x.x * x.x);
    float yy = (readField(p + y).x + readField(p - y).x - 2.0 * height) / (y.y * y.y);
    float xy = (readField(p + x + y).x - readField(p + x - y).x
              - readField(p - x + y).x + readField(p - x - y).x) / (4.0 * x.x * y.y);
    return clamp(vec3(xx, yy, xy), vec3(-12.0), vec3(12.0));
}

float wallClearance(vec2 p) {
    vec2 edge = tank - abs(p);
    return min(edge.x, edge.y);
}

float lightConcentration(vec3 curvature, float depth) {
    // First-order Jacobian of the refracted footprint. A finite panel keeps
    // the intensity bounded at a fold, rather than making a flashing singularity.
    vec3 k = curvature * (depth * (1.0 - 1.0 / waterIor));
    float jacobian = (1.0 + k.x) * (1.0 + k.y) - k.z * k.z;
    return sqrt(1.09 / (jacobian * jacobian + 0.09));
}

vec3 waterNormal(vec3 p, float motion);

// Inverse estimate of the surface point which sends the key light through p.
// Correct the flat-interface estimate using the same Snell ray as the surface.
vec3 keyThroughWater(vec3 p) {
    vec3 toKey = keyPosition - p;
    vec3 lampDirection = normalize(toKey);
    vec3 lightInWater = -refract(-lampDirection, vec3(0.0, 0.0, 1.0), 1.0 / waterIor);
    vec2 shift = lightInWater.xy / lightInWater.z;
    float depth = readField(p.xy).x;
    vec2 source = p.xy + shift * max(0.0, depth - p.z);
    vec2 wave = readField(source);
    float dz = max(0.0, wave.x - p.z);
    if (wallClearance(source) > 0.005 && dz > 0.001) {
        vec3 center = vec3(source, wave.x);
        vec3 lamp = normalize(keyPosition - center);
        vec3 bent = refract(-lamp, waterNormal(center, wave.y), 1.0 / waterIor);
        if (bent.z < -0.16) {
            vec2 landed = source + bent.xy * (dz / -bent.z);
            vec2 miss = p.xy - landed;
            source += miss * min(0.78, 0.11 / max(length(miss), 0.001));
            wave = readField(source);
        }
    }
    dz = max(0.0, wave.x - p.z);
    float clear = wallClearance(source);
    vec3 fromSurface = keyPosition - vec3(source, wave.x);
    float lampDistance = length(fromSurface);
    vec3 lamp = fromSurface / lampDistance;
    vec2 aperture = source + lamp.xy * ((rimZ - wave.x) / lamp.z);
    // Off-axis rays can still enter through a side of the clear tank.
    float apertureTransmission = mix(0.57, 1.0, smoothstep(-0.16, 0.12, wallClearance(aperture)));
    float visible = smoothstep(-0.105, 0.052, clear) * apertureTransmission;
    float concentration = 1.0;
    if (clear > 0.006 && dz > 0.008) {
        vec2 ignored;
        vec3 fine;
        capillary(source, wave.y, ignored, fine);
        float focus = lightConcentration(waveCurvature(source, wave.x) + fine * 0.85, dz);
        concentration = mix(1.0, focus, smoothstep(0.006, 0.13, clear));
    }
    float irradiance = 4.6 * lamp.z / (4.0 + lampDistance * lampDistance);
    float transmission = 1.0 - dielectric(lamp.z, 1.0, waterIor);
    return keyRadiance * (irradiance * transmission * visible * concentration)
           * exp(-waterLoss * (dz / lightInWater.z));
}

#ifdef LIGHT_PASS
void main() {
    float layer = floor(gl_FragCoord.y / lightGrid.y);
    vec2 localPixel = vec2(gl_FragCoord.x, gl_FragCoord.y - layer * lightGrid.y);
    vec2 xy = (2.0 * localPixel / lightGrid.xy - 1.0) * tank;
    vec3 position = vec3(xy, layer * rimZ / (lightGrid.z - 1.0));
    // RGBA8 is renderable and filterable on GLES 3.0 without optional extensions.
    pixel = vec4(sqrt(clamp(keyThroughWater(position) / lightEncoding, 0.0, 1.0)), 1.0);
}
#else
uniform int stoneCount;
uniform vec4 stoneState[8]; // center/material; axes/yaw, repeated
uniform vec4 duckState[2]; // active/center xyz; hull slope xy and velocity xy

vec3 lightAt(vec3 p) {
    vec2 grid = lightGrid.xy;
    vec2 uv = clamp(p.xy / tank * 0.5 + 0.5, 0.5 / grid, 1.0 - 0.5 / grid);
    float slice = clamp(p.z / rimZ, 0.0, 1.0) * (lightGrid.z - 1.0);
    float lower = floor(slice);
    float upper = min(lower + 1.0, lightGrid.z - 1.0);
    vec3 a = texture(lightVolume, vec2(uv.x, (uv.y + lower) / lightGrid.z)).rgb;
    a = a * a * lightEncoding;
    if (lower == slice) return a;
    vec3 b = texture(lightVolume, vec2(uv.x, (uv.y + upper) / lightGrid.z)).rgb;
    return mix(a, b * b * lightEncoding, fract(slice));
}

vec3 floorColor(vec2 p) {
    vec2 wet = readField(p);
    vec3 irradiance = lightAt(vec3(p, 0.0));
    float brightness = dot(irradiance, vec3(0.2126, 0.7152, 0.0722));

    // The original fine, curved caustic lines live on the bottom plane, not
    // on the screen. Water depth and flow deform them without hiding the net
    // when the physically computed key light is weak or the water is still.
    vec2 q = 17.0 * p;
    q += 1.5 * vec2(sin(q.y * 0.43 + wet.x * 7.0), cos(q.x * 0.38 - wet.x * 8.0));
    q += (0.09 + wet.y * 0.40) * sin(q.yx * 0.63 + clockTime * vec2(1.4, -1.1));
    float arcs = sin(q.x + sin(q.y * 0.54)) + sin(q.y * 0.83 - q.x * 0.43)
                 + sin(q.x * 0.52 + q.y * 1.21);
    float threads = sin(q.x * 1.71 - q.y * 0.53) + cos(q.y * 1.62 + sin(q.x * 0.52));
    float net = 0.67 * exp(-7.3 * abs(arcs)) + 0.33 * exp(-5.7 * abs(threads));
    float wetArea = smoothstep(0.005, 0.055, wet.x);
    float edge = mix(0.76, 1.0, smoothstep(0.0, 0.14, wallClearance(p)));

    vec3 tint = vec3(0.008, 0.040, 0.054);
    vec3 fineLight = vec3(0.013, 0.047, 0.058) * net * (0.66 + 0.62 * smoothstep(0.02, 0.62, brightness));
    vec3 direct = irradiance * vec3(0.013, 0.026, 0.031);
    float shade = 1.0;
    for (int i = 0; i < 4; ++i) {
        if (i >= stoneCount) break;
        vec3 center = stoneState[i * 2].xyz;
        vec3 axes = stoneState[i * 2 + 1].xyz;
        vec2 projected = center.xy - (keyPosition.xy - center.xy) * center.z / keyPosition.z * 0.78;
        vec2 offset = (p - projected) / (axes.xy + center.z * 0.22);
        shade -= 0.64 * exp(-dot(offset, offset) * 2.1) / (1.0 + center.z * 3.2);
    }
    if (duckState[0].x > 0.5) {
        vec3 center = duckState[0].yzw;
        vec2 shadow = (p - center.xy + (keyPosition.xy - center.xy) * center.z * 0.19) / vec2(0.25, 0.34);
        shade -= 0.32 * exp(-dot(shadow, shadow) * 1.8);
    }
    return (vec3(0.004, 0.008, 0.011) + wetArea * edge * (tint + direct + fineLight)) * max(0.30, shade);
}
#endif

vec3 tableLight(vec3 p, vec3 d) {
    const vec3 backdrop = vec3(0.005, 0.010, 0.017);
    if (d.z >= -0.006) return backdrop;
    vec2 xy = p.xy + d.xy * max(0.0, (-0.14 - p.z) / d.z);
    float shadow = roundedBox(xy, tank, 0.13);
    float spot = exp(-0.22 * dot(xy, xy));
    float contact = smoothstep(-0.25, 0.55, shadow);
    return mix(backdrop, vec3(0.014, 0.024, 0.033), spot * (0.21 + 0.79 * contact));
}

vec3 roomLight(vec3 p, vec3 d) {
    // Soft horizon gives refraction something real to bend, without a backdrop texture.
    // Keep the physical panels visible in reflections, not on the backdrop.
    return tableLight(p, d) + ambientSky(d) * (0.022 + 0.075 * smoothstep(-0.04, 0.58, d.z));
}

// Follow the dominant transmitted ray through the solid PMMA. A ray can meet
// the air again, enter the cavity, or stay in the plate after the bounce budget.
// The cavity remains a box so the geometry matches the C++ liquid boundaries.
int traceAcrylic(inout vec3 p, inout vec3 d, out vec3 tint, out vec3 glint) {
    tint = vec3(1.0);
    glint = vec3(0.0);
    for (int bounce = 0; bounce < 3; ++bounce) {
        vec2 slab = spanBox(p, d, outerLow, outerHigh);
        vec2 cavity = spanBox(p, d, innerLow, innerHigh);
        bool enter = cavity.x >= eps * 0.2 && cavity.y > cavity.x + eps && cavity.x + eps < slab.y;
        float distance = cavity.x;
        if (!enter) {
            // The cavity is inside the convex rounded shell; refine only rays that leave the shell.
            float reverse = polishedEntry(p + d * slab.y, -d, vec2(0.0, slab.y));
            distance = max(0.0, slab.y - max(0.0, reverse));
        }
        vec3 q = p + d * distance;
        vec3 n = enter ? boxNormal(q, innerLow, innerHigh) : -polishedNormal(q);
        float toIor = 1.0;
        if (enter && q.z < readField(q.xy).x) toIor = waterIor;
        tint *= exp(-acrylicLoss * distance);
        vec3 transmit = refract(d, n, pmma / toIor);
        vec3 reflected = reflect(d, n);
        if (dot(transmit, transmit) > 0.0001) {
            float f = dielectric(dot(-d, n), pmma, toIor);
            // Approximate the weaker Fresnel branch without spawning another path.
            glint += tint * f * studio(q, reflected, 0.032) * 0.18;
            tint *= 1.0 - f;
            p = q;
            d = transmit;
            return enter ? 1 : 0;
        }
        p = q + n * eps;
        d = reflected;
    }
    return -1;
}

vec3 exitPanel(vec3 p, vec3 d, vec3 n, float mediumIor, vec3 insideLight) {
    vec3 reflection = reflect(d, -n);
    vec3 through = refract(d, -n, mediumIor / pmma);
    float f = dielectric(dot(d, n), mediumIor, pmma);
    vec3 q = p + n * eps;
    vec3 tint, glint;
    int result = traceAcrylic(q, through, tint, glint);
    vec3 exiting = result == 0 ? roomLight(q, through) : studio(q, through, 0.03) * 0.11;
    return mix(tint * exiting + glint, insideLight + studio(p, reflection, 0.03) * 0.10, f);
}

vec3 waterNormal(vec3 p, float motion) {
    // Average across more than one cell to soften the reflected grid without
    // changing the height field or the large waves driven by physics.
    vec2 span = 1.35 * cell;
    float l = readField(p.xy - vec2(span.x, 0.0)).x;
    float r = readField(p.xy + vec2(span.x, 0.0)).x;
    float a = readField(p.xy - vec2(0.0, span.y)).x;
    float b = readField(p.xy + vec2(0.0, span.y)).x;
    vec2 slope = vec2(r - l, b - a) / (2.0 * span);
    slope += sign(p.xy) * 0.26 * exp(-max(tank - abs(p.xy), vec2(0.0)) * 57.0);
    // Keep the bottom's capillary lighting, but never emboss a still reflection.
    if (motion > 0.025) {
        vec2 fine;
        vec3 ignored;
        capillary(p.xy, motion, fine, ignored);
        slope += fine * (0.58 * smoothstep(0.025, 0.24, motion));
    }
    return normalize(vec3(-slope, 1.0));
}

#ifndef LIGHT_PASS
uniform sampler2D duckMesh, duckAlbedo, duckNormal, duckRoughness;
uniform int duckNodes;

vec4 duckData(int index) {
    return texelFetch(duckMesh, ivec2(index & 255, index >> 8), 0);
}

mat3 duckBasis() {
    vec3 up = normalize(vec3(-duckState[1].xy, 1.0));
    vec3 right = normalize(cross(vec3(-0.29, 0.96, 0.0), up));
    return mat3(right, cross(up, right), up);
}

int duckHit(vec3 p, vec3 d, float limit, out float travel) {
    travel = limit;
    if (duckState[0].x < 0.5) return -1;
    vec3 rel = p - duckState[0].yzw;
    float centerAt = clamp(-dot(rel, d), 0.0, limit);
    vec3 closest = rel + centerAt * d;
    if (dot(closest, closest) > 0.37 * 0.37) return -1;
    mat3 local = transpose(duckBasis());
    vec3 origin = local * rel, ray = local * d;
    vec3 invRay = mix(vec3(-1.0), vec3(1.0), greaterThanEqual(ray, vec3(0.0))) / max(abs(ray), vec3(1e-8));
    int triangle = -1;
    // Preorder tree: a missed box skips its entire subtree, with no per-pixel stack.
    for (int node = 0; node < duckNodes;) {
        vec4 lo = duckData(2 * node), hi = duckData(2 * node + 1);
        vec3 a = (lo.xyz - 1e-5 - origin) * invRay;
        vec3 b = (hi.xyz + 1e-5 - origin) * invRay;
        vec3 nearAt = min(a, b), farAt = max(a, b);
        if (max(0.0, max(nearAt.x, max(nearAt.y, nearAt.z))) > min(travel, min(farAt.x, min(farAt.y, farAt.z)))) {
            node = int(lo.w);
            continue;
        }
        int leaf = int(hi.w);
        for (int i = 0; i < (leaf & 7); ++i) {
            int id = (leaf >> 3) + i;
            int at = duckNodes * 2 + id * 6;
            vec3 p0 = duckData(at).xyz, e1 = duckData(at + 2).xyz - p0, e2 = duckData(at + 4).xyz - p0;
            vec3 crossRay = cross(ray, e2);
            float det = dot(e1, crossRay);
            if (abs(det) < 1e-10) continue;
            vec3 offset = origin - p0;
            float u = dot(offset, crossRay) / det;
            if (u < 0.0 || u > 1.0) continue;
            vec3 q = cross(offset, e1);
            float v = dot(ray, q) / det;
            if (v < 0.0 || u + v > 1.0) continue;
            float hit = dot(e2, q) / det;
            if (hit > 0.0001 && hit < travel) { travel = hit; triangle = id; }
        }
        ++node;
    }
    return triangle;
}

vec3 duckColor(int triangle, vec3 p, vec3 d, bool wet) {
    mat3 basis = duckBasis();
    vec3 local = transpose(basis) * (p - duckState[0].yzw);
    int at = duckNodes * 2 + triangle * 6;
    vec4 a = duckData(at), b = duckData(at + 2), c = duckData(at + 4);
    vec4 na = duckData(at + 1), nb = duckData(at + 3), nc = duckData(at + 5);
    vec3 e1 = b.xyz - a.xyz, e2 = c.xyz - a.xyz, offset = local - a.xyz;
    vec3 face = cross(e1, e2);
    vec2 weights = clamp(vec2(dot(cross(offset, e2), face), dot(cross(e1, offset), face)) / max(dot(face, face), 1e-24), 0.0, 1.0);
    vec2 ua = vec2(a.w, na.w), du = vec2(b.w, nb.w) - ua, dv = vec2(c.w, nc.w) - ua;
    vec2 uv = ua + weights.x * du + weights.y * dv;
    vec3 n = normalize(na.xyz * (1.0 - weights.x - weights.y) + nb.xyz * weights.x + nc.xyz * weights.y);
    float lod = clamp(log2(2.0 * length(eye - p)), 0.0, 4.0);
    float orient = du.x * dv.y - du.y * dv.x;
    if (abs(orient) > 1e-8) {
        vec3 t = (e1 * dv.y - e2 * du.y) * sign(orient);
        vec3 bitangent = (e2 * du.x - e1 * dv.x) * sign(orient);
        t -= n * dot(n, t);
        if (dot(t, t) > 1e-15) {
            t = normalize(t);
            vec3 bt = cross(n, t);
            vec3 bump = textureLod(duckNormal, uv, lod).xyz * 2.0 - 1.0;
            n = normalize(t * bump.x + bt * (dot(bt, bitangent) < 0.0 ? -bump.y : bump.y) + n * max(0.05, bump.z));
        }
    }
    n = basis * n;
    vec3 srgb = textureLod(duckAlbedo, uv, lod).rgb;
    vec3 color = mix(srgb / 12.92, pow((srgb + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), srgb));
    float roughness = textureLod(duckRoughness, uv, lod).g;
    vec3 key = normalize(keyPosition - p);
    float diffuse = max(dot(n, key), 0.0);
    float fill = max(dot(n, normalize(vec3(0.45, 0.30, 0.85))), 0.0);
    vec3 light = wet ? lightAt(p) : keyRadiance * 0.27;
    float waterline = 1.0 - smoothstep(0.004, 0.029, p.z - readField(p.xy).x);
    float moisture = wet ? 1.0 : waterline;
    float fresnel = dielectric(max(dot(n, -d), 0.0), wet ? waterIor : 1.0, 1.46);
    vec3 reflected = studio(p, reflect(d, n), mix(0.016, 0.19, roughness * roughness) * mix(1.0, 0.56, moisture));
    return color * (1.0 - 0.13 * moisture) * (vec3(0.21, 0.23, 0.25) + .22 * fill + diffuse * light * 0.78)
           + reflected * fresnel;
}

mat3 stoneTurn(float angle) {
    float c = cos(angle), s = sin(angle);
    return mat3(c, -s, 0.0, s, c, 0.0, 0.0, 0.0, 1.0);
}

float stoneShape(vec3 p, float kind) {
    float chip = sin(5.8*p.x + 1.8*p.y) * sin(4.9*p.y - 2.8*p.z) * cos(4.1*p.z + 1.5*p.x);
    if (kind < 0.5) return length(p) - 0.973 + 0.032 * chip;
    if (kind < 1.5) return max(length(p) - 1.01, dot(abs(p), vec3(0.60, 0.61, 0.58)) - 0.917) + 0.059 * chip;
    vec3 q = abs(p);
    return max(length(q.xy) * 0.91 + 0.20*q.z, 0.94*q.z + 0.11*max(q.x,q.y)) - 0.96 + 0.044 * chip;
}

int stoneHit(vec3 p, vec3 d, float limit, out float travel) {
    int id = -1;
    travel = limit;
    for (int i = 0; i < 4; ++i) {
        if (i >= stoneCount) break;
        vec4 rock = stoneState[i * 2], geometry = stoneState[i * 2 + 1];
        vec3 rel = p - rock.xyz;
        // Cheap world-space bound before the local ellipsoid and carved silhouette.
        float b = dot(rel, d), r = geometry.x * 1.37;
        float disc = b*b - dot(rel,rel) + r*r;
        if (disc < 0.0 || -b - sqrt(max(0.0, disc)) > travel || -b + sqrt(max(0.0, disc)) < 0.0) continue;
        mat3 turn = stoneTurn(geometry.w);
        vec3 o = (turn * rel) / geometry.xyz, local = (turn * d) / geometry.xyz;
        float speed = length(local);
        vec3 ray = local / speed;
        float along = dot(o, ray);
        float band = along * along - dot(o,o) + 1.85;
        if (band < 0.0) continue;
        float reach = sqrt(band), t = max(0.0, -along - reach);
        float end = min(travel * speed, -along + reach);
        for (int j = 0; j < 19; ++j) {
            if (t >= end) break;
            float gap = stoneShape(o + ray*t, rock.w);
            if (gap < 0.007) { id = i; travel = t / speed; break; }
            t += 0.68 * gap;
        }
    }
    return id;
}

float stoneHash(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
}

float stoneGrain(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f*f*(3.0 - 2.0*f);
    vec2 x = vec2(mix(stoneHash(i), stoneHash(i + vec3(1,0,0)), f.x),
                  mix(stoneHash(i + vec3(0,1,0)), stoneHash(i + vec3(1,1,0)), f.x));
    vec2 y = vec2(mix(stoneHash(i + vec3(0,0,1)), stoneHash(i + vec3(1,0,1)), f.x),
                  mix(stoneHash(i + vec3(0,1,1)), stoneHash(i + vec3(1,1,1)), f.x));
    return mix(mix(x.x, x.y, f.y), mix(y.x, y.y, f.y), f.z);
}

vec3 stoneColor(int id, vec3 p, vec3 d, bool wet) {
    vec4 rock = stoneState[id * 2], geometry = stoneState[id * 2 + 1];
    mat3 turn = stoneTurn(geometry.w);
    vec3 q = (turn * (p - rock.xyz)) / geometry.xyz;
    vec2 e = vec2(0.012, 0.0);
    vec3 gradient = vec3(stoneShape(q+e.xyy,rock.w)-stoneShape(q-e.xyy,rock.w),
                         stoneShape(q+e.yxy,rock.w)-stoneShape(q-e.yxy,rock.w),
                         stoneShape(q+e.yyx,rock.w)-stoneShape(q-e.yyx,rock.w));
    vec3 n = normalize(transpose(turn) * (gradient / geometry.xyz));
    float broad = stoneGrain(q * 4.0 + float(id) * 4.1);
    float grain = stoneGrain(q * 29.0 + float(id) * 4.1);
    float seam = exp(-17.0 * abs(sin(q.z*14.0 + q.x*1.9 + broad*2.0)));
    vec3 albedo;
    if (rock.w < 0.5) {
        float vein = exp(-25.0 * abs(q.z + 0.27*q.x + 0.14*broad));
        albedo = mix(vec3(0.11,0.102,0.079), vec3(0.31,0.278,0.21), broad) * (0.84 + grain*0.30)
                 + vein * vec3(0.088,0.084,0.066);
    } else if (rock.w < 1.5) {
        float minerals = smoothstep(0.42,0.69,stoneGrain(q * 15.0));
        albedo = mix(vec3(0.105,0.083,0.078), vec3(0.38,0.29,0.25), minerals)
                 * (0.70 + 0.5*grain) + smoothstep(0.73,0.92,grain)*0.19;
    } else {
        albedo = mix(vec3(0.060,0.073,0.086), vec3(0.18,0.211,0.236), broad)
                 * (0.77 + 0.37*grain) + seam * vec3(0.038,0.054,0.061);
    }
    vec3 lightDir = normalize(keyPosition - p);
    float diffuse = max(dot(n, lightDir), 0.0);
    float facing = max(dot(n, -d), 0.0);
    vec3 halfVector = lightDir - d;
    float nh = max(dot(n, halfVector * inversesqrt(max(dot(halfVector, halfVector), 0.0001))), 0.0);
    float glint = pow(nh, wet ? 54.0 : 22.0) * diffuse * (wet ? 0.21 : 0.09);
    vec3 light = wet ? lightAt(p) : keyRadiance * 0.25;
    vec3 reflected = studio(p, reflect(d,n), wet ? 0.065 : 0.14);
    return albedo * (wet ? 0.68 : 1.0) * (vec3(0.16,0.19,0.22) + diffuse * light * 0.79)
           + glint * light + reflected * (wet ? 0.028 : 0.013) * (1.2 - 0.68*facing);
}

int objectHit(vec3 p, vec3 d, float limit, out float travel) {
    int stone = stoneHit(p, d, limit, travel);
    float duckDistance;
    int duck = duckHit(p, d, travel, duckDistance);
    if (duck < 0) return stone;
    travel = duckDistance;
    return 4 + duck;
}

vec3 objectColor(int id, vec3 p, vec3 d, bool wet) {
    if (id >= 4) return duckColor(id - 4, p, d, wet);
    return stoneColor(id, p, d, wet);
}

// Locate a dry-to-wet crossing, or the inverse when the ray starts underwater.
float crossing(vec3 p, vec3 d, float end, bool wetAtStart) {
    float lo = 0.0;
    float lowGap = p.z - readField(p.xy).x;
    for (int i = 1; i <= 6; ++i) {
        float hi = end * (float(i) / 6.0);
        vec3 q = p + d * hi;
        float highGap = q.z - readField(q.xy).x;
        if ((highGap < 0.0) != wetAtStart) {
            for (int j = 0; j < 6; ++j) {
                float mid = 0.5 * (lo + hi);
                q = p + d * mid;
                float gap = q.z - readField(q.xy).x;
                if ((gap < 0.0) == wetAtStart) {
                    lo = mid;
                    lowGap = gap;
                } else {
                    hi = mid;
                    highGap = gap;
                }
            }
            // Interpolate across the signed height error instead of stepping
            // between interval midpoints. This is exact for a flat surface.
            float denom = lowGap - highGap;
            float blend = abs(denom) > 0.0000001 ? clamp(lowGap / denom, 0.0, 1.0) : 0.5;
            return mix(lo, hi, blend);
        }
        lo = hi;
        lowGap = highGap;
    }
    return -1.0;
}

float narrowLine(float distance, float width, float footprint) {
    float filtered = max(width, footprint * 0.65);
    float x = distance / filtered;
    return exp(-x * x) * (width / filtered);
}

// Bonded panels: a fine clear seam inside the edge, not a dark painted frame.
vec3 bondedSeam(vec3 p, vec3 n, float footprint) {
    vec2 inset = abs(abs(p.xy) - tank);
    float join = abs(n.x) * narrowLine(inset.y, 0.004, footprint)
               + abs(n.y) * narrowLine(inset.x, 0.004, footprint);
    float base = narrowLine(abs(p.z), 0.0035, footprint) * (1.0 - abs(n.z));
    float variation = 0.85 + 0.15 * sin(p.z * 17.0 + p.x * 3.7 + p.y * 4.3);
    return vec3(0.024, 0.041, 0.047) * (join * variation + base * 0.46);
}

vec3 throughAir(vec3 p, vec3 d, float distance) {
    vec3 q = p + d * distance;
    vec3 n = boxNormal(q, innerLow, innerHigh);
    if (n.z > 0.5) return roomLight(q, d);
    return exitPanel(q, d, n, 1.0, vec3(0.0)) + bondedSeam(q, n, 0.006);
}

float scatterPhase(float cosine) {
    // Henyey–Greenstein, normalized over the sphere. Clear water still has a
    // faint forward lobe from suspended particles, not an opaque blue fog.
    const float g = 0.48;
    float denominator = max(1.0 + g * g - 2.0 * g * cosine, 0.001);
    return 0.07957747 * (1.0 - g * g) / (denominator * sqrt(denominator));
}

vec3 segmentScatter(vec3 p, vec3 d, float distance) {
    if (distance < 0.0002) return vec3(0.0);
    const int samples = 5;
    float stepLength = distance / float(samples);
    vec3 stepT = exp(-waterLoss * stepLength);
    vec3 integral = waterScattering * (vec3(1.0) - stepT) / waterLoss;
    vec3 remaining = vec3(1.0), sum = vec3(0.0);
    for (int i = 0; i < samples; ++i) {
        vec3 q = p + d * ((float(i) + 0.5) * stepLength);
        vec3 towardKey = normalize(keyPosition - q);
        vec3 incoming = refract(-towardKey, vec3(0.0, 0.0, 1.0), 1.0 / waterIor);
        float phase = scatterPhase(clamp(dot(incoming, -d), -1.0, 1.0));
        vec3 source = lightAt(q) * phase + vec3(0.020, 0.034, 0.047);
        sum += remaining * integral * source;
        remaining *= stepT;
    }
    return sum;
}

vec3 throughWater(vec3 p, vec3 d, bool allowSurfaceExit) {
    float distance = max(0.0, spanBox(p, d, innerLow, innerHigh).y);
    vec3 q = p + d * distance;
    vec3 n = boxNormal(q, innerLow, innerHigh);
    vec3 behind = vec3(0.0);
    bool freeExit = false;
    // View from below the free surface: it can internally reflect toward the bottom.
    if (distance > 0.005 && (q.z > readField(q.xy).x + 0.002 || (allowSurfaceExit && d.z > 0.03))) {
        float at = crossing(p, d, distance, true);
        if (at >= 0.0) {
            vec3 hit = p + d * at;
            vec3 surf = -waterNormal(hit, readField(hit.xy).y);
            if (dot(-d, surf) <= 0.0) surf = vec3(0.0, 0.0, -1.0);
            vec3 escaped = refract(d, surf, waterIor);
            vec3 reflected = reflect(d, surf);
            float bounce = max(0.0, spanBox(hit, reflected, innerLow, innerHigh).y);
            vec3 reflectedHit = hit + reflected * bounce;
            vec3 refl = reflectedHit.z < 0.002 ? floorColor(clamp(reflectedHit.xy, -tank, tank))
                                              : roomLight(reflectedHit, reflected);
            refl = refl * exp(-waterLoss * bounce) + segmentScatter(hit, reflected, bounce);
            float f = dielectric(dot(-d, surf), waterIor, 1.0);
            behind = mix(studio(hit, escaped, 0.021), refl, f);
            distance = at;
            freeExit = true;
        }
    }
    float toStone;
    int stone = objectHit(p, d, distance, toStone);
    if (stone >= 0) {
        distance = toStone;
        behind = objectColor(stone, p + d * distance, d, true);
    } else if (!freeExit) {
        behind = n.z > 0.5 ? roomLight(q, d) : exitPanel(q, d, n, waterIor, vec3(0.003, 0.011, 0.014));
        if (n.z < -0.5) {
            // The light pattern lands on the support under the clear base.
            behind += floorColor(q.xy);
        }
    }
    vec3 transmission = exp(-waterLoss * distance);
    return behind * transmission + segmentScatter(p, d, distance);
}

vec3 aquarium(vec3 d, vec3 p, float footprint) {
    bool openTop = p.z >= rimZ - eps && all(lessThan(abs(p.xy), tank));
    vec3 inside = p;
    vec3 inDir = d;
    vec3 tint = vec3(1.0);
    vec3 acrylicLight = vec3(0.0);
    float airShare = 1.0;
    if (!openTop) {
        vec3 n = polishedNormal(p);
        float f = dielectric(dot(-d, n), 1.0, pmma);
        airShare = 1.0 - f;
        acrylicLight = f * acrylicReflection(p, d, n, footprint) + bondedSeam(p, n, footprint);
        inDir = refract(d, n, 1.0 / pmma);
        inside = p - n * eps;
        vec3 glint;
        int result = traceAcrylic(inside, inDir, tint, glint);
        acrylicLight += glint * airShare;
        if (result == 0) return acrylicLight + airShare * tint * roomLight(inside, inDir);
        if (result < 0) return acrylicLight + airShare * tint * studio(inside, inDir, 0.032) * 0.10;
    }
    vec2 localField = readField(inside.xy);
    bool wet = inside.z < localField.x;
    vec3 waterline = vec3(0.0);
    if (!openTop) {
        float delta = inside.z - localField.x;
        float line = narrowLine(delta, 0.005, footprint);
        float glancing = 1.0 - abs(dot(inDir, boxNormal(inside, innerLow, innerHigh)));
        waterline = line * (0.28 + glancing) * vec3(0.022, 0.051, 0.061);
    }
    inside = clamp(inside + inDir * eps, innerLow + eps, innerHigh - eps);
    vec3 color;
    if (wet) {
        color = throughWater(inside, inDir, true);
    } else {
        float distance = max(0.0, spanBox(inside, inDir, innerLow, innerHigh).y);
        float at = crossing(inside, inDir, distance, false);
        float toStone;
        int stone = objectHit(inside, inDir, at < 0.0 ? distance : at, toStone);
        if (stone >= 0) {
            color = objectColor(stone, inside + inDir * toStone, inDir, false);
        } else if (at < 0.0) {
            color = throughAir(inside, inDir, distance);
        } else {
            vec3 hit = inside + inDir * at;
            vec2 f = readField(hit.xy);
            vec3 surf = waterNormal(hit, f.y);
            if (dot(-inDir, surf) < 0.0) surf = vec3(0.0, 0.0, 1.0);
            vec3 bent = refract(inDir, surf, 1.0 / waterIor);
            vec3 transmitted = throughWater(hit, bent, false);
            float cosine = max(0.0, dot(-inDir, surf));
            float roughness = 0.023 + f.y * 0.020 + min(0.060, footprint * 1.25 / (0.18 + cosine));
            vec3 reflectionRay = reflect(inDir, surf);
            float mirrorDistance;
            int mirrorDuck = duckHit(hit + reflectionRay * eps, reflectionRay, 2.0, mirrorDistance);
            vec3 reflected = mirrorDuck >= 0 ? duckColor(mirrorDuck, hit + reflectionRay * (mirrorDistance + eps), reflectionRay, false)
                                            : studio(hit, reflectionRay, roughness);
            color = mix(transmitted, reflected, dielectric(cosine, 1.0, waterIor));
        }
    }
    return acrylicLight + airShare * tint * (color + waterline);
}

vec3 displayColor(vec3 linear) {
    // A luminance-based shoulder retains the color of the key and fill in highlights.
    float luminance = dot(linear, vec3(0.2126, 0.7152, 0.0722));
    vec3 mapped = clamp(linear / (1.0 + luminance), 0.0, 1.0);
    return mix(12.92 * mapped, 1.055 * pow(mapped, vec3(1.0 / 2.4)) - 0.055,
               step(vec3(0.0031308), mapped));
}

void main() {
    vec2 frame = (2.0 * gl_FragCoord.xy - viewport) * (cameraSpread / min(viewport.x, viewport.y));
    vec3 d = normalize(cameraForward + cameraRight * frame.x + cameraUp * frame.y);
    vec2 range = spanBox(eye, d, outerLow, outerHigh);
    float entry = -1.0;
    if (range.y > max(range.x, 0.0)) entry = polishedEntry(eye, d, range);
    vec3 color;
    float toStone;
    int stone = objectHit(eye, d, entry >= 0.0 ? entry : 25.0, toStone);
    if (stone >= 0 && (eye + d * toStone).z >= rimZ) {
        color = objectColor(stone, eye + d * toStone, d, false);
    } else if (entry >= 0.0) {
        float footprint = 2.0 * cameraSpread * entry / min(viewport.x, viewport.y);
        color = aquarium(d, eye + d * entry, footprint);
    } else {
        color = roomLight(eye, d);
    }
    float stage = 1.0 - smoothstep(0.13, 1.12, length((2.0 * gl_FragCoord.xy - viewport) / viewport));
    // Lift the whole stage before tone mapping while keeping a soft edge falloff.
    color *= 1.08 * (0.83 + 0.17 * stage);
    pixel = vec4(displayColor(color), 1.0);
}
#endif
