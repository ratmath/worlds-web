// Closed meshes, including the seams and both poles. The curvature integral
// comes from adding the measured angle defects, never from the surface name.
import { Camera, newState, copyState, group, keyframe, picker, readout, slider } from './engine.js';
import { FRAGMENT } from './shaders/backdrop.js';
import { Surface, add, sub, mul, dot, cross, unit, length, tau, clamp } from './surface-kit.js';

const TORUS = 0, A = 1, B = 2, C = 3, WIDTH = 4, ROTATE = 5, TILT = 6, COLOR = 7;
const defaults = newState();
defaults.values.splice(0, 8, 0, -0.85, 0, 0, 0.47, 5, 18, 0);
Object.assign(defaults, { cameraDistance: 4.2, yaw: -0.38, pitch: -0.43 });
const names = ['White', 'Gold', 'Blue'];
const fmt = x => (Math.abs(x) < 0.0005 ? 0 : x).toFixed(3);
const axis = (u, v) => [Math.sin(u) * Math.cos(v), Math.sin(v), Math.cos(u) * Math.cos(v)];

function shape(s) {
  const torus = !!s.values[TORUS];
  const width = s.values[WIDTH], amplitude = torus ? 0.32 : 0.72;
  const pegs = [0, 1, 2].map(i => {
    const u = (s.values[ROTATE] + [0, -83, 115][i]) * tau / 360;
    const v = [s.values[TILT] * tau / 360, -0.18, 0.4][i];
    return { u, v, n: axis(u, v), power: s.values[A + i] };
  });
  // Bound the radial displacement smoothly. Even the narrowest neck has
  // positive radius and a torus tube cannot reach its axis.
  const point = (u, v) => {
    const n = axis(u, v);
    let lift = 0;
    for (const p of pegs) {
      const d = torus ? 1 - Math.cos(u - p.u) + 0.22 * (1 - Math.cos(v - p.v)) : 1 - dot(n, p.n);
      lift += p.power * Math.exp(-d / (width * width));
    }
    const r = (torus ? 0.43 : 1) + amplitude * Math.tanh(lift);
    return torus ? add(mul(axis(u, 0), 1.05), mul(n, r)) : mul(n, r);
  };
  return { point, pegs, amplitude, torus };
}

function grips(s) {
  const { point, pegs, amplitude } = shape(s);
  return pegs.map(({ u, v, n, power }, i) => ({
    point: point(u, v), radius: 0.125,
    move(state, delta, screen) {
      state.values[A + i] = clamp(power + (screen ? 2.4 * screen[1] : dot(n, delta) / amplitude), -1.6, 1.6);
    },
  }));
}

const N = 88, M = 48;
let lastKey, lastResult;
export function geometry(s) {
  const key = s.values.slice(0, 8).join(',');
  if (lastKey === key) { return lastResult; }
  const { torus, point } = shape(s);
  const positions = [], faces = [];
  const index = (i, j) => {
    if (torus) { return (i % M) * N + j % N; }
    if (i === 0) { return 0; }
    if (i === M) { return (M - 1) * N + 1; }
    return 1 + (i - 1) * N + j % N;
  };
  for (let i = 0; i <= M; ++i) {
    if (torus && i === M) { break; }
    const count = !torus && (i === 0 || i === M) ? 1 : N;
    for (let j = 0; j < count; ++j) {
      positions.push(point(tau * j / N, (i / M - 0.5) * (torus ? tau : Math.PI)));
    }
  }
  for (let i = 0; i < M; i++) {
    for (let j = 0; j < N; j++) {
      const a = index(i, j), b = index(i, j + 1), c = index(i + 1, j + 1), d = index(i + 1, j);
      if (a !== b) { faces.push(a, b, c); }
      if (c !== d) { faces.push(a, c, d); }
    }
  }
  const defect = positions.map(() => tau), area = positions.map(() => 0);
  const normals = positions.map(() => [0, 0, 0]), laplace = positions.map(() => [0, 0, 0]);
  for (let f = 0; f < faces.length; f += 3) {
    const a = positions[faces[f]], b = positions[faces[f + 1]], c = positions[faces[f + 2]];
    const normal = cross(sub(b, a), sub(c, a)), twiceArea = length(normal);
    for (let j = 0; j < 3; j++) {
      const v = faces[f + j], x = faces[f + (j + 1) % 3], y = faces[f + (j + 2) % 3];
      const cosine = dot(sub(positions[x], positions[v]), sub(positions[y], positions[v]));
      defect[v] -= Math.atan2(twiceArea, cosine);
      area[v] += twiceArea / 6;
      normals[v] = add(normals[v], normal);
      const flow = mul(sub(positions[x], positions[y]), cosine / twiceArea);
      laplace[x] = add(laplace[x], flow);
      laplace[y] = sub(laplace[y], flow);
    }
  }
  const sheet = new Surface();
  sheet.indices = faces;
  const samples = positions.map((p, i) => {
    const n = unit(normals[i]);
    const k = defect[i] / area[i], h = dot(laplace[i], n) / (4 * area[i]);
    const value = s.values[COLOR] ? h : k;
    sheet.vertex(p, n, 0.5 + Math.atan(value) / Math.PI);
    return { p, k, h, defect: defect[i], area: area[i] };
  });
  grips(s).forEach((grip, i) => sheet.ball(grip.point, 0.065, -1 - i));
  const positive = defect.reduce((sum, x) => sum + Math.max(0, x), 0);
  const negative = defect.reduce((sum, x) => sum + Math.min(0, x), 0);
  lastKey = key;
  lastResult = { samples, positive, negative, total: positive + negative, sheet: sheet.finish(), index };
  return lastResult;
}

