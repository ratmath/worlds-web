// Hopf.metal in GLSL, written by make-shaders.py from the app's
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


// The Hopf fibration: all of the three-dimensional sphere filled with
// circles, one for each point of an ordinary sphere, every two of them linked.
//
// A point p of our space stands for the point
//     (2p, |p|² − 1) ⁄ (|p|² + 1)
// of the sphere in four dimensions (stereographic projection). Written as two
// complex numbers z₁ and z₂, Hopf's map sends it to the point
//     (2 z̄₁ z₂, |z₁|² − |z₂|²)
// of an ordinary sphere, and the points sent to one place form a circle. The
// distance from p to the circle over q is half the angle between q and where
// p is sent, stretched by (1 + |p|²) ⁄ 2 when it is brought into our space.
//
// v[0]: pattern (0 nested tori, 1 one torus, 2 a loop, 3 all over), circles in a ring, rings, latitude
// v[1]: turn in four dimensions (two angles), thickness, how far out to draw
// v[2]: explorer's point on the ordinary sphere (xyz), 1 if it is shown
// v[3]: second point (xyz), 1 if it is shown

#define WORLD_STEP_SCALE 0.62
#define WORLD_FLOOR_HEIGHT (-1.02 * worldBoundRadius(P))

// Where a point of our space is sent on the ordinary sphere.
vec3 hopfMap(vec3 p, WorldValues P) {
    float r2 = dot(p, p);
    vec4 s = vec4(2.0 * p.x, 2.0 * p.z, 2.0 * p.y, r2 - 1.0) / (r2 + 1.0);
    // A turn in four dimensions, before the circles are looked for.
    float c = cos(P.v[1].x);
    float n = sin(P.v[1].x);
    s = vec4(s.x, c * s.y - n * s.w, s.z, n * s.y + c * s.w);
    c = cos(P.v[1].y);
    n = sin(P.v[1].y);
    s = vec4(c * s.x - n * s.z, s.y, n * s.x + c * s.z, s.w);
    return vec3(2.0 * (s.x * s.z + s.y * s.w),
                  dot(s.xy, s.xy) - dot(s.zw, s.zw),
                  2.0 * (s.x * s.w - s.y * s.z));
}

// The nearest of the chosen points of the ordinary sphere to h: the cosine of
// the angle to it, and the point.
vec4 hopfNearest(vec3 h, WorldValues P) {
    int pattern = int(P.v[0].x + 0.5);
    float count = max(P.v[0].y, 1.0);
    float turn = atan2(h.z, h.x);
    vec4 best = vec4(-2.0, 0.0, 1.0, 0.0);
    if (pattern == 2) {
        // A wavy loop round the sphere.
        for (int k = -3; k <= 3; ++k) {
            float a = (floor(turn / 6.2831853 * count + 0.5) + float(k)) * 6.2831853 / count;
            float lift = P.v[0].w + 0.45 * sin(3.0 * a);
            vec3 q = vec3(cos(lift) * cos(a), sin(lift), cos(lift) * sin(a));
            float d = dot(q, h);
            if (d > best.x) { best = vec4(d, q); }
        }
        return best;
    }
    if (pattern == 3) {
        // Spread evenly, on a spiral from pole to pole.
        for (int k = 0; k < 24; ++k) {
            if (float(k) >= count) { break; }
            float y = 1.0 - (2.0 * float(k) + 1.0) / count;
            float a = 2.3999632 * float(k);
            float across = sqrt(1.0 - y * y);
            vec3 q = vec3(across * cos(a), y, across * sin(a));
            float d = dot(q, h);
            if (d > best.x) { best = vec4(d, q); }
        }
        return best;
    }
    int rings = pattern == 1 ? 1 : int(P.v[0].z + 0.5);
    for (int k = 0; k < 5; ++k) {
        if (k >= rings) { break; }
        float lift = pattern == 1 ? P.v[0].w
            : (rings == 1 ? 0.0 : mix(-0.62, 0.98, float(k) / float(rings - 1)));
        float offset = float(k) * 0.5;
        float a = (floor(turn / 6.2831853 * count - offset + 0.5) + offset) * 6.2831853 / count;
        vec3 q = vec3(cos(lift) * cos(a), sin(lift), cos(lift) * sin(a));
        float d = dot(q, h);
        if (d > best.x) { best = vec4(d, q); }
    }
    return best;
}

