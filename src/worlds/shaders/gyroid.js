// Gyroid.metal in GLSL, written by make-shaders.py from the app's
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


// Soap films: the gyroid and its two cousins, surfaces that repeat for ever
// in three directions and split all of space into two mazes.
//
// Each is drawn as the place where a sum of sines and cosines is zero, which
// is within a fraction of a percent of the true film. The films are clear, so
// a ray goes on through each one it meets, gathering a little light from it.
//
// v[0]: read by the mesh shader, which draws the catenoid and the helicoid
// v[1]: surface (0 gyroid, 1 Schwarz's P, 2 Schwarz's D, 3 none), level, size of a cell, how solid
// v[2]: block (0 ball, 1 cube, 2 endless), its size, film thickness, unused

float gyField(vec3 p, float kind) {
    vec3 s = sin(p);
    vec3 c = cos(p);
    if (kind < 0.5) { return s.x * c.y + s.y * c.z + s.z * c.x; }
    if (kind < 1.5) { return c.x + c.y + c.z; }
    return 1.2 * (c.x * c.y * c.z - s.x * s.y * s.z);
}

vec3 gyGradient(vec3 p, float kind) {
    vec3 s = sin(p);
    vec3 c = cos(p);
    if (kind < 0.5) {
        return vec3(c.x * c.y - s.z * s.x, c.y * c.z - s.x * s.y, c.z * c.x - s.y * s.z);
    }
    if (kind < 1.5) { return -s; }
    return 1.2 * vec3(-s.x * c.y * c.z - c.x * s.y * s.z,
                        -c.x * s.y * c.z - s.x * c.y * s.z,
                        -c.x * c.y * s.z - s.x * s.y * c.z);
}

// How far p is inside the block that the film is cut to.
float gyInside(vec3 p, float block, float size) {
    if (block < 0.5) { return size - length(p); }
    if (block < 1.5) {
        vec3 q = 0.86 * size - abs(p);
        return min(q.x, min(q.y, q.z));
    }
    return 1e3;
}

// The colours of a thin film, from light reflected at its two faces: some
// wavelengths meet in step and some cancel.
vec3 gyFilm(float thickness, float facing) {
    float inside = sqrt(1.0 - (1.0 - facing * facing) / 1.77);
    float path = 2.0 * 1.33 * thickness * inside;
    vec3 wave = vec3(650.0, 540.0, 450.0);
    vec3 phase = 6.2831853 * path / wave;
    return 0.5 - 0.5 * cos(phase);
}

float gyNoise(vec3 p) {
    return sin(p.x * 1.7 + 1.3 * sin(p.y * 1.1 + 0.7)) * sin(p.y * 1.3 + 1.1 * sin(p.z * 1.9)) + sin(p.z * 1.5 + 1.7 * sin(p.x * 0.9));
}