function sample(s, u, v) {
  const { index, samples } = geometry(s);
  const j = Math.round((u / 360 + 1) * N) % N;
  const i = Math.round((v / (s.values[TORUS] ? 360 : 180) + 0.5) * M);
  return samples[index(clamp(i, 0, M), j)];
}

function mesh(s, probe) {
  const base = geometry(s).sheet;
  if (!probe) { return base; }
  const result = new Surface();
  result.vertices = Array.from(base.vertices);
  result.indices = Array.from(base.indices);
  result.ball(sample(s, ...probe).p, 0.08);
  return result.finish();
}

// Intersect the actual deformed triangles, including the inside of the
// torus. Snap to the nearest of the face's three curvature samples.
function pick(uv, s) {
  const eye = Camera.position(s);
  const ray = Camera.rotate([uv[0] * 0.72, uv[1] * 0.72, -1.65], s.yaw, s.pitch);
  const { samples, sheet: { indices } } = geometry(s);
  let depth = Infinity, winner = -1;
  for (let k = 0; k < indices.length; k += 3) {
    const a = indices[k], b = indices[k + 1], c = indices[k + 2];
    if (a >= samples.length) { break; } // remaining faces belong to grips
    const p = samples[a].p, u = sub(samples[b].p, p), v = sub(samples[c].p, p);
    const h = cross(ray, v), det = dot(u, h);
    if (Math.abs(det) < 1e-12) { continue; }
    const d = sub(eye, p), x = dot(d, h) / det;
    if (x < -1e-9 || x > 1 + 1e-9) { continue; }
    const q = cross(d, u), y = dot(ray, q) / det, t = dot(v, q) / det;
    if (y < -1e-9 || x + y > 1 + 1e-9 || t <= 0 || t >= depth) { continue; }
    winner = 1 - x - y >= Math.max(x, y) ? a : (x >= y ? b : c);
    depth = t;
  }
  if (winner < 0) { return null; }
  const torus = !!s.values[TORUS];
  const k = torus ? winner : winner - 1;
  const j = k < 0 ? 0 : k % N;
  const i = torus ? Math.floor(k / N) : 1 + Math.floor(k / N);
  return [(j > N / 2 ? j - N : j) * 360 / N, (i / M - 0.5) * (torus ? 360 : 180), 0, 0];
}

function report([u, v], s) {
  const values = sample(s, u, v);
  const rows = [-90, -60, -30, 0, 30, 60, 90].map((lat, id) => {
    const angle = lat * (s.values[TORUS] ? 2 : 1);
    const { k, h, defect, area } = sample(s, u, angle);
    return { id, cells: [angle + '°', fmt(k), fmt(h)], workedTitle: 'At ' + angle + '°',
      worked: [['Angle deficit', defect.toFixed(6)], ['Area share', area.toFixed(6)], ['Deficit ÷ area', fmt(k)], ['Signed mean curvature', fmt(h)]] };
  });
  return { headline: 'K ≈ ' + fmt(values.k) + '   H ≈ ' + fmt(values.h),
    details: ['The white probe samples the closest grid angles. On a sphere latitude stops at the poles. On a torus this angle goes all the way around the tube.',
      'Each vertex gets a third of each incident triangle’s area. Subtract its surrounding angles from 2π and divide by this area to estimate K. The cotangent Laplacian gives H, positive on a round sphere.'],
    tableTitle: 'Along this meridian', columns: ['Angle', 'K', 'H'], rows, markers: [] };
}

