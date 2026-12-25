// LifeTower.metal in GLSL, written by make-shaders.py from the app's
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

// A world's longer table of numbers (shaderData), 1024 to a row.
uniform highp sampler2D uData;
vec4 wData(int i) { return texelFetch(uData, ivec2(i % 1024, i / 1024), 0); }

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


// Conway's Game of Life with time drawn upward: each generation is one floor
// of a tower, and every live cell a block. A ray walks from block to block
// through the grid, so nothing is drawn that is not there.
//
// data: the live cells, packed: row z of generation g is data[66 g + z + 1].
// Four 17-bit words cover x = -1...64, including the one-cell border.
// Only the neighbour count sees that border. Geometry stays inside 64 × 64.
//
// v[0]: generations shown, floor height, size of a block in its cell, newest floor glows
// v[1]: generations worked out, slice from (generation), what colours show, unused
// v[2]: the explorer's cell (x, z, generation), 1 if it is shown

#define LT_SIZE 64.0

float ltCell(vec3 c) {
    int row = int(c.y) * 66 + int(c.z) + 1;
    vec4 bits = wData(row);
    float word = floor((c.x + 1.0) / 17.0);
    float value = word < 0.5 ? bits.x : (word < 1.5 ? bits.y : (word < 2.5 ? bits.z : bits.w));
    float bit = c.x + 1.0 - 17.0 * word;
    return fmod(floor(value / exp2(bit)), 2.0);
}

float ltAlive(vec3 c, float shown, float from) {
    if (c.x < 0.0 || c.z < 0.0 || c.y < from || c.x >= LT_SIZE || c.z >= LT_SIZE || c.y >= shown) { return 0.0; }
    return ltCell(c);
}

float ltNeighbours(vec3 c) {
    float count = 0.0;
    for (int i = 0; i < 9; ++i) {
        if (i == 4) { continue; }
        count += ltCell(c + vec3(float(i % 3) - 1.0, 0.0, float(i / 3) - 1.0));
    }
    return count;
}

