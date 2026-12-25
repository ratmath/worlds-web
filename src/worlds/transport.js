// Exact Levi-Civita transport on the unit sphere. The east/north frame
// is parallel on a meridian and on the equator. At latitude b the angle
// in that frame obeys dα = −sin(b) dφ.
import { newState, copyState, group, keyframe, picker, readout, slider, toggle } from './engine.js';
import { FRAGMENT } from './shaders/backdrop.js';
import { Surface, add, sub, mul, cross, dot, clamp, tau } from './surface-kit.js';

const defaults = newState();
defaults.values.splice(0, 7, 0, 1, 90, 30, 0, 0, 1);
Object.assign(defaults, { cameraDistance: 5.9, yaw: 0.26, pitch: -0.78 });
const rad = Math.PI / 180;
const degrees = a => (Math.abs(a) < 0.005 ? 0 : a).toFixed(1) + '°';
const R = 1.68;

export function frame(s, t) {
  const [loop, , span, latitude, heading, reverse] = s.values;
  const sign = reverse ? -1 : 1;
  let angle = heading * rad, phi, b, area;
  if (loop) {
    b = latitude * rad;
    phi = sign * t * tau;
    angle -= Math.sin(b) * phi;
    area = sign * tau * (1 - Math.sin(b));
  } else {
    area = sign * span * rad;
    phi = area * (clamp(3 * t - 1, 0, 1) - 0.5);
    b = Math.PI / 2 * Math.max(0, 1 - 3 * t, 3 * t - 2);
  }
  const east = [Math.cos(phi), 0, -Math.sin(phi)];
  const p = [Math.cos(b) * Math.sin(phi), Math.sin(b), Math.cos(b) * Math.cos(phi)];
  const north = cross(p, east);
  return { p, v: add(mul(east, Math.cos(angle)), mul(north, Math.sin(angle))), area };
}

export function holonomy(s) {
  const { p, v } = frame(s, 0), end = frame(s, 1).v;
  return Math.atan2(dot(p, cross(v, end)), dot(v, end));
}
function grips(s) {
  const [, t] = s.values;
  return [{ point: mul(frame(s, t).p, R + 0.07), radius: 0.16, move(state, d, screen) {
    state.values[1] = clamp(t + (screen ? screen[0] : d[0] / 2), 0, 1);
  } }];
}
function mesh(s) {
  const m = new Surface();
  const [, t] = s.values;
  m.grid(96, 48, (u, j) => {
    const b = Math.PI * (j - 0.5);
    const p = [Math.sin(tau * u) * Math.cos(b), Math.sin(b), Math.cos(tau * u) * Math.cos(b)];
    m.vertex(mul(p, R), p, 0.08 + 0.25 * j, u);
  });
  const track = end => Array.from({ length: 193 }, (_, k) => mul(frame(s, end * k / 192).p, R + 0.014));
  m.thread(track(1), 0.016, -1);
  if (t > 0) { m.thread(track(t), 0.031, -3); }
  function arrow(at, length, ink, thickness) {
    const { p, v } = frame(s, at);
    const base = mul(p, R + 0.07), tip = add(base, mul(v, length));
    const neck = add(base, mul(v, length * 0.7)), wing = mul(cross(p, v), length * 0.17);
    m.thread([base, tip], thickness, ink);
    m.thread([sub(neck, wing), tip, add(neck, wing)], thickness, ink);
  }
  if (s.values[6]) {
    for (let k = 1; k < 12 * t - 0.15; k++) { arrow(k / 12, 0.28, -3, 0.012); }
  }
  arrow(0, 0.87, -2, 0.037);
  arrow(t, 0.69, -1, 0.042);
  m.ball(grips(s)[0].point, 0.094);
  return m.finish();
}

