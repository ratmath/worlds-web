// PowersOfTen.metal in GLSL, written by make-shaders.py from the app's
// Metal shaders. Do not edit: change the Metal files and run the script again.

export const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;

#define M_PI_F 3.14159265358979
#define fmod mod
#define atan2 atan

float saturate(float x) { return clamp(x, 0.0, 1.0); }
vec2 saturate(vec2 x) { return clamp(x, 0.0, 1.0); }
vec3 saturate(vec3 x) { return clamp(x, 0.0, 1.0); }
bool isfinite(float x) { return !(isnan(x) || isinf(x)); }

uniform vec4 markers[192];


// Every field is a vec4 so Swift and Metal have identical layouts.
struct WorldUniforms {
    vec4 resolutionAndCone; // xy: drawable size, z: pixel-cone factor, w: vertical shift
    vec4 camera;            // yaw, pitch, distance from focus, quality (0, 1, 2)
    vec4 focus;             // xyz: point the camera orbits, w: time in seconds
    vec4 budget;            // max ray steps, shadow steps, palette, marker count
    vec4 v[8];              // the world's own thirty-two numbers
};

// One instance is supplied for each eye.

struct WorldValues {
    vec4 v[8];
};

// What a distance field reports at one point: a lower bound on the distance
// to the surface, and four numbers of the world's choosing for colouring.
struct WorldSample {
    float distance;
    vec4 trap;
};


vec3 wRotateX(vec3 p, float angle) {
    float s = sin(angle);
    float c = cos(angle);
    return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z);
}

vec3 wRotateY(vec3 p, float angle) {
    float s = sin(angle);
    float c = cos(angle);
    return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
}

vec3 wBackground(vec3 direction) {
    float upper = saturate(direction.y * 0.5 + 0.5);
    float horizon = pow(saturate(1.0 - abs(direction.y)), 6.0);
    vec3 base = mix(vec3(0.004, 0.005, 0.012),
                      vec3(0.012, 0.018, 0.045), upper);
    return base + horizon * vec3(0.020, 0.014, 0.040);
}

vec3 wShade(
    vec3 albedo,
    vec3 normal,
    vec3 viewDirection,   // from the camera toward the surface
    vec3 lightDirection,
    float shadow,
    float occlusion
) {
    float diffuse = saturate(dot(normal, lightDirection));
    vec3 halfVector = normalize(lightDirection - viewDirection);
    float specular = pow(saturate(dot(normal, halfVector)), 42.0);
    float rim = pow(saturate(1.0 + dot(normal, viewDirection)), 3.0);
    float sky = 0.5 + 0.5 * normal.y;

    // A cool fill light from the far side of the key, so that faces turned
    // away from the key are still told apart.
    vec3 fillDirection = normalize(vec3(-lightDirection.x, 0.25, -lightDirection.z));
    float fill = saturate(dot(normal, fillDirection));

    vec3 color = albedo * vec3(1.0, 0.94, 0.86) * (1.55 * diffuse * shadow);
    color += albedo * vec3(0.30, 0.36, 0.48) * fill * (0.4 + 0.6 * occlusion);
    color += albedo * mix(vec3(0.05, 0.045, 0.06), vec3(0.16, 0.20, 0.30), sky) * occlusion;
    color += vec3(1.0, 0.95, 0.85) * specular * shadow * 0.22;
    color += vec3(0.16, 0.26, 0.52) * rim * occlusion * 0.35;
    return color;
}

// Filmic curve (Narkowicz ACES fit). The render targets are sRGB or linear
// float, so no extra gamma is applied here.
vec3 wToneMap(vec3 x) {
    x *= 0.9;
    return saturate((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14));
}

// A smooth rainbow-like ramp (after Inigo Quilez).
vec3 wCosinePalette(float t, vec3 a, vec3 b, vec3 c, vec3 d) {
    return a + b * cos(6.2831853 * (c * t + d));
}

// A wheel of six enamel colours (ink blue, teal, sea green, gold, coral and
// plum) for pictures that colour things by a count. Linear light.
vec3 wEnamel(float turn) {
    float h = (turn - floor(turn)) * 6.0;
    vec3 ink = vec3(0.045, 0.13, 0.40);
    vec3 teal = vec3(0.03, 0.34, 0.40);
    vec3 sea = vec3(0.14, 0.50, 0.33);
    vec3 gold = vec3(0.88, 0.55, 0.13);
    vec3 coral = vec3(0.82, 0.22, 0.12);
    vec3 plum = vec3(0.38, 0.09, 0.34);
    vec3 from = h < 1.0 ? ink : (h < 2.0 ? teal : (h < 3.0 ? sea : (h < 4.0 ? gold : (h < 5.0 ? coral : plum))));
    vec3 to = h < 1.0 ? teal : (h < 2.0 ? sea : (h < 3.0 ? gold : (h < 4.0 ? coral : (h < 5.0 ? plum : ink))));
    return mix(from, to, smoothstep(0.0, 1.0, h - floor(h)));
}

vec2 wBoundingSphere(vec3 origin, vec3 direction, float radius) {
    float projected = dot(origin, direction);
    float discriminant = projected * projected - (dot(origin, origin) - radius * radius);
    if (discriminant < 0.0 || !isfinite(discriminant)) {
        return vec2(-1.0);
    }
    float root = sqrt(discriminant);
    return vec2(-projected - root, -projected + root);
}

float wSphereHit(vec3 ro, vec3 rd, vec3 center, float radius) {
    vec3 oc = ro - center;
    float b = dot(oc, rd);
    float c = dot(oc, oc) - radius * radius;
    float h = b * b - c;
    return h > 0.0 ? -b - sqrt(h) : -1.0;
}

// Ray against a capsule from pa to pb (after Inigo Quilez).
float wCapsuleHit(vec3 ro, vec3 rd, vec3 pa, vec3 pb, float radius) {
    vec3 ba = pb - pa;
    vec3 oa = ro - pa;
    float baba = dot(ba, ba);
    if (baba < 1e-12) { return -1.0; }
    float bard = dot(ba, rd);
    float baoa = dot(ba, oa);
    float rdoa = dot(rd, oa);
    float oaoa = dot(oa, oa);
    float a = baba - bard * bard;
    float b = baba * rdoa - baoa * bard;
    float c = baba * oaoa - baoa * baoa - radius * radius * baba;
    float h = b * b - a * c;
    if (h >= 0.0 && abs(a) > 1e-12) {
        float t = (-b - sqrt(h)) / a;
        float y = baoa + t * bard;
        if (y > 0.0 && y < baba) { return t; }
        vec3 oc = (y <= 0.0) ? oa : ro - pb;
        b = dot(rd, oc);
        c = dot(oc, oc) - radius * radius;
        h = b * b - c;
        if (h > 0.0) { return -b - sqrt(h); }
    }
    return -1.0;
}

// The explorer's points, drawn as small spheres joined by rods. markers
// holds pairs of (position, radius) and (colour, connect-to-next flag).
// Markers behind the surface show through it faintly.
vec3 wDrawMarkers(
    vec3 color,
    vec3 rayOrigin,
    vec3 rayDirection,
    vec3 lightDirection,
    float surfaceTravel,
    int markerCount
) {
    if (markerCount == 0) { return color; }
    float best = 1e20;
    vec3 markerColor = vec3(1.0);
    vec3 markerNormal = -rayDirection;
    for (int i = 0; i < markerCount; ++i) {
        vec4 placement = markers[2 * i];
        vec4 tint = markers[2 * i + 1];
        float t = wSphereHit(rayOrigin, rayDirection, placement.xyz, placement.w);
        if (t > 0.0 && t < best) {
            best = t;
            markerColor = tint.rgb;
            markerNormal = normalize(rayOrigin + rayDirection * t - placement.xyz);
        }
        if (tint.w > 0.5 && i + 1 < markerCount) {
            vec4 next = markers[2 * (i + 1)];
            float rod = min(placement.w, next.w) * 0.28;
            float t2 = wCapsuleHit(rayOrigin, rayDirection, placement.xyz, next.xyz, rod);
            if (t2 > 0.0 && t2 < best) {
                best = t2;
                markerColor = 0.5 * (tint.rgb + markers[2 * (i + 1) + 1].rgb);
                markerNormal = -rayDirection;
            }
        }
    }
    if (best < 1e19) {
        vec3 lit = markerColor
            * (0.55 + 0.75 * saturate(dot(markerNormal, lightDirection)));
        return best > surfaceTravel ? mix(color, lit, 0.42) : lit;
    }
    return color;
}

// View coordinates of a pixel: the shorter side of the view spans -1...1,
// y points up, and the vertical shift has been applied.
vec2 wViewCoordinates(vec4 position, vec4 resolutionAndCone, inout vec2 screen) {
    vec2 resolution = resolutionAndCone.xy;
    vec2 uv = (position.xy / resolution) * 2.0 - 1.0;
    uv.y = -uv.y;
    screen = uv;
    float aspect = resolution.x / resolution.y;
    uv.x *= aspect;
    uv /= min(aspect, 1.0);
    uv.y -= resolutionAndCone.w;
    return uv;
}


// One long zoom, from the whole of the universe that can be seen down to the
// quarks in a proton. No picture can hold both ends, so the way is cut into
// scenes, each good for a few powers of ten, and one fades into the next.
// Every scene is drawn from noise and simple shapes as it is needed, so none
// is ever a photograph enlarged too far.
//
// The world says which two scenes are showing and how much of each. Every
// scene measures in a unit of its own: x is the place in the picture in that
// unit, and w is half the width of the view.
//
// v[0]: scene, w for it, second scene, w for it
// v[1]: share of the second scene, body (0 Earth, 1 Mars, 2 Moon, 3 Earth cut open), subject, size of the marked square (0 none)
// v[2]: offset of the view (x, y), turn for solid scenes, base two log of the width for the body
// v[3]: the same for the second scene: turn, log; then unused

struct PtSurface {
    vec3 paint;
    float height;   // in the units of the scene
    float gloss;
    float glow;     // 1 for light of its own, with no relief
};

// MARK: - Noise

float ptHash(vec2 p) {
    vec3 q = fract(vec3(p.x, p.y, p.x) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}

vec2 ptHash2(vec2 p) {
    vec3 q = fract(vec3(p.x, p.y, p.x) * vec3(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.xx + q.yz) * q.zy);
}

float ptNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = p - i;
    f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(mix(ptHash(i), ptHash(i + vec2(1.0, 0.0)), f.x),
               mix(ptHash(i + vec2(0.0, 1.0)), ptHash(i + vec2(1.0, 1.0)), f.x), f.y);
}

vec2 ptTurn(vec2 p, float a) {
    float c = cos(a);
    float s = sin(a);
    return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}

// Ordinary noise of a few octaves, −1 to 1, leaving out what is finer than px.
float ptFbm(vec2 p, int octaves, float px) {
    float total = 0.0;
    float size = 0.5;
    float wave = 1.0;
    for (int i = 0; i < 8; ++i) {
        if (i >= octaves) { break; }
        float seen = smoothstep(1.5, 4.0, wave / px);
        if (seen <= 0.0) { break; }
        total += size * seen * (2.0 * ptNoise(p / wave + float(i) * 17.3) - 1.0);
        p = ptTurn(p, 0.6);
        size *= 0.5;
        wave *= 0.5;
    }
    return total;
}

// The two nearest of a scatter of points, one to a cell, with one of them at
// the centre of the picture. Gives the distance to the nearest, the distance
// to the border with the next, and which cell it is.
vec4 ptCells(vec2 p, float jitter) {
    vec2 base = floor(p + 0.5);
    float first = 1e9;
    vec2 nearest = vec2(0.0);
    vec2 cell = vec2(0.0);
    for (int j = -1; j <= 1; ++j) {
        for (int i = -1; i <= 1; ++i) {
            vec2 c = base + vec2(float(i), float(j));
            vec2 away = c + (dot(c, c) < 0.5 ? vec2(0.0) : jitter * (ptHash2(c + 71.7) - 0.5)) - p;
            float d = dot(away, away);
            if (d < first) { first = d; nearest = away; cell = c; }
        }
    }
    float border = 1e9;
    for (int j = -2; j <= 2; ++j) {
        for (int i = -2; i <= 2; ++i) {
            vec2 c = base + vec2(float(i), float(j));
            vec2 away = c + (dot(c, c) < 0.5 ? vec2(0.0) : jitter * (ptHash2(c + 71.7) - 0.5)) - p;
            vec2 apart = away - nearest;
            float l = dot(apart, apart);
            if (l > 1e-5) { border = min(border, dot(0.5 * (nearest + away), apart / sqrt(l))); }
        }
    }
    return vec4(sqrt(first), border, cell);
}

float ptSegment(vec2 p, vec2 a, vec2 b) {
    vec2 d = b - a;
    float t = clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0);
    return length(p - a - d * t);
}

float ptSmoothMin(float a, float b, float k) {
    float h = max(k - abs(a - b), 0.0) / k;
    return min(a, b) - 0.25 * h * h * k;
}

// MARK: - Sky

// Stars that keep their size on the screen while the space between them
// grows: layers of points at every scale, each fading in and out in turn.
vec3 ptStars(vec2 uv, float zoom, float px, float crowd) {
    vec3 total = vec3(0.0);
    float phase = fract(zoom);
    float whole = floor(zoom);
    for (int k = 0; k < 5; ++k) {
        float level = float(k) - phase;             // 0 widest apart … 4 closest
        float spread = exp2(2.2 - level);
        float fade = smoothstep(-1.0, 0.2, level) * smoothstep(4.0, 2.5, level);
        vec2 p = uv * 4.0 / spread;
        vec2 c = floor(p);
        float seed = whole + float(k);
        for (int j = 0; j < 4; ++j) {
            vec2 at = c + vec2(float(j % 2), float(j / 2)) - 0.5;
            at = floor(at + 0.5);
            vec2 h = ptHash2(at + seed * 13.7);
            vec2 away = (at + h - p) * spread / 4.0;
            float bright = ptHash(at + seed * 7.3 + 5.0);
            if (bright > crowd) { continue; }
            bright = pow(bright / crowd, 5.0);
            float d = length(away) / px;
            float warm = ptHash(at + seed * 3.1 + 9.0);
            vec3 tint = mix(vec3(0.62, 0.75, 1.0), vec3(1.0, 0.78, 0.55), smoothstep(0.3, 1.0, warm));
            total += tint * fade * (0.10 + 1.6 * bright) * (exp(-d * d * 0.55) + 0.05 * bright * exp(-0.22 * d));
        }
    }
    return total;
}

// A galaxy seen at a slant: p in units of its radius.
vec3 ptGalaxy(vec2 p, float seed, float detail) {
    float r = length(p);
    float a = atan2(p.y, p.x);
    float arms = cos(2.0 * (a - 3.6 * log(max(r, 0.02)) + seed));
    float disc = exp(-3.6 * r) * smoothstep(1.25, 0.7, r);
    float core = exp(-16.0 * r);
    vec3 light = vec3(1.0, 0.86, 0.62) * (2.2 * core + 0.5 * exp(-7.0 * r));
    float grainy = detail > 0.5 ? 0.6 + 0.9 * ptNoise(p * 14.0 + seed) : 1.0;
    light += mix(vec3(0.95, 0.80, 0.66), vec3(0.48, 0.64, 1.0), smoothstep(0.1, 0.6, r))
        * disc * (0.45 + 1.3 * smoothstep(0.0, 1.0, arms)) * grainy;
    return light;
}

// MARK: - Scenes that are light on darkness

// 0: the universe, in units of 3 × 10²⁴ metres. Threads of galaxies, out to
// the edge of what can be seen, 4.4 × 10²⁶ metres away.
vec3 ptUniverse(vec2 x, float w, float px) {
    float edge = 146.0;
    float r = length(x);
    vec3 color = vec3(0.0);
    if (r < edge) {
        float depth = sqrt(max(1.0 - r * r / (edge * edge), 0.0));
        float total = 0.0;
        float knots = 0.0;
        float weight = 0.0;
        for (int k = 0; k < 4; ++k) {
            float wave = 1.6 * exp2(1.9 * float(k));
            float seen = smoothstep(2.5, 9.0, wave / px) * smoothstep(0.35, 1.3, w / wave);
            if (seen <= 0.0) { continue; }
            vec2 q = ptTurn(x / wave + vec2(3.7, 9.1) * float(k + 1), float(k));
            q += 0.45 * vec2(ptNoise(q * 1.7), ptNoise(q * 1.7 + 40.0));
            vec4 cells = ptCells(q, 0.95);
            float strand = exp(-11.0 * cells.y) + 0.10 * exp(-3.0 * cells.y);
            float clump = pow(ptNoise(q * 5.0 + 3.0), 2.0) * 1.8;
            total += seen * strand * (0.25 + clump);
            knots += seen * exp(-26.0 * cells.y) * pow(ptNoise(q * 9.0), 4.0) * 5.0;
            weight += seen;
        }
        total /= max(weight, 1.0);
        knots /= max(weight, 1.0);
        // Each speck is a galaxy or a crowd of them.
        float mote = pow(ptHash(floor(x / (2.4 * px))), 5.0);
        color = vec3(0.17, 0.20, 0.50) * total * (0.35 + 2.6 * mote) + vec3(1.0, 0.70, 0.42) * knots * (0.35 + 1.6 * mote);
        color += vec3(0.012, 0.010, 0.030);
        color *= 0.6 + 0.9 * depth;
        // Further off is longer ago: near the edge, before there were stars.
        float early = smoothstep(0.86, 1.0, r / edge);
        color = mix(color, vec3(0.05, 0.02, 0.05), 0.85 * early);
    }
    // The oldest light, from when the universe first became clear.
    float shell = exp(-pow((r - edge) / (0.012 * edge + px), 2.0));
    float spots = ptFbm(x / 9.0, 5, px / 9.0);
    color += shell * mix(vec3(1.0, 0.42, 0.14), vec3(0.35, 0.45, 1.0), 0.5 + 0.9 * spots) * 0.9;
    return color;
}

