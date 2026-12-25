import { sceneURL, mountTools, RenderQuality, reducedMotion } from '../site.js';
import { compileProgram, manageGraphics } from '../graphics.js';
import { worldSceneText, readWorldScene } from '../scene-state.js';
import { advancePlayback } from '../playback.js';
// The screen for one world: its picture, control panel and guided tour. This is
// Worlds/Core in the app (WorldDefinition, WorldModel, WorldView and
// WorldMetalView) for the web. Each world is a plain object with the same
// fields as the app's `World`; `start(world)` runs it in the page.
//
// What follows # in the page's address is always the scene on screen.

import { Wide } from './wide.js';

// MARK: State

export const VALUE_COUNT = 32;
/** The scale at which a flat world stores the small half of a wide centre. */
export const WIDE_LOW = 2 ** 53;

export function newState() {
  return {
    values: new Array(VALUE_COUNT).fill(0),
    palette: 0,
    yaw: -0.55,
    pitch: 0.45,
    cameraDistance: 3.35,
    focus: [0, 0, 0],
  };
}

export const copyState = state => ({ ...state, values: [...state.values], focus: [...state.focus] });

/** One stop of an animation: WorldKeyframe in the app. */
export const keyframe = (target, duration, hold = 0, direct = false) =>
  ({ target: copyState(target), duration, hold, direct });

/**
 * Blend used by animations. Distance moves logarithmically so zooming feels
 * even, and the camera backs away while the focus point travels so it does
 * not cut through the object.
 */
export function interpolate(a, b, t, world, direct = false) {
  const mix = (x, y) => x + (y - x) * t;
  const out = copyState(b);
  for (let index = 0; index < VALUE_COUNT; index += 1) {
    if (!world.discreteValues?.has(index)) { out.values[index] = mix(a.values[index], b.values[index]); }
  }
  out.yaw = mix(a.yaw, b.yaw);
  out.pitch = mix(a.pitch, b.pitch);
  out.focus = [0, 1, 2].map(i => mix(a.focus[i], b.focus[i]));

  let distance = Math.exp(mix(Math.log(a.cameraDistance), Math.log(b.cameraDistance)));
  if (world.cameraBacksAwayWhenMoving !== false && !direct) {
    const focusTravel = Math.hypot(b.focus[0] - a.focus[0], b.focus[1] - a.focus[1], b.focus[2] - a.focus[2]);
    const turn = Math.abs(b.yaw - a.yaw) + Math.abs(b.pitch - a.pitch);
    const closest = Math.min(a.cameraDistance, b.cameraDistance);
    distance += (1.8 * focusTravel + Math.max(0, 1.2 - closest) * Math.min(turn, 1.0)) * Math.sin(Math.PI * t);
  }
  out.cameraDistance = Math.min(distance, world.cameraDistanceRange[1]);
  if (world.flatCentre && Math.abs(a.cameraDistance - b.cameraDistance) > 1e-12) {
    // A flat picture's centre moves in step with its scale, so the spot being
    // zoomed toward stays put on screen.
    const w = (out.cameraDistance - b.cameraDistance) / (a.cameraDistance - b.cameraDistance);
    for (const index of world.flatCentre) {
      out.values[index] = b.values[index] + (a.values[index] - b.values[index]) * w;
    }
  }
  if (world.flatCentre && world.flatCentreLow && a.cameraDistance !== b.cameraDistance) {
    // A centre kept to twice the digits moves the same way, with the
    // arithmetic carried through both halves. The small half is stored
    // multiplied by 2⁵³, so that an address can hold it.
    const w = (out.cameraDistance - b.cameraDistance) / (a.cameraDistance - b.cameraDistance);
    world.flatCentre.forEach((high, i) => {
      const low = world.flatCentreLow[i];
      const from = [a.values[high], a.values[low] / WIDE_LOW];
      const to = [b.values[high], b.values[low] / WIDE_LOW];
      const moved = Wide.add(to, Wide.times(Wide.sub(from, to), w));
      out.values[high] = moved[0];
      out.values[low] = moved[1] * WIDE_LOW;
    });
  }
  if (world.flatFocus && Math.abs(a.cameraDistance - b.cameraDistance) > 1e-12) {
    // The same, for flat pictures that pan by moving the focus.
    const w = (out.cameraDistance - b.cameraDistance) / (a.cameraDistance - b.cameraDistance);
    out.focus = [0, 1, 2].map(i => b.focus[i] + (a.focus[i] - b.focus[i]) * w);
  }
  return out;
}

// MARK: Controls

export const slider = (title, index, range, display, visible = () => true) =>
  ({ kind: 'slider', title, index, range, display, visible });
export const picker = (title, index, options) => ({ kind: 'picker', title, index, options, visible: () => true });
export const toggle = (title, index) => ({ kind: 'toggle', title, index, visible: () => true });
export const movePad = title => ({ kind: 'movePad', title, visible: () => true });
export const readout = (title, value) => ({ kind: 'readout', title, value, visible: () => true });
export const group = (title, note, controls) => ({ title, note, controls });

// MARK: Camera

/** The camera model shared by every ray-marched world. */
export const Camera = {
  rotate(v, yaw, pitch) {
    const sp = Math.sin(pitch), cp = Math.cos(pitch);
    const x = [v[0], cp * v[1] - sp * v[2], sp * v[1] + cp * v[2]];
    const sy = Math.sin(yaw), cy = Math.cos(yaw);
    return [cy * x[0] + sy * x[2], x[1], -sy * x[0] + cy * x[2]];
  },

  position(state) {
    const back = Camera.rotate([0, 0, state.cameraDistance], state.yaw, state.pitch);
    return [state.focus[0] + back[0], state.focus[1] + back[1], state.focus[2] + back[2]];
  },

  /** View coordinates of a place in the picture: x and y in units of half the
      shorter side, with y up and the vertical shift removed. */
  viewPoint(x, y, width, height, verticalShift = 0) {
    if (!(width > 0 && height > 0)) { return null; }
    const aspect = width / height;
    const fit = Math.min(aspect, 1);
    return [((x / width) * 2 - 1) * aspect / fit, -((y / height) * 2 - 1) / fit - verticalShift];
  },

  rayDirection(x, y, width, height, verticalShift, state) {
    const uv = Camera.viewPoint(x, y, width, height, verticalShift);
    if (!uv) { return null; }
    const local = [uv[0] * 0.72, uv[1] * 0.72, -1.65];
    const length = Math.hypot(...local);
    return Camera.rotate(local.map(c => c / length), state.yaw, state.pitch);
  },

  /** Marches one ray through a world's distance field. */
  raycast(origin, direction, state, distance) {
    let travel = 0;
    for (let i = 0; i < 700; i += 1) {
      const point = [0, 1, 2].map(k => origin[k] + direction[k] * travel);
      const d = distance(point, state);
      if (!Number.isFinite(d)) { return null; }
      const threshold = Math.max(2e-4 * travel, 1e-7);
      if (d < threshold) { return { point, travel }; }
      travel += Math.max(d * 0.8, threshold * 0.35);
      if (travel > 40) { return null; }
    }
    return null;
  },

  /** Camera angles that look at the focus from the side `direction` is on. */
  viewAngles(direction) {
    const length = Math.hypot(...direction);
    if (!(length > 1e-9)) { return { yaw: 0, pitch: 0 }; }
    const d = direction.map(c => c / length);
    const pitch = Math.min(Math.max(-Math.asin(Math.min(Math.max(d[1], -1), 1)), -1.45), 1.45);
    return { yaw: Math.atan2(d[0], d[2]), pitch };
  },
};

/** Number formatting shared by the readouts. */
export const Format = {
  fixed: (value, digits) =>
    value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }),
  number(value, digits = 4) {
    if (!Number.isFinite(value)) { return '∞'; }
    if (Math.abs(value) >= 100000) { return value.toExponential(2).replace('e+', 'E').replace('e', 'E'); }
    return Format.fixed(value, digits);
  },
  significant(value, digits = 3) {
    if (!Number.isFinite(value)) { return '∞'; }
    return value.toLocaleString('en-US', { minimumSignificantDigits: digits, maximumSignificantDigits: digits });
  },
  /** A magnification for a label: 3.4×, 12,400×, 1.2 × 10¹². */
  zoom(value) {
    if (!(Number.isFinite(value) && value > 0)) { return '∞'; }
    if (value >= 0.1 && value < 100) { return value.toFixed(1) + '×'; }
    if (value >= 100 && value < 1e6) { return Math.round(value).toLocaleString('en-US') + '×'; }
    let power = Math.floor(Math.log10(value));
    let lead = value / 10 ** power;
    if (lead >= 9.95) { lead = 1; power += 1; }
    return `${lead.toFixed(1)} × 10${String(power).replace('-', '⁻').replace(/\d/g, d => '⁰¹²³⁴⁵⁶⁷⁸⁹'[d])}`;
  },
  degrees: (radians, digits = 2) => Format.fixed(radians * 180 / Math.PI, digits) + '°',
  vector: (v, digits = 3) => `(${v.map(c => Format.number(c, digits)).join(', ')})`,
};

// MARK: Shaders of the engine's own

const FULLSCREEN = `#version 300 es
void main() {
  vec2 corner = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(corner, 0.0, 1.0);
}`;

// The picture is drawn in linear light into an sRGB target, as in the app,
// so that glowing lines add up the same way. This copies it to the screen.
const PRESENT = `#version 300 es
precision highp float;
uniform sampler2D uScene;
// The picture shown before this one, and how far this one has faded in
// over it (1 shows this one alone).
uniform sampler2D uPrevious;
uniform vec3 uSizeAndMix;
// How many of the picture's pixels go into one of the screen's, each way.
uniform float uShrink;
out vec4 fragColor;
vec3 picture(vec2 at) {
  if (uShrink < 1.2) { return texture(uScene, at).rgb; }
  // A picture drawn finer than the screen: four samples spread over the
  // screen pixel average its edges smooth.
  vec2 d = 0.25 * uShrink / vec2(textureSize(uScene, 0));
  return 0.25 * (texture(uScene, at + d).rgb + texture(uScene, at - d).rgb
    + texture(uScene, at + vec2(d.x, -d.y)).rgb + texture(uScene, at + vec2(-d.x, d.y)).rgb);
}
void main() {
  vec2 at = gl_FragCoord.xy / uSizeAndMix.xy;
  vec3 c = picture(at);
  if (uSizeAndMix.z < 1.0) {
    c = mix(texture(uPrevious, at).rgb, c, uSizeAndMix.z);
  }
  c = mix(12.92 * c, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  // A grain finer than one step of colour, so smooth skies do not band.
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  fragColor = vec4(c + (grain - 0.5) / 255.0, 1.0);
}`;

const ROTATIONS = `
vec3 wRotateX(vec3 p, float angle) {
  float s = sin(angle);
  float c = cos(angle);
  return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z);
}
vec3 wRotateY(vec3 p, float angle) {
  float s = sin(angle);
  float c = cos(angle);
  return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
}`;