vec3 hopfColour(vec3 q, int palette) {
    float turn = atan2(q.z, q.x) / 6.2831853;
    if (palette == 1) {
        // By height on the ordinary sphere, so each torus has one colour.
        return wEnamel(0.20 + 0.42 * (asin(clamp(q.y, -1.0, 1.0)) / 3.1415927 + 0.5) + 0.02 * sin(6.2831853 * turn * 3.0));
    }
    if (palette == 2) { return vec3(0.80, 0.78, 0.74); }
    vec3 hue = wCosinePalette(turn, vec3(0.50, 0.42, 0.45), vec3(0.46, 0.40, 0.42),
                                vec3(1.0), vec3(0.0, 0.33, 0.62));
    float lift = q.y;
    return mix(hue, lift > 0.0 ? vec3(0.95, 0.90, 0.80) : hue * 0.35, 0.38 * abs(lift));
}

float worldBoundRadius(WorldValues P) {
    return P.v[1].w;
}

WorldSample worldField(vec3 p, WorldValues P) {
    float r2 = dot(p, p);
    vec3 h = hopfMap(p, P);
    vec4 nearest = hopfNearest(h, P);
    float stretch = 0.5 * (1.0 + r2);
    float angle = acos(clamp(nearest.x, -1.0, 1.0));
    // The tubes keep their thickness on the sphere in four dimensions, up to
    // a point, and are drawn to a point where the picture ends.
    float reach = P.v[1].w;
    float taper = smoothstep(reach, 0.72 * reach, sqrt(r2));
    float thick = P.v[1].z * min(stretch, 2.6) * taper;
    WorldSample s;
    s.distance = 0.5 * angle * stretch - thick;
    s.trap = vec4(nearest.yzw, 0.0);
    for (int i = 0; i < 2; ++i) {
        vec4 chosen = P.v[2 + i];
        if (chosen.w > 0.5) {
            float d = 0.5 * acos(clamp(dot(h, chosen.xyz), -1.0, 1.0)) * stretch - thick * 1.7 - 0.006 * stretch;
            if (d < s.distance) {
                s.distance = d;
                s.trap = vec4(chosen.xyz, float(i + 1));
            }
        }
    }
    return s;
}

vec3 worldAlbedo(vec3 p, WorldSample s, int palette, WorldValues P) {
    if (s.trap.w > 1.5) { return vec3(1.0, 0.42, 0.06); }
    if (s.trap.w > 0.5) { return vec3(1.0, 0.98, 0.92); }
    return hopfColour(s.trap.xyz, palette);
}

// The ordinary sphere, in the corner of the picture, with a dot for every
// circle that is drawn.
vec3 hopfInset(vec3 color, vec2 uv, vec2 extent, float yaw, float pitch, int palette, WorldValues P) {
    vec2 centre = vec2(-extent.x + 0.34, extent.y - (extent.x > extent.y ? 0.50 : 0.62));
    float size = 0.23;
    vec2 q = (uv - centre) / size;
    float r2 = dot(q, q);
    float shade = 0.55 * smoothstep(1.9, 0.9, r2);
    color *= 1.0 - shade;
    if (r2 >= 1.0) { return color + vec3(0.05, 0.07, 0.11) * smoothstep(1.10, 1.0, r2); }
    vec3 n = vec3(q, sqrt(1.0 - r2));
    vec3 world = wRotateY(wRotateX(n, pitch), yaw);
    vec3 ball = vec3(0.030, 0.038, 0.060) + vec3(0.10, 0.13, 0.20) * pow(1.0 - n.z, 2.0);
    // Lines of latitude and longitude.
    float lat = asin(clamp(world.y, -1.0, 1.0)) / 0.5235988;
    float lon = atan2(world.z, world.x) / 0.5235988;
    float line = max(smoothstep(0.06, 0.0, abs(lat - floor(lat + 0.5))),
                     smoothstep(0.06, 0.0, abs(lon - floor(lon + 0.5)) * sqrt(max(1.0 - world.y * world.y, 0.0))));
    ball += 0.035 * line;
    vec4 nearest = hopfNearest(world, P);
    float dotSize = 0.085;
    float away = acos(clamp(nearest.x, -1.0, 1.0));
    ball = mix(ball, hopfColour(nearest.yzw, palette) * 1.1, smoothstep(dotSize, dotSize * 0.72, away));
    for (int i = 0; i < 2; ++i) {
        vec4 chosen = P.v[2 + i];
        if (chosen.w > 0.5) {
            float d = acos(clamp(dot(world, chosen.xyz), -1.0, 1.0));
            ball = mix(ball, i == 0 ? vec3(1.2) : vec3(1.2, 0.45, 0.06), smoothstep(0.13, 0.10, d));
        }
    }
    return mix(color, ball, smoothstep(1.0, 0.94, r2));
}
#define WORLD_INSET hopfInset

#ifndef WORLD_STEP_SCALE
#define WORLD_STEP_SCALE 0.9
#endif

float wFieldDistance(vec3 p, WorldValues P) {
    return worldField(p, P).distance;
}