const stops = [
  ['A round beginning', 'A unit sphere has Gaussian curvature 1 everywhere. Small triangles let us measure it without knowing the radius. The total across the whole sphere is 4π.', [0, 0, 0, 0]],
  ['Press a hollow', 'Push the white point inward. Look for the blue ring where the two bending directions disagree. The middle of a deep dent can have positive Gaussian curvature again.', [0, -1.12, 0, 0]],
  ['Turn the colour over', 'Mean curvature remembers a choice of normal. In the hollow both principal curvatures can change sign together. Their product stays positive but their average changes sign.', [0, -1.12, 0, 0], 1],
  ['Redistribute curvature', 'Push one point and pull another. Add the positive and negative contributions. Gauss–Bonnet predicts 4π as long as this closed surface stays a sphere topologically.', [0, 0.85, -1, 0.5]],
  ['A different topology', 'Switch to a torus. Inside the hole the surface bends like a saddle. The inside and outside balance to zero. This switch replaces the surface. A smooth deformation could never add the hole.', [1, 0, 0, 0]],
  ['Your turn', 'Drag a bead upward to pull, downward to push. Move the grips and change their reach. Can you create more blue without adding any more total positive curvature?', [1, -0.8, 0.85, 0]],
];
const tour = stops.map(([title, body, values, color = 0]) => ({ title, body, explore: 'Measure K and H around a meridian.', build(base) {
  const end = copyState(base);
  end.values.splice(0, 4, ...values);
  end.values[COLOR] = color;
  end.pitch = values[TORUS] ? -0.75 : -0.32;
  return [keyframe(end, 3.8, 1)];
} }));

export const world = {
  id: 'curvature', title: 'Curvature', formula: 'K = κ₁κ₂ · H = (κ₁ + κ₂) / 2',
  summary: 'Press a hollow in a sphere or stretch a torus. Measure the curvature under your hand and add it up over the whole surface.',
  fragment: FRAGMENT, defaults, cameraDistanceRange: [1.5, 10], paletteNames: ['Warm positive · cool negative'],
  controlGroups: [
    group('Shape by hand', 'Each bead moves a smooth patch. Drag up to pull it out or down to press it in. Drag away from the beads to turn the object. Switching surfaces starts with a different topology.', [
      picker('Surface', TORUS, ['Sphere', 'Torus']), picker('Colour', COLOR, ['Gaussian K', 'Mean H']),
      ...names.map((name, i) => slider(name + ' grip', A + i, [-1.6, 1.6], fmt)),
      slider('Reach', WIDTH, [0.28, 0.85], fmt),
      slider('Turn grips', ROTATE, [-180, 180], x => x.toFixed(1) + '°'),
      slider('White latitude', TILT, [-90, 90], x => x.toFixed(1) + '°'),
    ]),
    group('Gauss–Bonnet', 'Orange is positive and blue negative. These sums always use Gaussian curvature, even when the colours show mean curvature. Each total is measured from the triangles across the closed mesh.', [
      readout('Positive', s => fmt(geometry(s).positive / Math.PI) + 'π'),
      readout('Negative', s => fmt(geometry(s).negative / Math.PI) + 'π'),
      readout('Total', s => fmt(geometry(s).total / Math.PI) + 'π'),
      readout('Euler characteristic', s => String(Math.round(geometry(s).total / tau))),
    ]),
  ],
  viewNote: 'Push or pull a bead. On a touch screen, move two different beads together. Drag elsewhere to orbit. Blue marks negative curvature and orange marks positive curvature.',
  tour, explorer: { title: 'Curvature explorer', subtitle: 'Angles, areas and bending', buttonTitle: 'Curvature explorer',
    blurb: 'Compare the two curvatures around the surface.', pointTitle: 'Probe angles',
    coordinates: [{ label: 'Around °', range: [-180, 180] }, { label: 'Across °', range: [-180, 180] }],
    moveHint: 'Tap the surface to sample it. The arrows move around and across.', initialProbe: () => [0, 0, 0, 0], report,
    move: (p, x, y, _, s) => { const limit = s.values[TORUS] ? 180 : 90; return [clamp(p[0] + 5 * x, -180, 180), clamp(p[1] + 5 * y, -limit, limit), 0, 0]; },
    cameraCanFollow: false, pick },
  shaderValues() { return [0, 0, 0, 4]; },
  discreteValues: new Set([TORUS, COLOR]), cameraBacksAwayWhenMoving: false, mesh, grips, multiGrip: true,
};
