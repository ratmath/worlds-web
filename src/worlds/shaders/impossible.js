// Impossible.metal in GLSL, written by make-shaders.py from the app's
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


// Impossible objects, built as real ones. Each has a break in it which is
// hidden from exactly one place.
//
// The objects are first laid out for an eye infinitely far away in the
// direction d, for which it is enough that the two ends of the break differ
// by a multiple of d. Then all of space is put through the map
//     p = q ⁄ (1 + q·d ⁄ D),
// which keeps straight lines straight and flat faces flat, and brings that
// eye to the finite distance D. What is drawn is the honest, slightly
// tapered object p, seen from wherever the camera is.
//
// v[0]: object (0 triangle, 1 stairs, 2 crate), D, show the cuts, walker's place on the stairs (< 0: none)
// v[1]: d (xyz), size of one block
// v[2], v[3], v[4]: the object's own axes (xyz); w of each: its middle
// v[5]: steps on the stairs, rise of a step, depth of a step's block, 1 at the spot
// v[6], v[7]: number of steps along each side, first to fifth
//
// ImpossibleWorld.swift lays the same objects out.

struct ImpHit {
    float distance;
    int part;     // 0 the object, 1 a cut face, 2 the walker
    int face;     // 0, 1, 2 for the faces across x, y and z, and 3 more if they look back
};

