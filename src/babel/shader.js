// Babel.metal in GLSL, written by make-shaders.py from the app's Metal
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



// MARK: Lettering

// The table (shaderData) starts with a font of 96 glyphs, characters 32 to
// 126, sixteen dots by twenty-four, one row of sixteen bits to a number and
// so six entries to a glyph; then two entries for each book of this room:
// the length of its first word (0 if not yet known, -1 if it has none),
// then the letters, three to a number, seven bits each.
#define B_GLYPH_ROWS 6
#define B_FONT 576

float bGlyphDot(BabelDesign D, int code, int col, int row) {
    if (col < 0 || col > 15 || row < 0 || row > 23) { return 0.0; }
    vec4 rows = bTable(D, code * B_GLYPH_ROWS + row / 4);
    int r = row % 4;
    float triple = r == 0 ? rows.x : (r == 1 ? rows.y : (r == 2 ? rows.z : rows.w));
    uint bits = uint(triple + 0.5);
    return float((bits >> uint(col)) & 1u);
}

// How much of a point in a glyph is ink. g is in dots, (0, 0) at the top
// left; blur is how far, in dots, a pixel reaches.
float bGlyph(BabelDesign D, int code, vec2 g, float blur) {
    vec2 q = g - 0.5;
    vec2 i = floor(q);
    vec2 f = q - i;
    int x = int(i.x);
    int y = int(i.y);
    float a = bGlyphDot(D, code, x, y);
    float b = bGlyphDot(D, code, x + 1, y);
    float c = bGlyphDot(D, code, x, y + 1);
    float d = bGlyphDot(D, code, x + 1, y + 1);
    float v = mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    float w = clamp(0.15 + 0.5 * blur, 0.15, 0.5);
    // Too small to make out: just the tone of the lettering.
    return mix(smoothstep(0.5 - w, 0.5 + w, v), 0.3, clamp(0.5 * blur - 0.7, 0.0, 1.0));
}

// The ink of a book's first word, run down its spine as on most shelves:
// read with the head tipped to the right. aa runs across the spine, left to
// right, and bb along it from the shelf up; width and length are the
// spine's in metres. Returns the ink, and in y whether the point lies in the
// band the title takes up.
vec2 bSpineWord(BabelDesign D, int slot, float aa, float bb, float width, float length) {
    vec4 head = bTable(D, B_FONT + 2 * slot);
    int count = int(head.x + 0.5);
    if (count <= 0) { return vec2(0.0); }
    vec4 rest = bTable(D, B_FONT + 2 * slot + 1);
    float glyphHeight = min(0.55 * width, 0.5 * length / (float(count) * 0.62));
    float advance = glyphHeight * 0.62;
    // bb is measured up from the shelf; the word starts at the top.
    float along = (0.5 - bb) * length + float(count) * advance * 0.5;
    float across = (aa - 0.5) * width;
    float band = abs((bb - 0.5) * length) < float(count) * advance * 0.5 + 0.35 * glyphHeight ? 1.0 : 0.0;
    int k = int(floor(along / advance));
    if (k < 0 || k >= count || abs(across) > 0.5 * glyphHeight) { return vec2(0.0, band); }
    float triple = k < 3 ? head.y : (k < 6 ? head.z : (k < 9 ? head.w
        : (k < 12 ? rest.x : (k < 15 ? rest.y : rest.z))));
    int shift = 7 * (k % 3);
    int code = int((uint(triple + 0.5) >> uint(shift)) & 127u);
    float cell = glyphHeight / 24.0;
    vec2 g = vec2((along - float(k) * advance) / cell - (0.62 * 24.0 - 16.0) * 0.5,
                      10.0 - across / cell);
    return vec2(bGlyph(D, code, g, D.footprint / cell), band);
}

