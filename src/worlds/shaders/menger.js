// Menger.metal in GLSL, written by make-shaders.py from the app's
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


// v[0]: level (may be fractional), slice offset, slice tilt (0 flat, 1 diagonal)
// v[2]: explorer highlight cell (xyz centre, w half side; 0 = none)

vec3 mengerSliceNormal(float tilt) {
    return normalize(mix(vec3(0.0, 1.0, 0.0), vec3(0.57735027), saturate(tilt)));
}

// MengerMath.distance in MengerWorld.swift mirrors this on the CPU.
WorldSample worldField(vec3 p, WorldValues P) {
    float level = P.v[0].x;
    int whole = int(floor(level));
    float partial = level - float(whole);
    int levels = whole + (partial > 0.001 ? 1 : 0);

    // The starting cube, side 2, centred on the origin.
    vec3 q = abs(p) - 1.0;
    float d = length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
    float carvedAt = 0.0;

    // At level k space is tiled by cells of side 2 / 3^(k-1). Each cell loses
    // a cross of three square bars through its middle third. Folding space
    // with floor lets one cross stand for all of them.
    float s = 1.0;
    for (int k = 1; k <= levels; ++k) {
        vec3 a = p * s + 1.0;
        a = abs(a - 2.0 * floor(a * 0.5) - 1.0);
        // A partly opened level has thinner bars, so holes can be seen growing.
        float width = (k <= whole ? 1.0 : partial) / 3.0;
        float crossBars = min(max(a.x, a.y), min(max(a.y, a.z), max(a.z, a.x))) - width;
        float carve = -crossBars / s;
        if (carve > d) {
            d = carve;
            carvedAt = float(k);
        }
        s *= 3.0;
    }

    // Keep only the half-space below the slice plane.
    float cut = dot(p, mengerSliceNormal(P.v[0].z)) - P.v[0].y;
    WorldSample res;
    res.distance = max(d, cut);
    res.trap = vec4(carvedAt, float(levels), 0.0, cut > d ? 1.0 : 0.0);
    return res;
}

float worldBoundRadius(WorldValues P) {
    return 1.74;
}

vec3 mengerLevelColor(int palette, float level, float levels) {
    float t = level / 8.0;
    if (palette == 1) { // Glacier
        return mix(vec3(0.80, 0.90, 1.0), vec3(0.04, 0.22, 0.42), saturate(t * 1.4));
    }
    if (palette == 2) { // Levels: one clear hue per level
        return wCosinePalette(level * 0.137 + 0.05, vec3(0.55), vec3(0.42),
                              vec3(1.0), vec3(0.0, 0.33, 0.67));
    }
    if (palette == 3) { // Chalk
        return vec3(0.80, 0.78, 0.74) * (1.0 - 0.45 * saturate(t * 1.3));
    }
    // Sandstone
    return mix(vec3(0.86, 0.50, 0.22), vec3(0.36, 0.07, 0.07), saturate(t * 1.6));
}

vec3 worldAlbedo(vec3 p, WorldSample s, int palette, WorldValues P) {
    vec3 color = mengerLevelColor(palette, s.trap.x, s.trap.y);
    if (s.trap.w > 0.5) {
        // The cut face: paler, so the pattern of holes reads clearly.
        color = mix(color, vec3(0.92, 0.90, 0.84), 0.6);
    }
    // The explorer's selected cell glows.
    vec4 cell = P.v[2];
    if (cell.w > 0.0) {
        vec3 inside = abs(p - cell.xyz) - cell.w;
        float outsideBy = max(inside.x, max(inside.y, inside.z));
        if (outsideBy < cell.w * 0.01 + 1e-5) {
            color = mix(color, vec3(1.0, 0.86, 0.20), 0.62);
        }
    }
    return color;
}

// Holes narrower than about two pixels are closed, the last level shrinking
// smoothly as it goes, so that far and slanting walls do not shimmer. The
// width of a pixel is taken where the ray enters the cube; from inside the
// sponge nothing is dropped.
WorldValues mengerDetail(WorldValues P, vec3 ro, vec3 rd, float pixelAngle) {
    vec3 way = vec3(rd.x < 0.0 ? -1.0 : 1.0, rd.y < 0.0 ? -1.0 : 1.0, rd.z < 0.0 ? -1.0 : 1.0);
    vec3 speed = max(abs(rd), vec3(1e-5));
    vec3 t = (-way - ro) * way / speed;
    float entry = max(t.x, max(t.y, t.z));
    if (entry <= 0.0) { return P; }
    float slant = entry == t.x ? speed.x : (entry == t.y ? speed.y : speed.z);
    float pixel = pixelAngle * entry / max(slant, 0.12);
    P.v[0].x = min(P.v[0].x, max(1.0, log(0.9 / max(pixel, 1e-7)) / log(3.0)));
    return P;
}

#define WORLD_DETAIL mengerDetail
#define WORLD_STEP_SCALE 0.95
#define WORLD_EDGE_SHADE
// The sponge stands on the floor.
#define WORLD_FLOOR_HEIGHT (-1.0)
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

vec4 mengerFragment(vec4 inPosition, WorldUniforms u) {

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
    fragColor = vec4(mengerFragment(position, U).rgb, 1.0);
}
`;