float impBox(vec3 p, vec3 reach) {
    vec3 q = abs(p) - reach;
    return length(max(q, vec3(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0);
}

// Which face of a box a point on it belongs to.
int impFace(vec3 p, vec3 reach) {
    vec3 q = abs(p) - reach;
    if (q.x > q.y && q.x > q.z) { return p.x > 0.0 ? 0 : 3; }
    if (q.y > q.z) { return p.y > 0.0 ? 1 : 4; }
    return p.z > 0.0 ? 2 : 5;
}

// Adds one box to what has been found so far.
void impAdd(inout ImpHit hit, vec3 p, vec3 reach) {
    float d = impBox(p, reach);
    if (d < hit.distance) {
        hit.distance = d;
        hit.face = impFace(p, reach);
        hit.part = 0;
    }
}

// Three beams in a row, each at right angles to the last. Seen along
// (1, 1, 1) the third ends exactly where the first begins.
ImpHit impTriangle(vec3 x, float reach, float slack) {
    vec3 lengthwise = vec3(0.5, 0.5, 0.5 * reach + 0.5);
    vec3 start = x - vec3(reach, reach, 0.5 * reach);
    float third = impBox(start, lengthwise);
    // The third beam stands in front of the start of the first. The part of
    // it that would hide the first beam's second block is cut away, along the
    // line of sight, with a hair to spare when seen from the spot.
    vec3 e = x - reach;
    float cut = max(max(e.y - e.x, e.x - 1.0 - e.y), max(e.z - e.x, e.x - 1.0 - e.z)) / 1.4142136 - slack;
    ImpHit hit;
    hit.part = -cut > third || cut < 0.0 ? 1 : 0;
    hit.face = impFace(start, lengthwise);
    hit.distance = max(third, -cut);
    impAdd(hit, x - vec3(0.5 * reach, 0.0, 0.0), vec3(0.5 * reach + 0.5, 0.5, 0.5));
    impAdd(hit, x - vec3(reach, 0.5 * reach, 0.0), vec3(0.5, 0.5 * reach + 0.5, 0.5));
    return hit;
}

// A flight of blocks round four sides, always climbing.
ImpHit impStairs(vec3 x, WorldUniforms u) {
    float rise = u.v[5].y;
    float deep = u.v[5].z;
    ImpHit hit;
    hit.distance = 1e6;
    hit.part = 0;
    hit.face = 0;
    vec2 place = vec2(0.0);
    int count = int(u.v[5].x + 0.5);
    int side = 0;
    float left = u.v[6].x;
    for (int i = 0; i < 20; ++i) {
        if (i >= count) { break; }
        float top = rise * float(i);
        impAdd(hit, x - vec3(place.x, top - 0.5 * deep, place.y), vec3(0.5, 0.5 * deep, 0.5));
        // On to the next block: −z, +x, +z, −x, −z.
        if (left < 0.5) {
            side += 1;
            left = side == 1 ? u.v[6].y : (side == 2 ? u.v[6].z : (side == 3 ? u.v[6].w : u.v[7].x));
        }
        place += side == 1 ? vec2(1.0, 0.0) : (side == 2 ? vec2(0.0, 1.0)
            : (side == 3 ? vec2(-1.0, 0.0) : vec2(0.0, -1.0)));
        left -= 1.0;
    }
    return hit;
}

// The frame of a crate, with a far post that passes in front of a near rail.
ImpHit impCrate(vec3 x, vec3 d) {
    float s = 2.0;
    float w = 0.27;
    // The near top rail is cut where the far post would cross it.
    vec3 rail = vec3(x.x, x.y - s, x.z - s);
    vec3 across = vec3(s + w, w, w);
    float whole = impBox(rail, across);
    vec3 m = normalize(cross(vec3(0.0, 1.0, 0.0), d));
    float strip = abs(dot(x - vec3(-s, 0.0, -s), m)) - w * (abs(m.x) + abs(m.z));
    ImpHit hit;
    hit.part = -strip > whole || strip < 0.0 ? 1 : 0;
    hit.face = impFace(rail, across);
    hit.distance = max(whole, -strip);
    // Posts, then the other rails of the top and the bottom.
    for (int i = 0; i < 4; ++i) {
        float a = i < 2 ? s : -s;
        float b = i == 0 || i == 2 ? s : -s;
        impAdd(hit, x - vec3(a, 0.0, b), vec3(w, s + w, w));
        impAdd(hit, x - vec3(a, b, 0.0), vec3(w, w, s + w));
        if (i > 0) { impAdd(hit, x - vec3(0.0, a, b), across); }
    }
    return hit;
}

// From a place in the picture to the object's own coordinates; the last
// number is how much lengths have been stretched there.
vec4 impObject(vec3 p, WorldUniforms u) {
    float w = 1.0 - dot(p, u.v[1].xyz) / u.v[0].y;
    vec3 q = p / max(w, 0.05);
    float size = u.v[1].w;
    vec3 x = vec3(dot(q, u.v[2].xyz), dot(q, u.v[3].xyz), dot(q, u.v[4].xyz)) / size
        + vec3(u.v[2].w, u.v[3].w, u.v[4].w);
    return vec4(x, size * max(w, 0.05) / (1.0 + length(q) / u.v[0].y));
}

vec3 impWalker(WorldUniforms u) {
    // Where the walker stands, in the object's own coordinates.
    float place = u.v[0].w;
    float rise = u.v[5].y;
    float whole = floor(place);
    float part = place - whole;
    vec2 at = vec2(0.0);
    vec2 next = vec2(0.0);
    int side = 0;
    float left = u.v[6].x;
    for (int i = 0; i < 20; ++i) {
        if (left < 0.5) {
            side += 1;
            left = side == 1 ? u.v[6].y : (side == 2 ? u.v[6].z : (side == 3 ? u.v[6].w : u.v[7].x));
        }
        next = at + (side == 1 ? vec2(1.0, 0.0) : (side == 2 ? vec2(0.0, 1.0)
            : (side == 3 ? vec2(-1.0, 0.0) : vec2(0.0, -1.0))));
        if (float(i) >= whole) { break; }
        at = next;
        left -= 1.0;
    }
    vec2 xz = mix(at, next, smoothstep(0.1, 0.9, part));
    float hop = 0.45 * sin(3.14159265 * part);
    return vec3(xz.x, rise * (whole + part) + 0.24 + hop, xz.y);
}

ImpHit impScene(vec3 p, vec3 walker, WorldUniforms u) {
    vec4 x = impObject(p, u);
    ImpHit hit;
    if (u.v[0].x < 0.5) {
        hit = impTriangle(x.xyz, u.v[5].x, u.v[5].w > 0.5 ? 0.02 : 0.0);
    } else if (u.v[0].x < 1.5) {
        hit = impStairs(x.xyz, u);
        if (u.v[0].w >= 0.0) {
            float ball = length(x.xyz - walker) - 0.24;
            if (ball < hit.distance) { hit.distance = ball; hit.part = 2; hit.face = 0; }
        }
    } else {
        hit = impCrate(x.xyz, vec3(dot(u.v[1].xyz, u.v[2].xyz), dot(u.v[1].xyz, u.v[3].xyz), dot(u.v[1].xyz, u.v[4].xyz)));
    }
    hit.distance *= x.w;
    return hit;
}

float impNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = p - i;
    f = f * f * (3.0 - 2.0 * f);
    vec4 h = fract(sin(vec4(dot(i, vec2(12.99, 78.23)), dot(i + vec2(1.0, 0.0), vec2(12.99, 78.23)),
                                dot(i + vec2(0.0, 1.0), vec2(12.99, 78.23)), dot(i + 1.0, vec2(12.99, 78.23)))) * 43758.55);
    return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y);
}