vec4 gyroidFragment(vec4 inPosition, WorldUniforms u) {

    vec2 screen;
    vec2 uv = wViewCoordinates(inPosition, u.resolutionAndCone, screen);
    float yaw = u.camera.x;
    float pitch = u.camera.y;
    vec3 ro = wRotateY(wRotateX(vec3(0.0, 0.0, u.camera.z), pitch), yaw) + u.focus.xyz;
    vec3 rd = wRotateY(wRotateX(normalize(vec3(uv * 0.72, -1.65)), pitch), yaw);
    vec3 lightDirection = wRotateY(wRotateX(normalize(vec3(-0.55, 0.70, 0.55)), pitch), yaw);
    float vignette = 1.0 - 0.26 * dot(screen, screen);

    float kind = u.v[1].x;
    float level = u.v[1].y;
    float cell = u.v[1].z;
    float solid = saturate(u.v[1].w);
    float block = u.v[2].x;
    float size = u.v[2].y;
    int palette = int(u.budget.z);
    vec3 behind = wBackground(rd) + vec3(0.010, 0.014, 0.024);
    vec3 gathered = vec3(0.0);
    float through = 1.0;
    float reached = 1e20;

    if (kind < 2.5) {
        float k = 6.2831853 / cell;
        float t = 0.0;
        float end = block > 1.5 ? 16.0 * cell : 0.0;
        if (block < 1.5) {
            vec2 span = wBoundingSphere(ro, rd, block < 0.5 ? size : 0.86 * 1.7321 * size);
            t = max(span.x, 0.0);
            end = span.y;
        }
        float limit = kind < 0.5 ? 1.75 : (kind < 1.5 ? 1.75 : 1.25);
        float before = gyField((ro + rd * t) * k, kind) - level;
        int maxSteps = int(u.budget.x);
        for (int i = 0; i < 240; ++i) {
            if (i >= maxSteps || t >= end || through < 0.02) { break; }
            // The field changes no faster than this, so a ray cannot jump
            // over a film; near one it takes a short step across.
            float h = max(abs(before) / (limit * k), 0.0035 * cell + 0.0016 * t);
            float next = t + h;
            float after = gyField((ro + rd * next) * k, kind) - level;
            if (before * after < 0.0) {
                float a = t;
                float b = next;
                float fa = before;
                for (int j = 0; j < 3; ++j) {
                    float m = mix(a, b, 0.5);
                    float fm = gyField((ro + rd * m) * k, kind) - level;
                    if (fa * fm < 0.0) { b = m; } else { a = m; fa = fm; }
                }
                float hit = 0.5 * (a + b);
                vec3 p = ro + rd * hit;
                float inside = gyInside(p, block, size);
                if (inside > 0.0) {
                    if (reached > 1e19) { reached = hit; }
                    vec3 n = normalize(gyGradient(p * k, kind));
                    float side = dot(n, rd) < 0.0 ? 1.0 : 0.0;
                    if (side < 0.5) { n = -n; }
                    float facing = saturate(-dot(n, rd));
                    float glance = pow(1.0 - facing, 3.0);
                    vec3 halfway = normalize(lightDirection - rd);
                    float shine = pow(saturate(dot(n, halfway)), 90.0);
                    vec3 mirrored = reflect(rd, n);
                    float window = smoothstep(0.55, 0.95, dot(mirrored, lightDirection))
                        + 0.35 * smoothstep(0.2, 0.9, mirrored.y);
                    float diffuse = saturate(dot(n, lightDirection));
                    float hollow = saturate(0.55 + 0.25 * inside / max(size, 0.1));

                    vec3 paint;
                    float cover;
                    if (palette == 0) {
                        // Films drain, so they are thicker lower down.
                        float thick = u.v[2].z * (1.0 - 0.20 * p.y) + 85.0 * gyNoise(p * 2.2);
                        vec3 film = gyFilm(max(thick, 30.0), facing);
                        paint = film * (0.30 + 0.75 * diffuse + 1.5 * window * (0.25 + glance)) + vec3(0.9) * shine;
                        paint = mix(paint, paint * vec3(0.85, 0.95, 1.15), 0.5);
                        cover = mix(0.26 + 0.55 * glance + 0.30 * shine, 1.0, solid);
                    } else {
                        vec3 warm = palette == 1 ? vec3(0.90, 0.45, 0.11) : vec3(0.78, 0.76, 0.72);
                        vec3 cool = palette == 1 ? vec3(0.05, 0.36, 0.52) : vec3(0.40, 0.44, 0.52);
                        paint = wShade(side > 0.5 ? warm : cool, n, rd, lightDirection, 1.0, hollow);
                        cover = mix(0.42 + 0.45 * glance, 1.0, solid);
                    }
                    // The cut edge is held by a wire, as a real film would be.
                    float rim = 1.0 - smoothstep(0.012 * size, 0.020 * size, inside);
                    if (rim > 0.0 && block < 1.5) {
                        vec3 wire = vec3(0.62, 0.50, 0.30) * (0.35 + 0.9 * diffuse) + 0.6 * shine;
                        paint = mix(paint, wire, rim);
                        cover = mix(cover, 1.0, rim);
                    }
                    // What is far off is lost in a haze.
                    float haze = block > 1.5 ? exp(-0.13 * hit / cell * 1.6) : 1.0;
                    paint = mix(vec3(0.030, 0.042, 0.075), paint, haze);
                    gathered += through * cover * paint;
                    through *= 1.0 - cover;
                }
            }
            t = next;
            before = after;
        }
        if (block > 1.5) { behind = vec3(0.030, 0.042, 0.075); }
    }

    vec3 color = gathered + through * behind;
    color = wDrawMarkers(color, ro, rd, lightDirection, reached, int(u.budget.w));
    return vec4(wToneMap(color * vignette), 1.0);
}

uniform WorldUniforms U;
out vec4 fragColor;

void main() {
    // Metal counts rows from the top.
    vec4 position = vec4(gl_FragCoord.x, U.resolutionAndCone.y - gl_FragCoord.y, 0.0, 1.0);
    fragColor = vec4(gyroidFragment(position, U).rgb, 1.0);
}
`;
