// A rectangle can be joined with or without reversing one end. Two half
// strips let us open a real gap along its centre without bridging the cut.
import { newState, copyState, group, keyframe, picker, readout, slider } from './engine.js';
import { FRAGMENT } from './shaders/backdrop.js';
import { Surface, sub, unit, cross, tau } from './surface-kit.js';

const defaults = newState();
defaults.values.splice(0, 4, 1, 1, 0.48, 0);
Object.assign(defaults, { cameraDistance: 6.5, yaw: -0.44, pitch: -0.6 });
const percent = x => Math.round(100 * x) + '%';
const names = ['Cylinder', 'Möbius strip', 'Torus'];
const sinc = a => Math.abs(a) < 1e-7 ? 1 : Math.sin(a) / a;
const cosc = a => Math.sin(a / 2) * sinc(a / 2);

export function strip(s) {
  const [kind, join, cut, curl] = s.values;
  const twist = kind === 1, closed = join === 1;
  const gap = kind === 2 ? 0 : 0.44 * cut;
  const bend = kind === 2 && closed ? curl : 0;
  const point = (u, v) => {
    const arc = tau * (u - 0.5), phi = join * arc;
    const w = 0.94 * v, beta = Math.PI * bend * v;
    const angle = twist ? Math.PI * join * u : 0;
    const y = w * sinc(beta) * Math.cos(angle);
    const radial = w * Math.sin(angle) + w * cosc(beta) - 0.94 / Math.PI * bend;
    return [1.34 * arc * sinc(phi) + radial * Math.sin(phi), y,
      1.34 * (join - arc * cosc(phi)) + radial * Math.cos(phi)];
  };
  let shape = gap ? 'Two rectangles' : 'Rectangle';
  if (closed) {
    shape = gap ? (twist ? 'One long band' : 'Two bands') :
      (bend === 1 ? 'Torus' : (twist ? names[1] : names[0]));
  }
  const pieces = gap && !(closed && twist) ? 2 : 1;
  const orientable = !(closed && twist && !gap);
  const rims = bend === 1 ? 0 : !closed || !orientable ? pieces : 2 * pieces;
  return { point, gap, shape, pieces, rims, orientable, chi: closed ? 0 : pieces };
}

function grips(s) {
  const [kind, join, cut, curl] = s.values;
  const { point, gap } = strip(s);
  const snap = x => x < 0.02 ? 0 : x > 0.98 ? 1 : x;
  const handles = [{ point: point(1, 1), radius: 0.155, move(state, d, screen) {
    state.values[1] = snap(join + (screen ? screen[0] : d[0] / 2));
  } }];
  if (kind !== 2 || join === 1) {
    handles.push({ point: point(0.5, kind === 2 ? 1 : gap), radius: 0.16, move(state, d, screen) {
      state.values[kind === 2 ? 3 : 2] = snap((kind === 2 ? curl : cut) + (screen ? screen[1] : d[1]));
    } });
  }
  return handles;
}

function mesh(s) {
  const m = new Surface(), { gap, point } = strip(s);
  const line = f => Array.from({ length: 97 }, (_, k) => f(k / 96));
  for (const side of [-1, 1]) {
    const at = (u, t) => point(u, side * (gap + (1 - gap) * t));
    m.grid(112, 22, (u, t) => {
      const du = sub(at(u + 0.0001, t), at(u - 0.0001, t));
      const dv = sub(at(u, t + 0.0001), at(u, t - 0.0001));
      m.vertex(at(u, t), unit(cross(du, dv)), 0.43 + 0.22 * Math.cos(tau * u) + 0.25 * t, u);
    });
    m.thread(line(u => at(u, 1)), 0.018, -1);
    if (gap || side > 0) { m.thread(line(u => at(u, 0)), 0.023, -3); }
    for (const u of [0, 1]) { m.thread(line(t => at(u, t)), 0.026, -2); }
  }
  // A single dot and a pair mark the two corners of each short end.
  for (const u of [0, 1]) {
    for (const v of [-0.85, -0.71, 0.85]) { m.ball(point(u, v), 0.052, -2); }
  }
  grips(s).forEach((g, i) => m.ball(g.point, 0.091, i ? -3 : -2));
  return m.finish();
}