// 1: the Milky Way, in units of its radius (5 × 10²⁰ metres), the Sun at the
// centre of the picture, and the other galaxies round about.
vec3 ptMilkyWay(vec2 x, float w, float px, vec2 uv, float pixel) {
    vec3 color = vec3(0.003, 0.004, 0.010);
    // Other galaxies, thinner on the ground the nearer they are.
    for (int k = 0; k < 3; ++k) {
        float wave = 30.0 * exp2(1.7 * float(k));
        vec2 q = x / wave + vec2(0.31, 0.17) * float(k + 1);
        vec2 c = floor(q);
        for (int j = 0; j < 4; ++j) {
            vec2 at = c + vec2(float(j % 2), float(j / 2)) - floor(vec2(1.0) - fract(q) + 0.5);
            vec2 h = ptHash2(at + float(k) * 19.0 + 3.0);
            vec2 away = (q - at - 0.25 - 0.5 * h) * wave;
            float size = max((0.5 + 1.6 * h.y * h.y) * (1.0 + 1.9 * float(k)), 3.0 * px);
            if (length(away) > 1.3 * size) { continue; }
            float turn = 6.2831853 * ptHash(at + 8.0);
            vec2 flatter = ptTurn(away / size, turn) * vec2(1.0, 1.2 + 2.0 * h.x);
            vec3 light = h.x < 0.35 ? vec3(1.0, 0.80, 0.56) * 1.4 * exp(-7.0 * length(flatter))
                : ptGalaxy(flatter, turn, size > 40.0 * px ? 1.0 : 0.0);
            color += light * 1.1;
        }
    }
    // Andromeda, forty-eight radii off.
    vec2 m31 = ptTurn(x - vec2(-39.0, 28.0), 0.7);
    m31 /= max(1.0, 2.5 * px);
    if (length(m31) < 2.2) { color += ptGalaxy(m31 * vec2(0.62, 2.2), 1.0, 1.0); }

    // Our own, lying a little aslant, with the Sun half way out.
    vec2 p = ptTurn(x + vec2(0.40, -0.26), 0.35) * vec2(1.0, 1.35);
    float r = length(p);
    if (r < 1.4) {
        float a = atan2(p.y, p.x);
        float wind = 3.9 * log(max(r, 0.03));
        float wobble = 0.8 * ptFbm(p * 3.0, 4, px * 3.0);
        float major = 0.5 + 0.5 * cos(2.0 * (a - wind) + wobble);
        float minor = 0.5 + 0.5 * cos(4.0 * (a - wind) + 2.0 + 2.0 * wobble);
        float disc = exp(-2.7 * r) * smoothstep(1.25, 0.75, r);
        float cloud = 0.55 + 0.9 * ptFbm(p * 9.0, 6, px * 9.0);
        float lane = smoothstep(0.0, 0.35, abs(fract((a - wind) / 3.1415927 + 0.10 + 0.10 * wobble) - 0.5) - 0.04 + 0.25 * cloud);
        vec3 arm = mix(vec3(1.0, 0.80, 0.58), vec3(0.50, 0.66, 1.0), smoothstep(0.12, 0.55, r));
        vec3 light = arm * disc * (0.55 + 2.3 * pow(major, 2.5) + 0.8 * pow(minor, 3.0)) * max(cloud + 0.35, 0.05);
        light *= mix(0.30, 1.0, lane);
        vec2 bar = ptTurn(p, -0.55) * vec2(1.0, 2.6);
        light += vec3(1.0, 0.82, 0.56) * (2.4 * exp(-11.0 * length(bar)) + 0.9 * exp(-5.5 * r));
        // Clouds of glowing hydrogen along the arms.
        float pink = smoothstep(0.62, 0.90, ptNoise(p * 26.0 + 4.0)) * pow(major, 3.0) * disc;
        light += vec3(1.0, 0.25, 0.42) * pink * 2.4;
        // From near by it comes apart into stars.
        float grains = smoothstep(0.9, 0.05, w);
        vec2 speck = floor(uv / (1.6 * pixel));
        light *= 1.0 + grains * 1.4 * (pow(ptHash(speck + 3.0), 6.0) * 3.0 - 0.3);
        color += light * mix(1.35, 0.50, smoothstep(0.5, 0.02, w));
    }
    return color;
}

// 2: the space between the stars, in light years.
vec3 ptNearStars(vec2 uv, float w, float px, float pixel) {
    vec3 color = vec3(0.002, 0.003, 0.008);
    float zoom = -log2(w);
    // The band of the Milky Way behind everything.
    vec2 q = ptTurn(uv, 0.5);
    float band = exp(-pow(q.y * 1.5 + 0.25 * ptFbm(q * 1.5, 4, pixel), 2.0) * 2.4);
    float dust = smoothstep(-0.25, 0.45, ptFbm(q * vec2(2.0, 4.0) + 5.0, 6, pixel * 4.0) + 0.35 * abs(q.y));
    color += band * mix(vec3(0.010, 0.008, 0.009), vec3(0.060, 0.058, 0.075), dust)
        * (0.45 + 1.3 * pow(ptHash(floor(uv / (1.5 * pixel))), 3.0));
    color += ptStars(uv, 0.02 * zoom + 7.0, pixel, 0.55) * 0.6;
    // Stars near enough to move, thinning out below a few light years.
    color += ptStars(uv + 0.0, zoom * 1.0 + 40.0, pixel, 0.65) * smoothstep(1.0, 9.0, w) * 0.9;
    // The Sun, no more than a star until its planets come into view.
    float d = length(uv) / pixel;
    float sun = clamp(1.0 - log2(max(w, 1e-4)) * 0.10, 0.4, 2.4);
    color += vec3(1.0, 0.92, 0.74) * sun * (1.6 * exp(-d * d / (5.0 * sun)) + 0.16 * exp(-d / (7.0 * sun)));
    return color;
}

// 3: the solar system, in units of the Earth's distance from the Sun.
vec3 ptPlanets(vec2 x, float w, float px, vec2 uv, float pixel, int body) {
    vec3 color = ptStars(uv, 7.4, pixel, 0.5) * 0.55 + vec3(0.002, 0.003, 0.007);
    float tilt = 2.1;
    // Where the body at the centre of the picture stands on its orbit.
    float home = body == 1 ? 1.524 : 1.0;
    float angle = body == 1 ? 2.2 : 2.7;
    vec2 here = home * vec2(cos(angle), sin(angle));
    vec2 p = vec2(x.x, x.y * tilt) + here;
    float r = length(p);
    for (int i = 0; i < 8; ++i) {
        float a = i == 0 ? 0.387 : (i == 1 ? 0.723 : (i == 2 ? 1.0 : (i == 3 ? 1.524
            : (i == 4 ? 5.20 : (i == 5 ? 9.58 : (i == 6 ? 19.2 : 30.05))))));
        float at = i == 0 ? 0.9 : (i == 1 ? 4.1 : (i == 2 ? 2.7 : (i == 3 ? 2.2
            : (i == 4 ? 5.6 : (i == 5 ? 0.6 : (i == 6 ? 3.6 : 1.7))))));
        vec3 tint = i == 0 ? vec3(0.70, 0.64, 0.58) : (i == 1 ? vec3(0.95, 0.85, 0.62)
            : (i == 2 ? vec3(0.40, 0.65, 1.0) : (i == 3 ? vec3(1.0, 0.45, 0.25)
            : (i == 4 ? vec3(0.95, 0.75, 0.55) : (i == 5 ? vec3(0.95, 0.85, 0.60)
            : (i == 6 ? vec3(0.55, 0.90, 0.95) : vec3(0.30, 0.45, 1.0)))))));
        // The slope makes the line as thin across as along.
        float slope = length(vec2(p.x, p.y * tilt)) / max(r, 1e-6);
        float line = abs(r - a) / (px * slope);
        float ahead = fract((at - atan2(p.y, p.x)) / 6.2831853 + 1.0);
        float seen = smoothstep(1.5, 8.0, a / px * 0.12);
        color += tint * 0.42 * exp(-line * line * 0.8) * mix(1.0, 0.22, ahead) * seen;
        vec2 q = a * vec2(cos(at), sin(at));
        float d = length(vec2(p.x - q.x, (p.y - q.y) / tilt)) / px;
        float size = i > 3 && i < 6 ? 3.2 : 2.2;
        color += tint * (1.4 * exp(-d * d / (size * size)) + 0.10 * exp(-d / 6.0)) * seen;
    }
    // The belt of asteroids.
    float belt = smoothstep(2.0, 2.5, r) * smoothstep(3.5, 3.0, r);
    color += vec3(0.5, 0.42, 0.34) * belt * step(0.86, ptHash(floor(p / (1.6 * px)))) * 0.28 * smoothstep(0.002, 0.03, px);
    vec2 sun = vec2(-here.x, -here.y / tilt);
    float d = length(x - sun);
    float disc = d / max(0.00465, 1.6 * px);
    color += vec3(1.0, 0.90, 0.68) * (2.6 * smoothstep(1.15, 0.85, disc) + 0.55 * exp(-d / (18.0 * px)) + 0.10 * exp(-d / (70.0 * px)));
    return color;
}

// MARK: - Worlds seen from above

// The sum of noise at every scale from the size of the body down to a pixel.
// uv is measured in views, so the coordinates stay small however far in it
// goes; size is the log to base two of the view in units of the largest
// wave. Gives the height of everything, and the part finer than the view.
vec2 ptLand(vec2 uv, float size, float seed, float rough, int fine) {
    float total = 0.0;
    float near = 0.0;
    float strength = 1.0;
    float scale = exp2(size);          // the view in units of this wave
    for (int i = 0; i < 34; ++i) {
        float wave = scale * exp2(float(i));
        if (wave > exp2(float(fine))) { break; }
        vec2 q = ptTurn(uv, 1.7 * float(i)) * wave + ptHash2(vec2(float(i) + seed, seed)) * 61.0;
        float n = 2.0 * ptNoise(q) - 1.0;
        total += strength * n;
        near += strength * n * smoothstep(0.12, 0.8, wave);
        strength *= rough;
    }
    return vec2(total, near);
}

// Craters at every scale: one to a cell, well inside it.
float ptCraters(vec2 uv, float size, float seed, int fine) {
    float total = 0.0;
    float scale = exp2(size);
    for (int i = 0; i < 34; ++i) {
        float wave = scale * exp2(float(i));
        if (wave < 0.10) { continue; }
        if (wave > exp2(float(fine) - 1.0)) { break; }
        vec2 q = ptTurn(uv, 2.3 * float(i)) * wave + ptHash2(vec2(float(i) + seed, 5.0)) * 47.0;
        vec2 c = floor(q);
        vec2 h = ptHash2(c + seed + float(i));
        if (h.x > 0.62) { continue; }
        float radius = 0.10 + 0.20 * h.y * h.y;
        float r = length(q - c - 0.5 - 0.34 * (ptHash2(c + 9.0) - 0.5)) / radius;
        float bowl = r < 1.0 ? r * r * 1.15 - 1.0 : 0.15 * exp(-4.0 * (r - 1.0));
        float worn = 0.35 + 0.65 * ptHash(c + 31.0);
        total += bowl * worn * radius * 0.42 / wave * smoothstep(0.10, 0.22, wave);
    }
    return total;
}

float ptGroundHeight(vec2 q, float size, int body, int fine) {
    // Measured in views, and made to look about as rough at every scale.
    float roughness = body == 2 ? 0.48 : (body == 1 ? 0.50 : 0.52);
    vec2 land = ptLand(q, size, body == 0 || body == 3 ? 21.0 : (body == 1 ? 4.0 : 9.0), roughness, fine);
    float lift = pow(roughness, max(-size, 0.0));
    float height = land.x / lift * 0.11;
    if (body == 2) { height = 0.6 * height + ptCraters(q, size, 3.0, fine); }
    if (body == 1) { height = 0.50 * height + 0.70 * ptCraters(q, size, 14.0, fine); }
    return height;
}

// 4: a planet or a moon, in units of its radius, from far enough to see its
// neighbours down to the ground.
vec3 ptBody(vec2 x, float w, float px, vec2 uv, float pixel, int body, float size, bool careful) {
    vec3 color = ptStars(uv, 7.4, pixel, 0.5) * 0.7 + vec3(0.002, 0.003, 0.007);
    float r = length(x);
    vec3 light = normalize(vec3(-0.62, 0.48, 0.62));

    // The neighbours: the Moon for the Earth, two small moons for Mars, and
    // the Earth for the Moon.
    if (w > 1.5) {
        for (int k = 0; k < 2; ++k) {
            if (k == 1 && body != 1) { break; }
            float away = body == 1 ? (k == 0 ? 2.77 : 6.92) : (body == 2 ? 221.0 : 60.3);
            float big = body == 1 ? 0.004 : (body == 2 ? 3.67 : 0.273);
            vec2 at = away * (k == 0 ? vec2(0.86, 0.26) : vec2(-0.62, -0.40));
            vec2 path = vec2(x.x, x.y * 1.96);
            float ring = length(path);
            float slope = length(vec2(path.x, path.y * 1.96)) / max(ring, 1e-6);
            float line = (ring - away) / (px * slope);
            color += vec3(0.35, 0.42, 0.55) * 0.30 * exp(-line * line) * smoothstep(20.0, 60.0, away / px);
            vec2 d = (x - at) / max(big, 1.3 * px);
            float l = length(d);
            if (l < 1.0) {
                vec3 n = vec3(d, sqrt(1.0 - l * l));
                vec3 tone = body == 2 ? mix(vec3(0.05, 0.16, 0.42), vec3(0.85), smoothstep(0.45, 0.7, ptNoise(d * 3.0 + 4.0)))
                    : vec3(0.55, 0.53, 0.50) * (0.7 + 0.5 * ptNoise(d * 4.0));
                color = tone * (0.03 + 1.3 * max(dot(n, light), 0.0));
            }
        }
    }

    bool airy = body == 0 || body == 3;
    float haze = airy ? 0.022 : (body == 1 ? 0.014 : 0.0);
    if (r > 1.0) {
        if (haze > 0.0) {
            float glow = exp(-(r - 1.0) / haze) * smoothstep(-0.35, 0.5, dot(x / r, light.xy));
            color += (airy ? vec3(0.22, 0.48, 1.0) : vec3(0.75, 0.42, 0.26)) * glow * 0.9;
        }
        return color;
    }

    float up = sqrt(max(1.0 - r * r, 0.0));
    vec3 normal = vec3(x, up);

    if (body == 3) {
        // Cut open through the middle: crust, mantle, the liquid outer core
        // and the solid inner core.
        bool face = x.x + 0.25 * x.y > -0.20 || r < 0.55;
        if (face) {
            float warp = 0.012 * ptFbm(x * 6.0, 5, px * 6.0);
            float s = r + warp * smoothstep(1.0, 0.9, r);
            vec3 rock = mix(vec3(0.62, 0.13, 0.030), vec3(0.22, 0.055, 0.035), smoothstep(0.55, 0.99, s));
            float plume = ptFbm(vec2(atan2(x.y, x.x) * 5.0, 5.0 * s - 0.0), 5, px * 6.0);
            rock *= 0.85 + 0.7 * plume;
            rock = mix(rock, vec3(0.55, 0.30, 0.16), smoothstep(0.888, 0.900, s) * 0.45);
            rock = mix(rock, vec3(0.25, 0.20, 0.17), smoothstep(0.990, 0.994, r));
            vec2 swirl = ptTurn(x, 3.0 * r);
            vec3 liquid = vec3(0.95, 0.40, 0.045) * (0.85 + 0.9 * ptFbm(swirl * 5.0, 6, px * 5.0));
            vec3 solid = vec3(1.0, 0.72, 0.34) * (0.95 + 0.35 * ptFbm(x * 24.0, 6, px * 24.0));
            vec3 inside = mix(liquid, rock, smoothstep(0.546 - px, 0.546 + px, s));
            inside = mix(solid, inside, smoothstep(0.1915 - px, 0.1915 + px, r + 0.3 * warp));
            float edge = min(abs(s - 0.546), abs(r - 0.1915));
            inside *= 0.75 + 0.25 * smoothstep(0.0, 0.010, edge);
            return inside * (0.80 + 0.20 * up);
        }
    }

    // Along the ground from the centre of the picture, in views.
    float stretch = r > 1e-3 ? asin(min(r, 1.0)) / r : 1.0;
    vec2 q = uv * stretch;
    int fine = careful ? 8 : 6;
    // Toward the edge of the disc the ground is seen aslant.
    float flatness = max(up, 0.12);
    float e = 3.0 * pixel;
    float h = ptGroundHeight(q, size, body, fine);
    vec2 slope = vec2(ptGroundHeight(q + vec2(e, 0.0), size, body, fine) - h,
                          ptGroundHeight(q + vec2(0.0, e), size, body, fine) - h) / e;
    slope *= smoothstep(0.0, 0.35, up) * mix(1.0, 0.40, smoothstep(-2.5, 0.5, size)) * (airy ? 0.42 : 1.0);
    vec3 bumped = normalize(normal + vec3(-slope * 1.25, 0.0) * flatness);

    float roughness = body == 2 ? 0.48 : (body == 1 ? 0.50 : 0.52);
    vec2 land = ptLand(q, size, body == 0 || body == 3 ? 21.0 : (body == 1 ? 4.0 : 9.0), roughness, fine);
    float near = land.y / pow(roughness, max(-size, 0.0));
    vec3 paint;
    float shine = 0.0;
    float sunlit = max(dot(bumped, light), 0.0);
    if (body == 2) {
        float seas = smoothstep(-0.05, 0.35, land.x);
        paint = mix(vec3(0.17, 0.165, 0.16), vec3(0.42, 0.405, 0.385), seas) * (0.95 + 0.16 * near);
    } else if (body == 1) {
        paint = mix(vec3(0.30, 0.12, 0.060), vec3(0.68, 0.34, 0.17), smoothstep(-0.7, 0.6, land.x));
        paint = mix(paint, vec3(0.80, 0.50, 0.30), 0.30 * smoothstep(0.0, 0.7, near));
        paint *= 1.0 + 0.12 * near;
        paint = mix(paint, vec3(0.92, 0.90, 0.88), smoothstep(0.86, 0.90, normal.y + 0.04 * land.x));
    } else {
        // Sea level is set so that the centre of the picture is on land.
        float level = land.x - 0.02;
        float shore = smoothstep(-0.004, 0.004, level);
        float north = abs(normal.y * 0.92 + 0.30 * normal.z);
        float wet = ptFbm(q * exp2(min(size, 3.0)) * 1.4 + 11.0, 5, pixel * exp2(min(size, 3.0)) * 1.4);
        vec3 green = mix(vec3(0.045, 0.105, 0.030), vec3(0.17, 0.20, 0.070), smoothstep(-0.4, 0.5, near));
        vec3 dry = mix(vec3(0.42, 0.31, 0.17), vec3(0.30, 0.20, 0.11), smoothstep(-0.5, 0.5, near));
        paint = mix(green, dry, smoothstep(0.16, 0.50, wet + 0.25 * level) * smoothstep(-5.5, -1.5, size));
        paint = mix(paint, vec3(0.30, 0.26, 0.21), smoothstep(0.50, 0.95, level) * 0.7);
        // Woods on the slopes, and rivers that wind where the land is low.
        float cover = smoothstep(-0.10, 0.16, near + 0.6 * wet) * smoothstep(-1.5, -4.0, size);
        paint = mix(paint, mix(vec3(0.13, 0.185, 0.052), vec3(0.030, 0.072, 0.024), cover), 0.85 * smoothstep(-1.5, -4.0, size));
        vec2 course = q * exp2(size + 5.2);
        float bank = pixel * exp2(size + 5.2);
        float river = abs(ptFbm(course + 6.6, 7, bank) + 0.02) / 1.6;
        float flow = smoothstep(0.0035 + bank, 0.0035, river) * smoothstep(0.05, 0.012, bank) * smoothstep(-13.0, -11.0, size);
        paint = mix(paint, vec3(0.018, 0.062, 0.085), 0.9 * flow);
        paint = mix(paint, vec3(0.88, 0.91, 0.95), smoothstep(0.84, 0.91, north + 0.10 * level));
        // Fields, once they are big enough to see.
        float farm = smoothstep(-6.8, -9.0, size);
        if (farm > 0.0) {
            vec2 f = q * exp2(size + 14.2);
            vec4 plot = ptCells(ptTurn(f, 0.3) * vec2(1.0, 1.5), 0.55);
            vec2 tone = ptHash2(plot.zw + 40.0);
            vec3 crop = mix(vec3(0.10, 0.17, 0.045), mix(vec3(0.33, 0.30, 0.11), vec3(0.24, 0.16, 0.09), tone.y), tone.x * tone.x);
            crop = mix(vec3(0.055, 0.100, 0.030), crop, smoothstep(0.010, 0.035, plot.y));
            float wild = smoothstep(-0.05, 0.10, ptFbm(f * 0.35 + 3.0, 5, pixel * exp2(size + 14.2) * 0.35));
            paint = mix(paint, mix(crop, vec3(0.030, 0.062, 0.020), wild), farm * 0.92);
        }
        vec3 sea = mix(vec3(0.006, 0.030, 0.085), vec3(0.020, 0.115, 0.150), smoothstep(-0.10, 0.0, level));
        paint = mix(sea, paint, shore);
        bumped = normalize(mix(normal, bumped, shore));
        sunlit = max(dot(bumped, light), 0.0);
        shine = (1.0 - shore) * pow(max(dot(normal, normalize(light + vec3(0.0, 0.0, 1.0))), 0.0), 60.0) * 0.55;
    }
    color = paint * (0.05 + 1.45 * sunlit * smoothstep(-0.02, 0.10, dot(normal, light))) + shine * vec3(1.0, 0.92, 0.78);

    if (airy) {
        // Clouds, which part as you come down through them.
        vec2 c = q * exp2(size) * 2.1 + vec2(4.0, 1.0);
        c += 0.35 * vec2(ptNoise(c * 1.3), ptNoise(c * 1.3 + 9.0));
        float cloud = ptFbm(c, 8, pixel * exp2(size) * 2.1);
        float thick = smoothstep(0.10, 0.50, cloud + 0.10 * ptNoise(c * 0.7)) * smoothstep(-5.0, -2.0, size) * smoothstep(0.02, 0.30, length(c - vec2(4.18, 1.18)));
        vec3 white = vec3(0.92, 0.95, 1.0) * (0.05 + 1.45 * max(dot(normal, light), 0.0));
        color = mix(color, white, thick * 0.92);
        float rim = pow(1.0 - up, 3.0);
        float day = smoothstep(-0.15, 0.5, dot(normal, light));
        color += vec3(0.16, 0.36, 0.85) * (0.75 * rim + 0.045 * smoothstep(-9.0, -2.0, size)) * day;
    } else if (body == 1) {
        float rim = pow(1.0 - up, 3.0);
        color += vec3(0.62, 0.36, 0.22) * 0.45 * rim * smoothstep(-0.1, 0.5, dot(normal, light));
    }
    return color;
}

