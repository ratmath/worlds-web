// BlackHole.metal in GLSL, written by make-shaders.py from the app's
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


// Orbiting a black hole that does not spin (Schwarzschild's), drawn by
// following each ray of light backwards from the eye.
//
// Lengths are in units of the hole's own radius r_s = 2GM ⁄ c². A ray of
// light round such a hole moves exactly like a particle pulled inward with
//     a = −(3 ⁄ 2) h² x ⁄ |x|⁵,     h = |x × v|,
// which is Einstein's equation for light, u″ + u = (3 ⁄ 2) u² with u = 1 ⁄ r,
// written as a motion. The disc lies in the plane y = 0. Its gas goes round at
// Ω = √(1 ⁄ 2r³), and its light arrives with its frequency multiplied by
//     g = √(1 − 3 ⁄ 2r) ⁄ (1 − Ω b) ⁄ √(1 − 1 ⁄ R),
// where b is the ray's angular momentum about the axis and R is where the eye
// is. BlackHoleWorld.swift works the same numbers out.
//
// v[0]: how much light is bent (1 = as it is), disc on, Doppler on, sky (0 stars, 1 globe)
// v[1]: disc's inner and outer radius, temperature (kelvin), gas moving
// v[2]: map (1 while the explorer shows a path), exposure

float bhHash(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.x + p.y) * p.z);
}

float bhNoise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = p - i;
    f = f * f * (3.0 - 2.0 * f);
    float a = mix(bhHash(i), bhHash(i + vec3(1.0, 0.0, 0.0)), f.x);
    float b = mix(bhHash(i + vec3(0.0, 1.0, 0.0)), bhHash(i + vec3(1.0, 1.0, 0.0)), f.x);
    float c = mix(bhHash(i + vec3(0.0, 0.0, 1.0)), bhHash(i + vec3(1.0, 0.0, 1.0)), f.x);
    float d = mix(bhHash(i + vec3(0.0, 1.0, 1.0)), bhHash(i + vec3(1.0, 1.0, 1.0)), f.x);
    return mix(mix(a, b, f.y), mix(c, d, f.y), f.z);
}

float bhClouds(vec3 p) {
    float total = 0.0;
    float weight = 0.5;
    for (int i = 0; i < 5; ++i) {
        total += weight * bhNoise(p);
        p = p * 2.03 + 17.1;
        weight *= 0.5;
    }
    return total;
}

// The colour of a glowing body, in linear light (Tanner Helland's fit).
vec3 bhGlow(float kelvin) {
    float t = clamp(kelvin, 600.0, 40000.0) / 100.0;
    float r = t <= 66.0 ? 1.0 : saturate(1.292936 * pow(t - 60.0, -0.1332047592));
    float g = t <= 66.0 ? saturate(0.390081579 * log(t) - 0.631841444)
                        : saturate(1.129890861 * pow(t - 60.0, -0.0755148492));
    float b = t >= 66.0 ? 1.0 : (t <= 19.0 ? 0.0 : saturate(0.543206789 * log(t - 10.0) - 1.19625408914));
    return pow(vec3(r, g, b), vec3(2.2)) * smoothstep(500.0, 1700.0, kelvin);
}

// One layer of stars: a point in some of the cells of a cube of cells that
// the sphere of directions passes through.
vec3 bhStars(vec3 d, float cells, float rarity, float size) {
    vec3 p = d * cells;
    vec3 i = floor(p);
    vec3 light = vec3(0.0);
    float pick = bhHash(i + 7.7);
    if (pick > rarity) {
        vec3 place = i + 0.25 + 0.5 * vec3(bhHash(i + 1.3), bhHash(i + 2.9), bhHash(i + 4.1));
        float away = length(p - normalize(place) * dot(p, normalize(place)));
        float glow = exp(-away * away / (size * size));
        float strength = pow((pick - rarity) / (1.0 - rarity), 3.0);
        light = bhGlow(mix(3200.0, 11000.0, bhHash(i + 9.2))) * glow * (0.15 + 3.0 * strength);
    }
    return light;
}