export const stops = [
  ['Match the ends', 'Slide the short gold ends together. The two white edges become separate circles. The cylinder has two rims.', [0, 0, 0, 0], [0, 1, 0, 0]],
  ['Open the centre', 'Split along the cyan line. Two narrower cylinders separate. Count the rims again.', [0, 1, 0, 0], [0, 1, 1, 0]],
  ['Turn one end over', 'Make the join with one half twist. A single white edge now runs twice around the ring before returning.', [1, 0, 0, 0], [1, 1, 0, 0]],
  ['One long band', 'Open the same cut. Follow an inner lip through the gold seam. It continues on the other half. Both halves belong to one orientable band.', [1, 1, 0, 0], [1, 1, 1, 0]],
  ['Close both pairs', 'Start with a cylinder and join its two white rims. The resulting torus has no boundary. The white line now marks the second seam.', [2, 1, 0, 0], [2, 1, 0, 1]],
  ['Your turn', 'Pull the gold handle left to reopen the seam. Try joining a strip that was cut first.', [1, 1, 0.48, 0], [1, 1, 0.48, 0]],
];
function report(_, s) {
  const rows = [['Now', ...s.values.slice(1, 4)], ['Open', 0, 0, 0], ['Joined', 1, 0, 0],
    [s.values[0] === 2 ? 'Both joins' : 'Cut', 1, 1, 1]].map(([label, join, cut, curl], id) => {
      const a = strip({ values: [s.values[0], join, cut, curl] });
      return { id, cells: [label, String(a.pieces), String(a.rims), String(a.chi)], workedTitle: a.shape,
        worked: [['Orientable', a.orientable ? 'Yes' : 'No'], ['Boundary circles', String(a.rims)], ['Euler χ', String(a.chi)]] };
    });
  return { headline: strip(s).shape,
    details: [s.values[0] === 1 ? 'The seam pairs v with −v, exchanging the two halves.' : 'The seam pairs v with v, keeping the two halves in order.'],
    tableTitle: 'Change one operation', columns: ['Stage', 'Pieces', 'Rims', 'χ'], rows, markers: [] };
}

export const world = {
  id: 'seams', title: 'Cut and glue', formula: '(0, v) ∼ (1, ±v)',
  summary: 'Match two edges, reverse a seam or split a band down the middle. Count the pieces and follow each rim.',
  fragment: FRAGMENT, defaults, cameraDistanceRange: [1.8, 15], paletteNames: ['Spectrum'],
  controlGroups: [
    group('Edge identifications', 'Drag gold horizontally to join the ends. Drag cyan vertically to cut the centre or join the remaining rims. The second join is available once the first is closed.', [
      picker('Make', 0, names), slider('Join ends', 1, [0, 1], percent),
      slider('Centre cut', 2, [0, 1], percent, s => s.values[0] !== 2),
      slider('Join rims', 3, [0, 1], percent, s => s.values[0] === 2 && s.values[1] === 1),
    ]),
    group('What is connected?', 'A join identifies edges at 100%. A cut separates them as soon as it opens. The Euler characteristic adds across separate pieces.', [
      readout('Surface', s => strip(s).shape), readout('Pieces', s => String(strip(s).pieces)),
      readout('Boundary circles', s => String(strip(s).rims)), readout('Orientable', s => strip(s).orientable ? 'Yes' : 'No'),
      readout('Euler χ', s => String(strip(s).chi)),
    ]),
  ],
  viewNote: 'Drag the gold bead horizontally and cyan vertically. Orbit to inspect the seam. Pull back to see the whole rectangle.',
  tour: stops.map(([title, body, a, b], i) => ({ title, body, explore: 'Trace one white edge with your eye.', build(base) {
    const pose = v => {
      const s = copyState(base);
      s.values.splice(0, 4, ...v);
      s.cameraDistance = v[1] ? 6.5 : 10.7;
      return s;
    };
    if (i === stops.length - 1) { return [keyframe(pose(b), 2)]; }
    return [keyframe(pose(a), 1.1, 0.5), keyframe(pose(b), 6, 1)];
  } })),
  explorer: { title: 'Seam explorer', subtitle: 'Follow the edges', buttonTitle: 'Seam explorer',
    blurb: 'Compare the surface now with the pieces before and after joining.', pointTitle: '', coordinates: [],
    moveHint: '', initialProbe: () => [0, 0, 0, 0], report },
  shaderValues: () => [0, 0, 1, 3], discreteValues: new Set([0]), cameraBacksAwayWhenMoving: false, mesh, grips,
};