// MARK: - Surfaces, lit from the side

PtSurface ptPlain(vec3 paint, float height) {
    PtSurface s;
    s.paint = paint;
    s.height = height;
    s.gloss = 0.0;
    s.glow = 0.0;
    return s;
}

vec3 ptGrass(vec2 x, float px, inout float height) {
    // Blades lying this way and that, in layers.
    vec3 color = vec3(0.030, 0.070, 0.014);
    height = 0.0;
    for (int k = 0; k < 6; ++k) {
        float size = 0.050;
        vec2 p = ptTurn(x, 1.05 * float(k)) / size + float(k) * 7.7;
        vec2 c = floor(p);
        vec2 h = ptHash2(c + float(k) * 3.0);
        vec2 f = ptTurn(p - c - 0.5, 1.9 * (h.x - 0.5));
        float bend = 0.35 * (h.y - 0.5) * f.x * f.x * 4.0;
        float wide = 0.075 * (1.0 - smoothstep(0.1, 0.62, abs(f.x)));
        float d = abs(f.y - bend) - wide;
        float seen = smoothstep(px / size, -px / size, d) * step(abs(f.x), 0.5);
        vec3 blade = mix(vec3(0.055, 0.16, 0.020), vec3(0.24, 0.36, 0.065), h.y) * (0.45 + 0.12 * float(k));
        blade = mix(blade, vec3(0.45, 0.40, 0.16), step(0.93, h.x) * 0.7);
        color = mix(color, blade, seen);
        height = mix(height, 0.004 * float(k) + 0.004, seen);
    }
    float seen = smoothstep(0.010, 0.0035, px);
    float patches = ptFbm(x * 0.8, 6, px * 0.8);
    vec3 lawn = mix(vec3(0.050, 0.105, 0.018), vec3(0.13, 0.19, 0.040), 0.5 + 0.8 * patches);
    // Tufts and taller clumps, at every size that can be made out.
    float tufts = 0.0;
    float across = 0.055;
    for (int k = 0; k < 5; ++k) {
        tufts += (ptNoise(ptTurn(x, 0.9 * float(k)) / across + 7.0 * float(k)) - 0.5) * smoothstep(1.2, 3.0, across / px);
        across *= 2.1;
    }
    lawn *= 0.80 * clamp(1.0 + 0.85 * tufts, 0.35, 1.8);
    lawn = mix(lawn, vec3(0.23, 0.235, 0.080), 0.32 * smoothstep(0.10, 0.45, ptFbm(x / 3.4 + 20.0, 6, px / 3.4)) * (0.6 + tufts));
    height *= seen;
    return mix(lawn, color * (0.9 + 0.5 * patches), seen);
}

// 5: the country from a low aeroplane, in metres: woods, a clearing, a path.
PtSurface ptWoods(vec2 x, float px) {
    float open = length(x * vec2(1.0, 1.25)) + 9.0 * ptFbm(x / 24.0, 4, px / 24.0);
    float path = abs(x.y - 0.35 * x.x - 14.0 * sin(x.x / 55.0) + 9.0) - 1.4;
    float wild = ptFbm(x / 300.0 + 2.2, 5, px / 300.0) + 0.10;
    float grown = smoothstep(24.0, 30.0, open) * smoothstep(2.0, 5.0, path) * smoothstep(-0.05, 0.02, wild);
    float ignored;
    PtSurface s = ptPlain(ptGrass(x, max(px, 0.011), ignored), 0.0);
    // Mown and unmown meadow, away from the wood.
    vec4 plot = ptCells(ptTurn(x, 0.3) / 210.0 * vec2(1.0, 1.5), 0.55);
    vec2 tone = ptHash2(plot.zw + 40.0);
    if (dot(plot.zw, plot.zw) > 0.5) {
        s.paint = mix(s.paint, mix(vec3(0.12, 0.19, 0.045), vec3(0.36, 0.32, 0.12), tone.x), 0.8);
        s.paint *= 0.9 + 0.2 * sin(x.x * (0.6 + tone.y)) * smoothstep(3.0, 0.8, px);
    }
    s.paint = mix(s.paint, vec3(0.36, 0.28, 0.18) * (0.85 + 0.3 * ptNoise(x * 3.0)), smoothstep(0.5, -0.3, path));
    for (int k = 0; k < 2; ++k) {
        // Trees of two sizes, each a rounded crown.
        float spread = k == 0 ? 9.5 : 6.0;
        vec2 p = x / spread + (k == 0 ? vec2(0.0) : vec2(7.5, 3.1));
        vec2 base = floor(p);
        for (int j = 0; j < 9; ++j) {
            vec2 c = base + vec2(float(j % 3) - 1.0, float(j / 3) - 1.0);
            vec2 h = ptHash2(c + 17.0 * float(k + 1));
            vec2 at = c + 0.2 + 0.6 * h;
            vec2 centre = (at - (k == 0 ? vec2(0.0) : vec2(7.5, 3.1))) * spread;
            float there = smoothstep(26.0, 30.0, length(centre * vec2(1.0, 1.25)) + 9.0 * ptFbm(centre / 24.0, 2, 0.01))
                * step(4.0, abs(centre.y - 0.35 * centre.x - 14.0 * sin(centre.x / 55.0) + 9.0))
                * step(0.0, ptFbm(centre / 300.0 + 2.2, 4, 0.001) + 0.10);
            if (there < 0.5) { continue; }
            vec2 away = (p - at) * spread;
            float radius = spread * (0.42 + 0.24 * h.y);
            float leaves = 0.30 * ptFbm(away / 1.6 + h * 30.0, 4, px / 1.6);
            float d = length(away) / radius + leaves;
            // The shadow each throws on the ground.
            vec2 fallen = away - vec2(0.55, -0.45) * radius;
            s.paint *= mix(1.0, 0.42, smoothstep(1.05, 0.75, length(fallen) / radius) * step(s.height, 0.5));
            if (d < 1.0) {
                float high = radius * sqrt(1.0 - d * d) + 3.0 * h.x;
                if (high > s.height) {
                    s.height = high;
                    vec3 leaf = mix(vec3(0.032, 0.085, 0.018), vec3(0.13, 0.19, 0.035), h.x);
                    leaf *= 0.70 + 0.75 * ptNoise(centre / 70.0 + 9.0);
                    leaf = mix(leaf, vec3(0.24, 0.20, 0.035), step(0.985, h.y));
                    s.paint = leaf * (0.55 + 0.75 * (1.0 - d)) * (1.0 + 1.6 * leaves);
                }
            }
        }
    }
    s.height *= 0.5 * grown + 0.5;
    return s;
}

vec3 ptGraniteTone(vec2 cell, vec3 seen);

// The colour of skin, x in centimetres from the middle of the back of the hand.
vec3 ptSkinTone(vec2 x, float px) {
    float blotch = ptFbm(x / 1.7, 7, px / 1.7);
    float mottle = ptFbm(x / 0.33 + 9.0, 5, px / 0.33);
    vec3 tone = mix(vec3(0.47, 0.240, 0.150), vec3(0.62, 0.365, 0.245), clamp(0.5 + 0.75 * blotch, 0.0, 1.0));
    tone *= 1.0 + vec3(0.05, 0.14, 0.15) * mottle;
    // Freckles, few and uneven.
    vec2 f = ptTurn(x, 0.7) / 1.15;
    vec2 c = floor(f + 0.5);
    vec2 h = ptHash2(c + 91.0);
    if (h.x > 0.62 && dot(c, c) > 0.5) {
        float spot = length((f - c - 0.7 * (h - 0.5)) * vec2(1.0, 0.8 + 0.5 * h.y)) + 0.030 * blotch + 0.02 * mottle;
        tone = mix(tone, vec3(0.34, 0.155, 0.085), (0.25 + 0.35 * h.y) * smoothstep(0.075 * (0.5 + h.y), 0.02, spot));
    }
    return tone;
}

// The lines and hairs of the skin, x in millimetres. Gives the height in
// millimetres, and in mark how dark, how much hair, and how deep in a line.
float ptSkinRelief(vec2 x, float px, inout vec3 mark) {
    mark = vec3(0.0);
    float height = 0.0;
    if (px > 0.45) { return 0.0; }
    float seen = smoothstep(0.45, 0.12, px);
    vec2 bent = x + 0.30 * vec2(ptNoise(x * 0.9), ptNoise(x * 0.9 + 30.0)) + 0.06 * vec2(ptNoise(x * 5.0), ptNoise(x * 5.0 + 11.0));
    // Fine lines that cut the skin into little plates, and finer ones in each.
    vec4 plate = ptCells(ptTurn(bent, 0.4) / vec2(0.95, 0.62), 0.95);
    float line = exp(-plate.y * 11.0);
    float puff = smoothstep(0.0, 0.42, plate.y);
    float thin = 0.0;
    if (px < 0.10) {
        vec4 small = ptCells(ptTurn(bent, -0.5) / 0.24 + 5.3, 0.95);
        thin = exp(-small.y * 10.0) * smoothstep(0.10, 0.02, px);
    }
    float grain = ptFbm(x / 0.06, 6, px / 0.06);
    height = seen * (0.034 * puff - 0.030 * line - 0.008 * thin) + 0.006 * grain;
    mark.x = seen * (0.16 * line + 0.05 * thin + 0.05 * (ptHash(plate.zw + 2.0) - 0.5)) - 0.05 * grain;
    mark.z = seen * line;
    // Hairs, each from a pore of its own, lying the same way.
    if (px < 0.22) {
        vec2 h0 = x / 4.3 + vec2(0.42, 0.55);
        vec2 base = floor(h0);
        for (int j = 0; j < 9; ++j) {
            vec2 c = base + vec2(float(j % 3) - 1.0, float(j / 3) - 1.0);
            vec2 h = ptHash2(c + 60.0);
            vec2 root = (c + 0.15 + 0.7 * h - vec2(0.42, 0.55)) * 4.3;
            vec2 p = ptTurn(x - root, 1.05 - 0.8 * h.x);
            float pore = length(p) / 0.07;
            height -= 0.035 * exp(-pore * pore);
            mark.x += 0.28 * exp(-pore * pore * 1.3);
            float reach = 2.2 + 3.2 * h.y;
            if (p.x > 0.0 && p.x < reach) {
                float curve = 0.07 * p.x * p.x * (h.x - 0.45) + 0.02 * sin(p.x * 2.0 + 6.0 * h.y);
                float thick = 0.017 * (0.7 + 0.6 * h.x) * (1.0 - 0.85 * p.x / reach);
                float d = abs(p.y - curve);
                float shade = abs(p.y - curve + 0.05 * p.x + 0.015);
                mark.x += 0.16 * smoothstep(3.0 * thick + 1.5 * px, 0.0, shade) * smoothstep(0.10, 0.02, px);
                float there = smoothstep(thick + 0.7 * px, thick - 0.7 * px, d) * min(1.0, 2.0 * thick / px);
                mark.y = max(mark.y, there);
                height += 0.03 * there * smoothstep(0.012, 0.004, px);
            }
        }
    }
    return height;
}

// Skin in the sun. Red light goes in and spreads before it comes out again,
// so the red of a shadow's edge is soft where the green and blue are not.
vec3 ptSkinLight(vec3 paint, vec3 smooth3, vec3 n, float gloss, float shade, float open) {
    vec3 light = normalize(vec3(-0.58, 0.50, 0.66));
    float round = dot(smooth3, light);
    float fine = dot(n, light);
    vec3 wrap = vec3(0.32, 0.14, 0.08);
    vec3 lit = clamp((vec3(mix(round, fine, 0.45), mix(round, fine, 0.8), fine) + wrap) / (1.0 + wrap), 0.0, 1.0);
    lit *= lit * 0.35 + 0.65;
    vec3 through = pow(vec3(max(shade, 0.001)), vec3(0.62, 0.95, 1.05));
    vec3 up = vec3(0.0, 0.0, 1.0);
    vec3 middle = normalize(light + up);
    float facing = max(n.z, 0.05);
    float nh = max(dot(n, middle), 0.0);
    float edge = 0.028 + 0.60 * pow(1.0 - facing, 5.0);
    // Two sheens: a broad one, and a tight one from the oil on it.
    float sheen = (0.75 * pow(nh, 14.0) * 1.3 + 0.25 * pow(nh, 70.0) * 5.0) * gloss * max(fine, 0.0) * shade;
    vec3 sky = mix(vec3(0.13, 0.085, 0.07), vec3(0.27, 0.30, 0.37), 0.5 + 0.5 * n.z) * open;
    vec3 color = paint * (vec3(1.0, 0.95, 0.87) * 1.62 * lit * through + sky);
    // In the folds light bounces from skin to skin and comes out redder.
    color *= mix(vec3(1.10, 0.92, 0.88), vec3(1.0), open);
    return color + vec3(1.0, 0.97, 0.92) * sheen * 0.16 + vec3(0.40, 0.50, 0.65) * edge * open * 0.35;
}

// MARK: - A hand, as a solid. In centimetres, palm down on the blanket, with
// the middle of its back at the origin and the blanket at z = 0.

float ptCone(vec3 p, vec3 a, vec3 b, float ra, float rb) {
    vec3 d = b - a;
    float t = clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0);
    return length(p - a - d * t) - mix(ra, rb, t);
}

// The joints of a finger, from the thumb (0) to the little finger (4): the
// knuckle, the middle joint, the last joint and the tip, with radii in w.
void ptFinger(int i, inout vec4 a, inout vec4 b, inout vec4 c, inout vec4 d) {
    if (i == 0) {
        a = vec4(-4.55, -1.15, 1.75, 1.18); b = vec4(-5.95, 1.55, 1.60, 1.02);
        c = vec4(-6.40, 2.90, 1.42, 1.00); d = vec4(-6.72, 4.30, 1.12, 0.82);
    } else if (i == 1) {
        a = vec4(-2.95, 3.00, 2.45, 1.08); b = vec4(-3.95, 7.10, 2.30, 0.96);
        c = vec4(-4.28, 9.35, 1.50, 0.84); d = vec4(-4.40, 11.00, 0.98, 0.70);
    } else if (i == 2) {
        a = vec4(-0.70, 3.55, 2.65, 1.12); b = vec4(-0.98, 8.20, 2.50, 0.98);
        c = vec4(-0.98, 10.90, 1.55, 0.86); d = vec4(-0.90, 12.60, 0.98, 0.72);
    } else if (i == 3) {
        a = vec4(1.45, 3.10, 2.45, 1.05); b = vec4(2.10, 7.45, 2.30, 0.93);
        c = vec4(2.32, 9.95, 1.45, 0.82); d = vec4(2.36, 11.65, 0.95, 0.69);
    } else {
        a = vec4(3.25, 2.05, 2.05, 0.95); b = vec4(4.55, 5.35, 1.85, 0.81);
        c = vec4(5.05, 7.15, 1.25, 0.72); d = vec4(5.30, 8.65, 0.85, 0.60);
    }
}

float ptHandShape(vec3 p) {
    // The wrist and the forearm, wider than they are thick.
    vec3 q = (p - vec3(0.0, 0.0, 2.1)) * vec3(1.0, 1.0, 1.38);
    vec3 w0 = vec3(0.25, -7.2, 0.0);
    vec3 w1 = vec3(3.6, -29.0, 0.9);
    float along = clamp(dot(q - w0, w1 - w0) / dot(w1 - w0, w1 - w0), 0.0, 1.0);
    float arm = (length(q - w0 - (w1 - w0) * along) - mix(2.72, 4.35, smoothstep(0.0, 0.85, along))) * 0.80;
    float d = arm;
    // The bones of the hand fan out from the wrist, padded below.
    float palm = ptCone(p, vec3(-1.05, -4.9, 2.15), vec3(-2.80, 2.4, 2.25), 1.55, 1.22);
    palm = ptSmoothMin(palm, ptCone(p, vec3(-0.25, -5.0, 2.30), vec3(-0.70, 2.9, 2.42), 1.60, 1.24), 0.9);
    palm = ptSmoothMin(palm, ptCone(p, vec3(0.75, -5.0, 2.20), vec3(1.40, 2.5, 2.25), 1.55, 1.18), 0.9);
    palm = ptSmoothMin(palm, ptCone(p, vec3(1.55, -4.9, 2.00), vec3(3.05, 1.6, 1.90), 1.50, 1.10), 0.9);
    d = ptSmoothMin(d, palm, 2.6);
    // The ball of the thumb, and the web between it and the hand.
    float ball = ptCone(p, vec3(-1.5, -4.2, 1.7), vec3(-4.35, -1.35, 1.65), 1.65, 1.20);
    d = ptSmoothMin(d, ball, 1.7);
    d = ptSmoothMin(d, ptCone(p, vec3(-2.2, -0.9, 1.45), vec3(-3.9, -0.6, 1.45), 1.05, 0.75), 1.6);
    for (int i = 0; i < 5; ++i) {
        vec4 a; vec4 b; vec4 c; vec4 e;
        ptFinger(i, a, b, c, e);
        vec2 lie = abs(p.xy - 0.5 * (a.xy + e.xy)) - 0.5 * abs(a.xy - e.xy) - 2.6;
        if (max(lie.x, lie.y) > 0.0) { d = min(d, max(lie.x, lie.y) + 0.8); continue; }
        // Fingers are slimmer between the joints than at them.
        vec3 m = mix(a.xyz, b.xyz, 0.55);
        float finger = ptCone(p, a.xyz, m, a.w, 0.90 * mix(a.w, b.w, 0.6));
        finger = ptSmoothMin(finger, ptCone(p, m, b.xyz, 0.90 * mix(a.w, b.w, 0.6), b.w), 0.35);
        vec3 k = mix(b.xyz, c.xyz, 0.5);
        finger = ptSmoothMin(finger, ptCone(p, b.xyz, k, 0.99 * b.w, 0.93 * mix(b.w, c.w, 0.5)), 0.35);
        finger = ptSmoothMin(finger, ptCone(p, k, c.xyz, 0.93 * mix(b.w, c.w, 0.5), c.w), 0.30);
        finger = ptSmoothMin(finger, ptCone(p, c.xyz, e.xyz, 0.97 * c.w, e.w), 0.30);
        d = ptSmoothMin(d, finger, i == 0 ? 0.9 : 0.75);
        // The knuckle itself stands up a little.
        if (i > 0) { d = ptSmoothMin(d, length((p - a.xyz - vec3(0.0, 0.0, 0.42)) * vec3(1.0, 0.85, 1.0)) - 0.62 * a.w, 1.2); }
    }
    return d;
}