vec4 lifeTowerFragment(vec4 inPosition, WorldUniforms u) {

    vec2 screen;
    vec2 uv = wViewCoordinates(inPosition, u.resolutionAndCone, screen);
    float yaw = u.camera.x;
    float pitch = u.camera.y;
    vec3 ro = wRotateY(wRotateX(vec3(0.0, 0.0, u.camera.z), pitch), yaw) + u.focus.xyz;
    vec3 rd = wRotateY(wRotateX(normalize(vec3(uv * 0.72, -1.65)), pitch), yaw);
    vec3 lightDirection = normalize(vec3(0.45, 0.72, 0.38));
    int palette = int(u.budget.z);
    bool careful = u.camera.w > 1.5;

    // The tower is one unit wide for sixteen cells, standing on y = 0.
    float shown = floor(u.v[0].x + 0.001);
    float rising = u.v[0].x - shown;
    float height = u.v[0].y;
    float fill = u.v[0].z;
    float from = floor(u.v[1].y);
    vec3 scale = vec3(16.0, 16.0 / height, 16.0);
    vec3 origin = vec3(ro.x * scale.x + 32.0, ro.y * scale.y, ro.z * scale.z + 32.0);
    vec3 way = rd * scale;
    float whole = min(u.v[1].x, rising > 0.01 ? shown + 1.0 : shown);

    vec3 color = wBackground(rd) + vec3(0.006, 0.008, 0.016);
    float reached = 1e20;

    // The floor it stands on, ruled in cells.
    if (rd.y < -1e-4 && ro.y > 0.0) {
        float t = -ro.y / rd.y;
        vec3 p = ro + rd * t;
        vec2 c = p.xz * 16.0;
        float pool = exp(-0.055 * dot(p.xz, p.xz));
        float px = t * 0.873 / min(u.resolutionAndCone.x, u.resolutionAndCone.y) * 16.0 / max(-rd.y, 0.15);
        vec2 cell = abs(fract(c) - 0.5);
        float line = smoothstep(0.5 - 0.05 - px, 0.5 - 0.02, max(cell.x, cell.y)) * (1.0 - smoothstep(0.15, 0.6, px));
        bool board = max(abs(c.x), abs(c.y)) < 32.0;
        float shade = 1.0;
        if (careful && board && from < whole) {
            // Softly darker under blocks standing close by.
            vec3 at = vec3(floor(c.x + 32.0), from, floor(c.y + 32.0));
            shade = 1.0 - 0.10 * min(ltNeighbours(at), 5.0);
        }
        vec3 ground = board ? vec3(0.040, 0.050, 0.078) : vec3(0.022, 0.026, 0.040);
        ground = ground * shade + (board ? 0.045 : 0.012) * line * vec3(0.7, 0.9, 1.3);
        color = mix(color, ground, pool);
        reached = t;
    }

    // Where the ray meets the box of the whole tower.
    vec3 low = vec3(0.0, from, 0.0);
    vec3 high = vec3(LT_SIZE, whole, LT_SIZE);
    vec3 inv = 1.0 / (way + vec3(1e-7));
    vec3 t0 = (low - origin) * inv;
    vec3 t1 = (high - origin) * inv;
    vec3 tn = min(t0, t1);
    vec3 tf = max(t0, t1);
    float enter = max(max(tn.x, max(tn.y, tn.z)), 0.0);
    float leave = min(tf.x, min(tf.y, tf.z));
    if (enter < leave && whole > from) {
        vec3 p = origin + way * (enter + 1e-4);
        vec3 c = clamp(floor(p), low, high - 1.0);
        vec3 dir = vec3(way.x < 0.0 ? -1.0 : 1.0, way.y < 0.0 ? -1.0 : 1.0, way.z < 0.0 ? -1.0 : 1.0);
        vec3 next = (c + 0.5 + 0.5 * dir - origin) * inv;
        vec3 delta = abs(inv);
        bool hit = false;
        float at = 0.0;
        vec3 normal = vec3(0.0);
        for (int i = 0; i < 300; ++i) {
            if (ltAlive(c, whole, from) > 0.5) {
                // The block fills part of its cell, and the newest floor is
                // still growing.
                float grown = c.y > shown - 0.5 ? rising : 1.0;
                float gap = 0.5 - 0.5 * fill;
                vec3 a = c + vec3(gap, 0.0, gap);
                vec3 b = c + vec3(1.0 - gap, grown * (1.0 - 0.6 * gap), 1.0 - gap);
                vec3 s0 = (a - origin) * inv;
                vec3 s1 = (b - origin) * inv;
                vec3 sn = min(s0, s1);
                vec3 sf = max(s0, s1);
                float near = max(sn.x, max(sn.y, sn.z));
                float far = min(sf.x, min(sf.y, sf.z));
                if (near < far && far > 0.0) {
                    hit = true;
                    at = max(near, 0.0);
                    normal = near == sn.x ? vec3(-dir.x, 0.0, 0.0)
                        : (near == sn.y ? vec3(0.0, -dir.y, 0.0) : vec3(0.0, 0.0, -dir.z));
                    break;
                }
            }
            if (next.x < next.y && next.x < next.z) { c.x += dir.x; next.x += delta.x; }
            else if (next.y < next.z) { c.y += dir.y; next.y += delta.y; }
            else { c.z += dir.z; next.z += delta.z; }
            if (c.x < 0.0 || c.y < from || c.z < 0.0 || c.x >= LT_SIZE || c.y >= whole || c.z >= LT_SIZE) { break; }
        }
        if (hit && at < reached) {
            reached = at;
            vec3 q = origin + way * at;
            float age = c.y / max(u.v[1].x, 1.0);
            float neighbours = ltNeighbours(c);
            vec3 paint;
            if (u.v[1].z < 0.5) {
                // By time: each floor its own colour, turning slowly.
                paint = wEnamel(0.04 + 0.92 * age + 0.012 * neighbours);
                paint = mix(paint, paint * 1.25 + 0.03, fmod(c.y, 2.0));
            } else if (u.v[1].z < 1.5) {
                // By fate: gold if it will live on, coral if it will die.
                float later = ltAlive(c + vec3(0.0, 1.0, 0.0), u.v[1].x, 0.0);
                paint = later > 0.5 ? vec3(0.10, 0.42, 0.46) : vec3(0.85, 0.25, 0.10);
            } else {
                // By how many neighbours it has.
                paint = wCosinePalette(neighbours / 8.0, vec3(0.5, 0.45, 0.42), vec3(0.45, 0.40, 0.42), vec3(1.0), vec3(0.55, 0.30, 0.12));
            }
            if (palette == 1) { paint = vec3(0.74, 0.72, 0.68) * (0.75 + 0.25 * age); }

            // Shade from the blocks round about: how many of the cells next
            // to this face are taken.
            float open = 1.0;
            if (careful) {
                vec3 side = c + normal;
                vec3 along = abs(normal.y) > 0.5 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
                vec3 over = cross(abs(normal), along);
                vec3 f = q - c - 0.5;
                float fa = dot(f, along);
                float fo = dot(f, abs(over));
                vec3 sa = along * (fa > 0.0 ? 1.0 : -1.0);
                vec3 so = abs(over) * (fo > 0.0 ? 1.0 : -1.0);
                float sideA = ltAlive(side + sa, whole, from) * smoothstep(0.0, 0.5, abs(fa));
                float sideB = ltAlive(side + so, whole, from) * smoothstep(0.0, 0.5, abs(fo));
                float corner = ltAlive(side + sa + so, whole, from) * smoothstep(0.0, 0.5, min(abs(fa), abs(fo)));
                open = 1.0 - 0.34 * sideA - 0.34 * sideB - 0.22 * corner;
            }
            // A shadow, by walking toward the light.
            float shadow = 1.0;
            if (careful) {
                vec3 toward = lightDirection * scale;
                vec3 s = q + normal * 0.02;
                vec3 sc = floor(s);
                vec3 si = 1.0 / toward;
                vec3 snext = (sc + 1.0 - s) * si;
                for (int i = 0; i < 40; ++i) {
                    if (snext.x < snext.y && snext.x < snext.z) { sc.x += 1.0; snext.x += si.x; }
                    else if (snext.y < snext.z) { sc.y += 1.0; snext.y += si.y; }
                    else { sc.z += 1.0; snext.z += si.z; }
                    if (sc.y >= whole || sc.x >= LT_SIZE || sc.z >= LT_SIZE) { break; }
                    if (ltAlive(sc, whole, from) > 0.5) { shadow = 0.30; break; }
                }
            }
            color = wShade(paint, normal, rd, lightDirection, shadow, open);
            // Edges catch the light.
            vec3 e = abs(q - c - vec3(0.5, 0.5 , 0.5));
            vec3 inner = vec3(0.5 * fill) - e;
            float edge = abs(normal.x) > 0.5 ? inner.z : (abs(normal.z) > 0.5 ? inner.x : min(inner.x, inner.z));
            color += paint * 0.35 * (1.0 - smoothstep(0.0, 0.07, edge)) * open;
            // The newest generation glows: this is the game as it is played.
            if (u.v[0].w > 0.5 && c.y > whole - 1.5) {
                color = mix(color, vec3(1.0, 0.80, 0.42) * (normal.y > 0.5 ? 1.5 : 0.75), 0.80);
            }
            color = mix(wBackground(rd), color, exp(-0.012 * at));
        }
    }
    color = wDrawMarkers(color, ro, rd, lightDirection, reached, int(u.budget.w));
    float vignette = 1.0 - 0.22 * dot(screen, screen);
    return vec4(wToneMap(color * vignette), 1.0);
}

uniform WorldUniforms U;
out vec4 fragColor;

void main() {
    // Metal counts rows from the top.
    vec4 position = vec4(gl_FragCoord.x, U.resolutionAndCone.y - gl_FragCoord.y, 0.0, 1.0);
    fragColor = vec4(lifeTowerFragment(position, U).rgb, 1.0);
}
`;