vec3 wFieldNormal(vec3 p, WorldValues P, float e) {
    vec2 h = vec2(e, -e);
    vec3 gradient =
        h.xyy * wFieldDistance(p + h.xyy, P) +
        h.yyx * wFieldDistance(p + h.yyx, P) +
        h.yxy * wFieldDistance(p + h.yxy, P) +
        h.xxx * wFieldDistance(p + h.xxx, P);
    float gradientLength = length(gradient);
    return isfinite(gradientLength) && gradientLength > 1e-12
        ? gradient / gradientLength
        : vec3(0.0, 0.0, 1.0);
}

// scale shrinks the absolute step sizes as the camera moves in, so shadows
// keep the same apparent softness at every zoom level.
float wSoftShadow(vec3 origin, vec3 direction, WorldValues P, int steps, float scale) {
    float result = 1.0;
    float travel = 0.025 * scale;
    int shadowSteps = min(steps, 40);
    for (int i = 0; i < shadowSteps; ++i) {
        float h = wFieldDistance(origin + direction * travel, P);
        if (!isfinite(h)) { break; }
        result = min(result, 14.0 * h / travel);
        travel += clamp(h, 0.008 * scale, 0.14);
        if (h < 0.0004 * scale || travel > 5.0) { break; }
    }
    return clamp(result, 0.0, 1.0);
}

float wAmbientOcclusion(vec3 p, vec3 n, WorldValues P, float scale) {
    float occlusion = 0.0;
    float weight = 1.0;
    for (int i = 1; i <= 5; ++i) {
        float h = scale * float(i);
        float d = wFieldDistance(p + n * h, P);
        occlusion += max(h - d, 0.0) / scale * weight;
        weight *= 0.62;
    }
    return clamp(1.0 - 0.33 * occlusion, 0.0, 1.0);
}

// MARK: - Studio floor
//
// A dark floor under the shape, ruled faintly every half unit, lit in a pool
// that fades into the background, and shaded where the shape stands over it,
// so the shape sits somewhere instead of floating in the dark. A world may
// set WORLD_FLOOR_HEIGHT (by default just under its bounding sphere), or
// define WORLD_NO_FLOOR.

#ifndef WORLD_FLOOR_HEIGHT
#define WORLD_FLOOR_HEIGHT (-worldBoundRadius(P))
#endif

vec3 wStudioFloor(vec3 color, vec3 ro, vec3 rd, float surfaceTravel, float cone, WorldValues P) {
#ifdef WORLD_NO_FLOOR
    return color;
#else
    float floorY = WORLD_FLOOR_HEIGHT;
    if (rd.y > -1e-4 || ro.y <= floorY) { return color; }
    float t = (floorY - ro.y) / rd.y;
    if (t >= surfaceTravel) { return color; }
    vec3 f = ro + rd * t;
    float radius = worldBoundRadius(P);
    float r = length(f.xz) / radius;
    float pool = exp(-0.42 * r * r);
    if (pool < 0.004) { return color; }

    // Shade: how close the shape comes above this point, at three heights.
    float shade = 1.0;
    for (int i = 0; i < 3; ++i) {
        float h = radius * (i == 0 ? 0.07 : (i == 1 ? 0.25 : 0.7));
        float d = wFieldDistance(f + vec3(0.0, h, 0.0), P);
        if (isfinite(d)) { shade *= 0.30 + 0.70 * smoothstep(0.0, 1.0, saturate(d / h)); }
    }

    // Fine rules, faded out before they are too fine for the pixels.
    float px = cone * t / max(0.12, -rd.y);
    vec2 cell = abs(fract(f.xz * 2.0 + 0.5) - 0.5) * 0.5;
    float line = 1.0 - smoothstep(0.0, 1.5 * px, min(cell.x, cell.y));
    line *= 1.0 - smoothstep(0.03, 0.09, px);
    float graze = pow(1.0 - saturate(-rd.y), 3.0);
    vec3 ground = vec3(0.050, 0.054, 0.070) * (0.55 + 0.45 * pool) + vec3(0.03, 0.04, 0.06) * graze;
    ground += vec3(0.035, 0.045, 0.075) * line;
    ground *= shade;
    return mix(color, ground, pool);
#endif
}

// MARK: - Windowed renderer