vec4 impossibleFragment(vec4 inPosition, WorldUniforms u) {

    vec2 screen;
    vec2 uv = wViewCoordinates(inPosition, u.resolutionAndCone, screen);
    float yaw = u.camera.x;
    float pitch = u.camera.y;
    vec3 ro = wRotateY(wRotateX(vec3(0.0, 0.0, u.camera.z), pitch), yaw) + u.focus.xyz;
    vec3 rd = wRotateY(wRotateX(normalize(vec3(uv * 0.72, -1.65)), pitch), yaw);
    int palette = int(u.budget.z);
    float vignette = 1.0 - 0.20 * dot(screen, screen);

    // The backdrop: plain, so that nothing gives the depth away.
    float fall = saturate(0.5 + 0.42 * screen.y);
    vec3 color = palette == 0 ? mix(vec3(0.50, 0.40, 0.27), vec3(0.72, 0.63, 0.47), fall)
        : (palette == 1 ? mix(vec3(0.008, 0.020, 0.055), vec3(0.016, 0.050, 0.120), fall)
                        : mix(vec3(0.020, 0.018, 0.018), vec3(0.060, 0.052, 0.050), fall));
    float grain = impNoise(inPosition.xy * 0.7) - 0.5;
    color *= 1.0 + 0.03 * grain;

    vec3 walker = u.v[0].x > 0.5 && u.v[0].x < 1.5 && u.v[0].w >= 0.0 ? impWalker(u) : vec3(0.0);
    vec2 bounds = wBoundingSphere(ro, rd, 5.0);
    float reached = 1e20;
    if (bounds.y > 0.0) {
        float t = max(bounds.x, 0.0);
        ImpHit hit;
        bool found = false;
        int maxSteps = int(u.budget.x);
        for (int i = 0; i < 240; ++i) {
            if (i >= maxSteps) { break; }
            hit = impScene(ro + rd * t, walker, u);
            if (hit.distance < 0.00025 * t) {
                // From the spot a cut face is edge on, a line of no width:
                // the ray goes past it.
                if (hit.part == 1 && u.v[5].w > 0.5) {
                    t += 0.05;
                    continue;
                }
                found = true;
                break;
            }
            t += hit.distance * 0.96;
            if (t > bounds.y) { break; }
        }
        if (found) {
            reached = t;
            vec3 p = ro + rd * t;
            vec4 x = impObject(p, u);
            // A face has one tone from end to end, by the way it looks in the
            // object's own frame, before it was tapered.
            int across = hit.face > 2 ? hit.face - 3 : hit.face;
            bool front = hit.face < 3;

            vec3 one = palette == 0 ? vec3(0.80, 0.30, 0.12) : (palette == 1 ? vec3(0.10, 0.36, 0.62) : vec3(0.44, 0.22, 0.085));
            vec3 two = palette == 0 ? vec3(0.93, 0.80, 0.55) : (palette == 1 ? vec3(0.52, 0.78, 0.92) : vec3(0.72, 0.44, 0.20));
            vec3 three = palette == 0 ? vec3(0.055, 0.115, 0.17) : (palette == 1 ? vec3(0.025, 0.10, 0.24) : vec3(0.17, 0.075, 0.030));
            vec3 paint;
            vec2 face;
            if (hit.part == 2) {
                vec3 out3 = normalize(x.xyz - walker);
                float light = saturate(0.35 + 0.65 * dot(out3, normalize(vec3(0.4, 0.8, 0.3))));
                paint = (palette == 1 ? vec3(1.0, 0.62, 0.10) : vec3(0.62, 0.05, 0.06)) * (0.25 + 0.95 * light)
                    + 0.35 * pow(light, 24.0);
                face = vec2(0.0);
            } else {
                if (across == 1) {
                    paint = front ? two : two * 0.22;
                    face = x.xz;
                } else if (across == 0) {
                    paint = front ? one : one * 0.45;
                    face = x.zy;
                } else {
                    paint = front ? three : three * 1.9;
                    face = x.xy;
                }
                if (palette == 2) {
                    // Wood, with the grain running along the longer way.
                    float rings = impNoise(face * vec2(2.2, 17.0)) * 0.6 + impNoise(face * vec2(6.0, 61.0)) * 0.4;
                    paint *= 0.72 + 0.55 * rings;
                }
                // Fine lines between the blocks, all of one width on screen.
                float px = 1.6 * t * 0.873 / min(u.resolutionAndCone.x, u.resolutionAndCone.y) / x.w;
                if (u.v[0].x < 1.5) {
                    vec2 seam = abs(face + 0.5 - floor(face + 0.5 + 0.5));
                    vec2 cell = seam;
                    if (u.v[0].x > 0.5 && across != 1) { cell.y = 1.0; }
                    float line = 1.0 - smoothstep(0.6 * px, 1.7 * px, min(cell.x, cell.y));
                    paint = mix(paint, paint * (palette == 1 ? 2.2 : 0.42), line * 0.7);
                }
                if (hit.part == 1 && u.v[0].z > 0.5) { paint = vec3(0.95, 0.03, 0.10); }
                else if (hit.part == 1) { paint *= 0.55; }
            }
            color = paint * (0.93 + 0.07 * fall);
        }
    }
    color = wDrawMarkers(color, ro, rd, normalize(vec3(0.3, 0.8, 0.4)), reached, int(u.budget.w));
    return vec4(wToneMap(color * vignette), 1.0);
}

uniform WorldUniforms U;
out vec4 fragColor;

void main() {
    // Metal counts rows from the top.
    vec4 position = vec4(gl_FragCoord.x, U.resolutionAndCone.y - gl_FragCoord.y, 0.0, 1.0);
    fragColor = vec4(impossibleFragment(position, U).rgb, 1.0);
}
`;