// The colour of a binding: the dyes an old library is bound in (oxblood,
// claret, calf, chestnut, bottle and forest green, navy, prussian blue,
// ochre, plum, olive, black), each book a little lighter or darker, and
// cloth a little faded.
vec3 bBinding(uint bh, bool cloth) {
    int pick = int(bUnit(bh, 3u) * 13.999);
    vec3 dye = vec3(0.15, 0.16, 0.17);
    if (pick == 0) { dye = vec3(0.30, 0.045, 0.035); }
    if (pick == 1) { dye = vec3(0.20, 0.035, 0.055); }
    if (pick == 2) { dye = vec3(0.40, 0.20, 0.085); }
    if (pick == 3) { dye = vec3(0.24, 0.095, 0.04); }
    if (pick == 4) { dye = vec3(0.035, 0.11, 0.08); }
    if (pick == 5) { dye = vec3(0.06, 0.15, 0.065); }
    if (pick == 6) { dye = vec3(0.035, 0.055, 0.15); }
    if (pick == 7) { dye = vec3(0.04, 0.10, 0.17); }
    if (pick == 8) { dye = vec3(0.42, 0.28, 0.07); }
    if (pick == 9) { dye = vec3(0.16, 0.05, 0.13); }
    if (pick == 10) { dye = vec3(0.19, 0.18, 0.07); }
    if (pick == 11) { dye = vec3(0.045, 0.04, 0.035); }
    if (pick == 12) { dye = vec3(0.36, 0.12, 0.045); }
    // Neighbouring dye lots differ a little in hue as well as in depth.
    vec3 lot = vec3(bUnit(bh, 4u), bUnit(bh, 12u), bUnit(bh, 13u)) - 0.5;
    dye *= (0.70 + 0.60 * bUnit(bh, 5u)) * (1.0 + 0.22 * lot);
    if (cloth) {
        float grey = dot(dye, vec3(0.3, 0.55, 0.15));
        dye = mix(dye, vec3(grey), 0.28) * 1.18 + 0.012;
    }
    return dye;
}