vec4 hopfFragment(vec4 inPosition, WorldUniforms u) {

    vec2 screen;
    vec2 uv = wViewCoordinates(inPosition, u.resolutionAndCone, screen);

    float yaw = u.camera.x;
    float pitch = u.camera.y;
    int quality = int(u.camera.w);
    int maxSteps = int(u.budget.x);
    int shadowSteps = int(u.budget.y);
    int palette = int(u.budget.z);

    WorldValues P;
    for (int i = 0; i < 8; ++i) { P.v[i] = u.v[i]; }

    vec3 rayOrigin = wRotateY(wRotateX(vec3(0.0, 0.0, u.camera.z), pitch), yaw)
        + u.focus.xyz;
    vec3 rayDirection = wRotateY(wRotateX(normalize(vec3(uv * 0.72, -1.65)), pitch), yaw);
    // The key light travels with the camera so close-up views are never unlit.
    vec3 lightDirection = wRotateY(wRotateX(normalize(vec3(-0.55, 0.70, 0.55)), pitch), yaw);

    float vignette = 1.0 - 0.28 * dot(screen, screen);
    vec3 color = wBackground(rayDirection);
    float surfaceTravel = 1e20;

    vec2 bounds = wBoundingSphere(rayOrigin, rayDirection, worldBoundRadius(P));
    if (bounds.y > 0.0) {
        float travel = max(bounds.x, 0.0);
        float maximumTravel = bounds.y;
        #ifdef WORLD_DETAIL
        P = WORLD_DETAIL(P, rayOrigin, rayDirection,
                         0.873 / min(u.resolutionAndCone.x, u.resolutionAndCone.y));
        #endif
        float cone = u.resolutionAndCone.z;
        WorldSample smp;
        bool hit = false;
        int steps = 0;
        float threshold = 1e-6;

        for (; steps < maxSteps; ++steps) {
            vec3 p = rayOrigin + rayDirection * travel;
            smp = worldField(p, P);
            if (!isfinite(smp.distance)) { break; }
            // The hit tolerance follows the width of a pixel at this depth, so
            // detail sharpens automatically as the camera approaches.
            threshold = max(cone * travel, 1e-6);
            if (smp.distance < threshold) {
                hit = true;
                break;
            }
            travel += max(smp.distance * WORLD_STEP_SCALE, threshold * 0.35);
            if (!isfinite(travel) || travel > maximumTravel) { break; }
        }

        if (hit) {
            surfaceTravel = travel;
            vec3 p = rayOrigin + rayDirection * travel;
            float stepShade = 1.0 - float(steps) / float(maxSteps);
            vec3 albedo = worldAlbedo(p, smp, palette, P);

            if (quality == 0) {
                // During manipulation on constrained devices, omit the extra
                // field evaluations needed for a surface normal.
                color = albedo * (0.10 + 0.75 * stepShade * stepShade);
            } else {
                float e = max(threshold * 1.5, 4e-6);
                vec3 normal = wFieldNormal(p, P, e);
                float shadow = 1.0;
                float occlusion = 0.5 + 0.5 * stepShade;
                if (quality >= 2) {
                    float scale = clamp(travel / 2.5, 0.002, 1.0);
                    occlusion = wAmbientOcclusion(p, normal, P, max(threshold * 6.0, 0.012 * scale));
                    occlusion *= 0.55 + 0.45 * stepShade;
                    if (shadowSteps > 0) {
                        // Never fully black, so rooms the light cannot reach
                        // directly still read.
                        shadow = 0.22 + 0.78 * wSoftShadow(p + normal * threshold * 3.0,
                                                           lightDirection, P, shadowSteps, scale);
                    }
                }
                color = wShade(albedo, normal, rayDirection, lightDirection, shadow, occlusion);
                #ifdef WORLD_EDGE_SHADE
                // Edges between flat faces catch a little light, as real
                // edges are never perfectly sharp. The normal taken over a
                // few pixels differs from the exact one only near an edge.
                vec3 wide = wFieldNormal(p, P, max(e * 8.0, 0.0025 * clamp(travel / 2.5, 0.002, 1.0)));
                float crease = saturate(length(normal - wide) * 1.6);
                color = mix(color, color * 1.25 + albedo * 0.12, crease * occlusion);
                #endif
            }
        }
    }

    color = wStudioFloor(color, rayOrigin, rayDirection, surfaceTravel, u.resolutionAndCone.z, P);
    color = wDrawMarkers(color, rayOrigin, rayDirection, lightDirection,
                         surfaceTravel, int(u.budget.w));
    color *= vignette;
    #ifdef WORLD_INSET
    float aspect = u.resolutionAndCone.x / u.resolutionAndCone.y;
    color = WORLD_INSET(color, screen * vec2(max(aspect, 1.0), max(1.0 / aspect, 1.0)),
                        vec2(max(aspect, 1.0), max(1.0 / aspect, 1.0)), yaw, pitch, palette, P);
    #endif
    return vec4(wToneMap(color), 1.0);
}


uniform WorldUniforms U;
out vec4 fragColor;

void main() {
    // Metal counts rows from the top.
    vec4 position = vec4(gl_FragCoord.x, U.resolutionAndCone.y - gl_FragCoord.y, 0.0, 1.0);
    fragColor = vec4(hopfFragment(position, U).rgb, 1.0);
}
`;