// What the solid leaves out: creases at the joints, tendons, veins and
// nails, for a point on top of the hand. Gives a height in centimetres;
// mark is how red, how blue, and how far inside a nail (0 to 1) it is, and
// w the lengthwise place on that nail.
float ptHandRelief(vec2 x, float px, inout vec4 mark) {
    mark = vec4(0.0);
    float height = 0.0;
    float wander = ptFbm(x / 1.3 + 4.0, 4, px / 1.3);
    for (int i = 0; i < 5; ++i) {
        vec4 a; vec4 b; vec4 c; vec4 e;
        ptFinger(i, a, b, c, e);
        // Tendons run from the wrist to the knuckles.
        if (i > 0) {
            vec2 from = vec2(0.35 * float(i) - 0.55, -5.2);
            float tendon = ptSegment(x, from, a.xy);
            vec2 way = a.xy - from;
            float t = dot(x - from, way) / dot(way, way);
            height += 0.075 * exp(-tendon * tendon / 0.045) * smoothstep(0.10, 0.75, t) * smoothstep(1.02, 0.86, t) * (i == 4 ? 0.6 : 1.0);
            vec2 k = x - a.xy;
            mark.x += 0.60 * exp(-dot(k, k) / 0.75);
            // A few slack folds over the knuckle.
            float around = length(k * vec2(0.75, 1.15)) + 0.10 * wander;
            height += 0.006 * sin(around * 13.0) * exp(-dot(k, k) / 0.55);
        }
        for (int j = 0; j < 2; ++j) {
            vec2 at = j == 0 ? b.xy : c.xy;
            if (i == 0) { at = c.xy; if (j == 1) { continue; } }
            vec2 way = normalize(j == 0 ? c.xy - a.xy : e.xy - b.xy);
            vec2 q = x - at;
            vec2 k = vec2(dot(q, vec2(way.y, -way.x)), dot(q, way));
            float wide = j == 0 ? b.w : c.w;
            k /= wide;
            float reach = j == 0 ? 0.42 : 0.24;
            float env = exp(-k.y * k.y / (reach * reach * 1.3)) * smoothstep(1.02, 0.70, abs(k.x));
            if (env < 0.01) { continue; }
            // Ovals round the joint, flattened, broken and uneven.
            float bow = k.y * (1.0 + 0.55 * (1.0 - k.x * k.x)) + 0.035 * ptFbm(x / 0.30 + 3.0 * float(i), 4, px / 0.30) + 0.05 * wander;
            float fold = bow * (j == 0 ? 5.2 : 7.0) + 0.5 + 0.35 * (ptNoise(x * 1.7 + 3.0) - 0.5);
            float number = floor(fold);
            vec2 chance = ptHash2(vec2(number + 20.0 * float(i), float(j) + 3.0));
            // Each fold has its own depth and its own two ends.
            float ends = smoothstep(0.35 + 0.60 * chance.x, 0.10 + 0.40 * chance.x, abs(k.x + 0.35 * (chance.y - 0.5)));
            float crease = exp(-pow((fract(fold) - 0.5) / 0.17, 2.0)) * ends * (0.45 + 0.75 * chance.y);
            float faint = pow(abs(sin(bow * 34.0 + 5.0 * ptNoise(x * 2.0))), 8.0) * 0.16 * ptNoise(x * 4.0 + 7.0);
            crease = max(crease, faint);
            float deep = 0.75 + 0.5 * ptNoise(x * 3.1 + 7.0);
            height += env * (0.045 * (j == 0 ? 1.0 : 0.4) - 0.034 * crease * deep);
            mark.x += env * (0.35 + 0.45 * crease * deep);
        }
        // The nail: a plate let into the tip.
        vec2 way = normalize(e.xy - c.xy);
        vec2 q = x - (e.xy + way * (e.w * 0.10 - 0.05));
        vec2 n = vec2(dot(q, vec2(way.y, -way.x)), dot(q, way)) / vec2(0.80 * e.w, 1.02 * e.w);
        mark.x += 0.35 * exp(-dot(q, q) / 1.2);
        // Rounded at the root, and a little flatter at the free edge.
        float shape = pow(pow(abs(n.x), 3.2) + pow(abs(n.y), n.y < 0.0 ? 2.3 : 3.0), 1.0 / 2.7) - 1.0;
        shape *= 0.8 * e.w;
        if (shape < 0.12) {
            float rim = smoothstep(0.10, 0.015, abs(shape - 0.045));
            height += 0.028 * rim * smoothstep(0.75, 0.35, n.y);
            height -= 0.030 * smoothstep(0.022 + px, 0.0, abs(shape));
            mark.x += 0.8 * rim * smoothstep(0.8, 0.2, n.y);
            if (shape < 0.0) {
                mark.z = smoothstep(0.0, -0.012 - px, shape);
                mark.w = n.y;
                height += 0.004 * sin(n.x * 26.0 + 3.0 * ptNoise(n * 3.0)) * mark.z * 0.3;
            }
        }
    }
    // Veins: a loose net under the skin of the back of the hand.
    vec2 v = x + 0.55 * vec2(ptNoise(x * 0.55 + 2.0), ptNoise(x * 0.55 + 23.0)) - 0.27;
    float vein = ptSegment(v, vec2(2.35, 1.7), vec2(1.75, -1.1));
    vein = min(vein, ptSegment(v, vec2(1.75, -1.1), vec2(0.55, -3.9)));
    vein = min(vein, ptSegment(v, vec2(0.40, 1.9), vec2(1.75, -1.1)));
    vein = min(vein, ptSegment(v, vec2(0.55, -3.9), vec2(-0.9, -8.5)));
    vein = min(vein, ptSegment(v, vec2(-1.85, 1.2), vec2(-1.35, -2.4)));
    vein = min(vein, ptSegment(v, vec2(-1.35, -2.4), vec2(-0.9, -8.5)));
    vein = min(vein, ptSegment(v, vec2(-0.9, -8.5), vec2(1.2, -16.0)));
    vein = min(vein, ptSegment(v, vec2(2.6, -6.5), vec2(4.0, -17.0)));
    float rise = exp(-vein * vein / 0.030) * (0.55 + 0.6 * ptNoise(x * 0.45 + 40.0));
    height += 0.050 * rise;
    mark.y = exp(-vein * vein / 0.075) * (0.55 + 0.6 * ptNoise(x * 0.45 + 40.0));
    return height;
}

// 6: a few steps of ground in metres, and what lies there.
PtSurface ptMeadow(vec2 x, float px, int subject) {
    float height;
    vec3 grass = ptGrass(x, px, height);
    PtSurface s = ptPlain(grass, height);
    // Daisies.
    vec2 f = x / 0.42 + 0.3;
    vec2 c = floor(f);
    vec2 h = ptHash2(c + 5.0);
    vec2 flower = (f - c - 0.2 - 0.6 * h) * 0.42;
    float r = length(flower) / 0.016;
    if (h.x > 0.45 && r < 1.5) {
        float petals = 0.80 + 0.22 * cos(11.0 * atan2(flower.y, flower.x));
        if (r < petals * 1.25) { s.paint = vec3(0.90, 0.89, 0.84); s.height = 0.03; }
        if (r < 0.40) { s.paint = vec3(0.90, 0.58, 0.05); s.height = 0.034; }
    }
    if (subject == 0) {
        // A blanket, and a hand resting on it.
        vec2 b = ptTurn(x - vec2(-0.18, -0.86), 0.10);
        float ripple = ptFbm(b * 1.3, 5, px * 1.3);
        float inside = max(abs(b.x) - 0.95, abs(b.y) - 1.38) + 0.02 * ripple;
        if (inside < 0.0) {
            vec2 check = abs(fract(b / 0.23) - 0.5) * 2.0;
            float a = smoothstep(0.5 - 9.0 * px, 0.5 + 9.0 * px, check.x);
            float d = smoothstep(0.5 - 9.0 * px, 0.5 + 9.0 * px, check.y);
            vec3 cloth = mix(vec3(0.80, 0.76, 0.68), vec3(0.56, 0.055, 0.045), 0.5 * (a + d));
            // A plain weave of threads, over one and under the next.
            vec2 yarn = b / 0.00135;
            vec2 which = floor(yarn);
            vec2 inYarn = abs(fract(yarn) - 0.5) * 2.0;
            float over = step(0.5, fract(0.5 * (which.x + which.y)));
            float seen = smoothstep(0.00075, 0.00022, px);
            float bulge = mix(sqrt(max(1.0 - inYarn.x * inYarn.x, 0.0)) * (1.0 - 0.35 * inYarn.y * inYarn.y),
                              sqrt(max(1.0 - inYarn.y * inYarn.y, 0.0)) * (1.0 - 0.35 * inYarn.x * inYarn.x), over);
            float slub = ptNoise(vec2(which.x * 0.7, b.y * 40.0)) + ptNoise(vec2(b.x * 40.0, which.y * 0.7)) - 1.0;
            float fibre = ptFbm(b / 0.0016, 5, px / 0.0016);
            // Where red threads cross white ones, each keeps its own colour.
            vec3 crossing = mix(vec3(0.80, 0.76, 0.68), vec3(0.56, 0.055, 0.045), over > 0.5 ? d : a);
            cloth = mix(cloth, crossing, seen);
            s.paint = cloth * (0.95 + 0.10 * slub) * mix(1.0, 0.50 + 0.62 * bulge + 0.14 * fibre, seen);
            s.height = 0.030 + 0.020 * ripple + 0.00036 * bulge * seen;
            s.height *= smoothstep(0.0, -0.02, inside);
        } else if (inside < 0.03) {
            s.paint *= 0.45 + 0.55 * inside / 0.03;
        }
    } else if (subject == 1) {
        // A plant with broad leaves in a ring; one lies across the centre.
        for (int k = 0; k < 9; ++k) {
            float turn = 0.7 + 2.39996 * float(8 - k);
            float reach = 0.115 + 0.012 * float(8 - k);
            vec2 root = vec2(0.045, -0.062);
            if (k == 8) { turn = 2.2; reach = 0.150; }
            vec2 p = ptTurn(x - root, -turn);
            float along = p.x / reach;
            if (along < 0.0 || along > 1.0) { continue; }
            float wide = 0.40 * reach * pow(sin(3.1415927 * pow(along, 0.72)), 0.85);
            vec2 shade = ptTurn(x - root - vec2(0.010, -0.009), -turn);
            // The margin is toothed.
            float tooth = fract(along * 34.0);
            float edge = abs(p.y) - wide * (1.0 + 0.035 * (tooth - 0.5));
            vec2 under = vec2(shade.x / reach, abs(shade.y));
            float cover = under.x > 0.0 && under.x < 1.0 ? 0.40 * reach * pow(sin(3.1415927 * pow(under.x, 0.72)), 0.85) : 0.0;
            s.paint *= mix(1.0, 0.45, smoothstep(0.0035, -0.0035, under.y - cover));
            if (edge < 0.0) {
                vec2 q = p + 0.0016 * vec2(ptNoise(p * 130.0) - 0.5, ptNoise(p * 130.0 + 9.0) - 0.5);
                float rib = abs(q.y);
                float out2 = rib / (0.40 * reach);
                // Side veins leave the midrib and bend towards the tip.
                float lane = q.x / reach * 10.0 - 1.9 * out2 + 0.75 * out2 * out2 + (q.y > 0.0 ? 0.5 : 0.0);
                float side = abs(fract(lane) - 0.5) * reach / 10.0 * 0.86;
                vec4 net = ptCells(ptTurn(q, 0.5) / 0.0062, 0.85);
                vec4 mesh = ptCells(q / 0.0017 + 5.0, 0.9);
                float taper = 1.0 - 0.75 * along;
                float main = smoothstep(0.0013 * taper + px, 0.0007 * taper, rib);
                float branch = smoothstep(0.00062 * (1.2 - out2) + px, 0.0001, side) * min(1.0, 0.0011 / px);
                float cross2 = smoothstep(0.00030 + px, 0.00005, net.y * 0.0062) * smoothstep(0.0016, 0.0004, px);
                float tiny = smoothstep(0.00011 + px, 0.00002, mesh.y * 0.0017) * smoothstep(0.0004, 0.0001, px);
                float vein = max(max(main, 0.80 * branch), max(0.38 * cross2, 0.22 * tiny));
                float blotch = ptFbm(p / 0.03 + 3.0 * float(k), 6, px / 0.03);
                vec3 blade = mix(vec3(0.034, 0.120, 0.014), vec3(0.095, 0.235, 0.030), clamp(0.45 + 0.9 * blotch + 0.04 * float(k), 0.0, 1.0));
                blade = mix(blade, vec3(0.24, 0.25, 0.05), 0.5 * smoothstep(0.0022, 0.0, -edge));
                s.paint = mix(blade, vec3(0.33, 0.45, 0.15), 0.78 * vein);
                // The blade swells between its veins, which lie in grooves.
                float swell = sqrt(clamp(side / 0.0060, 0.0, 1.0));
                s.height = 0.040 + 0.006 * float(k) + 0.012 * sin(3.14159 * along) - 0.25 * rib * rib / max(wide, 1e-3)
                    + 0.0011 * swell + 0.00030 * sqrt(clamp(net.y * 3.0, 0.0, 1.0)) * smoothstep(0.0016, 0.0004, px)
                    + 0.00006 * sqrt(clamp(mesh.y * 3.0, 0.0, 1.0)) * smoothstep(0.0004, 0.0001, px)
                    + 0.0005 * main + 0.0016 * blotch;
                s.gloss = 0.28;
            }
        }
    } else {
        // A boulder of granite, worn smooth.
        vec2 p = ptTurn(x - vec2(0.10, 0.06), 0.4) / vec2(0.98, 0.72);
        float lump = 0.16 * ptFbm(p * 1.7 + 3.0, 5, px * 1.7);
        float d = length(p) + lump;
        vec2 fallen = ptTurn(x - vec2(0.10, 0.06) - vec2(0.16, -0.13), 0.4) / vec2(0.98, 0.72);
        s.paint *= mix(0.40, 1.0, smoothstep(0.93, 1.10, length(fallen) + lump));
        if (d < 1.0) {
            vec4 grain = ptCells(x / 0.012, 0.95);
            float seen = smoothstep(0.012, 0.003, px);
            vec3 stone = mix(vec3(0.36, 0.33, 0.31), ptGraniteTone(grain.zw, vec3(0.0)), seen);
            float moss = smoothstep(0.05, 0.35, ptFbm(x * 3.1 + 8.0, 6, px * 3.1) + 0.5 * (d - 0.6));
            s.paint = mix(stone, vec3(0.16, 0.18, 0.055), moss * 0.75);
            s.height = 0.42 * sqrt(1.0 - d * d) + 0.02 * ptFbm(x * 7.0, 6, px * 7.0);
        }
    }
    return s;
}

// 8: the outermost layer of the skin, flat dead cells that overlap like
// tiles and flake at the edges. In units of 30 micrometres.
PtSurface ptFlakes(vec2 x, float px) {
    PtSurface s = ptPlain(vec3(0.55, 0.36, 0.26), 0.0);
    vec2 bent = x + 0.18 * vec2(ptNoise(x * 2.0), ptNoise(x * 2.0 + 50.0));
    for (int k = 0; k < 2; ++k) {
        vec4 cell = ptCells(bent + float(k) * vec2(0.45, 0.38), 0.8);
        vec2 h = ptHash2(cell.zw + 5.0 * float(k));
        vec2 tip = (h - 0.5) * 0.16;
        float worn = 0.05 * ptFbm(x * 5.0 + 3.0 * float(k), 5, px * 5.0);
        float curl = smoothstep(0.16, 0.0, cell.y + worn);
        float high = 0.10 * h.x + dot(x - cell.zw, tip) + 0.05 * curl;
        bool there = k == 0 || (h.y > 0.42 && cell.y + worn > 0.03);
        if (there && (k == 0 || high > s.height - 0.02)) {
            float creases = ptFbm(ptTurn(x, 3.0 * h.x) * vec2(3.0, 14.0), 5, px * 14.0);
            s.height = high + 0.010 * creases + (k == 1 ? 0.10 : 0.0);
            vec3 tone = mix(vec3(0.50, 0.30, 0.20), vec3(0.74, 0.54, 0.41), h.y);
            s.paint = tone * (0.95 + 0.18 * creases) + 0.12 * curl;
            if (k == 0) { s.paint *= 0.62 + 0.38 * smoothstep(0.0, 0.06, cell.y); }
        }
    }
    s.gloss = 0.28;
    return s;
}

// 9: a living cell cut through, in units of 10 micrometres, coloured as
// pictures from the electron microscope often are.
PtSurface ptCell(vec2 x, float px) {
    vec2 bent = x + 0.10 * vec2(ptNoise(x * 1.6), ptNoise(x * 1.6 + 20.0)) - 0.05;
    vec4 cell = ptCells(bent / 1.9, 0.55);
    float wall = cell.y * 1.9;
    float grain = ptFbm(x * 14.0, 6, px * 14.0);
    PtSurface s = ptPlain(mix(vec3(0.10, 0.22, 0.27), vec3(0.17, 0.33, 0.36), 0.5 + 0.9 * grain), 0.02 * grain);
    float dots = smoothstep(0.25, 0.10, length(fract(x * 42.0 + 3.0 * ptNoise(x * 9.0)) - 0.5)) * smoothstep(0.010, 0.003, px);
    s.paint += 0.12 * dots;
    vec2 middle = dot(cell.zw, cell.zw) < 0.5 ? vec2(0.0) : 0.55 * (ptHash2(cell.zw + 71.7) - 0.5);
    vec2 p = bent - (cell.zw + middle) * 1.9;
    float r = length(p * vec2(1.0, 1.12));
    // Folded membranes wrapped round the nucleus.
    float folds = sin(70.0 * (r + 0.035 * ptFbm(p * 5.0, 3, px * 5.0)));
    float where = smoothstep(0.40, 0.44, r) * smoothstep(0.66, 0.56, r) * smoothstep(-0.25, 0.15, ptNoise(p * 3.0 + 4.0) - 0.35);
    s.paint = mix(s.paint, vec3(0.42, 0.60, 0.56), 0.55 * where * smoothstep(0.2, 0.8, folds) * smoothstep(0.03, 0.008, px));
    s.height += 0.012 * where * folds;
    // Mitochondria, with their inner folds, and small round bags.
    vec2 m = p / 0.27 + 0.5;
    vec2 base = floor(m);
    for (int j = 0; j < 9; ++j) {
        vec2 c = base + vec2(float(j % 3) - 1.0, float(j / 3) - 1.0);
        vec2 h = ptHash2(c + cell.zw * 7.0 + 21.0);
        vec2 centre = (c + 0.25 + 0.5 * h - 0.5) * 0.27;
        float far = length(centre);
        if (far < 0.50 || h.x > 0.72) { continue; }
        vec2 q = ptTurn(p - centre, 6.28 * h.y);
        float inside = h.x < 0.42 ? ptSegment(q, vec2(-0.055, 0.0), vec2(0.055, 0.0)) - 0.040 : length(q) - 0.022 - 0.03 * h.y;
        if (inside < 0.0 && wall > 0.05) {
            float dome = sqrt(clamp(-inside / 0.040, 0.0, 1.0));
            if (h.x < 0.42) {
                float crista = smoothstep(0.1, 0.8, sin(q.x * 190.0 + 5.0 * sin(q.y * 60.0)));
                s.paint = mix(vec3(0.62, 0.20, 0.10), vec3(0.92, 0.52, 0.24), crista * smoothstep(0.004, 0.012, -inside));
            } else {
                s.paint = mix(vec3(0.72, 0.60, 0.22), vec3(0.86, 0.80, 0.52), dome);
            }
            s.height = 0.030 * dome;
        }
    }
    // The nucleus.
    float edge = r - 0.36;
    if (edge < 0.0) {
        float cloud = ptFbm(p * 9.0 + 6.0, 6, px * 9.0);
        s.paint = mix(vec3(0.17, 0.11, 0.34), vec3(0.43, 0.30, 0.62), 0.5 + 1.0 * cloud);
        float core = length(p - vec2(0.10, 0.07)) + 0.04 * cloud;
        s.paint = mix(s.paint, vec3(0.13, 0.05, 0.20), smoothstep(0.10, 0.075, core));
        s.height = 0.12 * sqrt(max(1.0 - r * r / 0.1296, 0.0)) + 0.015 * cloud;
    }
    float rim = abs(edge) - 0.007;
    s.paint = mix(s.paint, vec3(0.70, 0.58, 0.86), smoothstep(px, -px, rim));
    s.paint = mix(vec3(0.72, 0.80, 0.70), s.paint, smoothstep(0.012, 0.012 + 1.5 * px, wall));
    s.height -= 0.05 * smoothstep(0.03, 0.0, wall);
    return s;
}

