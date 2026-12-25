// Continue w² = (z − ½)(z + ½) along a polygon. Each factor turns less
// than π on a valid segment. Their product can turn much more than π.
import { Surface, tau, clamp, cross, unit, length } from './surface-kit.js';

export const PATH = 7, TRACE = 8, OUTPUT = 9;
const start = [1.05, 0], limit = 512;
const disk = ([x, y], right = false) => [(right ? 1.56 : -1.56) + x, y, 0];

const clearance = 0.045;
const digits = 6;
const rounded = x => Number(x.toFixed(digits));
// Rounding each coordinate moves a point by at most half a unit in each
// axis. The same bound holds along an edge by linear interpolation.
const roundingError = Math.SQRT1_2 * 10 ** -digits + 8 * Number.EPSILON;

export function safe(a, b, minimum = clearance) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  return [-0.5, 0.5].every(p => {
    const t = clamp(((p - a[0]) * dx - a[1] * dy) / Math.max(1e-16, dx * dx + dy * dy), 0, 1);
    return Math.hypot(a[0] - p + t * dx, a[1] + t * dy) >= minimum;
  });
}

function canAdvance(a, b) {
  if (safe(a, b)) { return true; }
  // The last sample from an old URL may already be just inside the limit.
  // It can move out, but must never approach either branch point further.
  const gap = Math.hypot(Math.abs(a[0]) - 0.5, a[1]);
  return gap < clearance && gap >= clearance - roundingError && safe(a, b, gap) && safe(b, b);
}

export function encodeTrace(points) {
  // Keep short links, but preserve both endpoints of any segment whose
  // clearance could be lost in the six-decimal representation.
  const encoded = points.map(p => p.map(rounded));
  for (let i = 0; i < points.length; i++) {
    const a = points[i - 1] ?? start, b = points[i];
    if (!safe(a, b, clearance + roundingError)) {
      if (i) { encoded[i - 1] = a; }
      encoded[i] = b;
    }
  }
  return encoded.flat().join(',');
}

export function decodeTrace(numbers) {
  const points = [];
  if (numbers.length % 2 || numbers.length > 2 * limit) { return []; }
  for (let i = 0; i < numbers.length; i += 2) {
    const a = points.at(-1) ?? start, b = numbers.slice(i, i + 2);
    // Old links rounded every sample. Scrubbing such a link can also
    // interpolate a higher-precision point on a rounded segment. Allow
    // only the maximum coordinate rounding error when reading a path.
    if (Math.hypot(...b) > 1.351 || !safe(a, b, clearance - roundingError)) { return []; }
    points.push(b);
  }
  return points;
}

function route(s) {
  const kind = s.values[PATH];
  const path = [start];
  if (kind === 0) { path.push(...s.trace); }
  else {
    for (let i = 1; i <= 128; i++) {
      const t = tau * i / 128;
      path.push(kind === 1 ? [0.5 + 0.55 * Math.cos(t), 0.55 * Math.sin(t)] :
        [1.05 * Math.cos(t), kind === 2 ? 1.05 * Math.sin(t) : 0.68 * Math.sin(2 * t)]);
    }
  }
  const end = s.values[TRACE] * (path.length - 1);
  const k = Math.floor(end);
  const result = path.slice(0, k + 1);
  if (end > k) { result.push(path[k].map((x, j) => x + (end - k) * (path[k + 1][j] - x))); }
  return result;
}

export function lift(path) {
  let last = path[0];
  const angles = [-0.5, 0.5].map(p => Math.atan2(last[1], last[0] - p));
  return path.map(z => {
    const [x, y] = z;
    let r = 1;
    [-0.5, 0.5].forEach((p, j) => {
      angles[j] += Math.atan2((last[0] - p) * y - last[1] * (x - p), (last[0] - p) * (x - p) + last[1] * y);
      r *= Math.hypot(x - p, y);
    });
    last = z;
    const a = (angles[0] + angles[1]) / 2;
    return { z, w: [Math.sqrt(r) * Math.cos(a), Math.sqrt(r) * Math.sin(a)], turns: angles.map(t => t / tau) };
  });
}

export function walk(s) { return lift(route(s)); }

