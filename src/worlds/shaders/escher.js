// Escher.metal in GLSL, written by make-shaders.py from the app's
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


// One space, six ways up.
//
// Three square spiral staircases stand in a single space, one about each
// axis, woven past each other without touching. Each staircase is a thin
// stepped ribbon that can be walked on both faces, so it serves two realms
// with opposite ideas of down: six realms in all.
//
// The space repeats every ES_P units in every direction (it is a 3-torus),
// which is two turns of a staircase: climb two floors and you are back.
//
// Only the flight that arrives at "landing 0" of the staircase about the y
// axis is described. The screw S (a quarter turn about the axis and a rise of
// one flight) repeats it round its own staircase, and T, which sends the
// y axis to the z axis to the x axis, carries it to the other two.
//
// Doors are square frames standing at the edge of the landings. A ray (or a
// walker) that passes through one comes out of its partner, turned.
// EscherMath in EscherWorld.swift mirrors everything here.
//
// v[0]: zoom, realm the eye is in
// v[1], v[2], v[3]: the camera's right, up and forward
// v[4]: the camera's position

#define ES_L 3.2        // half-width of a staircase
#define ES_W 1.6        // width of the stairs, and side of a door
#define ES_H 6.4        // rise of one full turn (four flights)
#define ES_P 12.8       // the space repeats after this far: two turns
#define ES_T 0.1        // thickness of the ribbon
#define ES_RUN 0.4      // depth of one step
#define ES_RISE 0.2     // height of one step
#define ES_C 2.4        // centre line of the stairs: ES_L − ES_W ⁄ 2

struct EscherHit {
    float distance;
    float kind;    // 1 ribbon, 2 rail, 3 pillar, 4 upper door frame, 5 lower
    float door;    // which landing of the turn the nearest piece belongs to
    float chart;   // which staircase
    float turn;    // which of the two turns (for the pillar's markings)
};

// T⁻¹ applied c times, wrapped into the repeating cell.
vec3 escherToChart(vec3 p, int c) {
    for (int i = 0; i < c; ++i) {
        p = vec3(p.y - 0.5 * ES_P, p.z, p.x - 0.5 * ES_P);
    }
    return p - ES_P * round(p / ES_P);
}

vec3 escherFromChart(vec3 q, int c) {
    for (int i = 0; i < c; ++i) {
        q = vec3(q.z + 0.5 * ES_P, q.x + 0.5 * ES_P, q.y);
    }
    return q;
}

vec3 escherDirectionToChart(vec3 d, int c) {
    for (int i = 0; i < c; ++i) { d = vec3(d.y, d.z, d.x); }
    return d;
}

vec3 escherDirectionFromChart(vec3 d, int c) {
    for (int i = 0; i < c; ++i) { d = vec3(d.z, d.x, d.y); }
    return d;
}

// S⁻¹ applied m times, then the height wrapped to the nearest turn.
vec3 escherToLanding(vec3 p, int m, inout float turns) {
    for (int i = 0; i < m; ++i) {
        p = vec3(p.z, p.y - 0.25 * ES_H, -p.x);
    }
    turns = round(p.y / ES_H);
    p.y -= turns * ES_H;
    return p;
}

vec3 escherFromLanding(vec3 q, int m, float turns) {
    q.y += turns * ES_H;
    for (int i = 0; i < m; ++i) {
        q = vec3(-q.z, q.y + 0.25 * ES_H, q.x);
    }
    return q;
}

vec3 escherDirectionToLanding(vec3 d, int m) {
    for (int i = 0; i < m; ++i) { d = vec3(d.z, d.y, -d.x); }
    return d;
}

vec3 escherDirectionFromLanding(vec3 d, int m) {
    for (int i = 0; i < m; ++i) { d = vec3(-d.z, d.y, d.x); }
    return d;
}

float esBox(vec3 p, vec3 centre, vec3 halfSize) {
    vec3 q = abs(p - centre) - halfSize;
    return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
}

// A box with its edges rounded off by r, so that edges catch the light.
float esRoundBox(vec3 p, vec3 centre, vec3 halfSize, float r) {
    return esBox(p, centre, halfSize - r) - r;
}

float esBox2(vec2 p, vec2 halfSize) {
    vec2 q = abs(p) - halfSize;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
}

float esCapsule(vec3 p, vec3 a, vec3 b, float r) {
    vec3 pa = p - a;
    vec3 ba = b - a;
    float h = saturate(dot(pa, ba) / dot(ba, ba));
    return length(pa - ba * h) - r;
}

// Centre of the door above (side 0) or below (side 1) a landing.
vec3 escherDoorCentre(int side) {
    return vec3(ES_C, side == 0 ? 0.5 * ES_W : -ES_T - 0.5 * ES_W, ES_L);
}

