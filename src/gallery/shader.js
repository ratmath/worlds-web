// Gallery.metal in GLSL, written by make-shaders.py from the app's Metal
// shaders. Do not edit: change the Metal files and run the script again.

export const VERTEX = `#version 300 es
void main() {
  vec2 corner = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(corner, 0.0, 1.0);
}`;

export const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;

uniform vec2 uResolution;
uniform vec2 uCamera; // yaw, pitch
uniform vec4 uV[8];   // the world's thirty-two numbers, as in the Metal file
uniform highp sampler2D uData; // the world's longer table (shaderData), 1024 to a row
out vec4 fragColor;

struct WorldValues {
    vec4 v[8];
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

float wSphereHit(vec3 ro, vec3 rd, vec3 center, float radius) {
    vec3 oc = ro - center;
    float b = dot(oc, rd);
    float c = dot(oc, oc) - radius * radius;
    float h = b * b - c;
    return h > 0.0 ? -b - sqrt(h) : -1.0;
}

// The sRGB curve alone, for colours shown as they are.
vec3 wSRGB(vec3 c) {
    c = clamp(c, 0.0, 1.0);
    return mix(12.92 * c, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

// Filmic curve (Narkowicz ACES fit), then the sRGB curve the native render
// target applies by itself.
vec3 wToneMap(vec3 x) {
    x *= 0.9;
    vec3 mapped = clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
    return mix(12.92 * mapped, 1.055 * pow(mapped, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, mapped));
}

#define B_PI 3.14159265
#define B_SLAB 0.45
#define B_VEST 1.2
#define B_VEST_HALF 1.2
#define B_DOOR_HALF 0.6
#define B_STAIR_Z 0.74
#define B_STAIR_R 0.44
#define B_STEPS 14
#define B_RAIL 0.95
#define B_MARGIN 0.10

struct BabelDesign {
    int n;
    float ap;
    float H;
    int open;
    int shelves;
    int vols;
    bool plain;
    int limit;
    vec3 low;
    int floorTurn;
    uint high;
    uint key;
    bool othersFull;
    float hw;      // half the width of a wall
    float sa;      // apothem of the shaft
    float doorH;
    vec3 chosen; // wall, shelf, volume
    bool taken;
    float footprint; // the width a pixel covers where the ray meets a wall
};

vec4 bTable(BabelDesign D, int i) { return texelFetch(uData, ivec2(i % 1024, i / 1024), 0); }

struct BabelStyle {
    vec3 stone;
    vec3 wood;
    vec3 floorA;
    vec3 floorB;
    int floorKind;
    vec3 lamp;
    vec3 metal;
};

// MARK: Hashing (BabelHash in Swift)

uint bMix(uint x) {
    x ^= x >> 16;
    x *= 0x7feb352du;
    x ^= x >> 15;
    x *= 0x846ca68bu;
    x ^= x >> 16;
    return x;
}

uint bCombine(uint a, uint b) {
    return bMix(a ^ (b + 0x9e3779b9u + (a << 6) + (a >> 2)));
}

float bUnit(uint h, uint k) {
    return float(bMix(h + k * 0x9e3779b9u) & 0xffffu) / 65535.0;
}

uint bRoomSeed(BabelDesign D, ivec3 off) {
    if (D.plain) { return 0x0b0b0b0bu; }
    uint s = bCombine(0x5eed0001u, D.key);
    s = bCombine(s, uint(int(D.low.x) + off.x));
    s = bCombine(s, uint(int(D.low.y) + off.y));
    s = bCombine(s, uint(int(D.low.z) + off.z));
    return bCombine(s, D.high);
}

vec3 bHSV(float h, float s, float v) {
    vec3 rgb = clamp(abs(fract(h + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
    return v * mix(vec3(1.0), rgb, s);
}

BabelStyle bStyle(uint seed) {
    BabelStyle s;
    float hue = bUnit(seed, 1u);
    s.stone = bHSV(hue, 0.06 + 0.26 * bUnit(seed, 3u), 0.24 + 0.40 * bUnit(seed, 2u));
    s.wood = bHSV(0.03 + 0.07 * bUnit(seed, 4u), 0.45 + 0.35 * bUnit(seed, 5u),
                  0.14 + 0.30 * bUnit(seed, 6u));
    s.floorKind = int(bUnit(seed, 7u) * 3.999);
    s.floorA = bHSV(hue + 0.5 * bUnit(seed, 8u), 0.15 + 0.45 * bUnit(seed, 9u),
                    0.22 + 0.34 * bUnit(seed, 10u));
    s.floorB = mix(s.floorA * (0.35 + 0.4 * bUnit(seed, 11u)), s.stone, 0.25);
    s.lamp = vec3(1.0, 0.62 + 0.33 * bUnit(seed, 12u), 0.22 + 0.62 * bUnit(seed, 13u))
        * (2.6 + 1.4 * bUnit(seed, 14u));
    s.metal = bHSV(0.07 + 0.08 * bUnit(seed, 15u), 0.30 + 0.50 * bUnit(seed, 16u),
                   0.30 + 0.40 * bUnit(seed, 17u));
    // Keep the room's palette, with the colour of the underlying limestone,
    // bronze and fired clay showing through the stains and glazes.
    s.stone = mix(s.stone, vec3(0.36, 0.318, 0.258), 0.58);
    s.floorA = mix(s.floorA, vec3(0.39, 0.33, 0.25), 0.56);
    s.floorB = mix(s.floorB, vec3(0.135, 0.114, 0.093), 0.62);
    s.metal = mix(s.metal, vec3(0.52, 0.254, 0.067), 0.73);
    s.lamp = mix(s.lamp, vec3(3.2, 2.51, 1.76), 0.54);
    return s;
}

// MARK: The plan of a room

vec2 bRot(vec2 p, float a) {
    float c = cos(a);
    float s = sin(a);
    return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}

// The k-th wall without shelves. They come in opposite pairs, spread round
// the room.
int bOpenWall(int k, int n, int m) {
    int pairs = (m + 1) / 2;
    return ((k / 2) * (n / 2)) / pairs + ((k & 1) != 0 ? n / 2 : 0);
}

bool bIsOpen(int wall, int n, int m) {
    for (int k = 0; k < m; ++k) {
        if (bOpenWall(k, n, m) == wall) { return true; }
    }
    return false;
}

int bShelvedIndex(int wall, int n, int m) {
    int count = 0;
    for (int j = 0; j < wall; ++j) {
        if (!bIsOpen(j, n, m)) { count += 1; }
    }
    return count;
}

// Which neighbour a wall faces: one of the six directions of a honeycomb.
// Each floor is turned one wall further round than the floor below.
ivec3 bDirection(int wall, int n, int floorTurn) {
    int d = ((wall * 6) / n + floorTurn) % 6;
    switch (d) {
        case 0: return ivec3(1, 0, 0);
        case 1: return ivec3(0, 1, 0);
        case 2: return ivec3(-1, 1, 0);
        case 3: return ivec3(-1, 0, 0);
        case 4: return ivec3(0, -1, 0);
        default: return ivec3(1, -1, 0);
    }
}

int bFloorTurn(BabelDesign D, ivec3 off) {
    return ((D.floorTurn + off.z) % 6 + 6) % 6;
}

float bShaftInside(vec2 p, BabelDesign D) {
    // Positive inside the shaft's polygon.
    float most = -1e9;
    for (int i = 0; i < D.n; ++i) {
        float a = 2.0 * B_PI * float(i) / float(D.n);
        most = max(most, dot(p, vec2(cos(a), sin(a))));
    }
    return D.sa - most;
}

// MARK: Surfaces

// Smooth value noise, for wear and mottling.
float bNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    uint ix = uint(int(i.x) + 4096);
    uint iy = uint(int(i.y) + 4096);
    float a = bUnit(bCombine(ix, iy), 1u);
    float b = bUnit(bCombine(ix + 1u, iy), 1u);
    float c = bUnit(bCombine(ix, iy + 1u), 1u);
    float d = bUnit(bCombine(ix + 1u, iy + 1u), 1u);
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float bFbm(vec2 p) {
    return 0.55 * bNoise(p) + 0.30 * bNoise(p * 2.13 + 7.1) + 0.15 * bNoise(p * 4.37 + 3.3);
}

struct BabelSurface {
    vec3 albedo;
    vec3 normal;
    float gloss;
    vec3 glow;
};

// Long grain along u. Bend the growth rings with wide and fine variations
// in the cut, and break the sheen with short, darker pores.
vec3 bTimber(vec2 uv, BabelStyle s) {
    float bend = bNoise(uv * vec2(2.2, 7.5));
    vec2 cut = vec2(uv.x, uv.y + 0.042 * bend);
    float fibres = bNoise(cut * vec2(3.2, 89.0));
    float ring = sin(cut.y * 242.0 + 3.0 * fibres);
    float grain = 0.34 + 0.65 * fibres + 0.46 * bend - 0.23 * smoothstep(0.43, 1.0, ring);
    return mix(s.wood, vec3(0.245, 0.085, 0.025), 0.62) * grain;
}

// A narrow polished lip running along a moulding. A slightly softer line
// in distant rooms avoids flashing sub-pixel highlights as the eye moves.
float bLip(float d, float radius, float px) {
    float width = max(px, radius);
    return (1.0 - smoothstep(0.0, width, abs(d))) * (radius / width);
}

vec3 bFloor(vec2 p, BabelStyle s, uint seed) {
    float cloud = bFbm(p * 3.7);
    float vein = abs(sin(4.6 * p.x + 2.8 * p.y + 8.0 * cloud));
    float polish = 0.65 + 0.58 * cloud + 0.13 * bNoise(p * 90.0) - 0.15 * (1.0 - smoothstep(0.0, 0.16, vein));
    if (s.floorKind == 0) {
        // Hexagonal tiles.
        vec2 q = p * 2.4;
        vec2 r = vec2(1.0, 1.7320508);
        vec2 h = r * 0.5;
        vec2 a = q - r * floor(q / r) - h;
        vec2 b = (q - h) - r * floor((q - h) / r) - h;
        vec2 g = dot(a, a) < dot(b, b) ? a : b;
        vec2 cell = q - g;
        float edge = 0.5 - max(abs(g.x), dot(abs(g), vec2(0.5, 0.8660254)));
        uint id = uint(int(floor(cell.x * 2.0 + 0.5)) * 73856093) ^ uint(int(floor(cell.y * 2.0 + 0.5)) * 19349663);
        vec3 c = mix(s.floorA, s.floorB, step(0.5, bUnit(id ^ seed, 1u)));
        c *= polish * (0.80 + 0.32 * bUnit(id, 4u));
        return c * mix(0.37, 1.0, smoothstep(0.003, 0.027, edge));
    }
    if (s.floorKind == 1) {
        // Planks.
        float row = floor(p.y / 0.17);
        uint id = uint(int(row)) * 2654435761u ^ seed;
        float along = p.x / 1.3 + bUnit(id, 1u);
        uint plank = id ^ uint(int(floor(along))) * 40503u;
        vec3 c = bTimber(p + vec2(bUnit(plank, 3u) * 50.0, 0.0), s) * (0.89 + 0.67 * bUnit(plank, 2u));
        vec2 inside = 0.5 - abs(fract(vec2(p.y / 0.17, along)) - 0.5);
        return c * mix(0.26, 1.0, smoothstep(0.003, 0.031, min(inside.x, inside.y * 7.0)));
    }
    if (s.floorKind == 2) {
        vec2 cell = floor(p / 0.5);
        bool dark = mod(abs(cell.x + cell.y), 2.0) > 0.5;
        vec2 f = fract(p / 0.5);
        float seam = min(min(f.x, f.y), min(1.0 - f.x, 1.0 - f.y));
        vec3 c = (dark ? s.floorB : s.floorA) * polish;
        return c * mix(0.46, 1.0, smoothstep(0.0, 0.018, seam));
    }
    vec2 cell = floor(p / 0.9);
    uint id = uint(int(cell.x) * 73856093) ^ uint(int(cell.y) * 19349663) ^ seed;
    vec2 f = fract(p / 0.9);
    float seam = min(min(f.x, f.y), min(1.0 - f.x, 1.0 - f.y));
    return s.stone * (0.75 + 0.3 * bUnit(id, 1u)) * polish
        * mix(0.5, 1.0, smoothstep(0.006, 0.02, seam));
}

// Coursed stone: big blocks with slightly different tones.
vec3 bStone(vec2 p, BabelStyle s, uint seed) {
    float row = floor(p.y / 0.42);
    float along = p.x / 0.8 + 0.5 * mod(abs(row), 2.0);
    uint id = uint(int(row) * 7919) ^ uint(int(floor(along)) * 104729) ^ seed;
    vec2 f = vec2(fract(along), fract(p.y / 0.42));
    float seam = min(min(f.x * 0.8, f.y * 0.42), min((1.0 - f.x) * 0.8, (1.0 - f.y) * 0.42));
    float mottle = 0.57 + 0.48 * bFbm(p * 3.5 + vec2(bUnit(id, 4u) * 30.0, 0.0))
                 + 0.24 * bNoise(p * 43.0) + 0.12 * bNoise(p * 140.0);
    return s.stone * (0.82 + 0.22 * bUnit(id, 3u)) * mottle
        * mix(0.38, 1.0, smoothstep(0.002, 0.014, seam));
}

// The tilt of a stone block's face near its edges, as (along, up): blocks
// are bevelled, so each catches the light a little differently at its rim.
vec2 bStoneTilt(vec2 p) {
    float row = floor(p.y / 0.42);
    float along = p.x / 0.8 + 0.5 * mod(abs(row), 2.0);
    vec2 f = vec2(fract(along) * 0.8, fract(p.y / 0.42) * 0.42);
    vec2 size = vec2(0.8, 0.42);
    vec2 toEdge = min(f, size - f);
    vec2 tilt = vec2(0.0);
    float bevel = 0.035;
    if (toEdge.x < bevel) { tilt.x = (f.x < 0.4 ? -1.0 : 1.0) * (1.0 - toEdge.x / bevel); }
    if (toEdge.y < bevel) { tilt.y = (f.y < 0.21 ? -1.0 : 1.0) * (1.0 - toEdge.y / bevel); }
    return tilt * 0.6;
}

#define BABEL_SCREEN gStudio


#define G_PI 3.14159265

vec3 gPalette(float t, uint h) {
    vec3 phase = vec3(bUnit(h, 40u), bUnit(h, 41u), bUnit(h, 42u));
    vec3 rate = vec3(1.0, 0.6 + 0.8 * bUnit(h, 43u), 0.6 + 0.8 * bUnit(h, 44u));
    return 0.5 + 0.5 * cos(2.0 * G_PI * (rate * t + phase));
}

// MARK: A picture's numbers
//
// Each scheme reads up to six numbers. In the rooms they come from the
// picture's hash (gDefaults); in the close-up the visitor sets them. The
// list, for each scheme, with GalleryWorld.swift's names:
//   plasma    angle, scale, folds, colour
//   truchet   tiles, line width, reshuffle, colour
//   mondrian  cuts, stop, painted, reshuffle
//   automaton rule, start (0 one cell, 1 a scatter), reshuffle, colour
//   julia     Re c, Im c, steps, colour
//   rose      petals, bands, colour
//   bits      grid, operation (XOR AND OR ×), modulus, colour
//   voronoi   points, edge width, reshuffle, colour
//   formula   t, u, colour

struct GParams {
    float k[6];
};

GParams gDefaults(int kind, uint h) {
    const uint rules[16] = uint[16](30u, 90u, 110u, 54u, 60u, 73u, 105u, 150u,
                             126u, 22u, 45u, 18u, 182u, 122u, 146u, 62u);
    GParams q;
    for (int i = 0; i < 6; ++i) { q.k[i] = 0.0; }
    float colour = bUnit(h, 3u);
    if (kind == 1) {
        q.k[0] = bUnit(h, 1u) * 2.0 * G_PI;
        q.k[1] = 1.5 + 2.5 * bUnit(h, 2u);
        q.k[2] = 3.0;
        q.k[3] = colour;
    } else if (kind == 2) {
        q.k[0] = 3.0 + floor(bUnit(h, 1u) * 8.0);
        q.k[1] = 0.08 + 0.12 * bUnit(h, 2u);
        q.k[3] = colour;
    } else if (kind == 3) {
        q.k[0] = 5.0;
        q.k[1] = 0.25;
        q.k[2] = 0.38;
    } else if (kind == 4) {
        q.k[0] = float(rules[uint(bUnit(h, 1u) * 15.999)]);
        q.k[1] = bUnit(h, 2u) > 0.5 ? 0.0 : 1.0;
        q.k[3] = colour;
    } else if (kind == 5) {
        float angle = bUnit(h, 1u) * 2.0 * G_PI;
        q.k[0] = 0.7885 * cos(angle);
        q.k[1] = 0.7885 * sin(angle);
        q.k[2] = 64.0;
        q.k[3] = colour;
    } else if (kind == 6) {
        q.k[0] = 2.0 + floor(bUnit(h, 1u) * 7.0);
        q.k[1] = 2.0 + floor(bUnit(h, 2u) * 6.0);
        q.k[2] = colour;
    } else if (kind == 7) {
        q.k[0] = float(32u << uint(bUnit(h, 1u) * 2.999));
        q.k[1] = floor(bUnit(h, 2u) * 3.999);
        q.k[2] = 3.0 + floor(bUnit(h, 4u) * 28.999);
        q.k[3] = colour;
    } else if (kind == 8) {
        q.k[0] = 3.0 + floor(bUnit(h, 1u) * 6.0);
        q.k[1] = 0.05;
        q.k[3] = colour;
    } else {
        q.k[0] = bUnit(h, 1u);
        q.k[1] = bUnit(h, 2u);
    }
    return q;
}

// A reshuffle number of 0 keeps the picture's own coin tosses.
uint gShuffled(uint h, float shuffle) {
    return shuffle < 0.5 ? h : bCombine(h, uint(shuffle + 0.5));
}

// MARK: Schemes. Each takes a point with x and y from −1 to 1.

// Waves bent by other waves.
vec3 gPlasma(vec2 p, uint h, GParams q) {
    float a = q.k[0];
    vec2 w = p * q.k[1];
    int folds = int(q.k[2] + 0.5);
    for (int i = 0; i < 12; ++i) {
        if (i >= folds) { break; }
        w += 0.6 * vec2(sin(w.y * 1.7 + a + float(i)), cos(w.x * 1.3 - a * 0.7 + 2.0 * float(i)));
    }
    float v = sin(w.x + w.y) + sin(length(w) * 1.5);
    return gPalette(0.25 * v + q.k[3], h);
}

// Truchet tiles: every square holds two quarter circles, turned one of two ways.
vec3 gTruchet(vec2 p, uint h, GParams q) {
    float n = max(floor(q.k[0] + 0.5), 1.0);
    vec2 g = (p * 0.5 + 0.5) * n;
    vec2 cell = floor(g);
    vec2 f = g - cell;
    uint id = bCombine(bCombine(gShuffled(h, q.k[2]), uint(int(cell.x))), uint(int(cell.y)));
    if (bUnit(id, 1u) > 0.5) { f.x = 1.0 - f.x; }
    float d = min(abs(length(f) - 0.5), abs(length(f - 1.0) - 0.5));
    float width = q.k[1];
    vec3 ground = gPalette(q.k[3], h) * 0.9 + 0.1;
    vec3 line = gPalette(q.k[3] + 0.5, h) * 0.35;
    return mix(line, ground, smoothstep(width - 0.02, width + 0.02, d));
}

// A rectangle cut in two, and the pieces cut again, a few of them painted.
vec3 gMondrian(vec2 p, uint h, GParams q) {
    vec2 lo = vec2(-1.0);
    vec2 hi = vec2(1.0);
    uint id = gShuffled(h, q.k[3]);
    float edge = 1.0;
    int cuts = int(q.k[0] + 0.5);
    for (int depth = 0; depth < 12; ++depth) {
        if (depth >= cuts) { break; }
        vec2 size = hi - lo;
        if (depth > 1 && bUnit(id, 1u) < q.k[1]) { break; }
        bool vertical = size.x * (0.6 + 0.8 * bUnit(id, 2u)) > size.y;
        float cut = 0.3 + 0.4 * bUnit(id, 3u);
        if (vertical) {
            float at = lo.x + size.x * cut;
            edge = min(edge, abs(p.x - at));
            if (p.x < at) { hi.x = at; id = bCombine(id, 1u); } else { lo.x = at; id = bCombine(id, 2u); }
        } else {
            float at = lo.y + size.y * cut;
            edge = min(edge, abs(p.y - at));
            if (p.y < at) { hi.y = at; id = bCombine(id, 3u); } else { lo.y = at; id = bCombine(id, 4u); }
        }
    }
    // Of the painted share, about a third each red, blue and yellow.
    float pick = bUnit(id, 5u);
    float painted = q.k[2];
    vec3 color = vec3(0.93, 0.92, 0.88);
    if (pick > 1.0 - painted * 0.14 / 0.38) { color = vec3(0.80, 0.12, 0.10); }
    else if (pick > 1.0 - painted * 0.26 / 0.38) { color = vec3(0.10, 0.22, 0.60); }
    else if (pick > 1.0 - painted) { color = vec3(0.92, 0.76, 0.12); }
    return edge < 0.028 ? vec3(0.05) : color;
}

// An elementary cellular automaton: each row is made from the row above by
// a rule that looks at a cell and its two neighbours.
vec3 gAutomaton(vec2 p, uint h, GParams q) {
    uint rule = uint(clamp(q.k[0] + 0.5, 0.0, 255.0));
    int column = clamp(int((p.x * 0.5 + 0.5) * 32.0), 0, 31);
    int row = clamp(int((0.5 - p.y * 0.5) * 32.0), 0, 31);
    // It starts from one live cell or from a scatter of them.
    uint cells = q.k[1] < 0.5 ? 0x00010000u : bMix(gShuffled(h, q.k[2]) ^ 0xa5a5u);
    for (int j = 0; j < row; ++j) {
        uint left = (cells << 1) | (cells >> 31);
        uint right = (cells >> 1) | (cells << 31);
        uint next = 0u;
        for (uint k = 0u; k < 8u; ++k) {
            if (((rule >> k) & 1u) != 0u) {
                next |= ((k & 4u) != 0u ? left : ~left) & ((k & 2u) != 0u ? cells : ~cells)
                    & ((k & 1u) != 0u ? right : ~right);
            }
        }
        cells = next;
    }
    bool live = ((cells >> uint(31 - column)) & 1u) != 0u;
    vec3 paper = gPalette(q.k[3], h) * 0.25 + 0.72;
    vec3 ink = gPalette(q.k[3] + 0.45, h) * 0.45;
    return live ? ink : paper;
}

// A Julia set: points whose path under z → z² + c stays near.
vec3 gJulia(vec2 p, uint h, GParams q) {
    vec2 c = vec2(q.k[0], q.k[1]);
    int steps = int(q.k[2] + 0.5);
    vec2 z = p * 1.5;
    float n = 0.0;
    for (int i = 0; i < 2000; ++i) {
        if (i >= steps) { break; }
        z = vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) + c;
        if (dot(z, z) > 64.0) { break; }
        n += 1.0;
    }
    if (n > float(steps) - 0.5) { return vec3(0.03, 0.03, 0.05); }
    float level = n + 1.0 - log2(max(log2(dot(z, z)) * 0.5, 1e-4));
    return gPalette(0.035 * level + q.k[3], h);
}

// A rose, r = |cos kθ|, filled with rings.
vec3 gRose(vec2 p, uint h, GParams q) {
    float k = q.k[0];
    float rings = max(floor(q.k[1] + 0.5), 1.0);
    float r = length(p);
    float petal = abs(cos(0.5 * k * atan(p.y, p.x)));
    vec3 ground = gPalette(q.k[2] + 0.5, h) * 0.2 + 0.05;
    if (r > 0.95 * petal) { return ground; }
    float band = floor(r / max(0.95 * petal, 1e-3) * rings) / rings;
    return gPalette(band * 0.6 + q.k[2], h);
}

// Whole-number games: x and y combined bit by bit, then a remainder taken.
vec3 gBits(vec2 p, uint h, GParams q) {
    float size = max(floor(q.k[0] + 0.5), 1.0);
    uint ix = uint(clamp((p.x * 0.5 + 0.5) * size, 0.0, size - 1.0));
    uint iy = uint(clamp((p.y * 0.5 + 0.5) * size, 0.0, size - 1.0));
    uint op = uint(clamp(q.k[1] + 0.5, 0.0, 3.0));
    uint value = op == 0u ? (ix ^ iy) : (op == 1u ? (ix & iy) : (op == 2u ? (ix | iy) : ix * iy));
    uint modulus = uint(max(q.k[2] + 0.5, 1.0));
    return gPalette(float(value % modulus) / float(modulus) + q.k[3], h);
}

// Voronoi cells: each point takes the colour of the nearest of a scatter of sites.
vec3 gVoronoi(vec2 p, uint h, GParams q) {
    float n = max(floor(q.k[0] + 0.5), 1.0);
    uint hs = gShuffled(h, q.k[2]);
    vec2 g = (p * 0.5 + 0.5) * n;
    vec2 cell = floor(g);
    float best = 1e9;
    float second = 1e9;
    uint bestId = 0u;
    for (int j = -1; j <= 1; ++j) {
        for (int i = -1; i <= 1; ++i) {
            vec2 other = cell + vec2(float(i), float(j));
            uint id = bCombine(bCombine(hs, uint(int(other.x))), uint(int(other.y)));
            vec2 site = other + vec2(bUnit(id, 1u), bUnit(id, 2u));
            float d = length(g - site);
            if (d < best) { second = best; best = d; bestId = id; }
            else if (d < second) { second = d; }
        }
    }
    vec3 color = gPalette(bUnit(bestId, 3u) * 0.5 + q.k[3], h);
    return second - best < q.k[1] ? color * 0.25 : color;
}

float gNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = p - i;
    f = f * f * (3.0 - 2.0 * f);
    uint a = bCombine(uint(int(i.x)), uint(int(i.y)));
    uint b = bCombine(uint(int(i.x) + 1), uint(int(i.y)));
    uint c = bCombine(uint(int(i.x)), uint(int(i.y) + 1));
    uint d = bCombine(uint(int(i.x) + 1), uint(int(i.y) + 1));
    return mix(mix(bUnit(a, 1u), bUnit(b, 1u), f.x), mix(bUnit(c, 1u), bUnit(d, 1u), f.x), f.y) * 2.0 - 1.0;
}

// Where the formula is kept: four steps to a number, in the two groups set
// aside for it and then in the five numbers the rooms leave unused.
float gFormulaNumber(WorldValues P, int index) {
    if (index < 8) { return P.v[6 + index / 4][index % 4]; }
    if (index == 8) { return P.v[2].w; }
    if (index == 9) { return P.v[4].w; }
    if (index == 10) { return P.v[5].y; }
    if (index == 11) { return P.v[5].z; }
    return P.v[5].w;
}

// The visitor's own formula, in reverse Polish: each step pushes a number or
// combines the top of the stack. One number left over is a place on a colour
// wheel; three are red, green and blue.
vec3 gFormula(vec2 p, uint h, GParams q, WorldValues P, int count) {
    float stack[8];
    int top = 0;
    float t = q.k[0];
    float u = q.k[1];
    for (int i = 0; i < count; ++i) {
        int triple = int(gFormulaNumber(P, i / 4) + 0.5);
        int place = i % 4;
        int op = (place == 0 ? triple : (place == 1 ? triple / 64 : (place == 2 ? triple / 4096 : triple / 262144))) % 64;
        float value = 0.0;
        bool push = true;
        if (op == 1) { value = p.x; }
        else if (op == 2) { value = p.y; }
        else if (op == 3) { value = length(p); }
        else if (op == 4) { value = atan(p.y, p.x) / G_PI; }
        else if (op == 5) { value = t; }
        else if (op == 6) { value = u; }
        else if (op >= 10 && op <= 19) { value = float(op - 10); }
        else if (op == 31) { value = top > 0 ? stack[top - 1] : 0.0; }
        else { push = false; }
        if (push) {
            if (top < 8) { stack[top] = value; top += 1; }
            continue;
        }
        if (top < 1) { continue; }
        float b = stack[top - 1];
        if ((op >= 24 && op <= 28) || op == 34 || op == 36 || op == 37 || op == 38 || op == 40) {
            float r = b;
            if (op == 24) { r = sin(G_PI * b); }
            else if (op == 25) { r = cos(G_PI * b); }
            else if (op == 26) { r = sqrt(abs(b)); }
            else if (op == 27) { r = abs(b); }
            else if (op == 28) { r = b - floor(b); }
            else if (op == 34) { r = exp(clamp(b, -20.0, 20.0)); }
            else if (op == 36) { r = abs(b) > 1e-6 ? 1.0 / b : 0.0; }
            else if (op == 37) { r = b > 0.0 ? 1.0 : 0.0; }
            else if (op == 38) { r = floor(b); }
            else { r = -b; }
            stack[top - 1] = r;
            continue;
        }
        if (top < 2) { continue; }
        float a = stack[top - 2];
        float r = 0.0;
        if (op == 20) { r = a + b; }
        else if (op == 21) { r = a - b; }
        else if (op == 22) { r = a * b; }
        else if (op == 23) { r = abs(b) > 1e-6 ? a / b : 0.0; }
        else if (op == 29) { r = min(a, b); }
        else if (op == 30) { r = max(a, b); }
        else if (op == 33) { r = gNoise(vec2(a, b)); }
        else if (op == 35) { r = pow(abs(a), clamp(b, -8.0, 8.0)); }
        else if (op == 39) { r = abs(b) > 1e-6 ? a - b * floor(a / b) : 0.0; }
        else if (op == 32) {
            stack[top - 2] = b;
            stack[top - 1] = a;
            continue;
        }
        stack[top - 2] = r;
        top -= 1;
    }
    if (top >= 3) {
        vec3 rgb = vec3(stack[top - 3], stack[top - 2], stack[top - 1]);
        return clamp(0.5 + 0.5 * rgb, 0.0, 1.0);
    }
    float value = top > 0 ? stack[top - 1] : 0.0;
    if ((isnan(value) || isinf(value))) { value = 0.0; }
    return gPalette(0.5 * value + q.k[2], h);
}

vec3 gScheme(vec2 p, uint h, int kind, GParams q, WorldValues P, int count) {
    switch (kind) {
        case 1: return gPlasma(p, h, q);
        case 2: return gTruchet(p, h, q);
        case 3: return gMondrian(p, h, q);
        case 4: return gAutomaton(p, h, q);
        case 5: return gJulia(p, h, q);
        case 6: return gRose(p, h, q);
        case 7: return gBits(p, h, q);
        case 8: return gVoronoi(p, h, q);
        default: return gFormula(p, h, q, P, count);
    }
}

vec3 gArt(vec2 p, uint h, int scheme, WorldValues P, int count) {
    // A mixed gallery lets each picture choose.
    int kind = scheme == 0 ? 1 + int(bUnit(h, 50u) * 7.999) : scheme;
    return gScheme(p, h, kind, gDefaults(kind, h), P, count);
}

// MARK: The close-up

// One picture, flat and filling the view, with its numbers set by the
// visitor. Shown while v[2].z is 2; then
// v[0]: the point of the picture at the middle of the view (x, y), how much
//       of it the view holds (1 is all of it), and the frame's width
// v[1]: the frame's height (the larger of the two is 1), the scheme, and
//       the picture's hash in two halves
// v[2].xy, v[3]: the six numbers of the scheme
// The formula is where it always is. w is 0 when the rooms are drawn.
vec4 gStudio(vec2 uv, WorldValues P) {
    if (P.v[2].z < 1.5) { return vec4(0.0); }
    vec2 shape = vec2(P.v[0].w, P.v[1].x);
    float scale = P.v[0].z * 1.08;
    vec2 p = P.v[0].xy + uv * scale / shape;
    int kind = int(P.v[1].y + 0.5);
    uint h = uint(P.v[1].z + 0.5) | (uint(P.v[1].w + 0.5) << 16);
    GParams q;
    q.k[0] = P.v[2].x;
    q.k[1] = P.v[2].y;
    q.k[2] = P.v[3].x;
    q.k[3] = P.v[3].y;
    q.k[4] = P.v[3].z;
    q.k[5] = P.v[3].w;
    int count = int(P.v[5].x + 0.5) / 16;
    vec3 art = gScheme(p, h, kind, q, P, count);
    // Past the frame a rule of the whole plane carries on, dimmed; the
    // grids and the cut rectangle stop. A gilt line marks the edge.
    vec2 beyond = (abs(p) - 1.0) * shape / scale;
    float outside = max(beyond.x, beyond.y);
    if (outside > 0.0) {
        bool bounded = kind == 3 || kind == 4 || kind == 7;
        art = bounded ? vec3(0.025, 0.022, 0.03) : art * 0.28;
    }
    if (abs(outside) < 0.004) { art = vec3(0.62, 0.47, 0.18); }
    return vec4(art, 1.0);
}

// A wall of pictures. u runs left to right as seen from inside the room.
BabelSurface gPictures(
    float u, float y, int wallIndex, uint seed, BabelStyle style, BabelDesign D, bool here,
    vec3 outward, vec3 along, WorldValues P, ivec3 off
) {
    BabelSurface result;
    result.normal = -outward;
    result.gloss = 0.05;
    result.glow = vec3(0.0);
    vec2 wall = vec2(u, y);
    float px = max(0.0001, D.footprint);
    float head = D.H - y;
    vec3 plaster = mix(vec3(0.40, 0.38, 0.34), style.stone, 0.56);
    float lime = 0.78 + 0.23 * bFbm(wall * 4.0) + 0.21 * bNoise(wall * 107.0);
    result.albedo = plaster * lime;

    // Oak dado and cornice stay below and above the usable picture area,
    // even in the shortest, most densely hung rooms.
    if (y < 0.44 || head < 0.16) {
        float bevel = min(abs(y - 0.405), abs(head - 0.12));
        vec2 panel = vec2(abs(fract(u * 1.25) - 0.5) * 0.8, abs(y - 0.23));
        float inset = max(panel.x - 0.342, panel.y - 0.112);
        float bead = bLip(inset, 0.017, px) + bLip(bevel, 0.022, px);
        result.albedo = bTimber(inset < 0.0 ? wall.yx : wall, style) * (0.54 + 0.50 * bead);
        result.albedo *= 0.55 + 0.45 * smoothstep(0.003, 0.024, abs(inset - 0.023));
        result.albedo += style.metal * (bLip(bevel - 0.023, 0.008, px) + bLip(y - 0.07, 0.008, px));
        result.normal = normalize(-outward + vec3(0.0, 0.77 * sin(91.0 * bevel) * bead, 0.0));
        result.gloss = 0.36;
        return result;
    }

    // The scheme of the floor this room is on.
    int floorAndCount = int(P.v[5].x + 0.5);
    int scheme = ((floorAndCount % 16 + off.z) % 10 + 10) % 10;
    int count = floorAndCount / 16;

    float usable = D.hw - 0.25;
    float y0 = 0.55;
    float y1 = D.H - 0.35;
    float cellWidth = 2.0 * usable / float(D.vols);
    float cellHeight = (y1 - y0) / float(D.shelves);
    int column = clamp(int((u + usable) / cellWidth), 0, D.vols - 1);
    int row = clamp(int((y1 - y) / cellHeight), 0, D.shelves - 1);
    uint h = bCombine(bCombine(bCombine(seed, uint(wallIndex)), uint(row)), uint(column));

    float halfWidth = min(cellWidth * 0.5 - 0.12, 0.85) * (0.72 + 0.28 * bUnit(h, 60u));
    float halfHeight = min(halfWidth * (0.7 + 0.6 * bUnit(h, 61u)), cellHeight * 0.5 - 0.14);
    vec2 q = vec2(u + usable - (float(column) + 0.5) * cellWidth,
                      y - (y1 - (float(row) + 0.5) * cellHeight));
    vec2 e = abs(q) - vec2(halfWidth, halfHeight);
    float frame = 0.05 + 0.04 * bUnit(h, 62u);
    float d = max(e.x, e.y);

    // A pool of warm light from a shaded picture lamp. The falloff fits
    // the cell so adjacent rows meet without a bright seam.
    vec2 light = vec2(q.x / cellWidth, (q.y - 0.31 * halfHeight) / cellHeight);
    float spill = exp(-14.0 * light.x * light.x - 10.0 * light.y * light.y);
    spill *= 1.0 - smoothstep(0.41, 0.5, max(abs(q.x) / cellWidth, abs(q.y) / cellHeight));
    vec3 wash = vec3(1.0, 0.83, 0.61) * spill;
    result.glow = result.albedo * wash * 1.25;
    if (d < 0.0) {
        vec3 art = gArt(q / vec2(halfWidth, halfHeight), h, scheme, P, count);
        float contact = 0.53 + 0.47 * smoothstep(0.0, 0.021, -d);
        float canvas = 1.0 + 0.055 * (bNoise(q * 360.0) - 0.5) * (1.0 - smoothstep(0.001, 0.005, px));
        result.albedo = art * contact * canvas * 0.63;
        result.glow = art * contact * (0.23 + 0.28 * wash);
        result.gloss = 0.014;
    } else if (d < frame) {
        // Linen mount, a gilt sight edge, hollow and rounded outer bead.
        // Choose the nearest side independently at each mitred corner.
        float t = d / frame;
        vec2 cut = e.x > e.y ? wall.yx : wall;
        bool gilt = bUnit(h, 63u) > 0.5;
        vec3 gold = style.metal * (0.86 + 0.26 * bNoise(cut * 120.0));
        vec3 wood = bTimber(cut, style) * 0.25;
        vec3 moulding = gilt ? gold : wood;
        float slope = t < 0.37 ? -0.95 : (t < 0.65 ? 1.15 - 4.4 * (t - 0.37) : (t - 0.78) * 6.4);
        vec3 axis = e.x > e.y ? along * sign(q.x) : vec3(0.0, sign(q.y), 0.0);
        float bead = bLip(d - 0.76 * frame, 0.11 * frame, px);
        float inner = bLip(d - 0.32 * frame, 0.083 * frame, px);
        result.normal = normalize(-outward + axis * slope);
        result.albedo = moulding * (0.34 + 0.63 * smoothstep(0.41, 0.79, t)) + gold * (bead + inner);
        result.glow = gold * (0.07 + 0.45 * bead + 0.16 * inner) * (0.7 + wash);
        result.gloss = gilt ? 0.82 : 0.37;
        if (t < 0.24) {
            result.normal = -outward;
            result.albedo = vec3(0.70, 0.64, 0.51);
            result.glow = 0.19 * wash;
            result.gloss = 0.015;
        }
    } else {
        // Ambient contact shadow plus a softer shadow cast down the wall.
        float gap = length(max(e - frame, 0.0));
        float offsetGap = max(e.x - frame, abs(q.y + 0.047) - halfHeight - frame);
        float shade = (0.34 + 0.66 * smoothstep(0.0, 0.062, gap))
                    * (0.43 + 0.57 * smoothstep(-0.02, 0.06, offsetGap));
        result.albedo *= shade;
        result.glow *= shade;
        // Brass hood, narrow diffuser and a stem above the frame.
        float stem = min(0.086, 0.5 * cellHeight - halfHeight - frame - 0.025);
        float dy = q.y - halfHeight - frame - stem;
        if (abs(q.x) < 0.49 * halfWidth && abs(dy) < 0.023) {
            result.normal = normalize(-outward + vec3(0.0, dy * 66.0, 0.0));
            result.albedo = style.metal * 0.48;
            result.glow = vec3(1.0, 0.74, 0.35) * (dy < -0.009 ? 2.7 : 0.032);
            result.gloss = 0.93;
        } else if (abs(q.x) < 0.014 && dy < 0.0 && dy > -stem) {
            result.albedo = style.metal * 0.48;
            result.glow = vec3(0.0);
        }
    }
    return result;
}

vec3 bLit(
    BabelSurface s, vec3 p, vec3 rd, vec3 lampA, vec3 lampB, vec3 lampColor, float ao
) {
    // Light that has bounced round the room: warmer from below, where the
    // floor throws it back, and kept out of corners.
    vec3 bounce = mix(vec3(0.16, 0.116, 0.082), vec3(0.105, 0.125, 0.16), 0.5 + 0.5 * s.normal.y);
    vec3 color = s.albedo * bounce * ao + s.glow;
    float direct = 0.19 + 0.81 * ao;
    for (int i = 0; i < 2; ++i) {
        vec3 toLamp = (i == 0 ? lampA : lampB) - p;
        float d2 = dot(toLamp, toLamp);
        vec3 l = toLamp / sqrt(max(0.0001, d2));
        float falloff = 1.0 / (1.0 + 0.39 * d2);
        float diffuse = clamp(dot(s.normal, l), 0.0, 1.0);
        vec3 h = normalize(l - rd);
        float specular = pow(clamp(dot(s.normal, h), 0.0, 1.0), 20.0 + 74.0 * s.gloss) * s.gloss;
        color += lampColor * falloff * direct * (s.albedo * diffuse + 0.94 * specular);
    }
    return color;
}

// Light scattered in the air near a lamp, seen along the part of a ray that
// crosses this room.
vec3 bHalo(vec3 ro, vec3 rd, float reach, vec3 lamp, vec3 lampColor) {
    float t = clamp(dot(lamp - ro, rd), 0.0, reach);
    vec3 q = ro + rd * t - lamp;
    float d2 = dot(q, q);
    return lampColor * (0.0018 / (d2 + 0.004));
}

float bOpenness(float d, float width) {
    float x = clamp(d / width, 0.0, 1.0);
    return x * (2.0 - x);
}

// Spacing divides the side of the shaft exactly, with a heavier post at
// each corner. The same section is used for the polished floor's reflection.
float bSpindle(float across, float halfSpan, float y) {
    float pitch = halfSpan / max(1.0, round(halfSpan / 0.15));
    float x = across - pitch * round(across / pitch);
    float waist = abs(y - 0.46);
    float radius = 0.010 + 0.006 * smoothstep(0.21, 0.31, waist);
    if (abs(waist - 0.307) < 0.024) { radius = 0.027; }
    if (halfSpan - abs(across) < 0.5 * pitch) { radius *= 1.8; }
    return x / radius;
}

BabelSurface bBalustrade(vec3 n, vec3 axis, float across, float spindle, float y, BabelStyle s) {
    BabelSurface rail;
    vec3 up = vec3(0.0, 1.0, 0.0);
    float cap = (y - B_RAIL + 0.046) / 0.046;
    bool wood = cap > -1.0;
    float t = wood ? cap : (y < 0.06 ? (y - 0.03) / 0.03 : spindle);
    vec3 tangent = wood || y < 0.06 ? up : axis;
    rail.normal = normalize(n * sqrt(max(0.01, 1.0 - t * t)) + tangent * t);
    bool gilt = wood ? cap < -0.65 : (y < 0.068 || abs(abs(y - 0.46) - 0.307) < 0.025);
    rail.albedo = gilt ? s.metal : (wood ? bTimber(vec2(across, y), s) * 0.63 : vec3(0.038, 0.044, 0.048));
    rail.gloss = wood ? 0.54 : 0.87;
    float highlight = bLip(t - 0.62, 0.14, 0.0) + 0.44 * bLip(t + 0.56, 0.22, 0.0);
    rail.glow = rail.albedo * (0.16 + 0.76 * highlight) + vec3(0.061, 0.044, 0.031) * highlight;
    return rail;
}

// Intersection with the stem suspending a fluted opal globe.
float bStem(vec3 ro, vec3 rd, vec3 lamp) {
    vec2 offset = ro.xz - lamp.xz;
    float a = dot(rd.xz, rd.xz);
    float b = dot(rd.xz, offset);
    float h = b * b - a * (dot(offset, offset) - 0.017 * 0.017);
    if (h < 0.0 || a < 1e-7) { return -1.0; }
    float t = (-b - sqrt(h)) / a;
    return ro.y + t * rd.y > lamp.y ? t : -1.0;
}

vec3 bPendant(vec3 q, BabelStyle s) {
    float angle = atan(q.z, q.x + 0.00001);
    float flute = cos(18.0 * angle);
    if (q.y > 0.118 || q.y < -0.152 || abs(q.y) < 0.008) {
        float shine = 0.48 + 0.32 * cos(angle * 3.0) + 0.16 * flute;
        return s.metal * (shine + 1.8 * bLip(q.y - 0.127, 0.01, 0.0));
    }
    return s.lamp * (1.02 + 0.29 * flute - 0.38 * sin(q.y * 12.0));
}

// Stepped timber architrave on both faces of each doorway.
BabelSurface bCasing(vec2 uv, vec3 n, BabelStyle s, float doorH) {
    BabelSurface frame;
    float d = max(abs(uv.x) - B_DOOR_HALF, uv.y - doorH);
    bool upright = abs(uv.x) - B_DOOR_HALF > uv.y - doorH;
    float lip = bLip(d - 0.027, 0.012, 0.0) + bLip(d - 0.071, 0.011, 0.0);
    frame.albedo = bTimber(upright ? uv.yx : uv, s) * (0.38 + 0.68 * lip);
    frame.normal = n;
    frame.gloss = 0.4;
    frame.glow = s.metal * (0.095 * lip + 0.32 * bLip(d - 0.061, 0.005, 0.0));
    return frame;
}

// A woven runner round the shaft: side is the distance from its nearer
// edge, along the distance along the wall it lies by.
vec3 bCarpet(float side, float along, float width, uint seed, float px) {
    float pick = bUnit(seed, 21u);
    vec3 field = pick < 0.34 ? vec3(0.20, 0.028, 0.026)
        : (pick < 0.67 ? vec3(0.022, 0.050, 0.125) : vec3(0.022, 0.090, 0.060));
    vec3 cream = vec3(0.46, 0.35, 0.19);
    float middle = 0.5 * width - side;
    // Lozenges in a chain down the middle, and small ones between them.
    vec2 q = vec2(along - 0.44 * round(along / 0.44), middle);
    float lozenge = abs(q.x) + abs(q.y) * 0.9;
    vec2 r = vec2(along - 0.22 - 0.44 * round((along - 0.22) / 0.44), middle);
    float bud = length(vec2(r.x, abs(r.y) - 0.13));
    float soft = 0.004 + px;
    float motif = 1.0 - smoothstep(0.006, 0.006 + soft, abs(lozenge - 0.17));
    motif = max(motif, 1.0 - smoothstep(0.075, 0.075 + soft, lozenge));
    motif = max(motif, 1.0 - smoothstep(0.028, 0.028 + soft, bud));
    // A dark border between two pale lines, with a row of dots in it.
    float border = 1.0 - smoothstep(0.125, 0.125 + soft, side);
    vec2 dot2 = vec2(along - 0.11 * round(along / 0.11), side - 0.072);
    vec3 wool = mix(field, cream, motif * 0.85);
    wool = mix(wool, field * 0.32, border);
    wool = mix(wool, cream, border * (1.0 - smoothstep(0.014, 0.014 + soft, length(dot2))));
    wool = mix(wool, cream, 1.0 - smoothstep(0.006, 0.006 + soft, min(abs(side - 0.018), abs(side - 0.125))));
    // The pile, worn a little where people walk.
    float worn = bFbm(vec2(along, side) * 2.3 + 11.0);
    return wool * (0.78 + 0.30 * worn + 0.20 * (bNoise(vec2(along, side) * 130.0) - 0.5) * clamp(1.0 - px / 0.006, 0.0, 1.0));
}

void main() {
    // The shorter side of the view spans -1...1, y up.
    vec2 screen = gl_FragCoord.xy / uResolution * 2.0 - 1.0;
    float aspect = uResolution.x / uResolution.y;
    vec2 uv = vec2(screen.x * aspect, screen.y) / min(aspect, 1.0);

    WorldValues P;
    for (int i = 0; i < 8; ++i) { P.v[i] = uV[i]; }

#ifdef BABEL_SCREEN
    // A world may show something flat in place of the rooms.
    vec4 flatPicture = BABEL_SCREEN(uv, P);
    if (flatPicture.w > 0.5) { fragColor = vec4(wSRGB(flatPicture.xyz), 1.0); return; }
#endif

    BabelDesign D;
    D.n = int(uV[1].x + 0.5);
    D.ap = uV[1].y;
    D.H = uV[1].z;
    D.open = D.n - int(uV[1].w + 0.5);
    D.shelves = int(uV[2].x + 0.5);
    D.vols = int(uV[2].y + 0.5);
    D.plain = uV[2].z > 0.5;
    D.limit = int(uV[2].w + 0.5);
    D.low = uV[3].xyz;
    D.floorTurn = int(uV[3].w + 0.5);
    D.high = uint(uV[4].x + 0.5) | (uint(uV[4].y + 0.5) << 16);
    D.key = uint(uV[4].z + 0.5);
    D.othersFull = uV[4].w > 0.5;
    D.hw = D.ap * tan(B_PI / float(D.n));
    D.sa = 0.36 * D.ap;
    D.doorH = min(2.1, D.H - 0.25);
    D.chosen = uV[5].xyz;
    D.taken = uV[5].w > 0.5;
    D.footprint = 0.0;

    float yaw = uCamera.x;
    float pitch = uCamera.y;
    float lens = uV[0].w;
    // The angle one pixel spans, near the middle of the view.
    float pixelAngle = 0.87 * lens / min(uResolution.x, uResolution.y);
    vec3 ro = uV[0].xyz;
    vec3 rd = wRotateY(wRotateX(normalize(vec3(uv * 0.72 * lens, -1.65)), pitch), yaw);

    float wallTurn = 2.0 * B_PI / float(D.n);
    float period = D.H + B_SLAB;

    // Which part of the plan the viewer stands in.
    int zone = 0;
    int wallV = 0;
    for (int k = 0; k < D.open; ++k) {
        int wall = bOpenWall(k, D.n, D.open);
        vec2 q = bRot(ro.xz, -wallTurn * float(wall));
        if (zone == 0 && q.x > D.ap) {
            zone = 1;
            wallV = wall;
            ro = vec3(q.x - D.ap - B_VEST, ro.y, q.y);
            vec2 d = bRot(rd.xz, -wallTurn * float(wall));
            rd = vec3(d.x, rd.y, d.y);
        }
    }

    ivec3 off = ivec3(0);
    float travelled = 0.0;
    vec3 tint = vec3(1.0);
    vec3 color = vec3(0.0);
    bool mirrored = false;
    bool finished = false;

    for (int iteration = 0; iteration < 20 && !finished; ++iteration) {
        uint seed = bRoomSeed(D, off);
        BabelStyle style = bStyle(seed);
        bool here = off.x == 0 && off.y == 0 && off.z == 0;
        BabelSurface surface;
        surface.glow = vec3(0.0);
        surface.gloss = 0.1;
        vec3 lampA;
        vec3 lampB;
        vec3 lampColor = style.lamp;
        vec3 p;
        float ao = 1.0;
        vec3 halo = vec3(0.0);

        if (zone == 0) {
            lampA = vec3(0.0, D.H - 0.42, 0.66 * D.ap);
            lampB = vec3(0.0, D.H - 0.42, -0.66 * D.ap);

            float best = 1e9;
            int kind = 0;
            int wall = 0;
            float halfSpan = D.sa * tan(B_PI / float(D.n));
            float railShadow = 0.0;
            vec3 lamp = lampA;
            for (int i = 0; i < D.n; ++i) {
                float a = wallTurn * float(i);
                vec2 nn = vec2(cos(a), sin(a));
                float denom = dot(rd.xz, nn);
                if (denom > 1e-5) {
                    float t = (D.ap - dot(ro.xz, nn)) / denom;
                    if (t < best) { best = t; kind = 1; wall = i; }
                }
                // The railing round the shaft.
                if (abs(denom) > 1e-5) {
                    float t = (D.sa - dot(ro.xz, nn)) / denom;
                    if (t > 1e-3 && t < best) {
                        vec3 q = ro + rd * t;
                        float across = dot(q.xz, vec2(-nn.y, nn.x));
                        if (abs(across) <= halfSpan && q.y >= 0.0 && q.y <= B_RAIL) {
                            float spindle = bSpindle(across, halfSpan, q.y);
                            bool solid = q.y > B_RAIL - 0.092 || q.y < 0.06 || abs(spindle) < 1.0;
                            if (solid) {
                                best = t; kind = 4;
                                vec3 n = vec3(nn.x, 0.0, nn.y) * (denom > 0.0 ? -1.0 : 1.0);
                                surface = bBalustrade(n, vec3(-nn.y, 0.0, nn.x), across, spindle, q.y, style);
                            }
                        } else if (denom < 0.0 && abs(across) <= halfSpan && q.y < 0.0 && q.y > -1.04) {
                            // Mirroring the balusters below y = 0 gives their
                            // reflection without tracing another room.
                            float blur = 1.4 - 4.0 * q.y;
                            float bar = bLip(bSpindle(across, halfSpan, -q.y), blur, 0.0);
                            float cap = bLip(q.y + 0.9, 0.14, 0.0);
                            railShadow = (0.42 * bar + 0.25 * cap) * exp(q.y);
                        }
                    }
                }
            }
            if (rd.y < -1e-5) {
                float t = -ro.y / rd.y;
                if (t < best) { best = t; kind = 2; }
            }
            if (rd.y > 1e-5) {
                float t = (D.H - ro.y) / rd.y;
                if (t < best) { best = t; kind = 3; }
            }
            for (int i = 0; i < 2; ++i) {
                vec3 centre = i == 0 ? lampA : lampB;
                float globe = wSphereHit(ro, rd, centre, 0.17);
                float stem = bStem(ro, rd, centre);
                float tLamp = globe > 1e-3 ? globe : stem;
                if (tLamp > 1e-3 && tLamp < best) { best = tLamp; kind = 5; lamp = centre; }
            }

            best = max(best, 0.0);
            p = ro + rd * best;
            halo = bHalo(ro, rd, best, lampA, lampColor) + bHalo(ro, rd, best, lampB, lampColor);
            color += tint * halo * exp(-0.045 * travelled);
            travelled += best;

            // How far the point is from the walls, for the shade in corners.
            float wallDistance = 1e9;
            for (int i = 0; i < D.n; ++i) {
                float a = wallTurn * float(i);
                wallDistance = min(wallDistance, D.ap - dot(p.xz, vec2(cos(a), sin(a))));
            }

            if (kind == 5) {
                color += tint * bPendant(p - lamp, style) * exp(-0.045 * travelled);
                finished = true;
                continue;
            }
            if (kind == 2 || kind == 3) {
                bool down = kind == 2;
                if (bShaftInside(p.xz, D) > 0.0) {
                    // Through the shaft, if the ray clears the thickness of the floor.
                    float extra = B_SLAB / abs(rd.y);
                    // Intersect the inside faces of the polygonal opening.
                    // This gives each face its own normal and continuous trim.
                    float exitT = extra;
                    vec2 sideN = vec2(0.0);
                    for (int i = 0; i < D.n; ++i) {
                        float a = wallTurn * float(i);
                        vec2 dir = vec2(cos(a), sin(a));
                        float speed = dot(rd.xz, dir);
                        if (speed > 1e-6) {
                            float t = (D.sa - dot(p.xz, dir)) / speed;
                            if (t < exitT) { exitT = t; sideN = dir; }
                        }
                    }
                    p += rd * exitT;
                    travelled += exitT;
                    if (exitT == extra) {
                        float turn = down ? wallTurn : -wallTurn;
                        vec2 xz = bRot(p.xz, turn);
                        vec2 dxz = bRot(rd.xz, turn);
                        ro = vec3(xz.x, down ? D.H : 0.0, xz.y);
                        rd = vec3(dxz.x, rd.y, dxz.y);
                        off.z += down ? -1 : 1;
                        continue;
                    }
                    float depth = down ? -p.y : p.y - D.H;
                    float along = dot(p.xz, vec2(-sideN.y, sideN.x));
                    float lip = bLip(min(depth, B_SLAB - depth) - 0.055, 0.012, pixelAngle * travelled);
                    surface.albedo = mix(bTimber(vec2(along, depth), style) * 0.5, style.metal, lip);
                    surface.glow = style.metal * (0.16 * lip);
                    surface.normal = vec3(-sideN.x, 0.0, -sideN.y);
                } else if (down) {
                    float shaft = -bShaftInside(p.xz, D);
                    float border = min(wallDistance, shaft);
                    float inlay = bLip(border - 0.145, 0.012, pixelAngle * travelled)
                                + bLip(border - 0.183, 0.006, pixelAngle * travelled);
                    surface.albedo = border < 0.12 ? style.stone * 0.31 : bFloor(p.xz, style, seed);
                    surface.albedo = mix(surface.albedo, style.metal, inlay);
                    vec2 grain = vec2(bNoise(p.xz * 21.0), bNoise(p.zx * 27.0)) - 0.5;
                    surface.normal = normalize(vec3(0.044 * grain.x, 1.0, 0.044 * grain.y));
                    surface.gloss = 0.56;
                    ao = bOpenness(wallDistance, 0.56) * (0.34 + 0.66 * bOpenness(shaft, 0.38)) * (1.0 - railShadow);
                    float sheen = pow(1.0 - abs(rd.y), 3.0) * (0.12 + 0.08 * grain.x);
                    surface.glow = style.lamp * (sheen * ao + 0.068 * inlay);
                    float carpet = border - 0.36;
                    if (carpet > 0.0) {
                        // Which side of the room this is, and how far along it.
                        float most = -1e9;
                        float along = 0.0;
                        for (int i = 0; i < D.n; ++i) {
                            float a = wallTurn * float(i);
                            float out1 = dot(p.xz, vec2(cos(a), sin(a)));
                            if (out1 > most) { most = out1; along = dot(p.xz, vec2(-sin(a), cos(a))); }
                        }
                        surface.albedo = bCarpet(carpet, along, D.ap - D.sa - 0.72, seed, pixelAngle * travelled);
                        surface.normal = vec3(0.0, 1.0, 0.0);
                        surface.gloss = 0.0;
                        surface.glow = vec3(0.0);
                    }
                } else {
                    float border = min(wallDistance, -bShaftInside(p.xz, D));
                    float radius = min(length(p.xz - lampA.xz), length(p.xz - lampB.xz));
                    float trim = min(abs(border - 0.24), abs(radius - 0.32));
                    float lip = bLip(trim, 0.031, pixelAngle * travelled);
                    surface.albedo = style.stone * (0.92 + 0.16 * bFbm(p.xz * 4.0) - 0.54 * lip);
                    // Ribs run from the corners of the shaft to the corners of the
                    // room, and the panels between them are painted, with gilt stars.
                    float rib = 1e9;
                    for (int i = 0; i < D.n; ++i) {
                        float a = wallTurn * (float(i) + 0.5);
                        vec2 dir = vec2(cos(a), sin(a));
                        if (dot(p.xz, dir) > 0.0) { rib = min(rib, abs(dot(p.xz, vec2(-dir.y, dir.x)))); }
                    }
                    float px = pixelAngle * travelled;
                    float panel = min(border - 0.30, min(rib - 0.13, radius - 0.40));
                    float pick = bUnit(seed, 22u);
                    vec3 paint = pick < 0.4 ? vec3(0.050, 0.105, 0.175)
                        : (pick < 0.7 ? vec3(0.060, 0.135, 0.115) : vec3(0.170, 0.060, 0.050));
                    vec2 at = p.xz / 0.24;
                    vec2 cell = floor(at);
                    uint star = uint(int(cell.x) + 4096) * 7919u ^ uint(int(cell.y) + 4096) * 104729u ^ seed;
                    vec2 off2 = (at - cell - vec2(0.25 + 0.5 * bUnit(star, 1u), 0.25 + 0.5 * bUnit(star, 2u))) * 0.24;
                    float arms = min(abs(off2.x) + 5.0 * abs(off2.y), abs(off2.y) + 5.0 * abs(off2.x));
                    float gilt = (1.0 - smoothstep(0.022, 0.024 + px, arms)) * step(0.35, bUnit(star, 3u));
                    float painted = smoothstep(0.0, 0.004 + px, panel);
                    surface.albedo = mix(surface.albedo, paint * (0.85 + 0.35 * bFbm(p.xz * 3.0)), painted);
                    lip = max(lip, bLip(panel, 0.014, px));
                    surface.albedo = mix(surface.albedo, style.metal, max(gilt * painted, bLip(panel, 0.014, px)));
                    if (rib < 0.055 && border > 0.15) { surface.albedo = bTimber(p.xz, style) * 0.6; }
                    surface.glow = vec3(0.0);
                    if (border < 0.15 || radius < 0.12) { surface.albedo = bTimber(p.xz, style) * 0.54; }
                    surface.glow = style.metal * (0.20 * lip + 0.25 * gilt * painted + 0.21 * bLip(border - 0.106, 0.012, pixelAngle * travelled));
                    surface.normal = vec3(0.0, -1.0, 0.0);
                    ao = bOpenness(border, 0.54);
                }
            } else if (kind == 1) {
                float a = wallTurn * float(wall);
                vec2 nn = vec2(cos(a), sin(a));
                vec2 tt = vec2(-nn.y, nn.x);
                float across = dot(p.xz, tt);
                ao = bOpenness(p.y, 0.55) * bOpenness(D.H - p.y, 0.45) * bOpenness(D.hw - abs(across), 0.4);
                if (bIsOpen(wall, D.n, D.open)) {
                    if (abs(across) < B_DOOR_HALF && p.y < D.doorH) {
                        ro = vec3(-B_VEST, p.y, across);
                        rd = vec3(dot(rd.xz, nn), rd.y, dot(rd.xz, tt));
                        zone = 1;
                        wallV = wall;
                        continue;
                    }
                    bool frame = abs(across) < B_DOOR_HALF + 0.09 && p.y < D.doorH + 0.09;
                    surface.normal = vec3(-nn.x, 0.0, -nn.y);
                    if (frame) {
                        surface = bCasing(vec2(across, p.y), surface.normal, style, D.doorH);
                    } else {
                        surface.albedo = bStone(vec2(across, p.y), style, seed);
                        vec2 tilt = bStoneTilt(vec2(across, p.y));
                        surface.normal = normalize(surface.normal + vec3(tt.x, 0.0, tt.y) * tilt.x
                                                   + vec3(0.0, tilt.y, 0.0));
                    }
                } else {
                    D.footprint = pixelAngle * travelled;
                    surface = gPictures(across, p.y, bShelvedIndex(wall, D.n, D.open), seed, style, D,
                                         here, vec3(nn.x, 0.0, nn.y), vec3(tt.x, 0.0, tt.y), P, off);
                }
            }
        } else {
            // The vestibule: x runs from this gallery (−) to the next (+).
            // The stair stands on one side and the mirror hangs on the other.
            // Which is which turns round with the wall, so the two galleries
            // that share a vestibule agree about it.
            float side = wallV < D.n / 2 ? 1.0 : -1.0;
            vec2 stair = vec2(0.0, side * B_STAIR_Z);
            lampA = vec3(0.0, D.H - 0.40, -0.45 * side);
            lampB = lampA;
            lampColor = style.lamp * 0.35;

            float best = 1e9;
            int kind = 0;
            if (rd.x > 1e-5) { float t = (B_VEST - ro.x) / rd.x; if (t < best) { best = t; kind = 1; } }
            if (rd.x < -1e-5) { float t = (-B_VEST - ro.x) / rd.x; if (t < best) { best = t; kind = 2; } }
            if (rd.z > 1e-5) { float t = (B_VEST_HALF - ro.z) / rd.z; if (t < best) { best = t; kind = 3; } }
            if (rd.z < -1e-5) { float t = (-B_VEST_HALF - ro.z) / rd.z; if (t < best) { best = t; kind = 4; } }
            if (rd.y < -1e-5) { float t = -ro.y / rd.y; if (t < best) { best = t; kind = 5; } }
            if (rd.y > 1e-5) { float t = (D.H - ro.y) / rd.y; if (t < best) { best = t; kind = 6; } }

            // The spiral stair: a pole and a turn of treads.
            vec3 stairNormal = vec3(0.0);
            {
                vec2 oc = ro.xz - stair;
                float qa = dot(rd.xz, rd.xz);
                float qb = dot(oc, rd.xz);
                float qc = dot(oc, oc) - 0.05 * 0.05;
                float h = qb * qb - qa * qc;
                if (h > 0.0 && qa > 1e-8) {
                    float t = (-qb - sqrt(h)) / qa;
                    if (t > 1e-3 && t < best) {
                        best = t; kind = 7;
                        vec2 q = ro.xz + rd.xz * t - stair;
                        stairNormal = normalize(vec3(q.x, 0.0, q.y));
                    }
                }
            }
            if (abs(rd.y) > 1e-5) {
                for (int k = 0; k < B_STEPS; ++k) {
                    float yk = (float(k) + 0.5) * period / float(B_STEPS);
                    if (yk > D.H - 0.02) { break; }
                    float t = (yk - ro.y) / rd.y;
                    if (t > 1e-3 && t < best) {
                        vec2 q = ro.xz + rd.xz * t - stair;
                        float r = length(q);
                        if (r < B_STAIR_R && r > 0.04) {
                            float turn = fract(atan(q.y, q.x) / (2.0 * B_PI) + (side > 0.0 ? 0.0 : 0.5)
                                              - float(k) / float(B_STEPS));
                            if (turn < 1.15 / float(B_STEPS)) {
                                best = t; kind = 8;
                                stairNormal = vec3(0.0, rd.y > 0.0 ? -1.0 : 1.0, 0.0);
                            }
                        }
                    }
                }
            }

            best = max(best, 0.0);
            p = ro + rd * best;
            travelled += best;
            vec2 room = vec2(B_VEST - abs(p.x), B_VEST_HALF - abs(p.z));
            float upDown = bOpenness(p.y, 0.5) * bOpenness(D.H - p.y, 0.4);
            ao = (kind == 1 || kind == 2) ? upDown * bOpenness(room.y, 0.35)
               : ((kind == 3 || kind == 4) ? upDown * bOpenness(room.x, 0.35)
               : ((kind == 5 || kind == 6) ? bOpenness(min(room.x, room.y), 0.5) : 1.0));
            bool doorway = abs(p.z) < B_DOOR_HALF && p.y < D.doorH;
            bool frame = abs(p.z) < B_DOOR_HALF + 0.09 && p.y < D.doorH + 0.09;

            if (kind == 1) {
                int back = (wallV + D.n / 2) % D.n;
                if (doorway && bIsOpen(back, D.n, D.open)) {
                    // Into the next gallery, by the wall that leads back here.
                    off += bDirection(wallV, D.n, bFloorTurn(D, off));
                    float a = wallTurn * float(back);
                    vec2 nn = vec2(cos(a), sin(a));
                    vec2 tt = vec2(-nn.y, nn.x);
                    ro = vec3(nn.x * D.ap - tt.x * p.z, p.y, nn.y * D.ap - tt.y * p.z);
                    rd = vec3(-nn.x * rd.x - tt.x * rd.z, rd.y, -nn.y * rd.x - tt.y * rd.z);
                    zone = 0;
                    continue;
                }
                surface.normal = vec3(-1.0, 0.0, 0.0);
                if (frame && bIsOpen(back, D.n, D.open)) {
                    surface = bCasing(p.zy, surface.normal, style, D.doorH);
                } else { surface.albedo = bStone(p.zy, style, seed); }
            } else if (kind == 2) {
                if (doorway) {
                    float a = wallTurn * float(wallV);
                    vec2 nn = vec2(cos(a), sin(a));
                    vec2 tt = vec2(-nn.y, nn.x);
                    ro = vec3(nn.x * D.ap + tt.x * p.z, p.y, nn.y * D.ap + tt.y * p.z);
                    rd = vec3(nn.x * rd.x + tt.x * rd.z, rd.y, nn.y * rd.x + tt.y * rd.z);
                    zone = 0;
                    continue;
                }
                surface.normal = vec3(1.0, 0.0, 0.0);
                if (frame) { surface = bCasing(p.zy, surface.normal, style, D.doorH); }
                else { surface.albedo = bStone(p.zy, style, seed); }
            } else if ((kind == 3 && side < 0.0) || (kind == 4 && side > 0.0)) {
                surface.normal = vec3(0.0, 0.0, side);
                bool glass = abs(p.x) < 0.40 && p.y > 0.45 && p.y < 1.95;
                bool gilt = abs(p.x) < 0.46 && p.y > 0.39 && p.y < 2.01;
                float closet = abs(abs(p.x) - 0.84);
                if (glass && !mirrored) {
                    // The mirror, which faithfully duplicates all appearances.
                    ro = p;
                    rd.z = -rd.z;
                    tint *= vec3(0.80, 0.84, 0.88);
                    mirrored = true;
                    continue;
                } else if (gilt) {
                    surface.albedo = vec3(0.70, 0.52, 0.20);
                    surface.gloss = 0.8;
                } else if (closet < 0.24 && p.y < 1.92) {
                    // The doors of the two closets.
                    float d = max(closet - 0.17, abs(fract(p.y / 0.96) - 0.5) - 0.38);
                    float lip = bLip(d - 0.018, 0.014, pixelAngle * travelled);
                    surface.albedo = bTimber(p.yx, style) * (d < 0.0 ? 0.61 : 0.91 + lip);
                    surface.gloss = 0.33;
                } else {
                    surface.albedo = bStone(vec2(p.x, p.y), style, seed);
                }
            } else if (kind == 3 || kind == 4) {
                surface.albedo = bStone(vec2(p.x, p.y), style, seed);
                surface.normal = vec3(0.0, 0.0, -side);
            } else if (kind == 5 || kind == 6) {
                bool down = kind == 5;
                if (length(p.xz - stair) < B_STAIR_R) {
                    float extra = B_SLAB / abs(rd.y);
                    vec3 q = p + rd * extra;
                    if (length(q.xz - stair) < B_STAIR_R) {
                        ro = vec3(q.x, down ? D.H : 0.0, q.z);
                        off.z += down ? -1 : 1;
                        travelled += extra;
                        continue;
                    }
                    surface.albedo = style.stone * 0.8;
                    vec2 away = normalize(stair - p.xz);
                    surface.normal = vec3(away.x, 0.0, away.y);
                } else if (down) {
                    surface.albedo = bFloor(p.xz + vec2(7.3, 2.1), style, seed);
                    surface.normal = vec3(0.0, 1.0, 0.0);
                    surface.gloss = 0.25;
                } else {
                    surface.albedo = style.stone * 1.15;
                    surface.normal = vec3(0.0, -1.0, 0.0);
                }
            } else if (kind == 7) {
                surface.albedo = style.metal;
                surface.normal = stairNormal;
                surface.gloss = 0.8;
            } else {
                vec2 q = p.xz - stair;
                float rim = bLip(length(q) - B_STAIR_R + 0.026, 0.011, pixelAngle * travelled);
                surface.albedo = mix(bTimber(q + p.y, style), style.metal, rim);
                surface.normal = stairNormal;
                surface.gloss = 0.2;
            }
        }

        vec3 lit = bLit(surface, p, rd, lampA, lampB, lampColor, ao);
        color += tint * lit * exp(-0.045 * travelled);
        finished = true;
    }

    // What is far away is lost in the dark of the shaft.
    color += vec3(0.010, 0.009, 0.014);
    float vignette = 1.0 - 0.22 * dot(screen, screen);
    fragColor = vec4(wToneMap(color * vignette), 1.0);
}`;