vec3 bhSky(vec3 d, float kind) {
    if (kind > 0.5) {
        // A globe of coloured squares, to show what the bending does to it.
        float turn = atan2(d.z, d.x) / 6.2831853;
        float rise = asin(clamp(d.y, -1.0, 1.0)) / 3.1415927;
        vec2 cell = vec2(turn * 24.0, (rise + 0.5) * 12.0);
        vec2 f = fract(cell);
        float dark = fmod(floor(cell.x) + floor(cell.y) + 48.0, 2.0);
        vec3 tint = wEnamel(turn + 0.5);
        float edge = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
        return tint * (dark < 0.5 ? 0.42 : 0.16) * (0.55 + 0.45 * smoothstep(0.0, 0.06, edge));
    }
    vec3 color = bhStars(d, 26.0, 0.80, 0.030) * 1.3;
    color += bhStars(d.zxy, 61.0, 0.72, 0.055) * 0.55;
    // The band of a galaxy seen from inside, crossed by dark lanes.
    vec3 axis = normalize(vec3(0.35, 0.80, 0.48));
    float height = dot(d, axis);
    float clouds = bhClouds(d * 3.2);
    float lanes = smoothstep(0.40, 0.66, bhClouds(d * 6.5 + 5.0) - 0.9 * abs(height));
    float band = exp(-14.0 * height * height) * (0.25 + 1.25 * clouds * clouds);
    float core = exp(-3.0 * (1.0 - dot(d, normalize(cross(axis, vec3(0.2, 0.1, 1.0))))));
    vec3 glow = mix(vec3(0.10, 0.12, 0.22), vec3(0.42, 0.28, 0.17), core);
    color += glow * band * (1.0 - 0.75 * lanes) * (0.45 + 1.2 * core);
    color += vec3(0.0012, 0.0016, 0.0035);
    return color;
}

// The disc's gas: streaks drawn out along its orbits.
float bhStreaks(float r, float angle, float seed) {
    vec3 p = vec3(r * 3.1 + seed, 2.1 * cos(angle), 2.1 * sin(angle));
    float broad = bhClouds(p);
    float fine = bhNoise(vec3(r * 17.0, 5.0 * cos(angle), 5.0 * sin(angle)) + seed);
    return saturate(0.25 + 1.5 * (broad - 0.28) + 0.35 * (fine - 0.5));
}