// 10: inside the nucleus, in micrometres: chromatin, packed loosely and
// tightly, and the skin of the nucleus with its pores.
PtSurface ptNucleus(vec2 x, float px) {
    PtSurface s = ptPlain(vec3(0.05, 0.035, 0.10), -0.3);
    for (int k = 0; k < 4; ++k) {
        // Threads: where slowly varying noise crosses a level.
        float wave = 0.62 - 0.11 * float(k);
        vec2 p = ptTurn(x, 1.3 * float(k)) / wave + 9.0 * float(k);
        p += 0.5 * vec2(ptNoise(p * 1.1 + 7.0), ptNoise(p * 1.1 + 27.0));
        float n = ptNoise(p);
        float e = 0.02;
        vec2 slope = vec2(ptNoise(p + vec2(e, 0.0)) - n, ptNoise(p + vec2(0.0, e)) - n) / e;
        float d = abs(n - 0.5) / max(length(slope), 0.25) * wave;
        float thick = 0.030;
        if (d < thick) {
            float high = 0.045 * float(k) + thick * sqrt(1.0 - d * d / (thick * thick));
            float beads = ptNoise(x * 95.0 + float(k)) * smoothstep(0.008, 0.002, px);
            if (high > s.height) {
                s.height = high + 0.004 * beads;
                float depth = float(k) / 3.0;
                s.paint = mix(vec3(0.16, 0.12, 0.36), vec3(0.62, 0.50, 0.86), depth) * (0.85 + 0.4 * beads);
            }
        }
    }
    float r = length(x);
    float shell = 3.55 + 0.05 * ptFbm(x, 3, px);
    if (r > shell) {
        s.paint = mix(vec3(0.13, 0.28, 0.32), vec3(0.20, 0.38, 0.40), 0.5 + ptFbm(x * 3.0, 6, px * 3.0));
        s.height = 0.02 * ptFbm(x * 3.0, 6, px * 3.0);
    }
    float rim = abs(r - shell) - 0.045;
    float gate = abs(fract(atan2(x.y, x.x) * 9.0) - 0.5);
    if (rim < 0.0 && gate > 0.10) { s.paint = vec3(0.66, 0.55, 0.84); s.height = 0.12; }
    s.gloss = 0.25;
    return s;
}

// 11: a leaf from close by, in millimetres.
PtSurface ptLeaf(vec2 x, float px) {
    vec2 p = ptTurn(x, -0.62);
    float blotch = ptFbm(x / 5.0, 5, px / 5.0);
    vec3 blade = mix(vec3(0.050, 0.155, 0.018), vec3(0.115, 0.265, 0.035), 0.5 + 0.8 * blotch);
    // The midrib runs past the centre, with side veins leaving it in pairs.
    float rib = abs(p.y + 9.0) ;
    vec2 q = p + 0.35 * vec2(ptNoise(p * 0.5), ptNoise(p * 0.5 + 9.0));
    float lane = (q.x - 0.75 * abs(q.y + 9.0)) / 8.5 + 0.35;
    float side = abs(fract(lane) - 0.5) * 8.5 * 0.8;
    vec4 mesh = ptCells(ptTurn(q, 0.3) / 1.7, 0.85);
    vec4 fine = ptCells(q / 0.42 + 3.0, 0.9);
    float vein = 0.0;
    float lift = 0.0;
    float v = smoothstep(1.0, 0.2, rib / 0.75);
    vein = max(vein, v); lift += 0.42 * v;
    v = smoothstep(0.24, 0.10, side);
    vein = max(vein, 0.85 * v); lift += 0.14 * v;
    v = smoothstep(0.085, 0.035, mesh.y * 1.7);
    vein = max(vein, 0.55 * v); lift += 0.05 * v;
    v = smoothstep(0.026, 0.008, fine.y * 0.42) * smoothstep(0.07, 0.02, px);
    vein = max(vein, 0.34 * v); lift += 0.012 * v;
    PtSurface s = ptPlain(mix(blade, vec3(0.42, 0.54, 0.20), vein), 0.0);
    float cells = ptNoise(x * 24.0) * smoothstep(0.03, 0.008, px);
    s.paint *= 0.92 + 0.20 * cells;
    s.height = -lift * 0.6 + 0.10 * sqrt(max(mesh.y, 0.0)) + 0.004 * cells + 0.10 * blotch;
    s.gloss = 0.45;
    return s;
}

// 12: the skin of a leaf, in units of 40 micrometres: cells that fit like a
// jigsaw, and the pairs of guard cells that open and close its pores.
PtSurface ptLeafSkin(vec2 x, float px) {
    vec2 wavy = x + 0.17 * vec2(sin(5.3 * x.y + 2.0 * sin(2.1 * x.x)), sin(5.7 * x.x + 1.4 * sin(2.6 * x.y)));
    vec4 cell = ptCells(wavy, 0.7);
    float dome = sqrt(clamp(cell.y / 0.32, 0.0, 1.0));
    float tint = ptHash(cell.zw + 14.0);
    PtSurface s = ptPlain(mix(vec3(0.13, 0.30, 0.055), vec3(0.24, 0.43, 0.10), tint), 0.14 * dome);
    s.paint *= 0.70 + 0.40 * dome;
    // The green grains show through from below.
    vec4 grain = ptCells(x * 7.5 , 0.9);
    float below = smoothstep(0.44, 0.24, grain.x) * step(0.45, ptHash(grain.zw + 3.0) + (dot(grain.zw, grain.zw) < 0.5 ? 1.0 : 0.0));
    s.paint = mix(s.paint, vec3(0.055, 0.22, 0.018), 0.60 * below * smoothstep(0.05, 0.02, px));
    s.paint = mix(s.paint, vec3(0.40, 0.55, 0.24), 0.65 * smoothstep(0.045, 0.0, cell.y));
    vec2 f = x / 2.6 + 0.5;
    vec2 c = floor(f);
    vec2 h = ptHash2(c + 77.0);
    if (true) {
        vec2 p = ptTurn((f - c - 0.5 - 0.36 * (h - 0.5) - (dot(c, c) < 0.5 ? vec2(0.24, 0.20) : vec2(0.0))) * 2.6, 6.28 * h.x);
        float outer = length(p * vec2(1.0, 1.45)) - 0.42;
        float gap = length(p * vec2(1.0, 4.2)) - 0.20;
        if (outer < 0.0) {
            float lips = clamp(min(-outer / 0.16, gap / 0.28), 0.0, 1.0);
            s.height = 0.20 * sqrt(lips) + 0.03;
            s.paint = mix(vec3(0.12, 0.27, 0.045), vec3(0.34, 0.52, 0.14), lips);
            vec2 g = p * 9.0;
            s.paint = mix(s.paint, vec3(0.045, 0.24, 0.015), 0.7 * smoothstep(0.42, 0.25, length(fract(g) - 0.5)) * smoothstep(0.05, 0.02, px));
            if (gap < 0.0) { s.paint = vec3(0.006, 0.014, 0.004); s.height = -0.12; }
        }
    }
    s.gloss = 0.5;
    return s;
}

// 13: inside a leaf cell, in units of 5 micrometres: chloroplasts.
PtSurface ptChloroplasts(vec2 x, float px) {
    float grain = ptFbm(x * 6.0, 6, px * 6.0);
    PtSurface s = ptPlain(mix(vec3(0.22, 0.34, 0.16), vec3(0.36, 0.48, 0.24), 0.5 + grain), 0.02 * grain);
    vec4 cell = ptCells(x / 1.15, 0.62);
    vec2 h = ptHash2(cell.zw + 8.0);
    vec2 middle = dot(cell.zw, cell.zw) < 0.5 ? vec2(0.0) : 0.62 * (ptHash2(cell.zw + 71.7) - 0.5);
    vec2 p = ptTurn(x - (cell.zw + middle) * 1.15, 6.28 * h.x);
    float r = length(p * vec2(1.0, 1.25)) / 0.53;
    if (r < 1.0) {
        float dome = sqrt(1.0 - r * r);
        vec2 g = p * 10.0;
        float stacks = smoothstep(0.46, 0.24, ptCells(g, 0.6).x) * smoothstep(0.98, 0.80, r) * smoothstep(0.09, 0.03, px);
        s.paint = mix(vec3(0.075, 0.29, 0.030), vec3(0.16, 0.42, 0.055), dome);
        s.paint = mix(s.paint, vec3(0.020, 0.145, 0.012), 0.75 * stacks);
        s.height = 0.20 * dome + 0.012 * stacks;
        s.gloss = 0.6;
    } else {
        s.paint *= 0.55 + 0.45 * smoothstep(1.0, 1.25, r);
    }
    return s;
}

// 14: inside a chloroplast, in units of 0.5 micrometres: stacks of flat green
// bags, joined by single ones, in a clear green jelly.
PtSurface ptStacks(vec2 x, float px) {
    float grain = ptFbm(x * 12.0, 6, px * 12.0);
    PtSurface s = ptPlain(mix(vec3(0.16, 0.31, 0.12), vec3(0.28, 0.44, 0.17), 0.5 + grain), 0.01 * grain);
    vec2 bent = x + vec2(0.0, 0.16 * sin(1.1 * x.x + 0.6) + 0.05 * ptNoise(x * 1.5) - 0.09);
    // Single bags that run from stack to stack.
    float run = abs(fract(bent.y * 3.1) - 0.5) / 3.1;
    float broken = smoothstep(0.30, 0.42, ptNoise(vec2(bent.x * 0.8, floor(bent.y * 3.1) * 7.0)));
    float bag = smoothstep(0.022 + px, 0.022 - px, run) * broken;
    s.paint = mix(s.paint, vec3(0.05, 0.27, 0.03), 0.8 * bag);
    s.height += 0.02 * bag;
    vec2 c = vec2(floor(bent.x / 1.25 + 0.5), 0.0);
    c.y = floor(bent.y / 1.05 + 0.5 + 0.5 * fract(0.5 * c.x));
    vec2 h = ptHash2(c + 33.0);
    vec2 centre = vec2(c.x * 1.25, (c.y - 0.5 * fract(0.5 * c.x)) * 1.05);
    vec2 p = bent - centre;
    float wide = 0.40 + 0.10 * h.x;
    float tall = 0.26 + 0.14 * h.y;
    if (abs(p.x) < wide && abs(p.y) < tall) {
        float layer = p.y / 0.052;
        float slab = abs(fract(layer) - 0.5) * 2.0;
        float shift = 0.03 * (ptHash(vec2(floor(layer), h.x * 50.0)) - 0.5);
        if (abs(p.x + shift) < wide - 0.03) {
            float membrane = smoothstep(0.35, 0.75, slab);
            float seen = smoothstep(0.030, 0.010, px);
            vec3 bags = mix(vec3(0.13, 0.42, 0.05), vec3(0.015, 0.13, 0.010), membrane);
            s.paint = mix(vec3(0.05, 0.25, 0.025), bags, seen);
            s.height = 0.06 + 0.016 * (1.0 - membrane) * seen;
        }
    }
    float drop = length(x - vec2(1.05, 0.62)) - 0.11;
    if (drop < 0.0) { s.paint = vec3(0.62, 0.52, 0.16); s.height = 0.10 * sqrt(-drop / 0.11); }
    s.gloss = 0.3;
    return s;
}

// 15: the face of one green bag, in units of 10 nanometres: the machines
// that catch light, packed in a skin of oily molecules.
PtSurface ptMembrane(vec2 x, float px) {
    vec4 oil = ptCells(x * 11.0, 0.55);
    float ball = sqrt(max(1.0 - 3.6 * oil.x * oil.x, 0.0));
    float seen = smoothstep(0.05, 0.015, px);
    PtSurface s = ptPlain(mix(vec3(0.42, 0.40, 0.17), vec3(0.60, 0.56, 0.28), ball), 0.035 * ball * seen);
    vec4 cell = ptCells(x / 1.55, 0.35);
    vec2 h = ptHash2(cell.zw + 12.0);
    vec2 middle = dot(cell.zw, cell.zw) < 0.5 ? vec2(0.0) : 0.35 * (ptHash2(cell.zw + 71.7) - 0.5);
    vec2 p = ptTurn(x - (cell.zw + middle) * 1.55, 6.28 * h.x);
    float a = atan2(p.y, p.x);
    float r = length(p);
    float shape = 0.52 + 0.075 * cos(3.0 * a) + 0.03 * ptFbm(p * 4.0, 3, px * 4.0);
    if (r < shape) {
        // Folded chains, with rings of chlorophyll set among them.
        vec4 knot = ptCells(p * 8.5 + 0.0, 0.8);
        float bump = sqrt(max(1.0 - 2.4 * knot.x * knot.x, 0.0));
        float ring = step(0.52, ptHash(knot.zw + h * 9.0) + (dot(knot.zw, knot.zw) < 0.5 ? 1.0 : 0.0));
        s.paint = mix(vec3(0.16, 0.36, 0.20), vec3(0.045, 0.42, 0.045), ring) * (0.60 + 0.65 * bump);
        s.height = 0.16 * sqrt(1.0 - r * r / (shape * shape)) + 0.05 + 0.040 * bump;
    } else {
        s.paint *= 0.65 + 0.35 * smoothstep(0.0, 0.15, r - shape);
    }
    s.gloss = 0.4;
    return s;
}

// Granite is mostly these three: grey quartz, pale or pink feldspar, and
// black mica.
vec3 ptGraniteTone(vec2 cell, vec3 seen) {
    float kind = dot(cell, cell) < 0.5 ? 0.1 : ptHash(cell + 3.0);
    float light = ptHash(cell + 23.0);
    if (kind < 0.36) { return mix(vec3(0.34, 0.335, 0.33), vec3(0.50, 0.49, 0.47), light); }
    if (kind < 0.62) { return mix(vec3(0.60, 0.40, 0.31), vec3(0.72, 0.52, 0.42), light); }
    if (kind < 0.86) { return mix(vec3(0.62, 0.60, 0.55), vec3(0.78, 0.76, 0.71), light); }
    return mix(vec3(0.025, 0.024, 0.026), vec3(0.09, 0.07, 0.05), light);
}

// 16: granite broken across, in units of 6 millimetres.
PtSurface ptGranite(vec2 x, float px) {
    vec2 bent = x + 0.30 * vec2(ptFbm(x * 2.3, 6, px * 2.3), ptFbm(x * 2.3 + 14.0, 6, px * 2.3));
    vec4 grain = ptCells(bent, 0.95);
    vec2 h = ptHash2(grain.zw + 6.0);
    bool centre = dot(grain.zw, grain.zw) < 0.5;
    float kind = centre ? 0.1 : ptHash(grain.zw + 3.0);
    PtSurface s = ptPlain(ptGraniteTone(grain.zw, vec3(0.0)), 0.0);
    vec2 lean = (h - 0.5) * 0.7;
    float fresh = ptFbm(x * 4.0 + h * 20.0, 7, px * 4.0);
    s.height = dot(x - grain.zw, lean) * 0.5 + 0.035 * fresh;
    if (kind < 0.36) {
        // Quartz breaks in curves, like glass.
        float shell = ptFbm(x * 2.0 + 4.0, 3, px * 2.0);
        float ripple = sin(38.0 * shell + 6.0 * length(x - h));
        s.height += 0.0025 * ripple * smoothstep(0.08, 0.02, px);
        s.paint *= 0.85 + 0.45 * smoothstep(0.1, 0.7, ptFbm(x * 7.0 + 8.0, 6, px * 7.0) + 0.3);
        s.gloss = 1.0;
    } else if (kind < 0.86) {
        // Feldspar breaks flat, in steps.
        float across = dot(x, normalize(h - 0.45)) * 7.0;
        float steps = floor(across + 0.7 * ptNoise(x * 3.0));
        s.height += 0.030 * (ptHash(vec2(steps, h.x)) - 0.5);
        s.paint *= 0.90 + 0.22 * ptHash(vec2(steps, h.y)) + 0.10 * fresh;
        s.gloss = 0.5;
    } else {
        float sheets = floor(9.0 * dot(x, normalize(h - 0.55)) + 1.5 * ptNoise(x * 4.0));
        s.height += 0.05 * ptHash(vec2(sheets, h.y));
        s.paint *= 0.7 + 1.2 * ptHash(vec2(sheets, h.x));
        s.gloss = 1.4;
    }
    float crack = exp(-grain.y * 60.0);
    s.height -= 0.012 * crack;
    s.paint *= 0.82 * (1.0 - 0.25 * crack);
    return s;
}

// 17: loose stones and dust, as rough from near as from far. uv in views,
// and size the log to base two of the view, for the pattern to go by.
PtSurface ptRubble(vec2 uv, float size, float pixel, int body) {
    vec3 dust = body == 1 ? vec3(0.50, 0.235, 0.115) : vec3(0.30, 0.29, 0.275);
    PtSurface s = ptPlain(dust * (0.9 + 0.35 * ptFbm(uv * 3.0, 6, pixel * 3.0)), 0.02 * ptFbm(uv * 3.0, 6, pixel * 3.0));
    float first = ceil(-size);
    for (int k = 6; k >= -1; --k) {
        // From the finest to the coarsest, each stone lying on the smaller.
        float level = first + float(k);
        float wave = exp2(size + level) * 0.8;
        float seen = smoothstep(0.35, 1.1, wave) * smoothstep(0.35, 0.10, wave * pixel);
        if (seen <= 0.0) { continue; }
        vec2 p = ptTurn(uv, 2.1 * level) * wave;
        vec2 c = floor(p + 0.5);
        for (int j = 0; j < 4; ++j) {
            vec2 at = floor(p) + vec2(float(j % 2), float(j / 2));
            vec2 h = ptHash2(at + level * 5.0 + 100.0);
            bool middle = dot(at, at) < 0.5;
            if (h.x > 0.42 && !middle) { continue; }
            if (middle) { seen *= smoothstep(0.7, 1.4, wave); }
            vec2 q = ptTurn(p - at - (middle ? vec2(0.0) : 0.4 * (h - 0.25)), 6.28 * h.y) * vec2(1.0, 1.0 + 0.5 * h.y);
            float radius = (0.16 + 0.42 * h.y * 0.7) * mix(0.6, 1.0, seen);
            float lump = 0.22 * ptFbm(q / radius * 1.4 + h * 40.0, 5, pixel * wave / radius * 1.4);
            float d = length(q) / radius + lump;
            vec2 fallen = ptTurn(p - at - (middle ? vec2(0.0) : 0.4 * (h - 0.25)) - vec2(0.45, -0.38) * radius, 6.28 * h.y) * vec2(1.0, 1.0 + 0.5 * h.y);
            s.paint *= mix(1.0, 0.45, seen * smoothstep(1.08, 0.80, length(fallen) / radius + lump) * step(1.0, d));
            if (d < 1.0) {
                float high = radius / wave * (0.85 * sqrt(1.0 - d * d) + 0.10 * lump);
                s.height = mix(s.height, max(s.height, high), seen);
                vec3 stone = body == 1
                    ? mix(vec3(0.27, 0.135, 0.085), vec3(0.56, 0.30, 0.18), ptHash(at + 2.0))
                    : mix(vec3(0.17, 0.165, 0.16), vec3(0.47, 0.455, 0.44), ptHash(at + 2.0));
                s.paint = mix(s.paint, stone * (0.95 + 0.9 * lump), seen);
            }
        }
    }
    return s;
}