// Fast strokes can give just two events on either side of a sharp bend.
// Sample the straight input edge before lifting it, instead of joining
// distant outputs by a chord. Preserve the original samples for replay.
function renderedWalk(s) {
  const path = route(s), dense = [start];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    const n = Math.min(16, Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.06)));
    for (let j = 1; j < n; j++) { dense.push(a.map((x, k) => x + (b[k] - x) * j / n)); }
    dense.push(b);
  }
  return lift(dense);
}
export function result(s) {
  const { z, w } = walk(s).at(-1);
  if (s.values[PATH] === 0 && s.trace.length >= limit && s.values[TRACE] === 1) { return 'Full · rewind to edit'; }
  if (Math.hypot(z[0] - start[0], z[1]) > 1e-6) { return 'Path open'; }
  return w[0] > 0 ? 'Original root' : 'Opposite root';
}

export function walkGrips(s) {
  const prefix = route(s);
  const here = prefix.at(-1);
  let path = prefix.slice(1);
  return [{ point: disk(here), radius: 0.18, planeNormal: [0, 0, 1], move(state, d) {
    if (path.length >= limit) { return; }
    let x = here[0] + d[0], y = here[1] + d[1];
    const scale = Math.max(1, Math.hypot(x, y) / 1.35);
    x /= scale; y /= scale;
    const b = path.length > 4 && Math.hypot(x - start[0], y) < 0.063 ? start : [x, y];
    const a = path.at(-1) ?? start;
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.012 || !canAdvance(a, b)) { return; }
    path = [...path, b];
    state.trace = path;
    state.values[PATH] = 0;
    state.values[TRACE] = 1;
  } }];
}

// z = cosh(u + iv)/2 and w = sinh(u + iv)/2 parameterise both sheets.
// Thin ribbons allow the path on the far sheet to remain visible.
function project(z, w, axis) {
  return [1.56 + z[0], w[axis], -z[1]];
}
function drawLift(sheet, samples, axis) {
  for (let strip = 0; strip < 22; strip++) {
    sheet.grid(2, 88, (i, j) => {
      const v = tau * j, c = Math.cos(v), d = Math.sin(v);
      const max = Math.asinh(Math.sqrt(2.7 ** 2 - c * c));
      const u = ((strip + 0.26 + 0.48 * i) / 11 - 1) * max;
      const a = Math.cosh(u) / 2, b = Math.sinh(u) / 2;
      const z = [a * c, b * d], w = [b * c, a * d];
      const du = [w[0], z[axis], -w[1]];
      const dv = [-w[1], axis ? z[0] : -z[1], -w[0]];
      const normal = cross(du, dv);
      sheet.vertex(project(z, w, axis), length(normal) < 1e-8 ? [0, 1, 0] : unit(normal),
        0.5 + 0.34 * w[1 - axis], j);
    });
  }
  const line = samples.map(p => project(p.z, p.w, axis));
  if (line.length > 1) { sheet.thread(line, 0.038, -1); }
  for (const x of [-0.5, 0.5]) { sheet.ball([1.56 + x, 0, 0], 0.071, -2); }
  sheet.ball(line[0], 0.08, -2);
  sheet.ball(line.at(-1), 0.105);
}

export function walkMesh(s) {
  const sheet = new Surface(), samples = renderedWalk(s);
  for (const right of [false, true]) {
    if (right && s.values[OUTPUT]) {
      drawLift(sheet, samples, s.values[OUTPUT] - 1);
      continue;
    }
    const at = p => disk(p[right ? 'w' : 'z'], right);
    const plane = (x, y) => disk([x, y], right);
    sheet.thread([plane(-1.42, 0), plane(1.42, 0)], 0.007, -1);
    sheet.thread([plane(0, -1.42), plane(0, 1.42)], 0.007, -1);
    sheet.thread(Array.from({ length: 101 }, (_, i) => plane(1.35 * Math.cos(i * tau / 100), 1.35 * Math.sin(i * tau / 100))), 0.009, -1);
    sheet.thread(samples.map(at), 0.024, -3);
    sheet.ball(at(samples[0]), 0.071, -2);
    sheet.ball(at(samples.at(-1)), 0.091);
  }
  sheet.thread([disk([-0.5, 0]), disk([0.5, 0])], 0.012, -2);
  for (const x of [-0.5, 0.5]) { sheet.ball(disk([x, 0]), 0.068, -2); }
  return sheet.finish();
}