vec4 blackHoleFragment(vec4 inPosition, WorldUniforms u) {

    vec2 screen;
    vec2 uv = wViewCoordinates(inPosition, u.resolutionAndCone, screen);
    float bend = u.v[2].x > 0.5 ? 0.0 : saturate(u.v[0].x);
    float inner = u.v[1].x;
    float outer = u.v[1].y;
    float seconds = u.v[1].w > 0.5 ? u.focus.w : 0.0;

    vec3 eye = wRotateY(wRotateX(vec3(0.0, 0.0, u.camera.z), u.camera.y), u.camera.x) + u.focus.xyz;
    vec3 look = wRotateY(wRotateX(normalize(vec3(uv * 0.72, -1.65)), u.camera.y), u.camera.x);

    // What the eye measures as a direction, in the hole's own coordinates:
    // lengths toward the hole are drawn out by 1 ⁄ √(1 − 1 ⁄ r).
    float start = max(length(eye), 1.02);
    vec3 up = eye / start;
    float clock = sqrt(max(1.0 - bend / start, 0.02));
    vec3 x = eye;
    vec3 v = look - up * dot(look, up) * (1.0 - clock);
    vec3 momentum = cross(x, v);
    float h2 = dot(momentum, momentum);
    float axial = momentum.y / clock;

    float far = max(1.6 * start, 34.0);
    vec3 color = vec3(0.0);
    float through = 1.0;
    bool fell = false;
    bool escaped = false;
    int maxSteps = int(u.budget.x);
    for (int i = 0; i < 240; ++i) {
        if (i >= maxSteps) { break; }
        float r2 = dot(x, x);
        float r = sqrt(r2);
        if (r < 1.0) { fell = true; break; }
        if (r > far && dot(x, v) > 0.0) { escaped = true; break; }
        // Short steps near the hole, where the path turns fastest.
        float h = clamp(0.055 * r + 0.012 * (r - 1.0) * r, 0.03, 0.12 * r + 0.3) / max(length(v), 0.2);
        vec3 pull = -1.5 * bend * h2 * x / (r2 * r2 * r);
        vec3 mid = v + 0.5 * h * pull;
        vec3 next = x + h * mid;
        float n2 = dot(next, next);
        vec3 pullNext = -1.5 * bend * h2 * next / (n2 * n2 * sqrt(n2));

        if (u.v[0].y > 0.5 && x.y * next.y < 0.0) {
            // Through the plane of the disc.
            float s = x.y / (x.y - next.y);
            vec3 p = mix(x, next, s);
            float ring = length(p.xz);
            if (ring > inner && ring < outer) {
                float spin = sqrt(0.5 / (ring * ring * ring));
                float angle = atan2(p.z, p.x);
                // The gas winds up as the inside overtakes the outside, so
                // two pictures of it are faded into each other in turn.
                float beat = seconds / 14.0;
                float a = fract(beat);
                float b = fract(beat + 0.5);
                float gasA = bhStreaks(ring, angle + spin * 9.0 * (a - 0.5) * 14.0 * 0.6, floor(beat) * 3.7);
                float gasB = bhStreaks(ring, angle + spin * 9.0 * (b - 0.5) * 14.0 * 0.6, floor(beat + 0.5) * 3.7 + 1.9);
                float gas = mix(gasB, gasA, 1.0 - abs(2.0 * a - 1.0));
                float edge = smoothstep(inner, inner * 1.12, ring) * (1.0 - smoothstep(0.62 * outer, outer, ring));
                float cover = edge * saturate(0.25 + 1.1 * gas) * 0.97;

                float shift = 1.0;
                if (u.v[0].z > 0.5) {
                    shift = sqrt(max(1.0 - 1.5 / ring, 0.02)) / max(1.0 + spin * axial, 0.05) / clock;
                }
                float warmth = pow(inner / ring, 0.75) * pow(max(1.0 - 0.92 * sqrt(inner / ring), 0.02), 0.25) * 1.45;
                float kelvin = u.v[1].z * warmth * shift;
                float power = pow(warmth, 3.0) * pow(shift, 4.0);
                vec3 fire = bhGlow(kelvin) * power * (0.18 + 1.35 * gas * gas) * u.v[2].y;
                color += through * cover * fire;
                through *= 1.0 - cover;
                if (through < 0.01) { break; }
            }
        }
        v = mid + 0.5 * h * pullNext;
        x = next;
    }
    if (!fell && through > 0.01) {
        color += through * bhSky(normalize(v), u.v[0].w);
    }

    if (u.v[2].x > 0.5) {
        // The map: the hole as a plain dark ball, and the light's path.
        color *= 0.35;
        float ball = wSphereHit(eye, look, vec3(0.0), 1.0);
        float surface = 1e20;
        if (ball > 0.0) {
            vec3 n = normalize(eye + look * ball);
            color = vec3(0.012, 0.014, 0.022) + vec3(0.10, 0.16, 0.34) * pow(1.0 + dot(n, look), 3.0);
            surface = ball;
        }
        // The sphere where light can circle, at r = 3 ⁄ 2.
        float photon = wSphereHit(eye, look, vec3(0.0), 1.5);
        if (photon > 0.0) {
            vec3 n = normalize(eye + look * photon);
            color += vec3(0.30, 0.17, 0.05) * pow(1.0 + dot(n, look), 4.0);
        }
        color = wDrawMarkers(color, eye, look, normalize(-look + vec3(0.2, 0.8, 0.1)), surface, int(u.budget.w));
    }
    float vignette = 1.0 - 0.16 * dot(screen, screen);
    return vec4(wToneMap(color * vignette), 1.0);
}

uniform WorldUniforms U;
out vec4 fragColor;

void main() {
    // Metal counts rows from the top.
    vec4 position = vec4(gl_FragCoord.x, U.resolutionAndCone.y - gl_FragCoord.y, 0.0, 1.0);
    fragColor = vec4(blackHoleFragment(position, U).rgb, 1.0);
}
`;