// 18: the face of a crystal, stepped at every scale. kind 0 quartz, 1 iron,
// 2 the minerals of dust.
PtSurface ptCrystal(vec2 uv, float size, float pixel, int body) {
    float level = -size;
    float whole = floor(level);
    float phase = level - whole;
    PtSurface s = ptPlain(vec3(0.0), 0.0);
    vec3 deep = body == 3 ? vec3(0.42, 0.25, 0.12) : (body == 1 ? vec3(0.30, 0.13, 0.07) : (body == 2 ? vec3(0.20, 0.20, 0.19) : vec3(0.22, 0.27, 0.32)));
    vec3 pale = body == 3 ? vec3(1.0, 0.72, 0.38) : (body == 1 ? vec3(0.70, 0.40, 0.25) : (body == 2 ? vec3(0.52, 0.51, 0.49) : vec3(0.68, 0.76, 0.82)));
    float tone = 0.0;
    float total = 0.0;
    for (int k = 0; k < 6; ++k) {
        // Faces broken in straight steps, larger ones first; new ones come in
        // as small as they can be seen, and go when they outgrow the view.
        float seed = whole + float(k);
        float wave = exp2(float(k) - phase) * 0.9;
        float seen = smoothstep(0.45, 1.4, wave) * smoothstep(0.25, 0.08, wave * pixel);
        vec2 p = ptTurn(uv, 2.0943951 * floor(3.0 * ptHash(vec2(seed, 1.0))) + 0.30) * wave + 11.0 * ptHash2(vec2(seed, 2.0));
        vec4 cell = ptCells(p * vec2(1.0, 1.7), 0.8);
        vec2 h = ptHash2(cell.zw + seed * 3.0);
        vec2 local = p * vec2(1.0, 1.7) - cell.zw;
        s.height += seen * ((h.x - 0.5) * 0.10 + dot(h - 0.5, local) * 0.85) / wave;
        tone += seen * (h.y - 0.5) / (1.0 + 0.5 * float(k));
        total += seen * exp(-cell.y / max(wave * pixel * 1.5, 0.004)) * 0.16 / (1.0 + float(k));
    }
    s.paint = mix(deep, pale, clamp(0.5 + 0.8 * tone, 0.0, 1.0)) * (1.0 - min(total, 0.6));
    s.gloss = body == 3 ? 1.6 : 1.1;
    if (body == 3) { s.paint *= 1.35; }
    return s;
}

PtSurface ptSurface(int scene, vec2 x, float w, float px, vec2 uv, float pixel, int body, int subject, float size) {
    if (scene == 5) { return ptWoods(x, px); }
    if (scene == 6) { return ptMeadow(x, px, subject); }
    if (scene == 8) { return ptFlakes(x, px); }
    if (scene == 9) { return ptCell(x, px); }
    if (scene == 10) { return ptNucleus(x, px); }
    if (scene == 11) { return ptLeaf(x, px); }
    if (scene == 12) { return ptLeafSkin(x, px); }
    if (scene == 13) { return ptChloroplasts(x, px); }
    if (scene == 14) { return ptStacks(x, px); }
    if (scene == 15) { return ptMembrane(x, px); }
    if (scene == 16) { return ptGranite(x, px); }
    PtSurface s;
    if (scene == 17) { s = ptRubble(uv, size, pixel, body); } else { s = ptCrystal(uv, size, pixel, body); }
    s.height *= w;
    return s;
}

// MARK: - Whose hand it is: someone lying on their front with a book, under a
// straw hat, in the same centimetres. Gives the distance and what is there:
// 1 shirt, 2 jeans, 3 hat, 4 its ribbon, 5 skin, 6 shoes, 7 the book.

float ptRidge(vec2 p) {
    // A rounded ridge: cloth bends, it does not fold sharp.
    float n = 2.0 * ptNoise(p) - 1.0;
    float r = 1.12 - sqrt(n * n + 0.0145);
    return r * r;
}

vec2 ptPersonShape(vec3 p) {
    // The hand lies clear of the rest.
    float clear = min(p.x + 12.5, p.y + 17.0);
    if (clear > 0.6) { return vec2(clear, 0.0); }
    vec2 best = vec2(1e3, 0.0);

    // The shirt: a back, two sleeves, and the creases between them.
    vec3 q = p * vec3(1.0, 1.0, 1.45);
    float back = ptCone(q, vec3(-35.0, -56.0, 12.5), vec3(-38.5, -88.0, 11.0), 16.5, 13.5);
    back = ptSmoothMin(back, ptCone(q, vec3(-19.0, -51.0, 13.0), vec3(-50.0, -48.5, 13.0), 8.6, 8.6), 8.0);
    back = ptSmoothMin(back, ptCone(q, vec3(-38.0, -86.0, 11.5), vec3(-39.5, -101.0, 13.5), 14.5, 16.8), 6.0) * 0.72;
    float sleeve = ptCone(p, vec3(-17.0, -51.0, 9.0), vec3(3.8, -31.0, 5.6), 7.0, 5.9);
    sleeve = ptSmoothMin(sleeve, ptCone(p, vec3(3.8, -31.0, 5.4), vec3(2.55, -21.0, 3.6), 5.7, 4.6), 2.5);
    float other = ptCone(p, vec3(-52.0, -48.0, 9.0), vec3(-68.0, -34.0, 5.8), 7.0, 5.9);
    other = ptSmoothMin(other, ptCone(p, vec3(-68.0, -34.0, 5.6), vec3(-57.5, -25.5, 4.4), 5.7, 4.7), 2.5);
    float shirt = ptSmoothMin(back, min(sleeve, other), 5.0);
    if (shirt < 3.0) {
        // Creases run from the raised arms down the back, round each elbow,
        // and across above the waist.
        vec2 w = p.xy + 5.0 * vec2(ptNoise(p.xy / 11.0), ptNoise(p.xy / 11.0 + 9.0));
        vec2 pit = w - vec2(-21.0, -58.0);
        vec2 pit2 = w - vec2(-51.0, -56.0);
        float fold = 0.95 * ptRidge(vec2(atan2(pit.y, pit.x) * 5.5, 0.045 * length(pit))) * smoothstep(46.0, 10.0, length(pit)) * smoothstep(4.0, 15.0, length(pit));
        fold += 0.95 * ptRidge(vec2(atan2(pit2.y, pit2.x) * 5.5 + 40.0, 0.045 * length(pit2))) * smoothstep(46.0, 10.0, length(pit2)) * smoothstep(4.0, 15.0, length(pit2));
        vec2 bend = w - vec2(3.0, -30.0);
        fold += 0.9 * ptRidge(vec2(atan2(bend.y, bend.x) * 3.2, 0.11 * length(bend))) * smoothstep(22.0, 7.0, length(bend)) * smoothstep(2.0, 7.0, length(bend));
        bend = w - vec2(-67.0, -33.0);
        fold += 0.9 * ptRidge(vec2(atan2(bend.y, bend.x) * 3.2, 0.11 * length(bend))) * smoothstep(22.0, 7.0, length(bend)) * smoothstep(2.0, 7.0, length(bend));
        fold += 1.0 * ptRidge(vec2(w.x / 21.0, w.y / 5.5)) * smoothstep(-70.0, -82.0, p.y);
        fold += 0.35 * ptRidge(w / vec2(7.0, 10.0) + 30.0);
        shirt -= 0.62 * fold - 0.35;
        // A rolled cuff.
        float cuff = p.y + 23.3 - 0.1 * (p.x - 2.6);
        if (p.x > -8.0) { shirt -= 0.38 * smoothstep(-0.2, 0.2, cuff) - 0.25 * exp(-cuff * cuff / 0.03); }
        // It ends in a hem that hangs over the jeans.
        shirt = max(shirt - 0.5, -97.5 - 1.4 * ptNoise(p.xy / 7.0) - 0.004 * pow(p.x + 39.0, 2.0) - p.y);
        shirt *= 0.72;
    }
    best = vec2(shirt, 1.0);

    // Jeans, creased behind the knees and where they gather at the ankle.
    if (p.y < -92.0) {
        vec3 j = p * vec3(1.0, 1.0, 1.25);
        float right = ptCone(j, vec3(-32.0, -101.0, 13.0), vec3(-28.5, -149.0, 8.8), 11.0, 7.2);
        right = ptSmoothMin(right, ptCone(j, vec3(-28.5, -149.0, 8.8), vec3(-26.0, -184.0, 8.2), 7.6, 5.6), 3.0);
        float left = ptCone(j, vec3(-47.5, -101.0, 13.0), vec3(-54.0, -149.0, 8.8), 11.0, 7.2);
        left = ptSmoothMin(left, ptCone(j, vec3(-54.0, -149.0, 8.8), vec3(-55.5, -184.0, 8.2), 7.6, 5.6), 3.0);
        float seat = ptSmoothMin(length((j - vec3(-32.0, -108.0, 14.8)) * vec3(1.0, 0.85, 1.0)) - 11.2,
                                 length((j - vec3(-47.5, -108.0, 14.8)) * vec3(1.0, 0.85, 1.0)) - 11.2, 3.0);
        float legs = ptSmoothMin(ptSmoothMin(right, left, 1.2), seat, 5.0) * 0.8;
        if (legs < 3.0) {
            vec2 w = p.xy + 4.0 * vec2(ptNoise(p.xy / 9.0 + 3.0), ptNoise(p.xy / 9.0 + 19.0));
            float near = exp(-pow((p.y + 149.0) / 9.0, 2.0)) + 0.9 * smoothstep(-168.0, -182.0, p.y) + 0.7 * exp(-pow((p.y + 121.0) / 5.0, 2.0));
            float side = p.x < -41.0 ? 1.0 : -1.0;
            legs -= 1.0 * near * ptRidge(vec2(w.x / 13.0, (w.y + 0.25 * side * w.x) / 3.6)) + 0.45 * ptRidge(w / vec2(6.0, 15.0) + 50.0) - 0.3;
            legs *= 0.72;
        }
        if (legs < best.x) { best = vec2(legs, 2.0); }
        // Canvas shoes, soles to the sky.
        float shoe = min(ptCone(p * vec3(1.0, 1.0, 0.8), vec3(-25.6, -189.0, 6.0), vec3(-24.0, -206.0, 3.8), 4.2, 4.6),
                         ptCone(p * vec3(1.0, 1.0, 0.8), vec3(-56.0, -189.0, 6.0), vec3(-59.5, -206.0, 3.8), 4.2, 4.6));
        if (shoe < best.x) { best = vec2(shoe, 6.0); }
    }

    // The neck, and the arm that is not under the hat.
    float skin = ptCone(p, vec3(-35.0, -50.0, 10.5), vec3(-35.0, -36.0, 8.0), 5.6, 5.6);
    skin = min(skin, ptCone(p, vec3(-59.0, -27.0, 4.2), vec3(-42.0, -13.0, 3.0), 4.0, 2.8));
    if (skin < best.x) { best = vec2(skin, 5.0); }

    // Hair, tied at the neck.
    float hair = ptCone(p, vec3(-35.0, -36.0, 9.5), vec3(-35.1, -45.5, 13.0), 8.2, 7.0);
    float sway = 0.9 * sin(0.21 * (p.y + 46.0));
    vec3 l = p - vec3(sway, 0.0, 0.0);
    float lock = ptCone(l, vec3(-35.1, -46.0, 17.2), vec3(-34.8, -54.0, 19.0), 2.7, 3.5);
    lock = ptSmoothMin(lock, ptCone(l, vec3(-34.8, -54.0, 19.0), vec3(-33.6, -67.0, 21.0), 3.5, 1.9), 1.5);
    lock = ptSmoothMin(lock, ptCone(l, vec3(-33.6, -67.0, 21.0), vec3(-33.0, -72.0, 21.6), 1.9, 0.5), 1.0);
    hair = ptSmoothMin(hair, lock, 1.2) - 0.35 * ptNoise(vec2((p.x - sway) * 1.6, p.y * 0.10));
    if (hair < best.x) { best = vec2(hair * 0.9, 8.0); }

    // The hat.
    vec2 h = p.xy - vec2(-35.0, -25.0);
    float far = length(h);
    if (far < 30.0) {
        float angle = atan2(h.y, h.x);
        float brim = 21.0 - 0.0065 * far * far + 0.9 * sin(2.0 * angle + 0.7) * far / 21.0 + 0.35 * sin(5.0 * angle) * smoothstep(12.0, 21.0, far);
        float hat = max(abs(p.z - brim) - 0.22, far - 20.5 - 0.3 * sin(3.0 * angle + 1.0));
        vec3 c = vec3(h / vec2(8.6, 10.4), (p.z - 20.5) / 10.5);
        float dent = 0.13 * exp(-c.x * c.x / 0.05) * smoothstep(0.95, 0.2, abs(c.y));
        float crown = (pow(pow(dot(c.xy, c.xy), 1.7) + pow(abs(c.z) + dent, 3.4), 0.2941) - 1.0) * 8.6;
        float ribbon = crown - 0.22;
        hat = ptSmoothMin(hat, crown, 0.8) * 0.75;
        if (hat < best.x) { best = vec2(hat, 3.0); }
        if (p.z < 24.3 && p.z > 20.0 && ribbon * 0.75 < best.x) { best = vec2(ribbon * 0.75, 4.0); }
    }

    // The book, open and face up.
    vec2 b = ptTurn(p.xy - vec2(-33.0, 9.0), 0.09);
    if (max(abs(b.x) - 16.0, abs(b.y) - 11.5) < 6.0) {
        float across = abs(b.x) / 15.0;
        float page = 0.35 + 1.55 * pow(max(across * (2.0 - across), 0.0), 0.5) * (1.0 - 0.45 * across);
        float book = max(max(abs(b.x) - 14.6, abs(b.y) - 10.6), p.z - page) * 0.7;
        if (book < best.x) { best = vec2(book, 7.0); }
    }
    return best;
}

float ptFigure(vec3 p) {
    float d = ptPersonShape(p).x;
    if (p.x > -16.0 && p.y > -36.0) { d = min(d, ptHandShape(p)); }
    return d;
}

// The cloth, straw and paper: paint, and a height for its threads, in centimetres.
float ptPersonCloth(int kind, vec3 p, float px, inout vec3 paint, inout float gloss) {
    float height = 0.0;
    gloss = 0.0;
    vec2 x = p.xy;
    float fibre = ptFbm(x / 0.5, 7, px / 0.5);
    if (kind == 1) {
        // Blue and white stripes, along the back and along each sleeve.
        float t = x.x > -14.0 ? dot(x - vec2(-6.0, -40.0), vec2(0.69, -0.72)) : (x.x < -58.0 ? dot(x - vec2(-61.0, -40.0), vec2(0.62, 0.78)) : x.x + 0.10 * x.y);
        t += 0.25 * ptFbm(x / 6.0, 4, px / 6.0);
        float stripe = abs(fract(t / 1.5) - 0.5) * 2.0;
        float blur = 2.0 * px / 1.5;
        float blue = mix(smoothstep(0.56 - blur, 0.56 + blur, stripe), 0.42, smoothstep(0.3, 1.2, blur));
        paint = mix(vec3(0.70, 0.70, 0.67), vec3(0.105, 0.190, 0.360), blue);
        paint *= 1.0 + 0.10 * fibre;
        // The seam of the yoke, and the hem.
        float seam = abs(x.y + 60.0 + 0.03 * (x.x + 35.0) * (x.x + 35.0) * 0.12);
        if (x.x > -54.0 && x.x < -17.0) { paint *= 1.0 - 0.35 * smoothstep(0.35 + px, 0.0, seam); height -= 0.06 * smoothstep(0.4, 0.0, seam); }
        vec2 yarn = x / 0.045;
        height += 0.004 * sin(6.2832 * yarn.x) * sin(6.2832 * yarn.y) * smoothstep(0.02, 0.008, px);
    } else if (kind == 2) {
        // Denim: a twill, worn paler on what stands out.
        float worn = 0.5 + 0.5 * ptFbm(x / 9.0, 6, px / 9.0);
        worn += 0.45 * exp(-pow((x.x + 40.0 + (x.x < -40.0 ? 11.0 : -11.0)) / 5.0, 2.0)) * smoothstep(-160.0, -110.0, x.y);
        paint = mix(vec3(0.030, 0.058, 0.130), vec3(0.150, 0.230, 0.350), clamp(worn, 0.0, 1.0));
        float twill = sin(6.2832 * (x.x + x.y) / 0.11);
        paint *= 1.0 + 0.20 * twill * smoothstep(0.05, 0.015, px) + 0.35 * fibre;
        // Seams with a double row of yellow thread, two pockets, a waistband.
        float seam = abs(x.x + 40.0) + (x.y < -118.0 ? 9.0 : 0.0);
        seam = min(seam, abs(x.y + 103.5 + 0.004 * pow(abs(x.x + 40.0), 2.0)));
        for (int i = 0; i < 2; ++i) {
            vec2 k = abs(x - vec2(i == 0 ? -31.5 : -48.5, -111.0)) - vec2(5.6, 5.8);
            seam = min(seam, abs(max(k.x, k.y)));
        }
        float thread2 = smoothstep(0.10 + px, 0.03, abs(seam - 0.28)) * min(1.0, 0.12 / px);
        paint *= 1.0 - 0.45 * smoothstep(0.35 + px, 0.0, seam);
        paint = mix(paint, vec3(0.45, 0.24, 0.06), 0.7 * thread2);
        height -= 0.10 * smoothstep(0.5, 0.0, seam);
    } else if (kind == 3 || kind == 4) {
        vec2 h = x - vec2(-35.0, -25.0);
        float far = length(h);
        float angle = atan2(h.y, h.x);
        // Plaited straw, sewn round and round from the middle.
        float turn = far / 0.80 + angle / 6.2832;
        float ring = floor(turn);
        float across = fract(turn) - 0.5;
        float along = angle * (ring + 0.5) * 0.80;
        float plait = sin(6.2832 * (along / 0.62 + 0.7 * abs(across) * 2.0 + 0.5 * ptHash(vec2(ring, 4.0))));
        float close = smoothstep(0.28, 0.06, px);
        float tone = ptNoise(vec2(along / 0.31, ring * 3.0));
        paint = mix(vec3(0.50, 0.335, 0.140), vec3(0.76, 0.590, 0.330), tone * 0.7 + 0.15 + 0.2 * fibre);
        paint *= 1.0 + close * (0.20 * plait - 0.40 * smoothstep(0.32, 0.5, abs(across)));
        height = close * (0.05 * plait * (1.0 - 2.0 * abs(across)) - 0.07 * smoothstep(0.30, 0.5, abs(across)));
        gloss = 0.35;
        if (kind == 4) { paint = vec3(0.20, 0.030, 0.035) * (1.0 + 0.25 * fibre + 0.12 * sin(6.2832 * p.z / 0.12) * smoothstep(0.05, 0.02, px)); height = 0.0; gloss = 0.5; }
    } else if (kind == 8) {
        // Strands that run back from under the hat and wave a little.
        vec2 k = vec2(x.x + 35.0 - 0.9 * sin(0.21 * (x.y + 46.0)), x.y);
        k.x -= 0.10 * (x.y + 46.0) * step(x.y, -46.0) * -0.4;
        float strand = ptFbm(vec2(k.x * 4.0 + 0.5 * ptNoise(x / 4.0), k.y * 0.14), 7, px * 4.0);
        paint = mix(vec3(0.045, 0.020, 0.009), vec3(0.250, 0.130, 0.058), clamp(0.45 + 1.1 * strand, 0.0, 1.0));
        height = 0.16 * strand;
        gloss = 1.8;
        paint = mix(paint, vec3(0.27, 0.03, 0.035), smoothstep(0.55 + px, 0.45, abs(x.y + 48.2)) * step(p.z, 40.0));
    } else if (kind == 6) {
        paint = vec3(0.62, 0.60, 0.55) * (1.0 + 0.25 * fibre);
        float tread = sin(6.2832 * x.y / 0.7) * sin(6.2832 * (x.x + 0.2 * x.y) / 0.7);
        paint *= 1.0 + 0.25 * tread * smoothstep(0.3, 0.1, px);
        height = 0.05 * tread;
    } else {
        // Paper: lines of print, too small to read.
        vec2 b = ptTurn(x - vec2(-33.0, 9.0), 0.09);
        paint = vec3(0.74, 0.70, 0.60) * (1.0 + 0.04 * fibre);
        vec2 page = vec2(abs(b.x) - 7.4, b.y);
        float row = b.y / 0.52;
        float inside = step(abs(page.x), 5.5) * step(abs(page.y), 8.6);
        vec2 at = vec2(floor(b.x / 0.13), floor(row));
        float word = step(0.24, ptNoise(vec2(b.x / 0.42, at.y * 7.0)));
        float last = step(0.86, ptHash(vec2(at.y, b.x > 0.0 ? 3.0 : 8.0))) * step(1.0, page.x * (b.x > 0.0 ? 1.0 : -1.0));
        float letter = 0.45 + 0.55 * step(0.35, ptHash(at));
        float ink = inside * word * (1.0 - last) * step(abs(fract(row) - 0.5), 0.22);
        paint *= 1.0 - ink * mix(0.34, 0.85 * letter, smoothstep(0.10, 0.03, px));
        paint *= 1.0 - 0.45 * exp(-abs(b.x) / 0.5);
    }
    return height;
}