// The flight that climbs along x = L to landing 0, the landing, the rails,
// and the two door frames standing at the landing's far edge.
EscherHit escherPiece(vec3 q, int m) {
    EscherHit hit;
    float inner = ES_L - ES_W;

    // Landing: a thin slab in the corner, with its top at height 0.
    float d = esRoundBox(q, vec3(ES_C, -0.5 * ES_T, ES_C),
                         vec3(0.5 * ES_W, 0.5 * ES_T, 0.5 * ES_W), 0.02);

    // Eight steps, each a tread and the riser in front of it, so that the
    // underside is a staircase too. Only the nearest three can matter.
    float along = (q.z + inner) / ES_RUN;
    float nearest = clamp(floor(along), 0.0, 7.0);
    for (float i = max(nearest - 1.0, 0.0); i <= min(nearest + 1.0, 7.0); i += 1.0) {
        float top = -0.25 * ES_H + (i + 1.0) * ES_RISE;
        float front = -inner + i * ES_RUN;
        d = min(d, esRoundBox(q, vec3(ES_C, top - 0.5 * ES_T, front + 0.5 * ES_RUN),
                              vec3(0.5 * ES_W, 0.5 * ES_T, 0.5 * ES_RUN + 0.5 * ES_T), 0.018));
        d = min(d, esRoundBox(q, vec3(ES_C, top - 0.5 * (ES_RISE + ES_T), front),
                              vec3(0.5 * ES_W, 0.5 * (ES_RISE + ES_T), 0.5 * ES_T), 0.018));
    }
    hit.distance = d;
    hit.kind = 1.0;

    // Both faces share the uprights. Only the nearest one can reach the
    // ribbon's exposed edge, even where the handrails slope.
    float low = -0.25 * ES_H;
    // At the outer edge a post would run straight through the centre
    // of a door on the perpendicular staircase. Set the rail inboard.
    float railX = ES_L - 0.085;
    float rail = min(
        esCapsule(q, vec3(railX, low + 0.72, -inner), vec3(railX, 0.72, inner), 0.04),
        esCapsule(q, vec3(railX, low - ES_T - 0.72, -inner), vec3(railX, -ES_T - 0.72, inner), 0.04));
    float post = clamp(round(q.z / 0.8), -2.0, 2.0);
    vec2 upright = vec2(q.x - railX, q.z - post * 0.8);
    float rise = abs(q.y - (low * 0.5 + 0.4 * post - 0.5 * ES_T));
    float radius = abs(post) == 2.0 ? 0.034 : 0.018;
    float shaft = length(upright);
    rail = min(rail, max(shaft - radius, rise - 0.77));
    rail = min(rail, max(shaft - radius - 0.014, abs(rise - 0.70) - 0.035));
    if (rail < hit.distance) {
        hit.distance = rail;
        hit.kind = 2.0;
    }

    // Landing 2 of each turn has no door.
    if (m != 2) {
        for (int side = 0; side < 2; ++side) {
            vec3 centre = escherDoorCentre(side);
            vec2 inDoor = q.xy - centre.xy;
            float frame = max(max(esBox2(inDoor, vec2(0.5 * ES_W + 0.10)) - 0.02,
                                  -esBox2(inDoor, vec2(0.5 * ES_W - 0.10))),
                              abs(q.z - ES_L) - 0.07) - 0.008;
            if (frame < hit.distance) {
                hit.distance = frame;
                hit.kind = 4.0 + float(side);
            }
        }
    }
    return hit;
}

EscherHit escherScene(vec3 p) {
    EscherHit best;
    best.distance = 1e9;
    best.kind = 0.0;
    best.door = 0.0;
    best.chart = 0.0;
    best.turn = 0.0;
    for (int c = 0; c < 3; ++c) {
        vec3 q = escherToChart(p, c);
        // Far from this staircase, the distance to the square tube that
        // holds it is all a ray needs.
        float tube = esBox2(q.xz, vec2(ES_L + 0.2));
        if (tube > 0.5) {
            // This lower bound must stay beyond the largest (0.49) contact
            // shadow sample, or the invisible tube casts a line on the wood.
            if (tube < best.distance) {
                best.distance = tube;
                best.kind = 0.0;
            }
            continue;
        }
        // The pillar the stairs wind round.
        float pillar = esBox2(q.xz, vec2(ES_L - ES_W - 0.04)) - 0.04;
        if (pillar < best.distance) {
            best.distance = pillar;
            best.kind = 3.0;
            best.chart = float(c);
            best.turn = q.y >= 0.0 ? 1.0 : 0.0;
        }
        for (int m = 0; m < 4; ++m) {
            float turns;
            EscherHit hit = escherPiece(escherToLanding(q, m, turns), m);
            if (hit.distance < best.distance) {
                best.distance = hit.distance;
                best.kind = hit.kind;
                best.door = float(m);
                best.chart = float(c);
                best.turn = q.y >= 0.0 ? 1.0 : 0.0;
            }
        }
    }
    return best;
}

vec3 escherNormal(vec3 p, float e) {
    vec2 h = vec2(e, -e);
    return normalize(
        h.xyy * escherScene(p + h.xyy).distance +
        h.yyx * escherScene(p + h.yyx).distance +
        h.yxy * escherScene(p + h.yxy).distance +
        h.xxx * escherScene(p + h.xxx).distance);
}

// MARK: - Doors

// Where the door on landing m, face side, of staircase c leads: the
// staircase, landing and face of its partner.
void escherPartner(int c, int m, int side, inout int c2, inout int m2, inout int side2) {
    c2 = c; m2 = m; side2 = side;
    if (m == 0) {
        side2 = 1 - side;       // to the other face of the same stairs
    } else if (m == 1) {
        c2 = (c + 1) % 3;       // to the next staircase round
        m2 = 3;
    } else {
        c2 = (c + 2) % 3;       // and back again
        m2 = 1;
    }
}