// WorldLines.metal: each instance is one glowing segment, widened into a
// quad on screen.
const LINE_VERTEX = `#version 300 es
precision highp float;
uniform vec4 uResolutionAndCone;
uniform vec4 uCamera;
uniform vec4 uFocus;
layout(location = 0) in vec4 aA;     // xyz: start, w: width in points
layout(location = 1) in vec4 aB;     // xyz: end
layout(location = 2) in vec4 aColor; // alpha scales the glow
out vec4 vColor;
out float vAcross;
${ROTATIONS}
// Where a point lands on screen, and how far in front of the camera it is.
vec3 project(vec3 p) {
  vec3 local = wRotateX(wRotateY(p - uFocus.xyz, -uCamera.x), -uCamera.y);
  float depth = uCamera.z - local.z;
  vec2 uv = local.xy / max(depth, 1e-4) * (1.65 / 0.72);
  vec2 resolution = uResolutionAndCone.xy;
  float aspect = resolution.x / resolution.y;
  uv.y += uResolutionAndCone.w;
  uv *= min(aspect, 1.0);
  uv.x /= aspect;
  return vec3(uv, depth);
}
void main() {
  vec3 a = project(aA.xyz);
  vec3 b = project(aB.xyz);
  vec2 halfResolution = 0.5 * uResolutionAndCone.xy;
  float along = (gl_VertexID & 1) == 0 ? 0.0 : 1.0;
  float side = (gl_VertexID & 2) == 0 ? -1.0 : 1.0;
  vec2 pixelsA = a.xy * halfResolution;
  vec2 pixelsB = b.xy * halfResolution;
  vec2 direction = pixelsB - pixelsA;
  float length2 = dot(direction, direction);
  direction = length2 > 1e-6 ? direction / sqrt(length2) : vec2(1.0, 0.0);
  vec2 normal = vec2(-direction.y, direction.x);
  // Widths are given for a view 900 pixels across its shorter side. The
  // quad reaches well past the line itself, to carry its glow.
  float width = aA.w * min(halfResolution.x, halfResolution.y) / 450.0 * 2.4;
  vec2 pixel = mix(pixelsA, pixelsB, along) + normal * side * width + direction * (along * 2.0 - 1.0) * width;
  // Segments that reach behind the camera are dropped.
  bool visible = a.z > 0.02 && b.z > 0.02;
  gl_Position = visible ? vec4(pixel / halfResolution, 0.0, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
  vColor = aColor;
  vAcross = side * 2.4;
}`;

const LINE_FRAGMENT = `#version 300 es
precision highp float;
in vec4 vColor;
in float vAcross;
out vec4 fragColor;
void main() {
  // The line itself, and a faint glow round it. Light adds up, so where
  // many lines run together the glow gathers into a bright haze.
  float away = abs(vAcross);
  float edge = 1.0 - smoothstep(0.35, 1.0, away);
  float glow = 0.08 * exp(-1.1 * away * away);
  fragColor = vec4(vColor.rgb * vColor.a * (edge + glow), 1.0);
}`;

// WorldMesh.metal: triangles with a depth buffer, shaded on both faces.
const MESH_VERTEX = `#version 300 es
precision highp float;
uniform vec4 uResolutionAndCone;
uniform vec4 uCamera;
uniform vec4 uFocus;
layout(location = 0) in vec4 aPositionU; // xyz: position, w: u (< 0 marks a marker)
layout(location = 1) in vec4 aNormalV;   // xyz: normal, w: v
out vec3 vWorld;
out vec3 vNormal;
out vec2 vUV;
${ROTATIONS}
void main() {
  vec3 local = wRotateX(wRotateY(aPositionU.xyz - uFocus.xyz, -uCamera.x), -uCamera.y);
  float depth = uCamera.z - local.z;
  vec2 uv = local.xy * (1.65 / 0.72);
  vec2 resolution = uResolutionAndCone.xy;
  float aspect = resolution.x / resolution.y;
  float fit = min(aspect, 1.0);
  // Homogeneous coordinates, so that the divide by depth happens after
  // clipping and colours are interpolated in true perspective.
  float near = 0.05;
  float far = 60.0;
  float z = far * (depth - near) / (far - near);
  // Metal's depth runs 0 to 1; here it runs -1 to 1.
  gl_Position = vec4(uv.x * fit / aspect, (uv.y + uResolutionAndCone.w * depth) * fit, 2.0 * z - depth, depth);
  vWorld = aPositionU.xyz;
  vNormal = aNormalV.xyz;
  vUV = vec2(aPositionU.w, aNormalV.w);
}`;

const MESH_FRAGMENT = `#version 300 es
precision highp float;
uniform vec4 uCamera;
uniform vec4 uFocus;
uniform vec4 uBudget;
uniform vec4 uV0; // slats (0 = whole surface), cut-away fraction, grid lines flag
in vec3 vWorld;
in vec3 vNormal;
in vec2 vUV;
out vec4 fragColor;
${ROTATIONS}
vec3 wToneMap(vec3 x) {
  x *= 0.9;
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
void main() {
  float yaw = uCamera.x;
  float pitch = uCamera.y;
  vec3 eye = wRotateY(wRotateX(vec3(0.0, 0.0, uCamera.z), pitch), yaw) + uFocus.xyz;
  vec3 toEye = normalize(eye - vWorld);
  vec3 normal = normalize(vNormal);
  bool marker = vUV.x < -0.5;

  if (!marker) {
    // Slats: keep alternate strips, so the layers behind can be seen.
    float slats = uV0.x;
    if (slats > 0.5 && fract(vUV.y * slats) > 0.5) { discard; }
    // Cut-away: remove a wedge.
    if (vUV.y < uV0.y) { discard; }
  }

  // The face toward the viewer: the side the normal points from is the one
  // that was outside when the surface was a plain sphere.
  bool outside = dot(normal, toEye) > 0.0;
  vec3 facing = outside ? normal : -normal;
  int palette = int(uBudget.z);
  vec3 gold = palette == 1 ? vec3(0.85, 0.20, 0.12) : vec3(0.95, 0.62, 0.10);
  vec3 violet = palette == 1 ? vec3(0.10, 0.45, 0.85) : vec3(0.36, 0.14, 0.62);
  if (palette == 2) { gold = vec3(0.82, 0.80, 0.76); violet = vec3(0.30, 0.31, 0.36); }
  vec3 albedo = marker ? vec3(1.0) : (outside ? gold : violet);
  // Knots: a rainbow along the string (1), or three colours carried in v (2).
  if (!marker && uV0.w > 0.5) {
    albedo = uV0.w > 1.5
      ? (vUV.y < 0.25 ? vec3(0.85, 0.18, 0.15) : (vUV.y < 0.75 ? vec3(0.95, 0.75, 0.12) : vec3(0.15, 0.40, 0.90)))
      : vec3(0.55) + vec3(0.42) * cos(6.2831853 * (vUV.x + 0.05 + vec3(0.0, 0.33, 0.67)));
  }

  // Complex surfaces encode the omitted component of w in colour.
  // Curvature uses a diverging scale, with pale stone at zero.
  if (uV0.w > 2.5) {
    if (marker) {
      albedo = vUV.x < -2.5 ? vec3(0.04, 0.95, 1.0) : (vUV.x < -1.5 ? vec3(1.0, 0.53, 0.04) : vec3(1.6));
    } else if (uV0.w < 3.5) {
      albedo = 0.5 + 0.44 * cos(6.2831853 * (0.77 * vUV.x + vec3(0.16, 0.46, 0.70)));
    } else {
      float k = 2.0 * vUV.x - 1.0;
      albedo = mix(vec3(0.79, 0.84, 0.80), k < 0.0 ? vec3(0.025, 0.25, 0.85) : vec3(1.0, 0.28, 0.045), sqrt(abs(k)));
    }
  }

  if (!marker && uV0.z > 0.5) {
    // Lines of latitude and longitude, to show how the surface is stretched.
    vec2 grid = abs(fract(vUV * vec2(12.0, 24.0)) - 0.5);
    vec2 width = fwidth(vUV * vec2(12.0, 24.0));
    float line = min(smoothstep(0.5 - width.x * 1.2, 0.5, grid.x) + smoothstep(0.5 - width.y * 1.2, 0.5, grid.y), 1.0);
    albedo *= 1.0 - 0.45 * line;
  }

  vec3 lightDirection = wRotateY(wRotateX(normalize(vec3(-0.45, 0.65, 0.60)), pitch), yaw);
  float diffuse = clamp(dot(facing, lightDirection), 0.0, 1.0);
  float fill = clamp(dot(facing, toEye), 0.0, 1.0);
  vec3 halfVector = normalize(lightDirection + toEye);
  float specular = pow(clamp(dot(facing, halfVector), 0.0, 1.0), 36.0);
  vec3 color = albedo * (0.16 + 0.80 * diffuse + 0.22 * fill) + 0.20 * specular;
  fragColor = vec4(wToneMap(color), 1.0);
}`;

// MARK: The page