// The skin's lines at x, in millimetres, as a slope.
vec2 ptSkinSlope(vec2 x, float px, float e, inout vec3 mark) {
    float here = 0.0;
    vec2 slope = vec2(0.0);
    for (int i = 0; i < 3; ++i) {
        vec2 aside = vec2(i == 1 ? 1.0 : 0.0, i == 2 ? 1.0 : 0.0);
        vec3 lines;
        float h = ptSkinRelief(x + e * aside, px, lines);
        if (i == 0) { here = h; mark = lines; } else { slope += aside * (h - here) / e; }
    }
    return slope;
}

// Which way the figure faces at p, felt over a distance e, and in w how much
// of the sky it sees there, looking reach centimetres out and three times that.
vec4 ptFigureFacing(vec3 p, float e, float reach) {
    vec3 n = vec3(0.0);
    float open = 1.0;
    for (int i = 0; i < 6; ++i) {
        vec3 corner = i == 0 ? vec3(1.0, -1.0, -1.0) : (i == 1 ? vec3(-1.0, -1.0, 1.0) : (i == 2 ? vec3(-1.0, 1.0, -1.0) : vec3(1.0)));
        if (i == 4) { n = normalize(n); }
        float far = i == 4 ? reach : 3.0 * reach;
        float d = ptFigure(p + (i < 4 ? e * corner : far * n));
        if (i < 4) { n += corner * d; } else { open -= 0.41 * clamp(1.0 - d / far, 0.0, 1.0); }
    }
    return vec4(n, open);
}

// 7: skin, in millimetres, going on from the hand in the scene before.
vec3 ptSkin(vec2 x, float px) {
    vec3 mark;
    vec2 slope = ptSkinSlope(x, px, 1.2 * px, mark);
    vec3 smooth3 = vec3(0.0, 0.0, 1.0);
    vec3 n = normalize(vec3(-clamp(slope, -2.0, 2.0), 1.0));
    vec3 paint = ptSkinTone(0.1 * x, 0.1 * px) * (1.0 - mark.x);
    vec3 color = ptSkinLight(paint, smooth3, n, 1.0 - 0.6 * mark.z, 1.0, 1.0 - 0.35 * mark.z);
    return mix(color, vec3(0.11, 0.065, 0.038), 0.85 * mark.y);
}

// The person on the blanket, x in metres. Where there is only the blanket the
// last number is 0, and the others say how much of the light reaches it.
vec4 ptPerson(vec2 x, float px) {
    vec2 c = x * 100.0;
    float pc = px * 100.0;
    if (c.x < -92.0 || c.x > 32.0 || c.y > 24.0 || c.y < -222.0) { return vec4(1.0, 1.0, 1.0, 0.0); }
    vec3 light = normalize(vec3(-0.58, 0.50, 0.66));
    // Straight down onto them.
    float z = (c.x < -11.0 || c.y < -15.0) ? 33.0 : 5.8;
    float d = 1.0;
    for (int i = 0; i < 72; ++i) {
        d = ptFigure(vec3(c, z));
        if (d < 0.004 || z < 0.0) { break; }
        z -= 0.88 * d;
    }
    vec3 p = vec3(c, max(z, 0.0));
    bool hit = d < 0.03 && z > 0.0;
    vec2 what = ptPersonShape(p);
    bool hand = p.x > -16.0 && p.y > -36.0 && ptHandShape(p) <= what.x;
    // The sun, and how much of it gets past.
    float shade = 1.0;
    float t = hit ? (hand ? 0.12 : 0.9) : 0.02;
    float edge = hit && !hand ? 0.45 : 0.01;
    for (int i = 0; i < 40; ++i) {
        float f = ptFigure(p + light * t);
        shade = min(shade, 0.5 + 0.5 * f / (0.035 * t + edge));
        if (shade < 0.0 || p.z + light.z * t > 33.0) { break; }
        t += clamp(f, 0.08 + 0.02 * t, 6.0);
    }
    shade = smoothstep(0.0, 1.0, clamp(shade, 0.0, 1.0));
    if (!hit) {
        float close = 1.0;
        float wide = 1.0;
        for (int i = 0; i < 2; ++i) {
            float f = ptFigure(p + vec3(0.0, 0.0, i == 0 ? 0.5 : 1.2));
            if (i == 0) { close = clamp(f / 0.9, 0.0, 1.0); } else { wide = clamp(f / 2.4, 0.0, 1.0); }
        }
        float open = (0.45 + 0.55 * close) * (0.55 + 0.45 * wide);
        // Shade keeps the blue of the sky, and near the hand a little of its colour.
        vec3 dim = vec3(0.21, 0.225, 0.26) * open + vec3(0.05, 0.018, 0.010) * (1.0 - close);
        return vec4(mix(dim, vec3(0.55 + 0.45 * open), shade), 0.0);
    }
    vec4 facing = ptFigureFacing(p, hand ? max(0.02, 0.8 * pc) : max(0.05, 0.8 * pc), hand ? 0.36 : 1.4);
    if (!hand) {
        vec3 n = facing.xyz;
        float open = facing.w;
        int kind = int(what.y + 0.5);
        if (kind == 5) {
            vec3 paint = ptSkinTone(c, pc);
            return vec4(ptSkinLight(paint, n, n, 1.0, shade, open), 1.0);
        }
        vec3 paint = vec3(0.0);
        float gloss = 0.0;
        float g = max(pc, 0.006);
        float h = 0.0;
        vec2 tilt = vec2(0.0);
        for (int i = 0; i < 3; ++i) {
            vec2 aside = vec2(i == 1 ? 1.0 : 0.0, i == 2 ? 1.0 : 0.0);
            vec3 tone;
            float high = ptPersonCloth(kind, p + vec3(g * aside, 0.0), pc, tone, gloss);
            if (i == 0) { h = high; paint = tone; } else { tilt += aside * (high - h) / g; }
        }
        n = normalize(n - vec3(clamp(tilt, -1.0, 1.0), 0.0));
        float sun = clamp((dot(n, light) + 0.06) / 1.06, 0.0, 1.0) * shade;
        vec3 sky = mix(vec3(0.10, 0.09, 0.09), vec3(0.19, 0.22, 0.29), 0.5 + 0.5 * n.z);
        vec3 middle = normalize(light + vec3(0.0, 0.0, 1.0));
        float shine = pow(max(dot(n, middle), 0.0), 22.0) * gloss * shade;
        // Light comes through thin cloth and off its fuzz at the edges.
        float fuzz = pow(1.0 - clamp(n.z, 0.0, 1.0), 3.0) * 0.12;
        return vec4(paint * (vec3(1.0, 0.95, 0.86) * 1.55 * sun + sky * open + fuzz) + vec3(1.0, 0.95, 0.85) * shine * 0.12, 1.0);
    }
    vec3 smooth3 = facing.xyz;
    float open = clamp(facing.w, 0.15, 1.0);
    // Its lines and folds, as a tilt of the surface.
    vec4 mark = vec4(0.0);
    float g = max(pc, 0.004);
    float h = 0.0;
    vec2 tilt = vec2(0.0);
    for (int i = 0; i < 3; ++i) {
        vec2 aside = vec2(i == 1 ? 1.0 : 0.0, i == 2 ? 1.0 : 0.0);
        vec4 other;
        float high = ptHandRelief(c + g * aside, pc, other);
        if (i == 0) { h = high; mark = other; } else { tilt += aside * (high - h) / g; }
    }
    vec3 lines;
    vec2 fine = ptSkinSlope(10.0 * c, 10.0 * pc, 12.0 * pc, lines);
    float skin = 1.0 - mark.z;
    vec3 n = normalize(smooth3 - vec3(clamp(tilt + skin * fine, -1.5, 1.5), 0.0));
    vec3 paint = ptSkinTone(c, pc) * (1.0 - skin * lines.x);
    paint *= mix(vec3(1.0), vec3(1.08, 0.74, 0.68), clamp(mark.x, 0.0, 1.0));
    paint = mix(paint, paint * vec3(0.74, 0.92, 1.00), 0.62 * mark.y * smoothstep(-0.3, 0.6, smooth3.z));
    float gloss = 1.0 - 0.6 * lines.z;
    if (mark.z > 0.0) {
        vec3 bed = vec3(0.66, 0.375, 0.305);
        bed = mix(bed, vec3(0.74, 0.56, 0.49), 0.75 * smoothstep(-0.52, -0.68, mark.w));
        bed = mix(bed, vec3(0.80, 0.74, 0.66), smoothstep(0.70, 0.78, mark.w));
        paint = mix(paint, bed, mark.z);
        gloss = mix(gloss, 2.6, mark.z);
    }
    vec3 color = ptSkinLight(paint, normalize(smooth3 - vec3(0.5 * tilt, 0.0)), n, gloss, shade, open);
    // Light thrown up by the blanket onto the sides of the fingers.
    color += paint * vec3(0.16, 0.05, 0.04) * (1.0 - smooth3.z) * open;
    color = mix(color, vec3(0.11, 0.065, 0.038), 0.75 * lines.y * skin * smoothstep(0.2, 0.7, smooth3.z));
    return vec4(mix(vec3(0.06, 0.03, 0.025), color, smoothstep(0.02, 0.10, smooth3.z)), 1.0);
}

vec3 ptLit(int scene, vec2 x, float w, float px, vec2 uv, float pixel, int body, int subject, float size) {
    PtSurface s = ptPlain(vec3(0.0), 0.0);
    float e = 1.5;
    vec2 slope = vec2(0.0);
    // Here, a little to the right and a little up. (In a loop, so that the
    // surfaces are written out only once when this is compiled.)
    for (int i = 0; i < 3; ++i) {
        vec2 aside = vec2(i == 1 ? e : 0.0, i == 2 ? e : 0.0);
        PtSurface a = ptSurface(scene, x + aside * px, w, px, uv + aside * pixel, pixel, body, subject, size);
        if (i == 0) { s = a; } else { slope += aside / e * (a.height - s.height) / (e * px); }
    }
    slope = clamp(slope, -3.0, 3.0);
    vec3 n = normalize(vec3(-slope, 1.0));
    vec3 light = normalize(vec3(-0.58, 0.50, 0.66));
    float sun = max(dot(n, light), 0.0);
    vec3 halfway = normalize(light + vec3(0.0, 0.0, 1.0));
    float shine = pow(max(dot(n, halfway), 0.0), 38.0) * s.gloss;
    float sky = 0.5 + 0.5 * n.y;
    vec3 color = s.paint * (vec3(1.0, 0.95, 0.86) * 1.55 * sun + mix(vec3(0.10, 0.09, 0.09), vec3(0.17, 0.20, 0.27), sky));
    return color + vec3(1.0, 0.96, 0.88) * shine * 0.32;
}

// MARK: - Solid scenes, found by walking along the ray

// The nearest point of a face-centred cubic lattice of side 1 to p.
vec3 ptFaceCentred(vec3 p) {
    vec3 best = floor(p + 0.5);
    float least = dot(p - best, p - best);
    for (int i = 0; i < 3; ++i) {
        vec3 shift = i == 0 ? vec3(0.0, 0.5, 0.5) : (i == 1 ? vec3(0.5, 0.0, 0.5) : vec3(0.5, 0.5, 0.0));
        vec3 c = floor(p - shift + 0.5) + shift;
        float d = dot(p - c, p - c);
        if (d < least) { least = d; best = c; }
    }
    return best;
}

void ptBall(inout vec2 best, float d, float kind) {
    if (d < best.x) { best = vec2(d, kind); }
}

float ptRod(vec3 p, vec3 a, vec3 b, float radius) {
    vec3 d = b - a;
    float t = clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0);
    return length(p - a - d * t) - radius;
}