export const stops = [
  ['Carry an arrow', 'Descend a meridian from the north pole. Keep the white arrow tangent. The gold arrow stays behind as a reference.', [0, 0, 90, 30, 0, 0, 1], [0, 1 / 3, 90, 30, 0, 0, 1]],
  ['Three right angles', 'Continue along the equator and back up. The route turns at each corner. The arrow keeps its direction there. Compare the two arrows at the pole.', [0, 1 / 3, 90, 30, 0, 0, 1], [0, 1, 90, 30, 0, 0, 1]],
  ['A smaller triangle', 'Narrow the wedge. Its area on the unit sphere equals the final rotation in radians. Try reversing the walk.', [0, 1, 90, 30, 0, 0, 1], [0, 1, 30, 30, 0, 0, 1]],
  ['A smooth loop', 'Carry the arrow along latitude 30°. It turns half a revolution relative to the local compass. The cap above has area π.', [1, 0, 90, 30, 0, 0, 1], [1, 1, 90, 30, 0, 0, 1]],
  ['Your turn', 'Change the initial heading. What part of the result survives? Compare a latitude and a triangle enclosing equal areas.', [0, 1, 90, 30, 0, 0, 1], [0, 1, 90, 30, 0, 0, 1]],
];

function report(_, s) {
  const vec = a => a.map(x => (Math.abs(x) < 0.005 ? 0 : x).toFixed(2)).join(', ');
  const rows = Array.from({ length: 13 }, (_, id) => {
    const { p, v } = frame(s, id / 12);
    const at = Math.round(100 * id / 12) + '%';
    return { id, cells: [at, vec(p), vec(v)], workedTitle: at,
      worked: [['Point', vec(p)], ['Arrow', vec(v)], ['Dot product', dot(p, v).toFixed(6)]] };
  });
  return { headline: 'Final turn ' + degrees(holonomy(s) / rad),
    details: ['Signed area ' + frame(s, 1).area.toFixed(4) + ' sr. Compare directions modulo 360°.'],
    tableTitle: 'One circuit', columns: ['Travel', 'Point', 'Arrow'], rows, markers: [] };
}

export const world = {
  id: 'transport', title: 'Parallel transport', formula: '∇ₜ V = 0 · Δθ ≡ ∫ K dA (mod 2π)',
  summary: 'Carry an arrow around a curved world without twisting it. Find the angle it gains on the way home.',
  fragment: FRAGMENT, defaults, cameraDistanceRange: [1.8, 12], paletteNames: ['Ocean'],
  controlGroups: [
    group('The walk', 'Drag the white bead sideways. Cyan traces your progress. The gold arrow waits at the start. Compare arrows at the same point when the loop is complete.', [
      picker('Loop', 0, ['Triangle', 'Latitude']), slider('Travel', 1, [0, 1], x => Math.round(100 * x) + '%'),
      slider('Wedge', 2, [10, 170], degrees, s => !s.values[0]),
      slider('Latitude', 3, [0, 80], degrees, s => !!s.values[0]),
      slider('Heading', 4, [-180, 180], degrees), toggle('Reverse', 5), toggle('Trail arrows', 6),
    ]),
    group('A complete circuit', 'Signed area on a unit sphere predicts the turn in radians, modulo one revolution. The measured turn compares the two endpoint vectors, even while you scrub.', [
      readout('Signed area', s => frame(s, 1).area.toFixed(4) + ' sr'),
      readout('Predicted', s => degrees(frame(s, 1).area / rad)),
      readout('Final turn', s => degrees(holonomy(s) / rad)),
    ]),
  ],
  viewNote: 'Drag the white bead sideways to travel. Orbit to see the tangent arrows edge on.',
  tour: stops.map(([title, body, a, b], i) => ({ title, body, explore: 'Compare the gold and white arrows at the finish.', build(base) {
    const pose = v => { const s = copyState(base); s.values.splice(0, 7, ...v); return s; };
    return i === stops.length - 1 ? [keyframe(pose(b), 2)] : [keyframe(pose(a), 1.1, 0.5), keyframe(pose(b), 6, 1)];
  } })),
  explorer: { title: 'Arrow explorer', subtitle: 'Tangent vectors along the loop', buttonTitle: 'Arrow explorer',
    blurb: 'Inspect the position and arrow at each stage. Their dot product should stay zero.', pointTitle: '', coordinates: [],
    moveHint: '', initialProbe: () => [0, 0, 0, 0], report },
  shaderValues: () => [0, 0, 1, 3], discreteValues: new Set([0, 5, 6]), cameraBacksAwayWhenMoving: false, mesh, grips,
};