const clamp = (value, lo, hi) => Math.min(Math.max(value, lo), hi);
const escapeHTML = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/** Paragraphs of a note or caption written as one indented block of text. */
const paragraphs = text => handWords(text).split(/\n\s*\n/).map(p => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
/**
 * The texts are written for fingers, as in the app: tap, double-tap, pinch.
 * With a mouse the same things are a click, a double-click and the wheel,
 * and the words are changed to say so.
 */
const HAND_WORDS = [[/\bClick or tap\b/g, 'Click'], [/\bclick or tap\b/g, 'click'], [/\bDouble-tap/g, 'Double-click'], [/\bdouble-tap/g, 'double-click'], [/\bdouble tap/g, 'double click'],
  [/\bPinch\b/g, 'Scroll'], [/\bpinch\b/g, 'scroll'], [/\bTap\b/g, 'Click'], [/\btap\b/g, 'click'],
  [/\bTaps\b/g, 'Clicks'], [/\btaps\b/g, 'clicks'], [/\bTapping\b/g, 'Clicking'], [/\btapping\b/g, 'clicking']];
export function handWords(text) {
  if (globalThis.matchMedia?.('(pointer: coarse)').matches ?? false) { return text; }
  return HAND_WORDS.reduce((words, [from, to]) => words.replace(from, to), String(text));
}
const MAX_MARKERS = 96;

// Pick the first grip on a camera ray. Freeze its depth for the entire
// gesture, so the grabbed point stays under the pointer as the mesh changes.
export function pickGrip(state, grips, uv) {
  const eye = Camera.position(state);
  const rotate = v => Camera.rotate(v, state.yaw, state.pitch);
  const direction = rotate([uv[0] * 0.72 / 1.65, uv[1] * 0.72 / 1.65, -1]);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  let best = Infinity, winner;
  for (const [index, grip] of grips.entries()) {
    const v = grip.point.map((x, i) => x - eye[i]);
    const depth = dot(v, direction) / dot(direction, direction);
    const gap = Math.sqrt(Math.max(0, dot(v, v) - depth ** 2 * dot(direction, direction)));
    const radius = Math.max(grip.radius, depth * 0.025);
    const score = depth + gap * 2;
    if (depth > 0 && gap <= radius && score < best) {
      best = score;
      const scale = depth * 0.72 / 1.65;
      winner = (s, x, y) => {
        const offset = rotate([scale * x, scale * y, 0]);
        if (grip.planeNormal) {
          const ray = direction.map((v, i) => v + offset[i] / depth);
          const denom = dot(grip.planeNormal, ray);
          if (Math.abs(denom) < 0.05) { return; }
          const t = dot(grip.planeNormal, offset) / denom;
          ray.forEach((v, i) => { offset[i] -= t * v; });
        }
        grip.move(s, offset, [x, y]);
      };
      winner.index = index;
    }
  }
  return winner;
}

const PAGE = `
  <canvas id="view" tabindex="0" role="img"></canvas>
  <div id="labels" aria-hidden="true"></div>
  <aside id="controls" class="panel" aria-label="Controls"></aside>
  <aside id="explorer" class="panel" aria-label="Explorer" hidden></aside>
  <button id="controlsToggle" class="prominent icon round" aria-label="Hide controls">✕</button>
  <nav id="modeButtons"><button id="tourPill" class="prominent pill">▶ Guided tour</button></nav>
  <article id="tourCard" class="panel" aria-live="polite" hidden></article>
  <p id="error" role="alert" hidden></p>`;

/**
 * The ride of a world that has none of its own: its sights, one after
 * another and round again, each with its name for a caption.
 */
export function sightsRide(world, sights) {
  return {
    title: 'Ride',
    note: `The ride goes on by itself: it visits the sights of this world one
      after another, and then goes round again. Touching the picture pauses it.`,
    settings: [
      { key: 'pace', title: 'Pace', range: [0.5, 2], initial: 1, display: value => value.toFixed(1) + '× as fast' },
      { key: 'pause', title: 'Pause at each sight', range: [0, 12], initial: 3, display: value => Math.round(value) + ' s' },
    ],
    start(seed) {
      let index = Number.isInteger(seed) ? ((seed % sights.length) + sights.length) % sights.length : 0;
      return {
        next(current, settings) {
          const sight = sights[index];
          const place = `${index + 1} of ${sights.length}`;
          index = (index + 1) % sights.length;
          const pace = clamp(settings.pace ?? 1, 0.25, 4);
          const base = copyState(world.defaults);
          if (world.tourKeepsPalette !== false) { base.palette = current.palette; }
          const frames = sight.build(base).map(frame => ({ ...frame, duration: frame.duration / pace, hold: frame.hold / pace }));
          if (frames.length === 0) { return [keyframe(base, 2)]; }
          frames[0].caption = `${sight.title} · ${place}${sight.about ? '\n' + sight.about : ''}`;
          frames[frames.length - 1].hold += Math.max(settings.pause ?? 3, 0);
          return frames;
        },
      };
    },
  };
}

export function start(world) {
  document.body.insertAdjacentHTML('afterbegin', PAGE);
  const $ = id => document.getElementById(id);
  const canvas = $('view');
  canvas.setAttribute('aria-label', `Interactive ${world.title}`);
  const pitchRange = world.pitchRange ?? [-1.45, 1.45];
  const distanceRange = world.cameraDistanceRange;

  /** Places worth riding to: a world's own list, or the stops of its tour
      (all but the last, which hands the world over). */
  const sights = world.sights
    ?? world.tour.slice(0, -1).map((stop, index) => ({ title: stop.title, build: stop.build, tourStop: index,
      about: (paragraphs(stop.body)[0] ?? '').match(/^.*?[.!?](?=\s|$)/)?.[0] ?? '' }));
  /** The world's own ride, or failing that a ride round its sights. */
  const theRide = world.ride ?? (sights.length ? sightsRide(world, sights) : null);

  let state = copyState(world.defaults);
  /** The explorer: whether it is open, its chosen table row, and its report
      for the point and state as they stand (see the Explorer section). */
  let explorerOpen = false;
  let selectedRow = 0;
  let currentReport = null;
  let explorerKey = '';
  /** The explorer's point in the app; there is no explorer here, but worlds
      that walk carry it along. */
  const probe = [0, 0, 0, 0];
  let dirty = true;
  let tourIndex = null;
  let animation = null;
  /** While the ride is on: its planner, settings, and whether it is paused. */
  let ride = null;
  let verticalShift = 0;
  const interactions = new Set();
  const began = performance.now();

  function fail(message) {
    $('error').textContent = message;
    $('error').hidden = false;
  }

  // MARK: Drawing

  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false });
  const programs = {};
  let target = null;
  /** The picture kept from before, and the fade from it under way (see keepPicture). */
  let previous = null;
  let blend = null;
  let lastQuality = 2;
  const BLEND_TIME = 250;
  let lineBuffer = null;
  let meshBuffers = null;

  function compile(name, vertex, fragment, uniformNames) {
    const program = compileProgram(gl, vertex, fragment);
    const uniforms = {};
    for (const uniform of uniformNames) { uniforms[uniform] = gl.getUniformLocation(program, uniform); }
    programs[name] = { program, uniforms };
  }

  // Units 0–2 belong to the render targets and numeric table. A transparent
  // pixel leaves the procedural material visible until the JPEG arrives.
  function loadPictures() {
    (world.textures ?? []).forEach((url, index) => {
      const texture = gl.createTexture();
      const unit = gl.TEXTURE3 + index;
      gl.useProgram(programs.scene.program);
      gl.uniform1i(gl.getUniformLocation(programs.scene.program, 'uPicture' + index), 3 + index);
      gl.activeTexture(unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      gl.activeTexture(gl.TEXTURE0);
      const image = new Image();
      image.onload = () => {
        if (!gl.isTexture(texture)) { return; } // The context was replaced.
        gl.activeTexture(unit);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.activeTexture(gl.TEXTURE0);
        dirty = true;
      };
      image.src = url.href;
    });
  }

  const qualitySettings = new RenderQuality();
  const graphics = manageGraphics(canvas, () => {
    if (!gl) { throw new Error('WebGL 2 is unavailable.'); }
    target = null;
    lineBuffer = null;
    meshBuffers = null;
    compile('scene', FULLSCREEN, world.fragment,
      ['U.resolutionAndCone', 'U.camera', 'U.focus', 'U.budget', 'U.v[0]', 'markers[0]', 'uData']);
    loadPictures();
    compile('present', FULLSCREEN, PRESENT, ['uScene', 'uPrevious', 'uSizeAndMix', 'uShrink']);
    previous = null;
    blend = null;
    if (world.lines) {
      compile('lines', LINE_VERTEX, LINE_FRAGMENT, ['uResolutionAndCone', 'uCamera', 'uFocus']);
      lineBuffer = { array: gl.createVertexArray(), buffer: gl.createBuffer() };
      gl.bindVertexArray(lineBuffer.array);
      gl.bindBuffer(gl.ARRAY_BUFFER, lineBuffer.buffer);
      for (let i = 0; i < 3; i += 1) {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, 16 * i);
        gl.vertexAttribDivisor(i, 1);
      }
    }
    if (world.mesh) {
      compile('mesh', MESH_VERTEX, MESH_FRAGMENT, ['uResolutionAndCone', 'uCamera', 'uFocus', 'uBudget', 'uV0']);
      meshBuffers = { array: gl.createVertexArray(), vertices: gl.createBuffer(), indices: gl.createBuffer() };
      gl.bindVertexArray(meshBuffers.array);
      gl.bindBuffer(gl.ARRAY_BUFFER, meshBuffers.vertices);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, meshBuffers.indices);
      for (let i = 0; i < 2; i += 1) {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, 16 * i);
      }
    }
    programs.plain = gl.createVertexArray();
    gl.bindVertexArray(programs.plain);
  }, () => { dirty = true; });

  /** The sRGB picture the scene is drawn into, remade when the view changes size. */
  function prepareTarget(width, height) {
    if (target && target.width === width && target.height === height) { return; }
    if (target) {
      gl.deleteTexture(target.color);
      gl.deleteRenderbuffer(target.depth);
      gl.deleteFramebuffer(target.frame);
      target = null;
    }
    const color = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, color);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.SRGB8_ALPHA8, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const depth = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
    const frame = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteTexture(color); gl.deleteRenderbuffer(depth); gl.deleteFramebuffer(frame);
      throw new Error('The browser could not allocate the scene framebuffer. Try Economy picture quality.');
    }
    target = { width, height, color, depth, frame };
  }

  const finite = value => (Number.isFinite(value) ? value : 0);

  /** Markers as pairs of (position, radius) and (colour, connect-to-next),
      sized from the camera distance so they look the same at every zoom. */
  function packedMarkers(markers, cameraDistance) {
    const radius = 0.013 * cameraDistance;
    const out = new Float32Array(8 * MAX_MARKERS);
    let count = 0;
    for (const marker of markers.slice(0, MAX_MARKERS)) {
      const at = 8 * count;
      if (marker.raw) {
        out.set(marker.raw[0], at);
        out.set(marker.raw[1], at + 4);
      } else {
        const color = marker.color ?? [1, 1, 1];
        out.set([finite(marker.position[0]), finite(marker.position[1]), finite(marker.position[2]),
          radius * (marker.size ?? 1), color[0], color[1], color[2], marker.connectsToNext ? 1 : 0], at);
      }
      count += 1;
    }
    return { data: out, count };
  }

  const shaderValues = () => {
    const values = world.shaderValues
      ? world.shaderValues(state, explorerOpen ? probe : null, selectedRow) : state.values;
    const out = new Float32Array(VALUE_COUNT);
    for (let i = 0; i < VALUE_COUNT; i += 1) { out[i] = finite(values[i] ?? 0); }
    return out;
  };

  let dataTexture = null;

  // When the picture comes to rest it is drawn again, sharper and with its
  // shadows. The rough picture is kept, and the fine one fades in over it
  // in a quarter of a second, so the change does not show as a jump.

  /** Keeps a copy of the picture now in the target, whatever its size. */
  function keepPicture() {
    if (!target) { return false; }
    if (previous && (previous.width !== target.width || previous.height !== target.height)) {
      gl.deleteTexture(previous.color);
      gl.deleteFramebuffer(previous.frame);
      previous = null;
    }
    if (!previous) {
      const color = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, color);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.SRGB8_ALPHA8, target.width, target.height);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const frame = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        gl.deleteTexture(color); gl.deleteFramebuffer(frame);
        return false;
      }
      previous = { width: target.width, height: target.height, color, frame };
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.frame);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, previous.frame);
    gl.blitFramebuffer(0, 0, target.width, target.height, 0, 0, target.width, target.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return true;
  }

  /** Copies the picture in the target to the screen, fading it in over the
      one kept while a blend is under way. */
  function present(now) {
    let mix = 1;
    if (blend && previous) {
      const t = Math.min((now - blend.began) / BLEND_TIME, 1);
      mix = t * t * (3 - 2 * t);
      if (t >= 1) { blend = null; }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(programs.present.program);
    gl.bindVertexArray(programs.plain);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, previous ? previous.color : target.color);
    gl.uniform1i(programs.present.uniforms.uPrevious, 2);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, target.color);
    gl.uniform1i(programs.present.uniforms.uScene, 0);
    gl.uniform3f(programs.present.uniforms.uSizeAndMix, canvas.width, canvas.height, mix);
    gl.uniform1f(programs.present.uniforms.uShrink, target.width / canvas.width);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function draw(now) {
    if (!graphics.ready || document.hidden || !$('error').hidden) { return; }
    // The canvas has the screen's own pixels. The picture is drawn into a
    // target of its own size: coarser than the screen while it moves, if
    // the machine needs that, and finer at rest, to be averaged down.
    const active = moving() || isPlaying() || behind;
    // Under the hand every picture must follow at once; a slow zoom that goes
    // by itself may take its time over each frame.
    const unhurried = !!world.unhurried && interactions.size === 0 && pointers.size === 0;
    const ratio = qualitySettings.ratio(canvas, active, now, 1.5, unhurried);
    const native = qualitySettings.native(canvas);
    const canvasWidth = Math.max(1, Math.round(canvas.clientWidth * native));
    const canvasHeight = Math.max(1, Math.round(canvas.clientHeight * native));
    if (canvas.width !== canvasWidth || canvas.height !== canvasHeight) {
      canvas.width = canvasWidth;
      canvas.height = canvasHeight;
    }
    const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
    // Quality 1 leaves out occlusion and shadows while the picture is being moved.
    const quality = active || qualitySettings.mode === 'economy' ? 1 : 2;
    // Coming to rest: keep the rough picture to fade the fine one in over.
    if (quality === 2 && lastQuality === 1 && !reducedMotion() && keepPicture()) { blend = { began: now }; }
    if (quality === 1) { blend = null; }
    lastQuality = quality;
    try { prepareTarget(width, height); } catch (error) { fail(error.message); return; }

    const yaw = Number.isFinite(state.yaw) ? clamp(state.yaw, -10000, 10000) : world.defaults.yaw;
    const pitch = Number.isFinite(state.pitch) ? clamp(state.pitch, ...pitchRange) : world.defaults.pitch;
    const distance = Number.isFinite(state.cameraDistance)
      ? clamp(state.cameraDistance, ...distanceRange) : world.defaults.cameraDistance;
    const time = (now - began) / 1000;
    const markers = packedMarkers(
      explorerOpen ? report()?.markers ?? [] : world.overlayMarkers?.(state) ?? [], distance);

    const resolutionAndCone = [width, height, 0.0003, verticalShift];
    const camera = [yaw, pitch, distance, quality];
    const focus = [finite(state.focus[0]), finite(state.focus[1]), finite(state.focus[2]), time];
    const budget = [quality === 1 ? 160 : 240, quality === 1 ? 0 : 40, state.palette, markers.count];
    const values = shaderValues();

    gl.bindFramebuffer(gl.FRAMEBUFFER, target.frame);
    gl.viewport(0, 0, width, height);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.clearDepth(1);
    gl.clear(gl.DEPTH_BUFFER_BIT);

    const scene = programs.scene;
    gl.useProgram(scene.program);
    gl.bindVertexArray(programs.plain);
    gl.uniform4fv(scene.uniforms['U.resolutionAndCone'], resolutionAndCone);
    gl.uniform4fv(scene.uniforms['U.camera'], camera);
    gl.uniform4fv(scene.uniforms['U.focus'], focus);
    gl.uniform4fv(scene.uniforms['U.budget'], budget);
    gl.uniform4fv(scene.uniforms['U.v[0]'], values);
    if (scene.uniforms['markers[0]']) { gl.uniform4fv(scene.uniforms['markers[0]'], markers.data); }
    if (scene.uniforms.uData && world.shaderData) {
      // A world's longer table of numbers, as a texture 1024 wide.
      const table = world.shaderData(state);
      const rows = Math.max(1, Math.ceil(table.length / 4096));
      const padded = new Float32Array(4096 * rows);
      padded.set(table);
      if (!dataTexture || !gl.isTexture(dataTexture)) {
        dataTexture = gl.createTexture();
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, dataTexture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      }
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, dataTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 1024, rows, 0, gl.RGBA, gl.FLOAT, padded);
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform1i(scene.uniforms.uData, 1);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    const shared = program => {
      gl.useProgram(program.program);
      gl.uniform4fv(program.uniforms.uResolutionAndCone, resolutionAndCone);
      gl.uniform4fv(program.uniforms.uCamera, camera);
      gl.uniform4fv(program.uniforms.uFocus, focus);
    };

    // Curves and particles add their light to whatever is behind them.
    const lines = world.lines?.(state, explorerOpen ? probe : null, time);
    if (lines && lines.count > 0) {
      shared(programs.lines);
      gl.bindVertexArray(lineBuffer.array);
      gl.bindBuffer(gl.ARRAY_BUFFER, lineBuffer.buffer);
      gl.bufferData(gl.ARRAY_BUFFER, lines.data.subarray(0, 12 * lines.count), gl.DYNAMIC_DRAW);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, lines.count);
      gl.disable(gl.BLEND);
    }

    const mesh = world.mesh?.(state, explorerOpen ? probe : null, time);
    if (mesh && mesh.indices.length > 0) {
      shared(programs.mesh);
      gl.uniform4fv(programs.mesh.uniforms.uBudget, budget);
      gl.uniform4fv(programs.mesh.uniforms.uV0, values.subarray(0, 4));
      gl.bindVertexArray(meshBuffers.array);
      gl.bindBuffer(gl.ARRAY_BUFFER, meshBuffers.vertices);
      if (mesh.revision === undefined || meshBuffers.uploadedRevision !== mesh.revision) {
        gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.DYNAMIC_DRAW);
        meshBuffers.uploadedRevision = mesh.revision;
      }
      if (meshBuffers.uploadedIndices !== mesh.indices) {
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
        meshBuffers.uploadedIndices = mesh.indices;
      }
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.disable(gl.CULL_FACE);
      gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_INT, 0);
      gl.disable(gl.DEPTH_TEST);
    }

    present(now);
  }

  /** A flat world's own lettering over the picture, such as the numbers
      along an axis: `labels` gives text and places in CSS pixels. */
  let labelText = '';
  function drawLabels() {
    if (!world.labels) { return; }
    const labels = world.labels(state, {
      width: canvas.clientWidth, height: canvas.clientHeight, verticalShift,
    });
    const html = labels.map(label =>
      `<span style="left:${label.x.toFixed(1)}px;top:${label.y.toFixed(1)}px">${escapeHTML(label.text)}</span>`).join('');
    if (html !== labelText) {
      labelText = html;
      $('labels').innerHTML = html;
    }
  }

  // MARK: The scene, in the page's address

  // Flat worlds that zoom far need more digits to name a place.
  let urlTimer = null;

  /** The scene as text: only what differs from the world's defaults. */
  const sceneText = () => worldSceneText(state, world);
  const readScene = text => readWorldScene(text, world);

  function scheduleURL() {
    if (urlTimer !== null) { return; }
    urlTimer = setTimeout(() => {
      urlTimer = null;
      const text = sceneText();
      if (location.hash.replace(/^#/, '') !== text || new URLSearchParams(location.search).has('tourStep')) {
        history.replaceState(null, '', sceneURL(text ? '#' + text : ''));
      }
    }, 250);
  }

  window.addEventListener('hashchange', () => {
    if (location.hash.replace(/^#/, '') === sceneText()) { return; }
    endTour();
    endRide();
    endSight();
    closeWelcome(false);
    closeExplorer();
    animation = null;
    state = readScene(location.hash);
    changed();
  });

  /** Everything that depends on the state is brought up to date. */
  function changed() {
    dirty = true;
    currentReport = null;
    refreshControls();
    refreshExplorer();
    scheduleURL();
  }

  // MARK: Direct manipulation

  const moving = () => interactions.size > 0 || (animation !== null && !animation.resting);

  function setInteraction(kind, active) {
    if (active) {
      // The person's hands win over any animation in progress.
      animation = null;
      if (ride && !ride.paused) { pauseRide(); }
      // Taking hold of the picture is answer enough to the welcome.
      if (kind !== 'parameters') { closeWelcome(false); }
      interactions.add(kind);
    } else {
      interactions.delete(kind);
    }
    dirty = true;
    refreshTransport();
  }

  function dragBy(dx, dy) {
    if (world.drag) {
      world.drag(state, probe, dx, dy);
    } else {
      state.yaw += dx * 3.4;
      state.pitch = clamp(state.pitch + dy * 3.4, ...pitchRange);
    }
    changed();
  }

  function step(forward, right, up) {
    if (!world.step) { return; }
    animation = null;
    world.step(state, probe, forward, right, up);
    changed();
  }

  function setZoom(origin, magnification) {
    if (!Number.isFinite(origin) || !Number.isFinite(magnification) || magnification <= 0.001) { return; }
    const proposed = origin / clamp(magnification, 0.05, 20);
    if (!Number.isFinite(proposed)) { return; }
    state.cameraDistance = clamp(proposed, ...(world.zoomRange?.(state) ?? distanceRange));
    changed();
  }

  /** Makes the surface point under a place in the picture the centre of the
      view and moves the camera most of the way toward it. */
  function focusAt(x, y) {
    if (world.zoomTarget) {
      const viewPoint = Camera.viewPoint(x, y, canvas.clientWidth, canvas.clientHeight, verticalShift);
      const goal = viewPoint && world.zoomTarget(viewPoint, state, 3);
      if (goal) { animate([keyframe(goal, 0.9)]); }
      return;
    }
    if (!world.distance) { return; }
    const direction = Camera.rayDirection(x, y, canvas.clientWidth, canvas.clientHeight, verticalShift, state);
    const hit = direction && Camera.raycast(Camera.position(state), direction, state, world.distance);
    if (!hit) { return; }
    const goal = copyState(state);
    goal.focus = hit.point;
    goal.cameraDistance = Math.max(hit.travel * 0.4, distanceRange[0]);
    world.prepareForZoom?.(goal);
    animate([keyframe(goal, 1.4)]);
  }

  function resetView() {
    animation = null;
    interactions.clear();
    const d = world.defaults;
    Object.assign(state, { yaw: d.yaw, pitch: d.pitch, cameraDistance: d.cameraDistance, focus: [...d.focus] });
    world.resetView?.(state);
    changed();
  }

  function resetShape() {
    animation = null;
    const next = copyState(world.defaults);
    Object.assign(next, { yaw: state.yaw, pitch: state.pitch, cameraDistance: state.cameraDistance,
      focus: [...state.focus], palette: state.palette });
    state = next;
    changed();
  }

  const pointers = new Map();
  function grab(pointer) {
    if (!world.grips) { return; }
    const box = canvas.getBoundingClientRect();
    const uv = Camera.viewPoint(pointer.startX - box.left, pointer.startY - box.top,
      canvas.clientWidth, canvas.clientHeight, verticalShift);
    if (uv) { pointer.grip = pickGrip(copyState(state), world.grips(copyState(state)), uv); }
  }
  /** How fast the picture is being dragged, in drag units a second, and
      the glide that carries on after it is let go. */
  let dragSpeed = [0, 0];
  let lastDragAt = 0;
  let glide = null;
  /** Zooming asked for by the wheel and not yet carried out. */
  let wheelZoom = null;
  /** The state before the latest tap on the picture, and when it was. */
  let tapUndo = null;
  const DOUBLE_TAP_TIME = 500;
  let pinch = null;
  let wheelTimer = null;

  canvas.addEventListener('pointerdown', event => {
    // A hand on the picture stops it gliding.
    if (glide) { glide = null; setInteraction('rotation', false); }
    dragSpeed = [0, 0];
    if (pointers.size >= 2) { return; }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY });
    if (world.multiGrip) { grab(pointers.get(event.pointerId)); }
    try { canvas.setPointerCapture(event.pointerId); } catch { /* a pointer that cannot be captured still drags */ }
    canvas.focus();
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      // Only two distinct handles suppress the ordinary two-finger zoom.
      if (a.grip && b.grip && a.grip.index !== b.grip.index && world.multiGrip) {
        setInteraction('rotation', true);
        return;
      }
      for (const p of pointers.values()) { p.grip = null; }
      pinch = { span: Math.hypot(a.x - b.x, a.y - b.y), origin: state.cameraDistance };
      setInteraction('zoom', true);
    }
  });
  canvas.addEventListener('pointermove', event => {
    const pointer = pointers.get(event.pointerId);
    if (!pointer) { return; }
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      setZoom(pinch.origin, Math.hypot(a.x - b.x, a.y - b.y) / Math.max(pinch.span, 1));
      return;
    }
    if (pointers.size !== 1 && !pointer.grip) { return; }
    if (!interactions.has('rotation')) {
      if (Math.abs(dx) + Math.abs(dy) < 2) {
        // Not yet a drag: wait for more movement.
        pointer.x -= dx;
        pointer.y -= dy;
        return;
      }
      setInteraction('rotation', true);
      if (!world.multiGrip) { grab(pointer); }
    }
    const unit = Math.max(Math.min(canvas.clientWidth, canvas.clientHeight) / 2, 1);
    const at = performance.now();
    if (pointer.grip) {
      pointer.grip(state, (pointer.x - pointer.startX) / unit, (pointer.startY - pointer.y) / unit);
      changed();
      return;
    }
    const seconds = Math.max(at - lastDragAt, 4) / 1000;
    lastDragAt = at;
    dragSpeed = [0.5 * dragSpeed[0] + 0.5 * dx / unit / seconds, 0.5 * dragSpeed[1] + 0.5 * dy / unit / seconds];
    dragBy(dx / unit, dy / unit);
  });
  const release = event => {
    if (!pointers.has(event.pointerId)) { return; }
    if (event.type === 'pointerup' && explorerOpen && world.explorer.coordinates.length
        && pointers.size === 1 && !pinch && !interactions.has('rotation')) {
      // With the explorer open, a tap puts its point there.
      const box = canvas.getBoundingClientRect();
      pickProbe(event.clientX - box.left, event.clientY - box.top);
    } else if (event.type === 'pointerup' && world.tap && pointers.size === 1 && !pinch
        && !interactions.has('rotation')) {
      // A press that never became a drag is a tap on the picture.
      const box = canvas.getBoundingClientRect();
      const viewPoint = Camera.viewPoint(event.clientX - box.left, event.clientY - box.top,
        canvas.clientWidth, canvas.clientHeight, verticalShift);
      if (viewPoint) {
        // A double tap is two taps first. Keep what the first one changed,
        // so the dive that follows can put it back.
        const at = performance.now();
        if (!tapUndo || at - tapUndo.at > DOUBLE_TAP_TIME) { tapUndo = { state: copyState(state), at }; }
        world.tap(state, viewPoint);
        changed();
      }
    }
    pointers.delete(event.pointerId);
    if (pointers.size < 2 && pinch) {
      pinch = null;
      setInteraction('zoom', false);
    }
    if (pointers.size === 0) {
      // Let go while moving, the picture glides on and slows to a stop.
      const moving = interactions.has('rotation') && event.type === 'pointerup'
        && performance.now() - lastDragAt < 80 && Math.hypot(...dragSpeed) > 0.3;
      if (moving && !reducedMotion()) {
        const speed = Math.hypot(...dragSpeed);
        const most = Math.min(speed, 6) / speed;
        glide = [dragSpeed[0] * most, dragSpeed[1] * most];
      } else {
        setInteraction('rotation', false);
      }
    }
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    setInteraction('zoom', true);
    const factor = clamp(Math.exp(-event.deltaY * 0.0015), 0.05, 20);
    // A flat picture zooms about the pointer.
    const box = canvas.getBoundingClientRect();
    const viewPoint = world.zoomTarget ? Camera.viewPoint(event.clientX - box.left, event.clientY - box.top,
      canvas.clientWidth, canvas.clientHeight, verticalShift) : null;
    // The zoom is spread over the next few frames, so a notched wheel
    // moves the picture smoothly and not in jumps.
    wheelZoom = { factor: (wheelZoom?.factor ?? 1) * factor, viewPoint };
    if (reducedMotion()) { zoomOn(1); }
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => setInteraction('zoom', false), 260);
  }, { passive: false });

  /** Carries out a share of the zoom the wheel has asked for. */
  function zoomOn(share) {
    if (!wheelZoom) { return; }
    const factor = wheelZoom.factor ** share;
    wheelZoom.factor /= factor;
    if (world.zoomTarget) {
      const goal = wheelZoom.viewPoint && world.zoomTarget(wheelZoom.viewPoint, state, clamp(factor, 0.05, 20));
      if (goal) {
        animation = null;
        state = goal;
        changed();
      }
    } else {
      setZoom(state.cameraDistance, factor);
    }
    if (share >= 1 || Math.abs(Math.log(wheelZoom.factor)) < 0.002) { wheelZoom = null; }
  }

  /** The glide after a drag, and the wheel's zoom, a frame at a time. */
  function coast(dt) {
    if (dt <= 0) { return; }
    if (glide) {
      dragBy(glide[0] * dt, glide[1] * dt);
      const slower = Math.exp(-dt / 0.22);
      glide = [glide[0] * slower, glide[1] * slower];
      if (Math.hypot(...glide) < 0.04) { glide = null; setInteraction('rotation', false); }
    }
    if (wheelZoom) { zoomOn(1 - Math.exp(-dt / 0.07)); }
  }
  canvas.addEventListener('dblclick', event => {
    // The two taps of a double tap chose nothing: only the dive was meant.
    if (tapUndo && performance.now() - tapUndo.at < 2 * DOUBLE_TAP_TIME && (world.zoomTarget || world.distance)) {
      state = tapUndo.state;
      changed();
    }
    tapUndo = null;
    const box = canvas.getBoundingClientRect();
    focusAt(event.clientX - box.left, event.clientY - box.top);
  });

  const KEYS = {
    w: [1, 0, 0], s: [-1, 0, 0], a: [0, -1, 0], d: [0, 1, 0], e: [0, 0, 1], q: [0, 0, -1],
    arrowup: [1, 0, 0], arrowdown: [-1, 0, 0], arrowleft: [0, -1, 0], arrowright: [0, 1, 0],
  };
  // Keys held down walk smoothly, a little at every frame, starting gently,
  // rather than in the jumps of the keyboard's own repeat. Q and E (a floor,
  // in the library) are single steps.
  const WALK_RATE = 15;
  const heldKeys = new Map();
  window.addEventListener('keydown', event => {
    if (event.target.closest?.('input, textarea, select, dialog') || event.metaKey || event.ctrlKey || event.altKey) { return; }
    const key = event.key.toLowerCase();
    // With the explorer open, the arrows move its point (Shift: away and nearer).
    if (explorerOpen && key.startsWith('arrow') && world.explorer.coordinates.length) {
      event.preventDefault();
      const [right, up] = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, 1], arrowdown: [0, -1] }[key];
      if (event.shiftKey && up !== 0) { moveProbe(0, 0, up); } else { moveProbe(right, up, 0); }
      return;
    }
    const move = KEYS[key];
    if (!move || !world.step) { return; }
    event.preventDefault();
    if (move[2] !== 0) {
      if (!event.repeat) { step(...move); }
      return;
    }
    if (!heldKeys.has(key)) {
      heldKeys.set(key, { move, since: performance.now() });
      if (heldKeys.size === 1) { setInteraction('walking', true); }
      world.step(state, probe, move[0] * 0.5, move[1] * 0.5, 0);
      changed();
    }
  });
  const releaseKeys = key => {
    if (key === undefined) { heldKeys.clear(); } else { heldKeys.delete(key); }
    if (heldKeys.size === 0 && interactions.has('walking')) { setInteraction('walking', false); }
  };
  window.addEventListener('keyup', event => releaseKeys(event.key.toLowerCase()));
  window.addEventListener('blur', () => releaseKeys());
  function walkHeld(now, dt) {
    if (heldKeys.size === 0 || !world.step || dt <= 0) { return; }
    let forward = 0;
    let right = 0;
    let since = now;
    for (const held of heldKeys.values()) {
      forward += held.move[0];
      right += held.move[1];
      since = Math.min(since, held.since);
    }
    const ramp = Math.min(1, 0.3 + 0.7 * (now - since) / 350);
    const size = ramp * dt * WALK_RATE;
    world.step(state, probe, clamp(forward, -1, 1) * size, clamp(right, -1, 1) * size, 0);
    changed();
  }

  // MARK: Animation

  /** When each stretch of an animation starts, stops moving, and ends. */
  function schedule(frames) {
    let time = 0;
    const marks = frames.map(frame => {
      const start = time;
      time += frame.duration + frame.hold;
      return { start, arrive: start + frame.duration, end: time };
    });
    return { frames, marks, total: time };
  }

  /**
   * The state a planned animation has reached after `time` seconds, having
   * set out from `start`. Because it depends on nothing else, an animation
   * can be moved to any moment, backward as well as forward.
   */
  function stateAt(plan, start, time) {
    const { frames, marks } = plan;
    let index = marks.findIndex(mark => time < mark.end);
    if (index < 0) { index = frames.length - 1; }
    const frame = frames[index];
    const from = index === 0 ? start : frames[index - 1].target;
    const linear = frame.duration > 0 ? clamp((time - marks[index].start) / frame.duration, 0, 1) : 1;
    // A stretch starts gently if nothing was moving before it and ends
    // gently if there is a pause after it; between two stretches that run
    // on, the motion carries through without coming to a halt.
    const before = frames[index - 1];
    const fromRest = !before || before.hold > 0 || before.duration === 0;
    const toRest = index === frames.length - 1 || frame.hold > 0;
    const eased = fromRest && toRest ? linear * linear * (3 - 2 * linear)
      : fromRest ? linear * linear * (2 - linear)
        : toRest ? 1 - (1 - linear) * (1 - linear) * (1 + linear)
          : linear;
    return {
      state: linear >= 1 ? copyState(frame.target) : interpolate(from, frame.target, eased, world, frame.direct),
      resting: linear >= 1,
      index,
    };
  }

  function animate(frames, { at = 0, from = null } = {}) {
    interactions.clear();
    glide = null;
    wheelZoom = null;
    if (reducedMotion() && frames.length && !ride) {
      animation = null;
      state = copyState(frames.at(-1).target);
      if (world.playback) { state.values[world.playback.play] = 0; }
      if (tourRun) { tourRun.time = tourRun.plan.total; }
      changed(); refreshTransport(); return;
    }
    animation = frames.length > 0
      ? { ...schedule(frames), start: from, time: at, resting: false, restingAt: -1 } : null;
    refreshTransport();
  }

  function stepAnimation(dt) {
    if (!animation) { return; }
    if (animation.start === null) { animation.start = copyState(state); } else { animation.time += dt; }
    const found = stateAt(animation, animation.start, animation.time);
    const frame = animation.frames[found.index];
    if (frame.caption !== undefined && ride && ride.caption !== frame.caption) {
      ride.caption = frame.caption;
      refreshRideCard();
    }
    const finished = animation.time >= animation.total;
    // Waiting at a pause, the picture is at rest: it is drawn once more,
    // sharply, and then left alone until the animation moves on.
    const waiting = found.resting && !finished && animation.marks[found.index].end - animation.time > 0.3;
    if (!(waiting && animation.restingAt === found.index)) {
      state = found.state;
      changed();
    }
    animation.restingAt = waiting ? found.index : -1;
    animation.resting = waiting;
    if (tourRun && tourRun.animation === animation) { tourRun.time = Math.min(animation.time, animation.total); }
    if (finished) { animation = null; }
    refreshTransport();
  }

  // MARK: Controls

  const controls = world.controlGroups.flatMap(g => g.controls);
  const magnification = () => world.defaults.cameraDistance / state.cameraDistance;
  const PAD = [['↑', 'Forward', [1, 0, 0]], ['↓', 'Back', [-1, 0, 0]], ['←', 'Left', [0, -1, 0]],
    ['→', 'Right', [0, 1, 0]], ['⤒', 'Up', [0, 0, 1]], ['⤓', 'Down', [0, 0, -1]]];

  function controlHTML(control, id) {
    const title = escapeHTML(control.title);
    switch (control.kind) {
      case 'slider':
        return `<label class="row" data-control="${id}"><span class="title">${title}</span>
          <span class="value"></span>
          <input type="range" min="${control.range[0]}" max="${control.range[1]}" step="any"></label>`;
      case 'picker':
        return `<label class="row" data-control="${id}"><span class="title">${title}</span>
          <select>${control.options.map((o, i) => `<option value="${i}">${escapeHTML(o)}</option>`).join('')}</select></label>`;
      case 'toggle':
        return `<label class="row check" data-control="${id}"><span class="title">${title}</span>
          <input type="checkbox"></label>`;
      case 'destinations':
        return `<label class="row" data-control="${id}"><span class="title">${title}</span>
          <select><option value="">Choose…</option>${control.options.map((o, i) => `<option value="${i}">${escapeHTML(o)}</option>`).join('')}</select></label>`;
      case 'movePad':
        return `<div data-control="${id}"><div class="pad">${PAD.map(([symbol, label], i) =>
          `<button data-move="${i}" aria-label="${label}">${symbol}</button>`).join('')}</div>
          <p class="caption">${escapeHTML(handWords(world.stepHint ?? 'Arrow keys or W A S D walk; E and Q go up and down.'))}</p></div>`;
      default:
        return `<div class="readout" data-control="${id}"><span>${title}</span><span class="value"></span></div>`;
    }
  }

  function section(title, note, inner) {
    const name = escapeHTML(title);
    return `<section><header><h3>${name}</h3>
      <button class="info" data-note="${name}" aria-label="About ${name}" aria-expanded="false">ⓘ</button></header>
      <p class="note" data-note-for="${name}" hidden>${paragraphs(note).map(p => `<span>${escapeHTML(p)}</span>`).join('')}</p>
      ${inner}</section>`;
  }

  function buildControls() {
    const panel = $('controls');
    let id = 0;
    const zoomRange = [Math.log(world.defaults.cameraDistance / distanceRange[1]),
      Math.log(world.defaults.cameraDistance / distanceRange[0])];
    panel.innerHTML = `
      <a class="back" href="${world.shelf?.href ?? 'index.html'}">‹ ${escapeHTML(world.shelf?.title ?? 'All worlds')}</a>
      <div><p class="eyebrow">${escapeHTML(world.title)}</p><h2 class="compact">${escapeHTML(world.formula)}</h2></div>
      <button id="tourStart">▶ Guided tour</button>
      ${sights.length || theRide ? '<button id="sightsStart">✦ Rides and sights</button>' : ''}
      ${world.explorer ? `<button id="explorerStart">ƒ ${escapeHTML(world.explorer.buttonTitle)}</button>
      <p class="caption">${escapeHTML(world.explorer.blurb)}</p>` : ''}
      ${world.controlGroups.map(g => section(g.title, g.note, g.controls.map(c => controlHTML(c, id++)).join(''))).join('')}
      ${section('View', world.viewNote, `
        <label class="row"><span class="title">Zoom</span><span class="value" id="zoomValue"></span>
          <input type="range" id="zoom" min="${zoomRange[0]}" max="${zoomRange[1]}" step="any"></label>
        ${world.paletteNames.length > 1 ? `<label class="row"><span class="title">Colour</span>
          <select id="palette">${world.paletteNames.map((n, i) => `<option value="${i}">${escapeHTML(n)}</option>`).join('')}</select></label>` : ''}
        <div class="row"><button id="resetView" class="small">Reset view</button>
          <button id="resetShape" class="small">Reset shape</button></div>`)}`;

    panel.addEventListener('click', event => {
      const info = event.target.closest('.info');
      if (info) {
        const note = panel.querySelector(`[data-note-for="${info.dataset.note}"]`);
        note.hidden = !note.hidden;
        info.setAttribute('aria-expanded', String(!note.hidden));
      }
    });
    panel.addEventListener('input', event => {
      const input = event.target;
      if (input.id === 'zoom') {
        setInteraction('parameters', true);
        state.cameraDistance = clamp(world.defaults.cameraDistance / Math.exp(Number(input.value)), ...(world.zoomRange?.(state) ?? distanceRange));
      } else if (input.id === 'palette') {
        state.palette = Number(input.value);
      } else {
        const row = input.closest('[data-control]');
        if (!row) { return; }
        const control = controls[Number(row.dataset.control)];
        animation = null;
        if (control.kind === 'slider') {
          setInteraction('parameters', true);
          state.values[control.index] = Number(input.value);
        } else if (control.kind === 'destinations' && input.value !== '') {
          setInteraction('parameters', true);
          control.choose(state, Number(input.value));
          setInteraction('parameters', false);
          input.value = '';
          canvas.focus({ preventScroll: true });
        } else if (control.kind === 'picker') {
          state.values[control.index] = Number(input.value);
          if (world.zoomRange) { state.cameraDistance = clamp(state.cameraDistance, ...world.zoomRange(state)); }
        } else if (control.kind === 'toggle') {
          state.values[control.index] = input.checked ? 1 : 0;
        }
      }
      changed();
    });
    // A slider that has been let go is no longer being moved.
    for (const end of ['change', 'pointerup', 'pointercancel']) {
      panel.addEventListener(end, () => setInteraction('parameters', false));
    }
    // A pad button walks one step, and goes on walking while it is held.
    for (const button of panel.querySelectorAll('[data-move]')) {
      let timer = null;
      const move = PAD[Number(button.dataset.move)][2];
      const stop = () => { clearTimeout(timer); clearInterval(timer); timer = null; };
      button.addEventListener('pointerdown', () => {
        step(...move);
        timer = setTimeout(() => { timer = setInterval(() => step(...move), 70); }, 350);
      });
      for (const end of ['pointerup', 'pointerleave', 'pointercancel']) { button.addEventListener(end, stop); }
      addEventListener('blur', stop);
      // The keyboard presses a button with a click and no pointer.
      button.addEventListener('click', event => { if (event.detail === 0) { step(...move); } });
    }
    $('tourStart').addEventListener('click', () => showTourStep(0));
    $('sightsStart')?.addEventListener('click', () => showWelcome(false));
    $('explorerStart')?.addEventListener('click', () => (explorerOpen ? closeExplorer() : openExplorer()));
    $('resetView').addEventListener('click', resetView);
    $('resetShape').addEventListener('click', resetShape);
  }

  let refreshExtra = null;

  function refreshControls() {
    refreshExtra?.(state);
    if (ride && $('rideZoom')) {
      $('rideZoom').textContent = Format.significant(magnification(), 3) + '×';
      $('rideWhere').textContent = theRide.where?.(state) ?? '';
    }
    const panel = $('controls');
    if (panel.hidden) { return; }
    for (const row of panel.querySelectorAll('[data-control]')) {
      const control = controls[Number(row.dataset.control)];
      row.hidden = !control.visible(state);
      if (row.hidden) { continue; }
      const value = state.values[control.index];
      const input = row.querySelector('input, select');
      if (control.kind === 'slider') {
        if (document.activeElement !== input) { input.value = value; }
        row.querySelector('.value').textContent = control.display(value);
      } else if (control.kind === 'picker') {
        input.value = String(Math.round(value));
      } else if (control.kind === 'toggle') {
        input.checked = value > 0.5;
      } else if (control.kind === 'readout') {
        row.querySelector('.value').textContent = control.value(state);
      }
    }
    if (world.zoomRange) {
      const [lo, hi] = world.zoomRange(state);
      $('zoom').min = Math.log(world.defaults.cameraDistance / hi);
      $('zoom').max = Math.log(world.defaults.cameraDistance / lo);
    }
    if (document.activeElement !== $('zoom')) { $('zoom').value = Math.log(magnification()); }
    $('zoomValue').textContent = Format.zoom(magnification());
    if ($('palette')) { $('palette').value = String(state.palette); }
  }

  $('controlsToggle').addEventListener('click', () => setControls($('controls').hidden));

  // MARK: Guided tour

  /**
   * The tour under way: every stop's animation planned ahead, so that the
   * whole tour lies along one slider. `time` is how far the stop on show
   * has played, and `starts` the state each stop set out from.
   */
  let tourRun = null;
  /** The stop to come back to, while the explorer is open from the tour. */
  let tourReturn = null;

  function refreshTransport() {
    const spinner = $('tourSpinner');
    if (spinner) { spinner.hidden = animation === null || animation.resting; }
    if (!tourRun || !$('tourPlay')) { return; }
    const playing = animation !== null && tourRun.animation === animation;
    const done = tourRun.time >= tourRun.plan.total - 1e-6;
    const label = playing ? '⏸ Pause' : done ? '↺ Replay' : '▶ Play';
    if ($('tourPlay').textContent !== label) { $('tourPlay').textContent = label; }
    if (!tourRun.scrubbing) { $('tourTime').value = tourRun.offsets[tourRun.index] + tourRun.time; }
  }

  /** The state a stop sets out from when it is reached by the slider. */
  function tourStart(index) {
    return tourRun.starts[index]
      ?? (index > 0 ? copyState(tourRun.plans[index - 1].frames.at(-1).target) : copyState(tourRun.base));
  }

  function beginTour() {
    // Steps animate to a fully specified state, so the tour looks the same
    // whatever was changed beforehand. Only the palette is kept.
    const base = copyState(world.defaults);
    if (world.tourKeepsPalette !== false) { base.palette = state.palette; }
    const plans = world.tour.map(stop => schedule(stop.build(copyState(base))));
    // Along the slider a stop is at least two seconds long, so that even
    // one with no movement can be found and chosen.
    const spans = plans.map(plan => Math.max(plan.total, 2));
    const offsets = [];
    let length = 0;
    for (const span of spans) { offsets.push(length); length += span; }
    // The slider's track shows the tour's time: bright while the picture
    // moves, dim while it waits, with a gap between one stop and the next.
    const percent = time => (100 * time / length).toFixed(3) + '%';
    const bands = [];
    plans.forEach((plan, index) => {
      const from = offsets[index];
      const end = from + spans[index];
      const gap = Math.min(0.004 * length, 0.2 * spans[index]);
      for (const mark of plan.marks) {
        if (mark.arrive > mark.start) { bands.push(['var(--timeline-move)', from + mark.start, Math.min(from + mark.arrive, end - gap)]); }
      }
      bands.push(['transparent', end - gap, end]);
    });
    bands.sort((a, b) => a[1] - b[1]);
    let track = 'linear-gradient(to right';
    let cursor = 0;
    for (const [color, a, b] of bands) {
      if (b <= cursor) { continue; }
      const start = Math.max(a, cursor);
      if (start > cursor) { track += `, var(--timeline-wait) ${percent(cursor)}, var(--timeline-wait) ${percent(start)}`; }
      track += `, ${color} ${percent(start)}, ${color} ${percent(b)}`;
      cursor = b;
    }
    track += ')';
    tourRun = { base, plans, offsets, length, starts: [], index: 0, plan: plans[0], time: 0, animation: null,
      scrubbing: false, controlsWere: !$('controls').hidden };

    $('tourCard').innerHTML = `
      <header><p class="eyebrow" id="tourCount"></p>
        <button id="tourEnd" class="plain" aria-label="End tour">✕</button></header>
      <h2 id="tourTitle"></h2>
      <div class="body" id="tourBody"></div>
      <div id="tourExtras"></div>
      <div class="timeline"><input type="range" id="tourTime" min="0" max="${length}" step="any"
        aria-label="Place in the tour" style="--track: ${track}"></div>
      <footer><button id="tourBack">‹ Back</button>
        <button id="tourPlay">⏸ Pause</button><span class="spacer"></span>
        <span id="tourSpinner" class="spinner" aria-label="Animating"></span>
        <button id="tourNext" class="prominent">Next ›</button></footer>`;
    $('tourCard').hidden = false;
    // The controls stay within reach during a tour, closed until asked for.
    setControls(false);
    $('modeButtons').hidden = true;
    $('tourEnd').addEventListener('click', endTour);
    $('tourBack').addEventListener('click', () => showTourStep(tourRun.index - 1));
    $('tourNext').addEventListener('click', () =>
      (tourRun.index === world.tour.length - 1 ? endTour() : showTourStep(tourRun.index + 1)));
    $('tourPlay').addEventListener('click', () => {
      if (animation !== null && tourRun.animation === animation) {
        animation = null;
        refreshTransport();
      } else if (tourRun.time >= tourRun.plan.total - 1e-6) {
        showTourStep(tourRun.index);
      } else {
        playTour();
      }
    });
    const slider = $('tourTime');
    slider.addEventListener('input', () => {
      // Dragging the slider moves the tour to that moment and holds it there.
      tourRun.scrubbing = true;
      const at = Number(slider.value);
      let index = tourRun.offsets.findLastIndex(offset => offset <= at);
      if (index < 0) { index = 0; }
      if (index !== tourRun.index) {
        tourRun.index = index;
        tourRun.plan = tourRun.plans[index];
        fillTourCard();
      }
      tourRun.time = clamp(at - tourRun.offsets[index], 0, tourRun.plan.total);
      animation = null;
      interactions.clear();
      state = stateAt(tourRun.plan, tourStart(index), tourRun.time).state;
      interactions.add('timeline');
      changed();
      refreshTransport();
    });
    for (const end of ['change', 'pointerup', 'pointercancel', 'blur']) {
      slider.addEventListener(end, () => {
        if (!tourRun) { return; }
        tourRun.scrubbing = false;
        setInteraction('timeline', false);
        refreshTransport();
      });
    }
  }

  /** Writes the words of the stop on show into the card. */
  function fillTourCard() {
    const index = tourRun.index;
    const stop = world.tour[index];
    const last = index === world.tour.length - 1;
    $('tourCount').textContent = `Guided tour · ${index + 1} of ${world.tour.length}`;
    $('tourTitle').textContent = stop.title;
    $('tourBody').innerHTML = paragraphs(stop.body).map(p => `<p>${escapeHTML(p)}</p>`).join('');
    $('tourBody').scrollTop = 0;
    // A hint that names a control opens that control; one about the picture
    // itself is only words.
    const hint = stop.tryIt ?? '';
    const names = hint.includes('→');
    $('tourExtras').innerHTML = `
      ${hint && names ? `<button id="tourTry" class="small hint">☰ ${escapeHTML(handWords(hint))}</button>` : ''}
      ${hint && !names ? `<p class="caption">Try it: ${escapeHTML(handWords(hint))}</p>` : ''}
      ${stop.explore && world.explorer ? `<button id="tourExplore" class="small hint">ƒ Explore the numbers here</button>
        <p class="caption">${escapeHTML(handWords(stop.explore))}</p>` : ''}`;
    $('tourTry')?.addEventListener('click', () => showControl(hint));
    $('tourExplore')?.addEventListener('click', () => openExplorer(true));
    $('tourBack').disabled = index === 0;
    $('tourNext').textContent = last ? '✓ Finish' : 'Next ›';
  }

  /** Opens the controls at the one a hint names, written "Group → Control". */
  function showControl(hint) {
    setControls(true);
    const panel = $('controls');
    const [groupName, ...rest] = hint.split('→').map(part => part.trim().toLowerCase());
    const wanted = rest.join(' ');
    const heading = [...panel.querySelectorAll('section h3')].find(h => h.textContent.trim().toLowerCase() === groupName);
    const group = heading?.closest('section');
    if (!group) { return; }
    // The control is the one whose name the rest of the hint begins with.
    let found = null;
    for (const row of group.querySelectorAll('[data-control], label.row')) {
      const title = (row.querySelector('.title, span')?.textContent ?? '').trim().toLowerCase();
      if (title && wanted.startsWith(title) && (!found || title.length > found.title.length)) { found = { row, title }; }
    }
    const goal = found?.row ?? group;
    goal.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
    goal.classList.add('pointed');
    setTimeout(() => goal.classList.remove('pointed'), 2400);
    goal.querySelector('input, select, button')?.focus({ preventScroll: true });
  }

  /** Plays the stop on show from where its time stands. */
  function playTour() {
    animate(tourRun.plan.frames, { at: tourRun.time, from: tourStart(tourRun.index) });
    tourRun.animation = animation;
    refreshTransport();
  }

  /** Goes to a stop and plays it, from its start unless `at` says otherwise. */
  function showTourStep(index, at = 0) {
    endRide();
    endSight();
    closeWelcome(false);
    closeExplorer();
    if (!tourRun) { beginTour(); }
    tourIndex = index;
    tourRun.index = index;
    tourRun.plan = tourRun.plans[index];
    tourRun.time = Math.min(at, tourRun.plan.total);
    // Reached by Next or Back, a stop sets out from the view as it stands.
    if (at === 0) { tourRun.starts[index] = copyState(state); }
    fillTourCard();
    playTour();
    layout();
  }

  function endTour() {
    if (tourIndex === null) { return; }
    const controlsWere = tourRun?.controlsWere ?? false;
    tourIndex = null;
    tourRun = null;
    animation = null;
    interactions.delete('timeline');
    $('tourCard').hidden = true;
    $('modeButtons').hidden = false;
    if (controlsWere && !matchMedia('(max-width: 700px)').matches) { setControls(true); }
    layout();
    changed();
  }

  $('tourPill').addEventListener('click', () => showTourStep(0));

  // MARK: Explorer

  // The numerical explorer of a world, as in the app (WorldExplorer and
  // WorldExplorerPanel): one point, the verdict on it, a table of steps, and
  // the chosen step worked out line by line.
  function report() {
    if (!explorerOpen) { return null; }
    currentReport ??= world.explorer.report(probe, state, selectedRow);
    return currentReport;
  }

  function setProbe(next) {
    if (!next || !next.every(Number.isFinite)) { return; }
    for (let i = 0; i < 4; i += 1) { probe[i] = next[i] ?? 0; }
    changed();
  }

  /** Puts the point where the picture was tapped. */
  function pickProbe(x, y) {
    const explorer = world.explorer;
    if (explorer.pick) {
      const viewPoint = Camera.viewPoint(x, y, canvas.clientWidth, canvas.clientHeight, verticalShift);
      const point = viewPoint && explorer.pick(viewPoint, state);
      if (point) { setProbe(point); }
    } else if (!explorer.move && world.distance) {
      const direction = Camera.rayDirection(x, y, canvas.clientWidth, canvas.clientHeight, verticalShift, state);
      const hit = direction && Camera.raycast(Camera.position(state), direction, state, world.distance);
      if (hit) { setProbe([...hit.point, probe[3]]); }
    }
  }

  /** Moves the point in view directions: right and up across the screen,
      away into it. */
  function moveProbe(right, up, away) {
    const explorer = world.explorer;
    animation = null;
    if (explorer.move) {
      setProbe(explorer.move([...probe], right, up, away, state));
      return;
    }
    const size = 0.04 * clamp(1 / magnification(), 0.002, 1);
    const axis = v => Camera.rotate(v, state.yaw, state.pitch);
    const r = axis([1, 0, 0]), u = axis([0, 1, 0]), b = axis([0, 0, 1]);
    setProbe([0, 1, 2].map(i => probe[i] + (r[i] * right + u[i] * up - b[i] * away) * size).concat(probe[3]));
  }

  function openExplorer(fromTour = false) {
    if (!world.explorer) { return; }
    const back = fromTour === true && tourRun ? { index: tourRun.index, time: tourRun.time } : null;
    endTour();
    tourReturn = back;
    endRide();
    endSight();
    closeWelcome(false);
    explorerOpen = true;
    selectedRow = 0;
    explorerKey = '';
    const first = world.explorer.initialProbe(state);
    for (let i = 0; i < 4; i += 1) { probe[i] = first[i] ?? 0; }
    const explorer = world.explorer;
    const panel = $('explorer');
    panel.innerHTML = `
      <header><div><p class="eyebrow">${escapeHTML(explorer.title)}</p>
        <h2 class="compact">${escapeHTML(explorer.subtitle)}</h2></div>
        <button id="explorerClose" class="plain" aria-label="Close explorer">✕</button></header>
      ${tourReturn ? `<button id="explorerBack" class="small">‹ Back to the tour, stop ${tourReturn.index + 1}</button>` : ''}
      ${explorer.coordinates.length ? `<h3>${escapeHTML(explorer.pointTitle)}</h3>
      ${explorer.coordinates.map((coordinate, index) => `<div class="value-row" data-coordinate="${index}">
        <span>${escapeHTML(coordinate.label)}</span>
        <input type="range" min="${coordinate.range[0]}" max="${coordinate.range[1]}" step="any" aria-label="${escapeHTML(coordinate.label)}">
        <input type="number" step="any" aria-label="${escapeHTML(coordinate.label)} value"></div>`).join('')}
      <h3>Move the point</h3>
      <div class="pad">${[['←', 'Move left', -1, 0, 0], ['↑', 'Move up', 0, 1, 0], ['↓', 'Move down', 0, -1, 0], ['→', 'Move right', 1, 0, 0],
        ...(explorer.coordinates.length > 2 ? [['↗', 'Move away', 0, 0, 1], ['↙', 'Move nearer', 0, 0, -1]] : [])]
        .map(([symbol, label, r, u, a]) => `<button data-nudge="${r},${u},${a}" aria-label="${label}">${symbol}</button>`).join('')}</div>
      <p class="caption">${escapeHTML(handWords(explorer.moveHint))}</p>` : ''}
      <hr>
      <div id="explorerReport"></div>`;
    panel.hidden = false;
    $('explorerClose').addEventListener('click', closeExplorer);
    $('explorerBack')?.addEventListener('click', () => {
      const { index, time } = tourReturn;
      showTourStep(index, Math.max(time, 1e-3));
    });
    panel.addEventListener('input', onExplorerInput);
    panel.addEventListener('change', onExplorerInput);
    for (const button of panel.querySelectorAll('[data-nudge]')) {
      const [r, u, a] = button.dataset.nudge.split(',').map(Number);
      let timer = null;
      const stop = () => { clearTimeout(timer); clearInterval(timer); timer = null; };
      button.addEventListener('pointerdown', () => {
        moveProbe(r, u, a);
        timer = setTimeout(() => { timer = setInterval(() => moveProbe(r, u, a), 70); }, 350);
      });
      for (const end of ['pointerup', 'pointerleave', 'pointercancel']) { button.addEventListener(end, stop); }
      button.addEventListener('click', event => { if (event.detail === 0) { moveProbe(r, u, a); } });
    }
    $('modeButtons').hidden = true;
    // On a narrow screen there is no room for both panels.
    if (matchMedia('(max-width: 900px)').matches) { setControls(false); }
    layout();
    changed();
  }

  function onExplorerInput(event) {
    const row = event.target.closest('[data-coordinate]');
    if (!row) { return; }
    const index = Number(row.dataset.coordinate);
    const value = Number(event.target.value);
    if (event.target.value === '' || !Number.isFinite(value)) { return; }
    // A number being typed is taken when it is finished, not at every key.
    if (event.target.type === 'number' && event.type === 'input') { return; }
    const next = [...probe];
    next[index] = clamp(value, ...world.explorer.coordinates[index].range);
    setProbe(next);
  }

  function closeExplorer() {
    if (!explorerOpen) { return; }
    explorerOpen = false;
    tourReturn = null;
    const panel = $('explorer');
    panel.hidden = true;
    panel.removeEventListener('input', onExplorerInput);
    panel.removeEventListener('change', onExplorerInput);
    $('modeButtons').hidden = false;
    layout();
    changed();
  }

  /** Brings the explorer's numbers up to date with the point and the state. */
  function refreshExplorer() {
    if (!explorerOpen) { return; }
    const panel = $('explorer');
    for (const row of panel.querySelectorAll('[data-coordinate]')) {
      const value = probe[Number(row.dataset.coordinate)];
      const [range, field] = row.querySelectorAll('input');
      if (document.activeElement !== range) { range.value = value; }
      if (document.activeElement !== field) { field.value = value.toFixed(4); }
    }
    const found = report();
    const rows = found.rows;
    const chosen = rows.length ? clamp(selectedRow, rows[0].id, rows[rows.length - 1].id) : 0;
    const row = rows.find(r => r.id === chosen);
    const columns = `grid-template-columns: 26px repeat(${Math.max(found.columns.length - 1, 1)}, 1fr)`;
    const html = `
      <p class="verdict-title">${escapeHTML(found.headline)}</p>
      ${found.details.map(detail => `<p class="caption">${escapeHTML(detail)}</p>`).join('')}
      ${rows.length ? `<h3>${escapeHTML(found.tableTitle)}</h3>
      <div class="orbit-table">
        <div class="orbit-row head" style="${columns}">${found.columns.map(c => `<span>${escapeHTML(c)}</span>`).join('')}</div>
        ${rows.map(r => `<button class="orbit-row${r.id === chosen ? ' selected' : ''}" style="${columns}" data-row="${r.id}">${
          r.cells.map(c => `<span>${escapeHTML(c)}</span>`).join('')}</button>`).join('')}
      </div>
      <p class="caption">Select a row to see that step worked out below.</p>` : ''}
      ${row ? `<h3>${escapeHTML(row.workedTitle)}</h3>
      ${row.worked.map(([label, value]) => `<div class="worked"><span>${escapeHTML(label)}</span><span>${escapeHTML(value)}</span></div>`).join('')}
      ${row.note ? `<p class="caption">${escapeHTML(row.note)}</p>` : ''}` : ''}`;
    if (html !== explorerKey) {
      explorerKey = html;
      const box = $('explorerReport');
      box.innerHTML = html;
      for (const button of box.querySelectorAll('[data-row]')) {
        button.addEventListener('click', () => { selectedRow = Number(button.dataset.row); changed(); });
      }
    }
  }

  if (world.explorer) {
    $('modeButtons').insertAdjacentHTML('beforeend', '<button id="explorerPill" class="pill">ƒ Explorer</button>');
    $('explorerPill').addEventListener('click', () => openExplorer());
  }

  // MARK: Welcome and sights

  /** True while the welcome card is up. */
  let welcome = false;
  /** The sight being ridden to, while its card is up. */
  let sightIndex = null;

  function setControls(visible) {
    $('controls').hidden = !visible;
    $('controlsToggle').textContent = visible ? '✕' : '☰';
    $('controlsToggle').setAttribute('aria-label', visible ? 'Hide controls' : 'Show controls');
    document.body.classList.toggle('controls-open', visible);
    refreshControls();
  }

  /** A short flight in from farther off, to arrive at the view as it stands. */
  function playIntro() {
    const goal = copyState(state);
    if (world.intro) { animate(world.intro(goal)); return; }
    const flat = world.flatCentre || world.flatFocus;
    const from = copyState(goal);
    from.cameraDistance = clamp(goal.cameraDistance * (flat ? 2.2 : 1.7), ...distanceRange);
    if (!flat) { from.yaw = goal.yaw - 0.7; }
    if (reducedMotion()) { return; }
    state = from;
    animate([keyframe(goal, 5.5, 0, true)]);
  }

  /** The card that greets a visitor, and afterwards lists the rides. */
  function showWelcome(arriving) {
    endTour();
    endRide();
    endSight();
    closeExplorer();
    welcome = true;
    $('tourCard').innerHTML = `
      <header><p class="eyebrow">${arriving ? 'Welcome' : 'Rides and sights'}</p>
        <button id="welcomeClose" class="plain" aria-label="Close">✕</button></header>
      <h2>${escapeHTML(world.title)}</h2>
      <div class="body"><p>${escapeHTML(world.summary ?? '')}</p></div>
      <div class="welcome-actions">
        <button id="welcomeTour" class="prominent">▶ Guided tour</button>
        ${theRide ? `<button id="welcomeRide">🎢 ${escapeHTML(theRide.title)}</button>` : ''}
        <button id="welcomeExplore">Explore on my own</button>
        ${world.explorer ? '<button id="welcomeNumbers">ƒ Explorer</button>' : ''}
      </div>
      ${sights.length ? `<p class="caption">Or ride straight to a sight:</p>
      <div class="sights">${sights.map((sight, index) =>
        `<button class="small" data-sight="${index}">${escapeHTML(sight.title)}</button>`).join('')}</div>` : ''}`;
    $('tourCard').hidden = false;
    $('tourCard').classList.add('welcome');
    $('modeButtons').hidden = true;
    if (arriving) { setControls(false); }
    $('welcomeClose').addEventListener('click', () => closeWelcome(false));
    $('welcomeTour').addEventListener('click', () => showTourStep(0));
    $('welcomeRide')?.addEventListener('click', () => startRide());
    $('welcomeExplore').addEventListener('click', () => closeWelcome(true));
    $('welcomeNumbers')?.addEventListener('click', () => openExplorer());
    for (const button of $('tourCard').querySelectorAll('[data-sight]')) {
      button.addEventListener('click', () => showSight(Number(button.dataset.sight)));
    }
    layout();
    if (arriving) { playIntro(); }
  }

  /** Puts the welcome away; `explore` also opens the controls where there is room. */
  function closeWelcome(explore) {
    if (!welcome) { return; }
    welcome = false;
    $('tourCard').hidden = true;
    $('tourCard').classList.remove('welcome');
    $('modeButtons').hidden = false;
    if (explore && !matchMedia('(max-width: 700px)').matches) { setControls(true); }
    layout();
  }

  /** Rides to one sight: its tour stop's own flight, without the lesson. */
  function showSight(index) {
    endTour();
    endRide();
    closeWelcome(false);
    closeExplorer();
    sightIndex = index;
    const sight = sights[index];
    const last = index === sights.length - 1;
    $('tourCard').innerHTML = `
      <header><p class="eyebrow">Ride · ${index + 1} of ${sights.length}</p>
        <button id="sightEnd" class="plain" aria-label="End ride">✕</button></header>
      <h2>${escapeHTML(sight.title)}</h2>
      <footer><button id="sightList">‹ Sights</button>
        ${sight.tourStop === undefined ? '' : '<button id="sightAbout">About this</button>'}<span class="spacer"></span>
        <span id="tourSpinner" class="spinner" aria-label="Moving"></span>
        <button id="sightNext" class="prominent">${last ? '✓ Done' : 'Next ›'}</button></footer>`;
    $('tourCard').hidden = false;
    $('controls').classList.add('touring');
    $('controlsToggle').hidden = true;
    $('modeButtons').hidden = true;
    $('sightEnd').addEventListener('click', endSight);
    $('sightList').addEventListener('click', () => showWelcome(false));
    $('sightAbout')?.addEventListener('click', () => showTourStep(sight.tourStop));
    $('sightNext').addEventListener('click', () => (last ? endSight() : showSight(index + 1)));
    const base = copyState(world.defaults);
    if (world.tourKeepsPalette !== false) { base.palette = state.palette; }
    animate(sight.build(base));
    layout();
  }

  function endSight() {
    if (sightIndex === null) { return; }
    sightIndex = null;
    animation = null;
    $('tourCard').hidden = true;
    $('controls').classList.remove('touring');
    $('controlsToggle').hidden = false;
    $('modeButtons').hidden = false;
    layout();
    changed();
  }

  if (sights.length) {
    $('modeButtons').insertAdjacentHTML('beforeend', '<button id="sightsPill" class="pill">✦ Rides and sights</button>');
    $('sightsPill').addEventListener('click', () => showWelcome(false));
  }

  // MARK: Ride

  /** The ride's settings are the viewer's own, kept between visits. */
  const rideKey = key => `ratmath.ride.${world.id}.${key}`;
  function rideSettings() {
    const settings = {};
    for (const setting of theRide.settings) {
      let value = setting.initial;
      try {
        const stored = Number(localStorage.getItem(rideKey(setting.key)));
        if (localStorage.getItem(rideKey(setting.key)) !== null && Number.isFinite(stored)) {
          value = clamp(stored, ...setting.range);
        }
      } catch { /* storage may be unavailable */ }
      settings[setting.key] = value;
    }
    return settings;
  }

  function startRide(seed) {
    if (!theRide) { return; }
    endTour();
    endSight();
    closeWelcome(false);
    closeExplorer();
    ride = { planner: theRide.start(seed), settings: rideSettings(), paused: false, caption: '' };
    $('tourCard').innerHTML = `
      <header><p class="eyebrow">${escapeHTML(theRide.title)} · ${escapeHTML(world.title)}</p>
        <button id="rideEnd" class="plain" aria-label="End ride">✕</button></header>
      <div class="body"><p id="rideCaption"></p></div>
      <div class="readout"><span id="rideWhere"></span><span id="rideZoom"></span></div>
      <details id="rideSettings"><summary class="caption">Settings</summary>
        ${theRide.settings.map(setting => `<label class="row" data-ride="${setting.key}">
          <span class="title">${escapeHTML(setting.title)}</span><span class="value"></span>
          <input type="range" min="${setting.range[0]}" max="${setting.range[1]}" step="any" value="${ride.settings[setting.key]}"></label>`).join('')}
        <p class="caption">${paragraphs(theRide.note).map(escapeHTML).join(' ')}</p>
      </details>
      <footer><button id="ridePause">⏸ Pause</button><span class="spacer"></span>
        <span id="tourSpinner" class="spinner" aria-label="Moving"></span>
        <button id="rideNext" class="prominent">Next spot ›</button></footer>`;
    $('tourCard').hidden = false;
    $('controls').classList.add('touring');
    $('controlsToggle').hidden = true;
    $('modeButtons').hidden = true;
    $('rideEnd').addEventListener('click', endRide);
    $('ridePause').addEventListener('click', () => (ride.paused ? resumeRide() : pauseRide()));
    $('rideNext').addEventListener('click', resumeRide);
    $('rideSettings').addEventListener('input', event => {
      const row = event.target.closest('[data-ride]');
      if (!row) { return; }
      ride.settings[row.dataset.ride] = Number(event.target.value);
      try { localStorage.setItem(rideKey(row.dataset.ride), event.target.value); } catch { /* not kept */ }
      refreshRideCard();
    });
    refreshRideCard();
    layout();
  }

  function pauseRide() {
    if (!ride) { return; }
    ride.paused = true;
    animation = null;
    ride.caption = 'Paused. Look around, then carry on from here.';
    refreshTransport();
    refreshRideCard();
  }

  /** Starts a fresh round from wherever the view is now. */
  function resumeRide() {
    if (!ride) { return; }
    ride.paused = false;
    animation = null;
    refreshRideCard();
  }

  function endRide() {
    if (!ride) { return; }
    ride = null;
    animation = null;
    theRide.settle?.(state);
    $('tourCard').hidden = true;
    $('controls').classList.remove('touring');
    $('controlsToggle').hidden = false;
    $('modeButtons').hidden = false;
    layout();
    changed();
  }

  function refreshRideCard() {
    if (!ride || !$('rideCaption')) { return; }
    $('rideCaption').textContent = ride.caption;
    $('ridePause').textContent = ride.paused ? '▶ Carry on' : '⏸ Pause';
    for (const row of $('tourCard').querySelectorAll('[data-ride]')) {
      const setting = theRide.settings.find(s => s.key === row.dataset.ride);
      row.querySelector('.value').textContent = setting.display(ride.settings[setting.key]);
    }
  }

  /** In a tall, narrow window the caption sits over the middle of the
      picture, so the picture is drawn higher up. */
  function layout() {
    const tall = canvas.clientHeight > canvas.clientWidth * 1.2;
    document.body.classList.toggle('tall', tall);
    const carded = tourIndex !== null || ride !== null || welcome || sightIndex !== null;
    verticalShift = tall && explorerOpen ? 0.8 : tall && carded ? 0.62 : 0;
    // In a short, wide window (a phone on its side) the card takes a column
    // on the left and the picture the rest.
    document.body.classList.toggle('beside', carded && innerHeight <= 520 && innerWidth > innerHeight * 1.3);
    dirty = true;
  }

  // MARK: Start

  /** A world greets a visitor once in a visit, not at every return to it. */
  function welcomedBefore() {
    const key = `ratmath.welcomed.${world.id}`;
    try {
      if (sessionStorage.getItem(key)) { return true; }
      sessionStorage.setItem(key, '1');
    } catch { /* storage may be unavailable: greet every time */ }
    return false;
  }

  buildControls();
  // A world may add furniture of its own to the panel, such as a box to
  // type in; what it returns is called whenever the state changes.
  refreshExtra = world.extend?.({
    panel: $('controls'),
    state: () => state,
    change(edit) { edit(state); changed(); },
  }) ?? null;
  // On a phone the panel would cover most of the picture.
  if (matchMedia('(max-width: 700px)').matches) { setControls(false); }

  if (location.hash.length > 1) { state = readScene(location.hash); }
  if (reducedMotion() && world.playback) { state.values[world.playback.play] = 0; }
  mountTools($('controls'), { link: () => sceneURL(sceneText() ? '#' + sceneText() : ''), quality: qualitySettings, invalidate: () => { $('error').hidden = true; dirty = true; } });
  const query = new URLSearchParams(location.search);
  if (location.hash.length <= 1 && query.has('tourStep')) {
    const index = Number(query.get('tourStep'));
    if (Number.isInteger(index) && index >= 0 && index < world.tour.length) { showTourStep(index); }
  } else if (location.hash.length <= 1 && query.has('ride') && theRide) {
    // ?ride starts the ride, and ?ride=7 always takes the same route.
    const seed = Number(query.get('ride'));
    startRide(query.get('ride') !== '' && Number.isInteger(seed) ? seed : undefined);
  } else if (location.hash.length <= 1 && !query.has('plain') && !welcomedBefore()) {
    // Arriving with no place in mind: a greeting, and a short flight in.
    // (?plain opens the world as it stands, for pictures and tests.)
    showWelcome(true);
  }
  layout();
  changed();
  new ResizeObserver(layout).observe(canvas);

  // True while a world carries itself along: its picture is moving then.
  let walking = false;
  const isPlaying = () => walking || (!!world.playback && state.values[world.playback.play] > 0.5);
  let previousFrame = null;
  let behind = false;
  canvas.addEventListener('webglcontextlost', () => { animation = null; interactions.clear(); pointers.clear(); pinch = null; previousFrame = null; refreshTransport(); });
  addEventListener('visibilitychange', () => {
    previousFrame = null;
    if (document.hidden) { animation = null; interactions.clear(); pointers.clear(); pinch = null; refreshTransport(); }
    qualitySettings.lastFrame = null; dirty = true;
  });
  function loop(now) {
    if (document.hidden || !graphics.ready) { previousFrame = null; requestAnimationFrame(loop); return; }
    const dt = previousFrame === null ? 0 : Math.min((now - previousFrame) / 1000, 0.1);
    previousFrame = now;
    // The ride goes on with another round whenever nothing else is moving.
    if (ride && !ride.paused && animation === null && interactions.size === 0) {
      animate(ride.planner.next(state, ride.settings));
    }
    stepAnimation(dt);
    coast(dt);
    walkHeld(now, dt);
    // A world may walk on by itself, as after a tap in the Escher stairs.
    // Some go on between the animations of a tour as well.
    const free = tourIndex === null || (world.advanceInTours && animation === null);
    walking = !!world.advance && free && world.advance(state, dt);
    if (walking) { changed(); }
    // A picture that takes more work than one frame allows catches up here.
    if (world.catchUp?.(state)) { changed(); behind = true; } else if (behind) { behind = false; changed(); }
    if (advancePlayback(state, world.playback, dt)) { dirty = true; scheduleURL(); }
    // Worlds that move on their own are drawn continuously; the rest only
    // when something changes.
    if (dirty || (world.animates && !world.playback)) {
      dirty = false;
      draw(now);
      drawLabels();
    } else if (blend && target && $('error').hidden) {
      // Nothing has changed but the fine picture is still fading in.
      present(now);
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  return { get state() { return state; }, moving };
}