// Distance to the nearest thing, and what it is: the kinds are colours below.
vec2 ptSolid(int scene, vec3 p, int subject, int body) {
    vec2 best = vec2(1e3, 0.0);
    if (scene == 20) {
        // Chromatin, in units of 10 nanometres: DNA wound on beads, the beads
        // coiled in turn.
        for (int k = 0; k < 4; ++k) {
            vec3 shift = k == 0 ? vec3(0.0) : (k == 1 ? vec3(0.0, 4.6, -3.2) : (k == 2 ? vec3(0.0, -4.4, -2.6) : vec3(0.0, 0.6, -6.8)));
            vec3 q = p - shift;
            q.xy = ptTurn(q.xy, k == 0 ? 0.35 : (k == 1 ? -0.25 : (k == 2 ? 0.75 : 1.9)));
            q.y += 0.7 * sin(0.35 * q.x + float(k));
            float along = q.x / 1.15;
            for (int i = -3; i <= 3; ++i) {
                // Six beads to a turn.
                float n = floor(along * 6.0 / 1.0 * 0.32 + 0.5) + float(i);
                float turn = n * 1.0471976 * 1.05;
                vec3 c = vec3(n / (6.0 * 0.32) * 1.15, 1.02 * cos(turn), 1.02 * sin(turn));
                if (k == 0) { c -= vec3(0.0, 0.0, 0.0); }
                vec3 v = q - c;
                float bead = length(v) - 0.40;
                ptBall(best, bead, 1.0);
                vec3 axis = normalize(vec3(0.75, 0.45 * cos(turn), 0.45 * sin(turn)));
                float lift = dot(v, axis);
                float out2 = length(v - axis * lift);
                float coil = length(vec2(out2 - 0.46, abs(lift) - 0.14)) - 0.105;
                ptBall(best, coil, 2.0);
            }
            // The thread between beads.
            float turn = along * 6.0 * 0.32 * 1.0471976 * 1.05;
            float link = length(q.yz - 0.72 * vec2(cos(turn), sin(turn))) - 0.085;
            ptBall(best, 0.6 * link, 2.0);
        }
        best.x *= 0.85;
    } else if (scene == 21) {
        // DNA, in nanometres, ten and a half steps to a turn.
        for (int i = -1; i <= 1; ++i) {
            float n = floor(p.x / 0.34 + 0.5) + float(i);
            float turn = n * 0.5984;
            vec2 h = ptHash2(vec2(n, 7.0));
            float x = 0.34 * n;
            vec3 one = vec3(x, cos(turn), sin(turn));
            vec3 two = vec3(x, cos(turn + 2.35), sin(turn + 2.35));
            ptBall(best, length(p - one) - 0.185, 3.0);
            ptBall(best, length(p - two) - 0.185, 3.0);
            vec3 a = one * vec3(1.0, 0.74, 0.74) + vec3(0.10, 0.0, 0.0);
            vec3 b = two * vec3(1.0, 0.74, 0.74) - vec3(0.10, 0.0, 0.0);
            ptBall(best, length(p - a) - 0.155, 4.0);
            ptBall(best, length(p - b) - 0.155, 4.0);
            // The outer oxygens, and the flat bases that meet in the middle.
            ptBall(best, length(p - one * vec3(1.0, 1.19, 1.19) - vec3(0.07, 0.0, 0.0)) - 0.130, 5.0);
            ptBall(best, length(p - two * vec3(1.0, 1.19, 1.19) - vec3(0.07, 0.0, 0.0)) - 0.130, 5.0);
            vec3 middle = 0.5 * (a + b) * vec3(1.0, 0.6, 0.6);
            for (int j = 0; j < 4; ++j) {
                float s = float(j) / 4.0;
                ptBall(best, length(p - mix(a, middle, 0.25 + s)) - 0.135, j == 1 || j == 3 ? 6.0 : 4.0);
                ptBall(best, length(p - mix(b, middle, 0.25 + s)) - 0.135, j == 0 || j == 3 ? 6.0 : 4.0);
            }
            // The backbone from step to step.
            float later = turn + 0.5984;
            float next = x + 0.34;
            ptBall(best, ptRod(p, one, vec3(next, cos(later), sin(later)), 0.085), 3.0);
            ptBall(best, ptRod(p, two, vec3(next, cos(later + 2.35), sin(later + 2.35)), 0.085), 3.0);
        }
        best.x *= 0.9;
    } else if (scene == 22) {
        // The head of a chlorophyll molecule, in units of 0.1 nanometres: four
        // rings of carbon round one atom of magnesium.
        ptBall(best, length(p) - 0.85, 7.0);
        for (int k = 0; k < 4; ++k) {
            float turn = 1.5707963 * float(k) + 0.2;
            vec3 q = vec3(ptTurn(p.xy, -turn), p.z);
            ptBall(best, length(q - vec3(2.05, 0.0, 0.0)) - 0.55, 6.0);
            ptBall(best, ptRod(q, vec3(0.0), vec3(2.05, 0.0, 0.0), 0.10), 8.0);
            q.y = abs(q.y);
            vec3 a = vec3(2.05, 0.0, 0.0);
            vec3 b = vec3(2.85, 1.10, 0.0);
            vec3 c = vec3(4.20, 0.68, 0.0);
            vec3 d = vec3(2.42, 2.42, 0.0);
            ptBall(best, length(q - b) - 0.52, 4.0);
            ptBall(best, length(q - c) - 0.52, 4.0);
            ptBall(best, length(q - d) - 0.52, 4.0);
            ptBall(best, ptRod(q, a, b, 0.17), 8.0);
            ptBall(best, ptRod(q, b, c, 0.17), 8.0);
            ptBall(best, ptRod(q, b, d, 0.17), 8.0);
            ptBall(best, ptRod(q, c, vec3(4.20, -0.68, 0.0), 0.17), 8.0);
            vec3 e = vec3(5.35, 1.55, 0.25);
            ptBall(best, length(q - e) - 0.50, k == 2 ? 5.0 : 4.0);
            ptBall(best, ptRod(q, c, e, 0.17), 8.0);
            ptBall(best, length(q - vec3(5.95, 2.10, 0.80)) - 0.34, 9.0);
            ptBall(best, length(q - vec3(5.95, 1.75, -0.45)) - 0.34, 9.0);
        }
        // The long tail that holds it in the membrane.
        for (int i = 0; i < 9; ++i) {
            float n = float(i);
            vec3 c = vec3(-4.6 - 1.15 * n, -3.0 - 0.75 * n + 0.42 * (fract(0.5 * n) * 4.0 - 1.0), 0.8 * sin(0.7 * n));
            ptBall(best, length(p - c) - 0.52, 4.0);
            vec3 d = vec3(-4.6 - 1.15 * (n + 1.0), -3.0 - 0.75 * (n + 1.0) + 0.42 * (fract(0.5 * (n + 1.0)) * 4.0 - 1.0), 0.8 * sin(0.7 * (n + 1.0)));
            ptBall(best, ptRod(p, c, d, 0.17), 8.0);
        }
    } else if (scene == 23) {
        if (body == 3) {
            // Iron, packed in layers as it is at the centre of the Earth.
            vec3 q = p / 0.23;
            float level = floor(q.z / 0.8165 + 0.5);
            level = min(level, 1.0);
            ptBall(best, max((q.z - 0.5) * 0.23, 0.03), 0.0);
            for (int k = -1; k <= 1; ++k) {
                float layer = level + float(k);
                if (layer > 0.5) { continue; }
                float odd = layer - 2.0 * floor(0.5 * layer);
                vec2 f = q.xy - vec2(0.0, 0.57735 * odd);
                vec2 cell = floor(vec2(f.x - 0.57735 * f.y, 1.1547 * f.y));
                for (int i = 0; i < 4; ++i) {
                    vec2 at = cell + vec2(i == 1 || i == 3 ? 1.0 : 0.0, i > 1 ? 1.0 : 0.0);
                    vec3 c = vec3(at.x + 0.5 * at.y, 0.57735 * odd + 0.866025 * at.y, layer * 0.8165);
                    ptBall(best, (length(q - c) - 0.36) * 0.23, 10.0);
                }
            }
        } else {
            // Silicon with an oxygen atom half way to each neighbour, in
            // nanometres; the way they join is right, the angles simplified.
            vec3 q = p / 0.72;
            vec3 a = ptFaceCentred(q);
            vec3 b = ptFaceCentred(q - 0.25) + 0.25;
            bool dusty = body == 1 || body == 2;
            // The crystal ends at a face; atoms are left out whole beyond it.
            ptBall(best, max((q.z - 0.13) * 0.72, 0.03), 0.0);
            if (a.z < 0.01) { ptBall(best, (length(q - a) - 0.105) * 0.72, 11.0); }
            if (b.z < 0.01) { ptBall(best, (length(q - b) - 0.105) * 0.72, dusty ? 10.0 : 11.0); }
            for (int k = 0; k < 4; ++k) {
                vec3 way = k == 0 ? vec3(1.0, 1.0, 1.0) : (k == 1 ? vec3(1.0, -1.0, -1.0) : (k == 2 ? vec3(-1.0, 1.0, -1.0) : vec3(-1.0, -1.0, 1.0)));
                vec3 c = ptFaceCentred(q - 0.125 * way) + 0.125 * way;
                if (c.z > 0.01) { continue; }
                ptBall(best, (length(q - c) - 0.125) * 0.72, 5.0);
                ptBall(best, ptRod(q, c - 0.125 * way, c + 0.125 * way, 0.026) * 0.72, 8.0);
            }
        }
    } else {
        // An atomic nucleus, in units of 10⁻¹⁵ metres: protons and neutrons.
        float many = subject == 1 ? 3.45 : (subject == 0 ? 2.75 : (body == 3 ? 4.7 : 3.65));
        vec3 q = p / 1.62;
        float level = floor(q.z / 0.8165 + 0.5);
        for (int k = -1; k <= 1; ++k) {
            float layer = level + float(k);
            float odd = layer - 2.0 * floor(0.5 * layer);
            vec2 f = q.xy - vec2(0.0, 0.57735 * odd);
            vec2 cell = floor(vec2(f.x - 0.57735 * f.y, 1.1547 * f.y));
            for (int i = 0; i < 4; ++i) {
                vec2 at = cell + vec2(i == 1 || i == 3 ? 1.0 : 0.0, i > 1 ? 1.0 : 0.0);
                vec3 c = vec3(at.x + 0.5 * at.y, 0.57735 * odd + 0.866025 * at.y, layer * 0.8165);
                if (length(c) * 1.62 > many - 0.7) { continue; }
                vec3 moved = c + 0.07 * (vec3(ptHash2(at + layer * 7.0), ptHash(at + layer * 3.0)) - 0.5);
                if (dot(c, c) < 0.01) { moved = vec3(0.0); }
                float proton = ptHash(at + layer * 5.0 + 2.0) < 0.5 || dot(c, c) < 0.01 ? 12.0 : 13.0;
                ptBall(best, (length(q - moved) - 0.54) * 1.62, proton);
            }
        }
        if (best.x > 100.0) { best.x = max(0.5, length(p) - many - 0.5); }
    }
    return best;
}

vec3 ptAtomTone(float kind) {
    int k = int(kind + 0.5);
    if (k == 1) { return vec3(0.36, 0.42, 0.72); }       // bead of protein
    if (k == 2) { return vec3(0.90, 0.56, 0.20); }       // DNA seen as a thread
    if (k == 3) { return vec3(0.95, 0.48, 0.08); }       // phosphorus
    if (k == 4) { return vec3(0.20, 0.21, 0.23); }       // carbon
    if (k == 5) { return vec3(0.80, 0.07, 0.05); }       // oxygen
    if (k == 6) { return vec3(0.10, 0.20, 0.85); }       // nitrogen
    if (k == 7) { return vec3(0.30, 0.85, 0.25); }       // magnesium
    if (k == 8) { return vec3(0.50, 0.50, 0.52); }       // bonds
    if (k == 9) { return vec3(0.85, 0.85, 0.85); }       // hydrogen
    if (k == 10) { return vec3(0.80, 0.42, 0.20); }      // iron
    if (k == 11) { return vec3(0.78, 0.68, 0.46); }      // silicon
    if (k == 12) { return vec3(0.85, 0.16, 0.10); }      // proton
    return vec3(0.36, 0.42, 0.52);                       // neutron
}

vec3 ptRound(int scene, vec2 x, float w, float px, float turn, int subject, int body, bool careful) {
    // Seen from the front with a little depth, and turning as you go in.
    float reach = scene == 20 ? 9.0 : (scene == 21 ? 1.6 : (scene == 22 ? 4.0 : (scene == 23 ? 2.4 : 6.0)));
    if (scene == 23) { reach = min(reach, 0.8 + 1.6 * w); }
    vec3 ro = vec3(x, reach);
    vec3 rd = normalize(vec3(x * 0.16 / max(w, 1e-6), -1.0));
    float lean = scene == 23 ? (body == 3 ? 0.35 : 0.42) : 0.30;
    vec3 light = normalize(vec3(-0.50, 0.62, 0.62));
    // A helix turns on its own axis, and flat things stay facing the viewer.
    float roll = 0.0;
    if (scene == 21) { roll = turn; turn = 0.0; }
    if (scene == 22) { turn = 0.55 * sin(turn); }
    if (scene == 23) { turn = 0.35 * sin(turn); }
    vec3 inwardLight = wRotateY(wRotateX(light, lean), turn);
    ro = wRotateY(wRotateX(ro - vec3(x * 0.16 / max(w, 1e-6) * reach * 1.0, 0.0), lean), turn);
    rd = wRotateY(wRotateX(rd, lean), turn);
    if (scene == 21) {
        ro.xy = ptTurn(ro.xy, 0.5);
        rd.xy = ptTurn(rd.xy, 0.5);
        inwardLight.xy = ptTurn(inwardLight.xy, 0.5);
        ro.yz = ptTurn(ro.yz, roll);
        rd.yz = ptTurn(rd.yz, roll);
        inwardLight.yz = ptTurn(inwardLight.yz, roll);
    }
    float travel = 0.0;
    vec2 hit = vec2(1e3, 0.0);
    bool found = false;
    int steps = careful ? 96 : 56;
    for (int i = 0; i < 96; ++i) {
        if (i >= steps) { break; }
        hit = ptSolid(scene, ro + rd * travel, subject, body);
        if (hit.x < 0.6 * px) { found = true; break; }
        travel += hit.x;
        if (travel > 2.1 * reach) { break; }
    }
    vec3 behind = scene == 24 ? vec3(0.010, 0.006, 0.016) : (scene == 20 ? vec3(0.040, 0.028, 0.085) : vec3(0.018, 0.026, 0.045));
    behind *= 1.4 - 0.5 * length(x) / max(w, 1e-6);
    if (!found) { return behind; }
    vec3 p = ro + rd * travel;
    float e = max(px, 1e-4);
    vec2 h = vec2(e, -e);
    vec3 n = normalize(h.xyy * ptSolid(scene, p + h.xyy, subject, body).x + h.yyx * ptSolid(scene, p + h.yyx, subject, body).x
        + h.yxy * ptSolid(scene, p + h.yxy, subject, body).x + h.xxx * ptSolid(scene, p + h.xxx, subject, body).x);
    float open = 1.0;
    if (careful) {
        float s = scene == 20 ? 0.30 : (scene == 21 ? 0.12 : (scene == 22 ? 0.40 : (scene == 23 ? 0.05 : 0.45)));
        open = clamp(0.25 + 0.55 * ptSolid(scene, p + n * s, subject, body).x / s + 0.35 * ptSolid(scene, p + n * 2.5 * s, subject, body).x / (2.5 * s), 0.0, 1.0);
    }
    vec3 color = wShade(ptAtomTone(hit.y), n, rd, inwardLight, 1.0, open);
    float shine = pow(max(dot(n, normalize(inwardLight - rd)), 0.0), 90.0);
    color = color * (0.45 + 0.55 * open) + shine * 0.45;
    // Further back is dimmer, as if through a haze.
    float depth = clamp((travel - 0.6 * reach) / (1.3 * reach), 0.0, 1.0);
    return mix(color, behind, 0.80 * depth);
}

// 25: one atom among its neighbours, in units of 10⁻¹⁰ metres. The electrons
// have no places, only chances of being found: the cloud shows the chance.
vec3 ptAtom(vec2 x, float w, float px, vec2 uv, float pixel, int subject, int body) {
    vec3 hue = subject == 1 ? vec3(0.28, 0.85, 0.42) : (subject == 0 ? vec3(0.40, 0.58, 1.0)
        : (body == 3 ? vec3(1.0, 0.55, 0.22) : vec3(0.72, 0.62, 1.0)));
    float shells = subject == 0 ? 2.0 : (body == 3 ? 4.0 : 3.0);
    float cloud = 0.0;
    float apart = body == 3 ? 2.3 : 1.6;
    for (int j = 0; j < 7; ++j) {
        float turn = 1.0471976 * float(j) + 0.3;
        vec2 c = j == 6 ? vec2(0.0) : apart * vec2(cos(turn), sin(turn));
        float r = length(x - c);
        float here = 0.95 * exp(-5.2 * r * r) + (j == 6 ? 1.0 : 0.55) * exp(-2.6 * r);
        // The inner shells, drawn close round the nucleus.
        for (int k = 1; k < 4; ++k) {
            if (float(k) >= shells) { break; }
            float size = 0.42 * exp2(-2.1 * float(k));
            here += 0.75 * exp(-r * r / (size * size));
        }
        cloud += here * (j == 6 ? 1.0 : 0.7);
    }
    float speck = ptHash(floor(uv / (1.3 * pixel)) + 5.0);
    float grain = 0.55 + 0.9 * speck * speck;
    vec3 color = vec3(0.004, 0.005, 0.012) + hue * cloud * grain * mix(0.16, 0.42, smoothstep(0.002, 0.8, w));
    // The nucleus is a point until the very end: a hundred thousand times
    // smaller than the atom, with almost all its weight.
    float d = length(uv) / pixel;
    float glow = smoothstep(1.5, 0.05, w);
    float size = max(3.5e-5 / px, 1.0);
    color += vec3(1.0, 0.78, 0.55) * glow * (1.8 * exp(-pow(d / size, 2.0)) + 0.14 * exp(-d / (6.0 + size)));
    return color;
}

// 26: a proton, in units of 10⁻¹⁵ metres: three quarks, and the storm of
// gluons that holds them.
vec3 ptProton(vec2 x, float w, float px, vec2 uv, float pixel, float turn) {
    float r = length(x);
    float edge = 0.84;
    vec3 color = vec3(0.006, 0.004, 0.012);
    float storm = 0.0;
    for (int k = 0; k < 3; ++k) {
        float wave = 1.6 * exp2(float(k) + floor(-log2(w)) * 1.0);
        vec2 q = ptTurn(x, 0.6 * turn * (float(k) - 1.0) + 2.0 * float(k)) * wave + 3.0 * float(k);
        q += 0.5 * vec2(ptNoise(q * 1.4 + turn), ptNoise(q * 1.4 + 11.0 - turn));
        storm += pow(1.0 - abs(2.0 * ptNoise(q) - 1.0), 7.0) / (1.0 + 0.4 * float(k));
    }
    float body = smoothstep(edge * 1.15, edge * 0.55, r);
    color += body * (vec3(0.42, 0.10, 0.07) * 0.75 + vec3(1.0, 0.45, 0.20) * storm * 0.45) * mix(0.42, 1.0, smoothstep(0.02, 0.8, w));
    color += vec3(1.0, 0.40, 0.25) * 0.25 * exp(-pow((r - edge) / 0.12, 2.0));
    for (int k = 0; k < 3; ++k) {
        // The first sits at the centre, to be looked for as closely as you like.
        float a = turn + 2.4 * float(k);
        vec2 at = k == 0 ? vec2(0.0) : 0.46 * vec2(cos(a), sin(a));
        vec2 v = (x - at);
        float d = length(v) / px;
        vec3 tone = k == 0 ? vec3(1.0, 0.25, 0.20) : (k == 1 ? vec3(0.25, 1.0, 0.35) : vec3(0.30, 0.45, 1.0));
        color += tone * (1.6 * exp(-d * d / 14.0) + 0.40 * exp(-d / 13.0)) + 0.9 * exp(-d * d / 4.0);
        // Strings of force between them.
        float b = turn + 2.4 * float(k + 1);
        vec2 to = k == 2 ? vec2(0.0) : 0.46 * vec2(cos(b), sin(b));
        float line = ptSegment(x + 0.05 * vec2(ptNoise(x * 7.0 + turn), ptNoise(x * 7.0 + 8.0)) - 0.025, at, to);
        color += vec3(1.0, 0.75, 0.45) * 0.35 * exp(-line / max(0.028, 1.5 * px)) * body;
    }
    return color;
}

vec3 ptScene(int scene, float w, vec2 uv, float pixel, float turn, float size, WorldUniforms u) {
    int body = int(u.v[1].y + 0.5);
    int subject = int(u.v[1].z + 0.5);
    bool careful = u.camera.w > 1.5;
    vec2 x = uv * w;
    float px = pixel * w;
    // What lies in the clearing can be made out from further off.
    if (scene == 5 && px < 0.35 && max(abs(x.x + 0.18), 0.7 * abs(x.y + (subject == 0 ? 0.86 : 0.0))) < 1.15) { scene = 6; }
    if (scene == 0) { return ptUniverse(x, w, px); }
    if (scene == 1) { return ptMilkyWay(x, w, px, uv, pixel); }
    if (scene == 2) { return ptNearStars(uv, w, px, pixel); }
    if (scene == 3) { return ptPlanets(x, w, px, uv, pixel, body); }
    if (scene == 4) { return ptBody(x, w, px, uv, pixel, body, size, careful); }
    if (scene == 7) { return ptSkin(x, px); }
    if (scene < 20) {
        vec4 person = scene == 6 && subject == 0 ? ptPerson(x, px) : vec4(1.0, 1.0, 1.0, 0.0);
        if (person.w > 0.5) { return person.xyz; }
        return person.xyz * ptLit(scene, x, w, px, uv, pixel, body, subject, size);
    }
    if (scene < 25) { return ptRound(scene, x, w, px, turn, subject, body, careful); }
    if (scene == 25) { return ptAtom(x, w, px, uv, pixel, subject, body); }
    return ptProton(x, w, px, uv, pixel, turn);
}

vec4 powersOfTenFragment(vec4 inPosition, WorldUniforms u) {

    vec2 screen;
    vec2 uv = wViewCoordinates(inPosition, u.resolutionAndCone, screen);
    float pixel = 2.0 / min(u.resolutionAndCone.x, u.resolutionAndCone.y);
    vec2 place = uv - u.v[2].xy;
    float share = clamp(u.v[1].x, 0.0, 1.0);
    vec3 color = vec3(0.0);
    vec3 sum = vec3(0.0);
    // The scene at this scale, or two of them while one gives way to the
    // next. At rest, dots on an edge are looked at twice more, to smooth it.
    for (int k = 0; k < 6; ++k) {
        bool second = (k % 2) == 1;
        float weight = second ? share : 1.0 - share;
        if (weight >= 0.004) {
            vec4 which = second ? u.v[0].zwzw : u.v[0];
            vec2 aside = k < 2 ? vec2(0.0) : (k < 4 ? vec2(0.31, 0.17) : vec2(-0.17, -0.31));
            sum += weight * ptScene(int(which.x + 0.5), which.y, place + pixel * aside, pixel,
                                    second ? u.v[3].x : u.v[2].z, second ? u.v[3].y : u.v[2].w, u);
        }
        if (k == 1) {
            color = sum;
            vec3 change = fwidth(sqrt(max(color, vec3(0.0))));
            if (u.camera.w < 1.5 || max(change.x, max(change.y, change.z)) < 0.07) { break; }
        }
        if (k == 5) { color = sum / 3.0; }
    }
    if (u.v[1].w > 0.0) {
        // The next step in, marked as in the film.
        vec2 q = abs(place);
        float line = abs(max(q.x, q.y) - u.v[1].w);
        color = mix(color, vec3(1.0), 0.75 * smoothstep(1.3 * pixel, 0.5 * pixel, line));
    }
    color *= 1.0 - 0.20 * dot(screen, screen);
    color = wToneMap(color);
    if (u.budget.z > 0.5) {
        float grey = dot(color, vec3(0.30, 0.59, 0.11));
        color = vec3(grey);
    }
    return vec4(color, 1.0);
}

uniform WorldUniforms U;
out vec4 fragColor;

void main() {
    // Metal counts rows from the top.
    vec4 position = vec4(gl_FragCoord.x, U.resolutionAndCone.y - gl_FragCoord.y, 0.0, 1.0);
    fragColor = vec4(powersOfTenFragment(position, U).rgb, 1.0);
}
`;