// A wall of shelves. u runs left to right as seen from inside the room.
BabelSurface bShelves(
    float u, float y, int wallIndex, uint seed, BabelStyle style, BabelDesign D, bool here,
    vec3 outward, vec3 along, WorldValues P, ivec3 off
) {
    BabelSurface result;
    result.normal = -outward;
    result.gloss = 0.15;
    result.glow = vec3(0.0);

    float y0 = B_MARGIN;
    float y1 = D.H - B_MARGIN;
    float usable = D.hw - B_MARGIN;
    if (abs(u) > usable || y < y0 || y > y1) {
        float surround = max(abs(u) - usable, max(y0 - y, y - y1));
        float bead = bLip(surround - 0.048, 0.011, D.footprint);
        vec2 grain = abs(u) > usable ? vec2(y, u) : vec2(u, y);
        result.albedo = mix(bTimber(grain, style), style.metal, bead);
        result.glow = style.metal * (0.22 * bead);
        result.gloss = 0.33;
        return result;
    }

    float shelfHeight = (y1 - y0) / float(D.shelves);
    float fs = (y1 - y) / shelfHeight;
    int shelf = clamp(int(fs), 0, D.shelves - 1);
    float within = fs - float(shelf);
    float board = 0.035 / shelfHeight;
    if (within > 1.0 - board) {
        // The front edge of a shelf board: its upper half faces the lamps
        // above, its lower half looks down.
        float onBoard = (within - (1.0 - board)) / board;
        result.albedo = bTimber(vec2(u, y), style) * 1.35;
        vec3 upward = vec3(0.0, 1.0, 0.0);
        result.normal = normalize(-outward + upward * (onBoard < 0.5 ? 0.9 : -0.6));
        result.gloss = 0.25;
        return result;
    }
    float opening = shelfHeight * (1.0 - board);
    float above = (1.0 - board - within) * shelfHeight;

    float pitch = 2.0 * usable / float(D.vols);
    float fu = (u + usable) / pitch;
    int vol = clamp(int(fu), 0, D.vols - 1);
    float a = fu - float(vol);

    int slot = (wallIndex * D.shelves + shelf) * D.vols + vol;
    bool exists = here ? slot < D.limit : D.othersFull;
    bool chosen = here && int(D.chosen.x) == wallIndex && int(D.chosen.y) == shelf
        && int(D.chosen.z) == vol;
    if (chosen && D.taken) { exists = false; }

    uint bh = bCombine(bCombine(bCombine(seed, uint(wallIndex)), uint(shelf)), uint(vol));
    float thickness = D.plain ? 0.90 : 0.55 + 0.43 * bUnit(bh, 1u);
    float height = D.plain ? 0.88 : 0.58 + 0.40 * bUnit(bh, 2u);
    float start = (1.0 - thickness) * (D.plain ? 0.5 : bUnit(bh, 9u));
    float aa = (a - start) / thickness;
    float bb = above / (height * opening);

    float bookWidth = thickness * pitch;
    float bookLength = height * opening;
    // The corners at the head are rounded, so the books are not cut-out blocks.
    float corner = 0.22 * bookWidth;
    vec2 fromHead = vec2(min(aa, 1.0 - aa) * bookWidth, (1.0 - bb) * bookLength);
    bool clipped = fromHead.x < corner && fromHead.y < corner && length(vec2(corner) - fromHead) > corner;

    if (exists && aa > 0.0 && aa < 1.0 && bb < 1.0 && !clipped) {
        // Bound in leather, in cloth, or in pale vellum.
        float material = D.plain ? 0.2 : bUnit(bh, 10u);
        bool leather = material < 0.5;
        bool cloth = material >= 0.5 && material < 0.86;
        vec3 cover = D.plain
            ? vec3(0.17, 0.09, 0.05)
            : bBinding(bh, cloth);
        if (!leather && !cloth) { cover = vec3(0.50, 0.41, 0.27) * (0.62 + 0.36 * bUnit(bh, 11u)); }
        float bands = D.plain ? 0.6 : bUnit(bh, 6u);
        float label = D.plain ? 0.2 : bUnit(bh, 7u);
        vec3 gold = vec3(0.80, 0.62, 0.26);

        // The spine is rounded: darker as it turns away at the sides.
        float side = (aa - 0.5) * 2.0;
        float curve = sqrt(max(1.0 - 0.85 * side * side, 0.0));
        vec3 albedo = cover * (0.50 + 0.50 * curve);
        float gloss = leather ? 0.25 + 0.35 * bUnit(bh, 8u) : (cloth ? 0.04 : 0.30);

        // The surface, in metres along the spine, and how much of its fine
        // detail a pixel can show.
        vec2 sp = vec2(aa * bookWidth, bb * bookLength) + vec2(float(vol) * 1.7, float(shelf) * 3.1);
        float fine = clamp(1.0 - D.footprint / 0.0025, 0.0, 1.0);
        float rib = 0.0;
        if (leather) {
            // Pebbled grain, darker creases, and paler rubbing near the edges.
            float grain = bNoise(sp * 900.0);
            float crease = bFbm(sp * 140.0);
            albedo *= mix(1.0, 0.80 + 0.36 * grain, fine) * (0.82 + 0.34 * crease);
            float rubbed = smoothstep(0.55, 0.85, abs(side)) * smoothstep(0.45, 0.75, bFbm(sp * 60.0 + 3.0));
            albedo = mix(albedo, cover * 1.45 + 0.04, 0.45 * rubbed);
            if (bands > 0.45) {
                // Raised bands across the spine, over the cords it was sewn on.
                for (int i = 0; i < 4; ++i) {
                    float at = i == 0 ? 0.12 : (i == 1 ? 0.88 : (i == 2 ? 0.21 : 0.79));
                    if (i >= 2 && bands < 0.72) { break; }
                    float d = (bb - at) * bookLength / 0.0038;
                    if (abs(d) < 1.0) {
                        rib = d * 0.9;
                        albedo *= 1.12 - 0.25 * abs(d);
                    } else if (bands > 0.82 && abs(d) < 1.45) {
                        albedo = gold;
                        gloss = 0.9;
                    }
                }
            }
        } else if (cloth) {
            // A weave of threads, too fine to see from across the room.
            vec2 threads = sp / 0.0011;
            float weave = 0.5 + 0.5 * sin(threads.x * 6.2832) * sin(threads.y * 6.2832);
            float closeUp = clamp(1.0 - D.footprint / 0.0009, 0.0, 1.0);
            albedo *= mix(1.0, 0.86 + 0.24 * weave, closeUp) * (0.90 + 0.2 * bFbm(sp * 70.0));
            if (bands > 0.45) {
                bool band = (bb > 0.10 && bb < 0.125) || (bb > 0.875 && bb < 0.90);
                if (bands > 0.75) { band = band || (bb > 0.20 && bb < 0.212) || (bb > 0.79 && bb < 0.802); }
                if (band) { albedo = gold; gloss = 0.9; }
            }
        } else {
            // Vellum: smooth, with blotches where it has yellowed.
            albedo *= 0.88 + 0.18 * bFbm(sp * 45.0);
        }

        vec2 word = here ? bSpineWord(D, slot, aa, bb, bookWidth, bookLength) : vec2(0.0);
        float lettered = here ? bTable(D, B_FONT + 2 * slot).x : 0.0;
        if (lettered != 0.0) {
            // The first word, on a label or straight on the binding: gilt,
            // or brown ink on vellum.
            vec3 ink = (!leather && !cloth) ? vec3(0.16, 0.10, 0.06) : gold;
            if (label > 0.35 && word.y > 0.5 && aa > 0.10 && aa < 0.90) {
                albedo = (label > 0.7 ? vec3(0.60, 0.53, 0.38) : cover * 0.45) * (0.55 + 0.45 * curve);
                ink = label > 0.7 ? vec3(0.10, 0.07, 0.05) : gold;
                gloss = 0.1;
            }
            albedo = mix(albedo, ink, word.x);
            gloss = mix(gloss, ink.x > 0.5 ? 0.9 : 0.1, word.x);
        } else if (label > 0.35 && bb > 0.50 && bb < 0.78 && aa > 0.12 && aa < 0.88) {
            vec3 paper = label > 0.7 ? vec3(0.60, 0.53, 0.38) : cover * 0.45;
            vec3 ink = label > 0.7 ? vec3(0.10, 0.07, 0.05) : gold;
            // The title runs down the spine: a column of small marks.
            float row = (bb - 0.52) / 0.24 * 9.0;
            bool mark = row > 0.0 && row < 9.0 && fract(row) < 0.62 && aa > 0.28 && aa < 0.72
                && bUnit(bh, 20u + uint(int(row))) > 0.3;
            albedo = mark ? ink : paper;
            gloss = 0.1;
        }
        // Worn at the head and the foot.
        float toEnd = min(bb, 1.0 - bb) * bookLength;
        albedo *= 0.72 + 0.28 * smoothstep(0.0, 0.007, toEnd);

        // The shelf above shades the tops of the books, and the books shade
        // one another near the shelf they stand on.
        float shade = (0.5 + 0.5 * smoothstep(0.0, 0.10, above)) * (0.8 + 0.2 * smoothstep(0.0, 0.05, opening - above));
        // Old bindings are not even.
        shade *= 0.88 + 0.22 * bNoise(vec2(aa * 3.0 + float(vol) * 5.3, bb * 14.0 + float(shelf) * 2.7));
        result.albedo = albedo * shade;
        result.gloss = gloss;
        // A rounded spine, and the raised bands tipping toward the lamps.
        result.normal = normalize(-outward + along * (side * 0.95) + vec3(0.0, rib, 0.0));
        if (chosen) { result.glow = cover * 0.5 + vec3(0.10, 0.08, 0.04); }
        return result;
    }

    // The dark of the shelf behind and above the books, darkest under the
    // board above and between the books.
    float gap = min(abs(aa), abs(aa - 1.0)) * thickness * pitch;
    result.albedo = style.wood * (0.06 + 0.26 * smoothstep(0.0, 1.0, 1.0 - above / opening))
        * (0.6 + 0.4 * smoothstep(0.0, 0.03, gap));
    result.gloss = 0.0;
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
                    surface = bShelves(across, p.y, bShelvedIndex(wall, D.n, D.open), seed, style, D,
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