// The turn that carries offsets from one door's centre to offsets from its
// partner's: out through the first, in through the second, rolled by 180°
// between the two faces of one staircase and by 90° between staircases.
vec3 escherDoorTurn(vec3 d, int m, int side, int side2) {
    // Each door's own axes: across, up (for the face it serves), and out.
    float sA = side == 0 ? 1.0 : -1.0;
    float sB = side2 == 0 ? 1.0 : -1.0;
    vec2 inA = vec2(d.x, d.y) * sA;
    // Undo the roll about the line through the door.
    vec2 rolled = m == 0 ? -inA : vec2(inA.y, -inA.x);
    // Coming in, across and out are reversed.
    return vec3(-rolled.x * sB, rolled.y * sB, -d.z);
}

// MARK: - Materials

float esHash(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float esNoise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(esHash(i), esHash(i + vec3(1, 0, 0)), f.x),
                   mix(esHash(i + vec3(0, 1, 0)), esHash(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(esHash(i + vec3(0, 0, 1)), esHash(i + vec3(1, 0, 1)), f.x),
                   mix(esHash(i + vec3(0, 1, 1)), esHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}

float esFbm(vec3 x) {
    return 0.5 * esNoise(x) + 0.25 * esNoise(x * 2.03) + 0.125 * esNoise(x * 4.01);
}

// Distance to the nearest of a row of seams.
float esSeam(float x, float spacing) {
    return abs(x - spacing * round(x / spacing));
}

// A turned brass wheel cut through to a dark ground. Radius 1 includes
// the tips of the teeth. The second ring catches light on its lower lip.
vec3 esGear(vec2 p, float w, vec3 ground) {
    float r = length(p);
    if (r > 1.1 || w > 0.28) { return ground; }
    float a = atan2(p.y, p.x + 0.00001);
    float teeth = smoothstep(-0.2, 0.2, cos(a * 14.0));
    float rim = max(0.66 - r, r - (0.87 + 0.12 * teeth));
    float spokes = max(r - 0.71, r * abs(sin(3.0 * a)) - 0.16);
    float d = min(min(rim, spokes), r - 0.26);
    float gold = 0.48 + 0.24 * cos(a - 0.8) + 0.28 * sin(2.0 * a + 0.7);
    float bevel = 1.0 - smoothstep(0.0, 0.055 + w, abs(d + 0.035));
    vec3 brass = vec3(0.86, 0.42, 0.09) * (0.55 + gold + bevel);
    if (r < 0.16) { brass *= 0.35 + 1.8 * smoothstep(-0.10, 0.10, p.y); }
    vec3 base = mix(vec3(0.018, 0.027, 0.026), ground, smoothstep(1.0, 1.08, r));
    vec3 wheel = mix(brass, base, smoothstep(-w, w, d));
    return mix(wheel, ground, smoothstep(0.12, 0.28, w));
}

// Grain follows the full width of a tread. Warp the annual rings around
// knots, then add finer fibres only where the pixel can resolve them.
vec3 esOak(vec2 uv, float board, float px) {
    float id = esHash(vec3(board, 7.9, 1.3));
    vec2 st = uv + vec2(17.0 * id, 3.1 * id);
    vec2 knot = (uv - vec2(1.72 + 1.35 * id, 0.17)) * vec2(8.0, 20.0);
    float knotR = dot(knot, knot);
    float swirl = exp(-0.9 * knotR) * (0.18 + 0.40 * id);
    float bend = esNoise(vec3(st.x * 2.4, st.y * 5.0, board));
    float v = st.y + 0.062 * bend + 0.11 * swirl + 0.013 * sin(st.x * 8.0);
    float grain = esFbm(vec3(st.x * 2.7, v * 86.0, id * 14.0));
    float ring = sin(265.0 * v + 3.4 * grain + 1.8 * sin(st.x * 4.0));
    float pore = esNoise(vec3(st.x * 14.0, v * 460.0, board));
    float fine = 1.0 - smoothstep(0.002, 0.012, px);
    float figure = 0.14 + 0.78 * grain + 0.21 * bend - 0.58 * swirl;
    figure += fine * (0.38 * (pore - 0.5) - 0.17 * smoothstep(0.43, 1.0, ring));
    return mix(vec3(0.068, 0.019, 0.006), vec3(0.53, 0.215, 0.061), saturate(figure))
        * (0.72 + 0.56 * id);
}

// Each material keeps its identity on the other staircases and on the
// frame of a door leading to it, independent of how the scene is printed.
vec3 escherMaterial(int style, vec3 q, vec2 uv, bool trim, bool tread, float px, inout float gloss) {
    if (style == 0) {
        float row = floor((q.z + 0.05) / ES_RUN);
        vec2 wood = vec2(uv.x, uv.y - ES_RUN * floor((uv.y + 0.05) / ES_RUN));
        vec3 oak = esOak(wood, row, px);
        float seam = esSeam(uv.y + 0.05, ES_RUN);
        float edge = abs(abs(q.x - ES_C) - 0.71);
        float inlay = 1.0 - smoothstep(0.003, 0.005 + px, abs(edge - 0.012));
        gloss = 0.12 + 0.24 * oak.r;
        if (trim) { return oak * vec3(0.56, 0.42, 0.31); }
        oak *= (0.38 + 0.62 * smoothstep(0.0, 0.008 + px, seam));
        return mix(oak, vec3(0.048, 0.017, 0.007), inlay);
    }
    if (style == 1) {
        float warp = 4.2 * esFbm(q * 1.7) + 0.6 * esNoise(q * 12.0);
        float vein = abs(sin(uv.x * 2.2 + uv.y * 1.4 + warp));
        vec3 marble = mix(vec3(0.19, 0.18, 0.16), vec3(0.81, 0.80, 0.72), smoothstep(0.0, 0.18, vein));
        gloss = 0.34;
        return marble * (0.72 + 0.39 * esFbm(q * 5.0));
    }
    if (style == 2) {
        float age = esFbm(q * 5.0);
        float height = tread ? ES_RUN : ES_RISE;
        vec2 cell = vec2(abs(q.x - ES_C), (fract((uv.y + (tread ? 0.05 : 0.0)) / height) - 0.5) * height);
        float edge = min(0.8 - cell.x, 0.5 * height - abs(cell.y));
        float rim = 1.0 - smoothstep(0.002, 0.005 + px, abs(edge - 0.029));
        float recess = 1.0 - smoothstep(0.0, 0.05, edge);
        vec3 brass = mix(vec3(0.48, 0.195, 0.034), vec3(0.035, 0.115, 0.094),
                           smoothstep(0.55, 0.95, age + 0.55 * recess));
        gloss = 0.88;
        if (trim) { return brass * 1.35; }
        brass *= (0.78 + 0.45 * age + rim * 1.1) * (0.14 + 0.86 * smoothstep(0.0, 0.02, edge));
        if (tread) {
            // Two inset wheels either side of a fluted, non-slip tread.
            float groove = max(abs(cell.y) - 0.11, cell.x - 0.41);
            float flute = smoothstep(0.003, 0.008 + px, esSeam(cell.y, 0.035));
            brass *= 1.0 - 0.68 * (1.0 - flute) * (1.0 - smoothstep(-px, px, groove));
            return esGear((cell - vec2(0.585, 0.0)) / 0.135, px / 0.135, brass);
        }
        float vent = length(vec2(esSeam(cell.x, 0.053), max(0.0, abs(cell.y) - 0.032)));
        float screw = length(cell - vec2(0.695, 0.0));
        if (cell.x < 0.61) { brass *= 0.11 + 0.89 * smoothstep(0.009, 0.014 + px, vent); }
        if (screw < 0.037) { brass *= 0.37 + 1.6 * smoothstep(-0.012, 0.027, cell.y); }
        return brass;
    }
    if (style == 3) {
        float layer = esFbm(vec3(uv.x * 2.0, uv.y * 23.0, 3.0) + q * 0.3);
        float joint = min(esSeam(uv.x, 0.8), esSeam(uv.y, 0.4));
        vec3 slate = vec3(0.10, 0.19, 0.27) * (0.46 + layer);
        gloss = 0.11;
        return slate * (trim ? 1.85 : 0.45 + 0.55 * smoothstep(0.0, 0.012 + px, joint));
    }
    if (style == 4) {
        vec2 plate = abs(fract(uv / vec2(0.8, 0.4)) - 0.5) * vec2(0.8, 0.4);
        float gap = min(0.4 - plate.x, 0.2 - plate.y);
        vec2 rivet = plate - vec2(0.35, 0.15);
        vec3 iron = vec3(0.098, 0.135, 0.17) * (0.52 + esFbm(q * 9.0));
        gloss = 0.58;
        if (trim) { return iron * 1.8; }
        // Pressed ribs and domed fasteners on the cast-iron plates.
        float rib = abs(plate.y + 0.45 * plate.x - 0.137);
        iron = mix(iron, vec3(0.53, 0.152, 0.026), 1.0 - smoothstep(0.003, 0.008 + px, abs(gap - 0.023)));
        iron *= (0.27 + 0.73 * smoothstep(0.003, 0.014 + px, gap))
            * (1.0 + 0.85 * smoothstep(0.0, 0.012, 0.019 - rib));
        vec3 steel = vec3(0.25, 0.29, 0.31) * (1.1 + sin(rivet.y * 130.0));
        return mix(steel, iron, smoothstep(0.019, 0.024 + px, length(rivet)));
    }
    // Tin-glazed tiles, with hand-painted stars and a narrow ochre keyline.
    vec2 cell = fract(uv * 2.5) - 0.5;
    vec2 a = abs(cell);
    float square = max(a.x, a.y);
    float diamond = (a.x + a.y) * 0.7071;
    float star = min(square, diamond);
    vec3 tile = mix(vec3(0.018, 0.08, 0.32), vec3(0.81, 0.79, 0.65), smoothstep(0.30, 0.316, star));
    tile = mix(tile, vec3(0.012, 0.37, 0.36), 1.0 - smoothstep(0.19, 0.21, star));
    tile = mix(tile, vec3(0.84, 0.41, 0.055), 1.0 - smoothstep(0.008, 0.023, min(abs(star - 0.265), max(square, diamond) - 0.084)));
    tile *= 0.78 + 0.46 * esNoise(q * 16.0);
    gloss = 0.36;
    return mix(tile, vec3(0.10, 0.085, 0.064), smoothstep(0.469, 0.496, square));
}

// Ashlar, bronze and glazed stone. Keep the original course of discs or
// diamonds half-way up each turn, and the stripe at its foot.
vec3 escherPillar(int chart, vec3 q, vec2 uv, float turn, float px, bool windows, inout float gloss) {
    float band = abs(esSeam(q.y, ES_H) - 0.5 * ES_H);
    float row = floor(uv.y / 0.4);
    float x = uv.x + 0.4 * fmod(abs(row), 2.0);
    float block = esHash(vec3(floor(x / 0.8), row, 4.5));
    float joint = min(esSeam(x, 0.8), esSeam(uv.y, 0.4));
    float mottling = esFbm(q * 4.0) + 0.26 * esNoise(q * 67.0);
    vec3 base = chart == 0 ? vec3(0.55, 0.46, 0.33) : vec3(0.35, 0.415, 0.44);
    vec3 enamel = chart == 0 ? vec3(0.38, 0.042, 0.017)
                  : (chart == 1 ? vec3(0.012, 0.159, 0.129) : vec3(0.024, 0.075, 0.32));
    vec3 gold = vec3(0.62, 0.30, 0.073);
    gloss = 0.06;
    if (chart == 1) {
        // Patinated iron with paired copper pipes and an inset gear train.
        base = vec3(0.048, 0.087, 0.094);
        gloss = 0.45;
        float pipe = abs(esSeam(uv.x, 0.8) - 0.068);
        float copper = 0.24 + 1.55 * exp(-2200.0 * pipe * pipe);
        base = mix(base, gold * copper, 1.0 - smoothstep(0.033, 0.049 + px, pipe));
        float course = floor((uv.y - 0.8) / 1.6 + 0.5);
        float shift = 0.8 * fmod(abs(course), 2.0);
        vec2 hub = vec2(esSeam(uv.x - 0.4 - shift, 1.6), esSeam(uv.y - 0.8, 1.6));
        float size = fmod(abs(course), 3.0) < 0.5 ? 0.26 : 0.17;
        if (!windows) { base = esGear(hub / size, px / size, base); }
    }
    vec3 stone = base * (0.56 + 0.26 * block + 0.47 * mottling);
    stone *= 0.46 + 0.54 * smoothstep(0.002, 0.012 + px, joint);
    vec2 cell = vec2(esSeam(uv.x - 0.4, 0.8), band);
    float mark = turn > 0.5 ? length(cell) : (cell.x + cell.y) * 0.87;
    float rim = min(abs(mark - 0.257), abs(band - 0.495));
    vec3 frieze = mix(enamel, base, smoothstep(0.212, 0.222 + px, mark));
    frieze = mix(frieze, gold, 1.0 - smoothstep(0.009, 0.016 + px, rim));
    vec3 color = mix(stone, frieze * (0.74 + 0.4 * mottling), 1.0 - smoothstep(0.52, 0.55, band));
    float trim = min(abs(band - 0.56), 0.5 * ES_H - band);
    return mix(color, enamel * 0.6, 1.0 - smoothstep(0.048, 0.054 + px, trim));
}

// Three leaded windows on two of a pillar's four faces, hung half-way
// between one turn of the stairs and the next. They are rounded at both
// ends, so they are the right way up from either face of the stairs.
// Returns the distance to the glass, negative on it.
float escherWindow(vec2 uv, float middle, inout vec2 pane) {
    float x = uv.x - 0.8 * clamp(round(uv.x / 0.8), -1.0, 1.0);
    float y = uv.y - middle;
    y -= ES_H * round(y / ES_H);
    pane = vec2(x, y);
    return length(vec2(x, max(abs(y) - 0.38, 0.0))) - 0.19;
}

// Light from long windows on both sides of the space. The broad lobe
// of a reflection survives at a distance, the narrow one glints at edges.
vec3 esLight(vec3 base, float gloss, vec3 n, vec3 rd, vec3 key, float shadow, float ao) {
    float incidence = abs(dot(n, key));
    float facing = saturate(dot(n, -rd));
    float fresnel = pow(1.0 - facing, 4.0);
    vec3 bounce = mix(vec3(0.15, 0.128, 0.108), vec3(0.33, 0.42, 0.54), 0.5 + 0.5 * n.y);
    vec3 light = vec3(1.0, 0.84, 0.63) * incidence * (0.13 + 1.42 * shadow);
    vec3 r = reflect(rd, n);
    float highlight = abs(dot(r, key));
    float specular = (0.65 * pow(highlight, 15.0) + 3.8 * pow(highlight, 95.0)) * shadow;
    float window = smoothstep(0.68, 0.87, abs(r.y)) + 0.66 * exp(-65.0 * (r.x + 0.5) * (r.x + 0.5));
    float panes = 0.26 + 0.74 * smoothstep(0.009, 0.04, esSeam(r.z, 0.29));
    window += 0.55 * panes * exp(-86.0 * (r.y - 0.46) * (r.y - 0.46));
    vec3 reflected = vec3(1.0, 0.87, 0.67) * specular + vec3(0.54, 0.73, 1.0) * window * 0.36;
    float metal = smoothstep(0.38, 0.65, gloss);
    vec3 tint = mix(vec3(1.0), base * 2.2, metal);
    vec3 color = base * (light + bounce * ao + 0.16 * facing) * (0.27 + 0.73 * ao);
    return color + reflected * tint * (gloss + 0.42 * fresnel) * ao;
}

// Line weight follows the shadow. The two families of strokes are laid
// on the paper, so they don't collapse into a moiré on distant steps.
vec3 esPrint(float tone, vec2 paper, float edge, float facing, vec3 n) {
    float tooth = esHash(vec3(floor(paper), 4.0));
    float wobble = esNoise(vec3(paper * 0.054, 7.0));
    float dark = 1.0 - smoothstep(0.16, 0.85, tone);
    vec2 pen = paper + 0.75 * wobble + 0.23 * tooth;
    float h = sin(dot(pen, abs(n.y) > 0.7 ? vec2(0.44, 1.65) : vec2(1.35, -0.63)));
    float k = sin(dot(pen, vec2(0.89, 0.96)));
    float hatch = smoothstep(0.46, 1.0, h) * smoothstep(0.10, 0.86, dark);
    hatch += smoothstep(0.52, 1.0, k) * smoothstep(0.57, 1.0, dark);
    float ink = 0.56 * dark + 0.44 * hatch + 0.075 * wobble;
    ink = max(ink, 0.99 * max(edge, 1.0 - smoothstep(0.0, 0.085, facing)));
    vec3 sheet = vec3(0.98, 0.92, 0.80) * (0.88 + 0.14 * tooth);
    return mix(sheet, vec3(0.012, 0.011, 0.010), saturate(ink));
}

vec4 escherFragment(vec4 inPosition, WorldUniforms u) {

    vec2 screen;
    vec2 uv = wViewCoordinates(inPosition, u.resolutionAndCone, screen);
    float zoom = max(u.v[0].x, 0.3);
    vec3 local = normalize(vec3(uv * 1.15 / zoom, 1.0));
    vec3 ro = u.v[4].xyz;
    vec3 rd = normalize(local.x * u.v[1].xyz + local.y * u.v[2].xyz + local.z * u.v[3].xyz);

    int maxSteps = int(u.budget.x);
    float travel = 0.0;
    float reach = 44.0;
    bool hitSomething = false;
    EscherHit hit;
    vec3 p = ro;
    float lastStep = 0.0;
    int doors = 0;
    int realm = int(u.v[0].y + 0.5);

    for (int stepIndex = 0; stepIndex < maxSteps; ++stepIndex) {
        p = ro + rd * travel;

        // Did the last step carry the ray through a doorway? If so it comes
        // out of the partner door, turned.
        bool through = false;
        if (lastStep > 0.0 && doors < 6) {
            for (int c = 0; c < 3 && !through; ++c) {
                vec3 qc = escherToChart(p, c);
                if (esBox2(qc.xz, vec2(ES_L + 1.2)) > 0.0) { continue; }
                vec3 dc = escherDirectionToChart(rd, c);
                for (int m = 0; m < 4 && !through; ++m) {
                    if (m == 2) { continue; }
                    float turns;
                    vec3 q = escherToLanding(qc, m, turns);
                    vec3 d = escherDirectionToLanding(dc, m);
                    float before = q.z - d.z * lastStep - ES_L;
                    float after = q.z - ES_L;
                    // The camera already chose the landing at the threshold.
                    // Rounding the first step back to the eye must not send
                    // some of its rays back through the door a second time.
                    if (stepIndex == 1 && abs(before) < 0.00001) { before = -0.00001; }
                    if (before * after >= 0.0) { continue; }
                    vec3 crossing = q - d * (after / d.z);
                    for (int side = 0; side < 2; ++side) {
                        vec3 centre = escherDoorCentre(side);
                        vec2 off = abs(crossing.xy - centre.xy);
                        if (max(off.x, off.y) > 0.5 * ES_W - 0.10) { continue; }
                        int c2, m2, side2;
                        escherPartner(c, m, side, c2, m2, side2);
                        vec3 q2 = escherDoorCentre(side2) + escherDoorTurn(q - centre, m, side, side2);
                        vec3 d2 = escherDoorTurn(d, m, side, side2);
                        realm = 2 * c2 + side2;
                        vec3 beyond = escherFromChart(escherFromLanding(q2, m2, turns), c2);
                        rd = escherDirectionFromChart(escherDirectionFromLanding(d2, m2), c2);
                        // travel goes on counting from the far side.
                        ro = beyond - rd * travel;
                        p = beyond;
                        through = true;
                        doors += 1;
                        break;
                    }
                }
            }
        }
        hit = escherScene(p);
        float tolerance = max(0.0009 * travel, 0.0006);
        if (hit.distance < tolerance && hit.kind > 0.5) {
            hitSomething = true;
            break;
        }
        lastStep = max(hit.distance * 0.9, tolerance);
        travel += lastStep;
        if (travel > reach) { break; }
    }
    // A ray that ran out of steps while grazing a surface has as good as
    // found it; drawing fog there leaves dark cracks along the stairs.
    if (!hitSomething && travel <= reach && hit.kind > 0.5 && hit.distance < 0.02 + 0.004 * travel) {
        hitSomething = true;
    }

    // Lines across a change of depth or face. Take derivatives outside
    // the hit branch so neighbouring pixels participate even on silhouettes.
    vec3 normal = vec3(0.0);
    if (hitSomething) { normal = escherNormal(p, max(0.0012 * travel, 0.0008)); }
    float scale = 2.3 / (zoom * min(u.resolutionAndCone.x, u.resolutionAndCone.y));
    float px = max(0.0002, travel * scale);
    float facing = saturate(dot(normal, -rd));
    float edge = max(smoothstep(0.38, 1.26, length(fwidth(normal))),
                     smoothstep(4.0, 14.0, fwidth(travel) * facing / px));
    // Pale, slightly blue air: far flights fade into it, so the layers of
    // the space read one behind another, as in a print.
    vec3 fog = mix(vec3(0.06, 0.08, 0.11), vec3(0.29, 0.33, 0.38),
                     saturate(1.0 - dot(screen, screen) * 0.5));
    vec3 color = fog;
    float grid = 0.0;
    float paperTone = 0.75;
    if (hitSomething) {
        int chart = int(hit.chart + 0.5);
        vec3 qc = escherToChart(p, chart);
        vec3 nc = escherDirectionToChart(normal, chart);
        float gloss = 0.1;
        vec3 albedo;
        vec3 glow = vec3(0.0);
        vec2 surface;
        float footprint = px / max(0.22, facing);

        if (hit.kind > 2.5 && hit.kind < 3.5) {
            surface = abs(nc.x) > abs(nc.z) ? qc.zy : qc.xy;
            bool windows = min(nc.x, nc.z) < -0.7;
            albedo = escherPillar(chart, qc, surface, hit.turn, footprint, windows, gloss);
            if (windows) {
                vec2 pane;
                float d = escherWindow(surface, nc.x < -0.7 ? -0.8 : 0.8, pane);
                vec2 lead = vec2(pane.x + pane.y, pane.x - pane.y);
                float came = min(esSeam(lead.x, 0.11), esSeam(lead.y, 0.11));
                float tint = esHash(vec3(round(lead / 0.11), 3.7) + round(surface.x / 0.8));
                float glass = 1.0 - smoothstep(-0.5 * footprint, 0.5 * footprint, d);
                float open = glass * smoothstep(0.004, 0.010 + footprint, came);
                vec3 light = mix(vec3(1.0, 0.36, 0.07), vec3(1.0, 0.58, 0.20), tint);
                albedo = mix(albedo, vec3(0.62, 0.53, 0.40), 1.0 - smoothstep(0.050, 0.056 + footprint, abs(d)));
                albedo = mix(albedo, mix(vec3(0.02), realm == 1 ? vec3(0.9) : vec3(0.12, 0.07, 0.03), open), glass);
                edge = max(edge, 1.0 - smoothstep(0.003, 0.010 + px, min(abs(d), abs(d - 0.055))));
                gloss = mix(gloss, 0.08, glass);
                // The lamps behind the glass, and what they throw on the stone.
                glow = light * (open * (0.58 + 0.50 * tint) * smoothstep(0.0, 0.10, 0.03 - d)
                                + 0.10 * (1.0 - glass) * exp(-7.0 * max(d, 0.0)));
            }
        } else {
            int door = int(hit.door + 0.5);
            float turns;
            vec3 q = escherToLanding(qc, door, turns);
            vec3 qn = escherDirectionToLanding(nc, door);
            vec3 an = abs(qn);
            surface = an.y > max(an.x, an.z) ? q.xz : (an.x > an.z ? q.zy : q.xy);

            int style;
            bool trim = hit.kind > 1.5;
            if (hit.kind > 3.5) {
                // A door's frame is made of the stuff of the realm it leads to.
                int c2, m2, side2;
                escherPartner(chart, door, hit.kind > 4.5 ? 1 : 0, c2, m2, side2);
                style = 2 * c2 + side2;
            } else if (trim) {
                float inner = ES_L - ES_W;
                float ribbon = -0.25 * ES_H * (1.0 - saturate((q.z + inner) / (2.0 * inner)));
                style = 2 * chart + (q.y < ribbon - 0.5 * ES_T ? 1 : 0);
            } else {
                bool under = abs(qn.y) > 0.3 ? qn.y < 0.0 : qn.z > 0.3;
                style = 2 * chart + (under ? 1 : 0);
            }
            albedo = escherMaterial(style, q, surface, trim, an.y > 0.7, footprint, gloss);
            if (!trim && an.y > 0.55) {
                float lip = esSeam(q.z + (style % 2 == 0 ? 0.05 : -0.05), ES_RUN);
                float side = abs(abs(q.x - ES_C) - 0.8);
                float border = q.z < 1.66 ? min(lip, side) : side;
                edge = max(edge, 1.0 - smoothstep(0.004, 0.012 + px, border));
            }
            if (hit.kind > 3.5 && an.z > 0.7) {
                // Stepped architrave, with a fillet following the opening.
                vec2 jamb = abs(q.xy - escherDoorCentre(hit.kind > 4.5 ? 1 : 0).xy);
                float d = max(jamb.x, jamb.y) - 0.70;
                float bead = min(abs(d - 0.036), abs(d - 0.184));
                edge = max(edge, 1.0 - smoothstep(0.002, 0.007 + px, min(abs(d), abs(d - 0.22))));
                albedo *= 0.83 + 0.28 * cos(90.0 * d) + 0.44 * sin(155.0 * d);
                if (bead < 0.012) { albedo = vec3(0.73, 0.38, 0.094); gloss = 0.84; }
                if (style == 2) {
                    vec2 cog = vec2(esSeam(min(jamb.x, jamb.y), 0.2), d - 0.11);
                    albedo = esGear(cog / 0.074, footprint / 0.074, albedo);
                }
            } else if (hit.kind == 2.0) {
                edge = max(edge, 1.0 - smoothstep(0.1, 0.28 + min(0.36, px * 14.0), facing));
                float joint = abs(q.y + 0.85 - 0.4 * round(q.z / 0.8));
                if (esSeam(q.z, 0.8) < 0.055 && joint > 0.65) {
                    albedo = vec3(0.59, 0.28, 0.051);
                    gloss = 0.84;
                }
            }
        }

        vec3 lightDirection = normalize(vec3(0.48, 0.79, 0.37));
        float occlusion = 1.0;
        for (int i = 1; i <= 3; ++i) {
            float away = i == 1 ? 0.065 : (i == 2 ? 0.21 : 0.49);
            float gap = escherScene(p + normal * away).distance;
            occlusion -= 0.32 * saturate(1.0 - gap / away);
        }
        // Light from opposite ends of the same diagonal for all six ups.
        // Moving views omit the shadow rays. Use the average shade of
        // the stairwell to avoid a jump in exposure when the walk stops.
        float shadow = 0.43;
        if (u.camera.w > 1.5 && u.budget.y > 0.5) {
            shadow = 1.0;
            vec3 toward = lightDirection * (dot(normal, lightDirection) >= 0.0 ? 1.0 : -1.0);
            float s = 0.04;
            int shadowSteps = int(u.budget.y);
            for (int i = 0; i < shadowSteps && s < 7.0; ++i) {
                EscherHit occluder = escherScene(p + normal * 0.01 + toward * s);
                float d = occluder.kind > 0.5 ? occluder.distance : max(occluder.distance, 0.3);
                shadow = min(shadow, 6.0 * d / s);
                if (shadow < 0.02) { break; }
                s += clamp(d, 0.03, 0.6);
            }
            shadow = smoothstep(0.0, 1.0, saturate(shadow));
        }
        color = esLight(albedo, gloss, normal, rd, lightDirection, shadow, occlusion) + glow;
        color = mix(fog, color, exp(-travel * 0.052));
        if (realm == 1) {
            float value = sqrt(dot(albedo, vec3(0.26, 0.62, 0.12)));
            paperTone = 0.39 * value + 0.17 * abs(normal.y) + 0.09 * facing
                      + 0.35 * occlusion + 0.21 * shadow - 0.14;
        } else if (realm == 3) {
            float d = min(esSeam(surface.x, 0.1), esSeam(surface.y, 0.1));
            grid = (1.0 - smoothstep(0.0, footprint + 0.001, d)) * (1.0 - smoothstep(0.003, 0.023, footprint));
        }
    }

    // A portal carries the drawing technique with the ray, so the visitor
    // can see a different style through the frame before walking into it.
    float vignette = 1.0 - 0.19 * dot(screen, screen);
    vec3 shade = wToneMap(color * vignette);
    float tone = dot(shade, vec3(0.26, 0.62, 0.12));
    if (realm == 1) {
        // Keep the hatch spacing on the page stable as render quality
        // changes, with enough pixels per stroke even on a small screen.
        float shortSide = min(u.resolutionAndCone.x, u.resolutionAndCone.y);
        vec2 paper = (inPosition.xy - 0.5 * u.resolutionAndCone.xy) * min(1.0, 560.0 / shortSide);
        shade = esPrint(paperTone, paper, edge, hitSomething ? facing : 1.0, normal);
    } else if (realm == 2) {
        // Warm copper highlights against petrol-green shadows.
        shade = wToneMap((color * vec3(1.32, 0.86, 0.49) + vec3(0.0, 0.022, 0.024)) * vignette);
    } else if (realm == 3) {
        float ink = saturate(0.72 * edge + 0.22 * grid + 0.33 * tone * tone);
        shade = mix(vec3(0.006, 0.032, 0.093), vec3(0.53, 0.88, 0.98), ink);
    } else if (realm == 4) {
        shade = mix(shade, tone * vec3(0.74, 0.88, 1.03), 0.56) * (0.69 + 0.56 * tone);
    } else if (realm == 5) {
        shade = saturate(1.18 * shade + 0.36 * (shade - tone)) * (1.0 - 0.57 * edge);
    }
    return vec4(shade, 1.0);
}

uniform WorldUniforms U;
out vec4 fragColor;

void main() {
    // Metal counts rows from the top.
    vec4 position = vec4(gl_FragCoord.x, U.resolutionAndCone.y - gl_FragCoord.y, 0.0, 1.0);
    fragColor = vec4(escherFragment(position, U).rgb, 1.0);
}
`;
