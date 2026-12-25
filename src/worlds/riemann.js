// Walk in polar coordinates on the covering space. Never unwrap a mesh
// sampled across a discontinuity. Every strip has its own two boundary edges.
import { newState, copyState, group, keyframe, picker, readout, slider, toggle } from './engine.js';
import { PATH, TRACE, OUTPUT, walk, walkMesh, walkGrips, result, encodeTrace, decodeTrace } from './branch-walk.js';
import { FRAGMENT } from './shaders/backdrop.js';
import { Surface, add, sub, mul, cross, unit, clamp, tau } from './surface-kit.js';

const FN = 0, VIEW = 1, LAP = 2, R = 3, CUT = 4, GRID = 5, AXIS = 6;
const defaults = newState();
defaults.values.splice(0, 9, 0, 1, 0.75, 1.12, 180, 1, 0, 0, 1);
defaults.trace = [];
Object.assign(defaults, { cameraDistance: 7.6, yaw: 0.28, pitch: -0.39 });
const functions = ['Logarithm', 'Square root', 'Cube root', '√(z² − ¼)'];
const fmt = a => (Math.abs(a) < 0.0005 ? 0 : a).toFixed(3);
const pair = ([x, y]) => fmt(x) + (y < -0.0005 ? ' − ' : ' + ') + fmt(Math.abs(y)) + 'i';
const plane = (r, t, h) => [r * Math.cos(tau * t), h, -r * Math.sin(tau * t)];
// The input disc stands beside the graph so a sheet never hides the cut.
const dial = (r, t) => [-1.75 + 0.78 * r * Math.cos(tau * t), 0.78 * r * Math.sin(tau * t), 0];
const input = (r, t) => [r * Math.cos(tau * t), r * Math.sin(tau * t)];

export function value(fn, r, t) {
  return fn === 0 ? [Math.log(r), tau * t] : input(r ** (1 / (fn + 1)), t / (fn + 1));
}

export function branch(t, cut) {
  // The cut itself has two limits and no value on this open branch.
  const u = t - cut / 360;
  return Math.abs(u - Math.round(u)) < 1e-9 ? null : t - Math.ceil(u);
}

function chart(s) {
  const [fn, view, lap, radius, cut, , axis] = s.values;
  const joined = view === 1;
  const lower = joined ? (fn ? 0 : -1.25) : cut / 360 - 1;
  const upper = joined ? (fn ? fn + 1 : 3.25) : cut / 360;
  const point = (r, t) => {
    const w = value(fn, r, t);
    const h = fn ? w[1 - axis] : (joined ? 0.83 * (t - 1) : 1.48 * t);
    return add([1.35, 0, 0], plane(r, t, h));
  };
  return { fn, joined, lap, radius, cut, lower, upper, point };
}

function mesh(s) {
  if (s.values[FN] === 3) { return walkMesh(s); }
  const { fn, joined, lap, radius, cut, lower, upper, point } = chart(s);
  const sheet = new Surface();
  const axis = fn ? s.values[AXIS] : 0;
  const rows = Math.ceil(88 * (upper - lower));
  sheet.grid(rows, 26, (i, j) => {
    const t = lower + i * (upper - lower), r = 0.055 + j * 1.575;
    const dt = sub(point(r, t + 0.0001), point(r, t - 0.0001));
    const dr = sub(point(r + 0.0001, t), point(r - 0.0001, t));
    const other = value(fn, r, t)[axis];
    sheet.vertex(point(r, t), unit(cross(dr, dt)), fn ? 0.5 + 0.38 * other : 0.78 + 0.265 * other, i);
  });
  const ring = (a, b, f) => {
    const n = Math.max(2, Math.ceil(100 * Math.abs(b - a)));
    return Array.from({ length: n + 1 }, (_, k) => f(a + (b - a) * k / n));
  };
  for (const t of [0, 0.25]) {
    sheet.thread([dial(-1.73, t), dial(1.73, t)], 0.009, -1);
  }
  sheet.thread(ring(0, 1, t => dial(radius, t)), 0.019, -3);
  sheet.thread([dial(0, 0), dial(1.75, cut / 360)], 0.022, -2);
  sheet.thread([dial(0, 0), dial(radius, lap)], 0.015, -1);
  sheet.ball(dial(1.75, cut / 360), 0.091, -2);
  sheet.ball(dial(radius, lap), 0.093);
  sheet.ball(dial(0, 0), 0.041);
  if (!joined) {
    for (const t of [lower, upper]) {
      sheet.thread(ring(0.055, 1.63, r => point(r, t)), 0.016, -2);
    }
  }
  const t = joined ? lap : branch(lap, cut);
  if (t !== null) {
    const start = joined ? 0 : (lap >= 0 ? Math.max(lower, t - lap) : Math.min(upper, t - lap));
    if (Math.abs(t - start) > 1e-6) {
      sheet.thread(ring(start, t, x => point(radius, x)), 0.023, -3);
    }
    sheet.ball(point(radius, t), 0.102);
  } else {
    for (const edge of [lower, upper]) { sheet.ball(point(radius, edge), 0.065, -2); }
  }
  return sheet.finish();
}

function grips(s) {
  if (s.values[FN] === 3) { return walkGrips(s); }
  const { lap, radius, cut, point, joined } = chart(s);
  const move = (state, delta, screen) => {
    state.values[LAP] = clamp(lap + (screen ? screen[0] : delta[0] / 1.6), -1, 3);
    state.values[R] = clamp(radius + (screen ? screen[1] : delta[1]), 0.2, 1.5);
  };
  const turn = (r, t, delta) => {
    const [x, y] = input(r, t);
    return [x + delta[0] / 0.78, y + delta[1] / 0.78];
  };
  const result = [{ point: dial(radius, lap), radius: 0.17, planeNormal: [0, 0, 1], move(state, delta) {
    const [x, y] = turn(radius, lap, delta);
    const angle = Math.atan2(y, x) / tau;
    if (Math.hypot(x, y) < 0.12) { return; }
    state.values[LAP] = clamp(angle + Math.round(state.values[LAP] - angle), -1, 3);
    state.values[R] = clamp(Math.hypot(x, y), 0.2, 1.5);
  } }, { point: dial(1.75, cut / 360), radius: 0.17, planeNormal: [0, 0, 1], move(state, delta) {
    const [x, y] = turn(1.75, cut / 360, delta);
    state.values[CUT] = clamp((Math.atan2(y, x) * 360 / tau + 360) % 360, 1, 359);
  } }];
  const t = joined ? lap : branch(lap, cut);
  if (t !== null) { result.push({ point: point(radius, t), radius: 0.18, move }); }
  return result;
}

function report(_, s) {
  if (s.values[FN] === 3) {
    const all = walk(s), step = Math.max(1, Math.ceil(all.length / 12));
    const rows = [];
    all.forEach(({ z, w, turns }, id) => {
      if (id % step && id !== all.length - 1) { return; }
      rows.push({ id, cells: [pair(z), turns.map(fmt).join(' / '), pair(w)], workedTitle: 'z = ' + pair(z),
        worked: [['Turns about −½', fmt(turns[0])], ['Turns about +½', fmt(turns[1])], ['Continued root', pair(w)]] });
    });
    return { headline: result(s) + ' · ' + pair(all.at(-1).w), details: ['Wind around either gold point, or both. A closed walk switches roots exactly when the sum of the two winding numbers is odd.'],
      tableTitle: 'Two branch points', columns: ['Input z', 'Turns (− / +)', 'Output w'], rows, markers: [] };
  }
  const [fn, , lap, r, cut] = s.values;
  const row = (t, id) => {
    const b = branch(t, cut);
    const lift = pair(value(fn, r, t));
    return { id, cells: [fmt(t), b === null ? 'on cut' : pair(value(fn, r, b)), lift],
      workedTitle: fmt(t) + ' turns',
      worked: [['Input z', pair(input(r, t))], ['Angle followed', fmt(t * 360) + '°'],
        ['Angle on branch', b === null ? 'excluded' : fmt(360 * b) + '°'],
        [fn ? 'Root angle' : 'Imaginary part', fn ? fmt(360 * t / (fn + 1)) + '°' : fmt(tau * t)], ['Continuation', lift]] };
  };
  const turns = [0];
  for (let t = 0.25; t < Math.abs(lap) - 1e-8; t += 0.25) { turns.push(Math.sign(lap) * t); }
  if (lap) { turns.push(lap); }
  return { headline: 'Following the path gives ' + pair(value(fn, r, lap)),
    details: ['z = ' + pair(input(r, lap)), 'The chosen angle lies between ' + fmt(cut - 360) + '° and ' + fmt(cut) + '°. The two banks of the cut are excluded.',
      fn ? 'The root turns once for every ' + (fn + 1) + ' turns of z.' : 'Each positive turn adds 2πi. The real part stays at log r.'],
    tableTitle: 'Along this circle', columns: ['Turns', 'One branch', 'Continued'], rows: turns.map(row), markers: [] };
}

const stops = [
  ['One value at a time', 'Look at the blue circle. The white bead marks z. Its partner on the ramp gives the logarithm, with the imaginary part as height and the real part in colour. The centre is missing because log zero is undefined.', [0, 0, 0.36, 1.12, 180]],
  ['Across the cut', 'Cross the gold ray. The chosen angle runs out at 180° and resumes near −180°. The two gold edges are the limiting values, a full turn apart.', [0, 0, 0.68, 1.12, 180]],
  ['Keep climbing', 'Join the sheets and follow the same circle. After one lap z is back where it started, but its logarithm has gained 2πi. This is a finite window into an endless ramp.', [0, 1, 2, 1.12, 180]],
  ['Move the cut', 'Swing the gold ray while holding the path fixed. The jump moves with the cut. The continued value stays put. Compare the two columns in the explorer.', [0, 1, 0.75, 1.12, 310]],
  ['Two trips home', 'The two square roots exchange after one lap. Follow a second lap to get back. At an apparent crossing, colour distinguishes values that share one height in this projection.', [1, 1, 2, 1, 180]],
  ['Three sheets', 'The cube root advances a third of a turn each time. Look at the colours where the sheets cross. Switch height to the real part to see the crossing move.', [2, 1, 3, 1, 180]],
  ['Two branch points', 'On the left z winds around +½ alone. On the right w follows continuously and ends opposite its gold starting point. Try Both or Figure eight, then rewind and draw your own.', [3, 1, 0, 1, 180]],
  ['Your turn', 'Turn the white bead around the input circle or drag the bead on the surface sideways. Drag the gold bead to move the cut. Drag the background to look underneath.', [0, 1, 0.75, 1.12, 180]],
];
const tour = stops.map(([title, body, settings], i) => ({ title, body, explore: 'Compare the two values at every quarter turn.', build(base) {
  const end = copyState(base);
  end.values.splice(0, 5, ...settings);
  if (settings[0] === 3) { end.values[PATH] = 1; }
  const start = copyState(end);
  if (settings[0] === 3) { start.values[TRACE] = 0; }
  start.values[LAP] = i === 1 ? 0.35 : i === 3 ? 0.75 : 0;
  if (i === 3) { start.values[CUT] = 90; }
  if (i === stops.length - 1) { return [keyframe(end, 2)]; }
  return [keyframe(start, 1.1, 0.35), keyframe(end, i === 5 ? 10 : 6, 1)];
} }));

function onCircle(controls, single = true) {
  return controls.map(c => ({ ...c, visible: s => (s.values[FN] !== 3) === single }));
}

export const world = {
  id: 'riemann', title: 'Riemann surfaces', formula: 'log z · √z · ∛z · √(z² − ¼)',
  summary: 'Circle a branch point. Move a cut, climb the logarithm’s spiral and follow the roots from sheet to sheet.',
  fragment: FRAGMENT, defaults, cameraDistanceRange: [1.8, 14], paletteNames: ['Spectrum'],
  controlGroups: [
    group('The surface', 'The blue circle shows z in its own plane. On one branch, gold marks the banks of a cut. Joined sheets show continuation from the positive real axis. For √(z² − ¼), drag the white bead on the left around the two gold points. Choose Output to see w in its plane or on the two sheets. Rewind Trace to redraw.', [
      picker('Function', FN, functions),
      ...onCircle([
        picker('Show', VIEW, ['One branch', 'Joined sheets']),
        slider('Turns', LAP, [-1, 3], fmt), slider('Radius', R, [0.2, 1.5], fmt),
        slider('Cut angle', CUT, [1, 359], a => a.toFixed(1) + '°'), toggle('Contours', GRID),
        picker('Root height', AXIS, ['Imaginary part', 'Real part']),
      ]),
      ...onCircle([
        picker('Path', PATH, ['Freehand', 'Right only', 'Both', 'Figure eight']),
        picker('Output', OUTPUT, ['w plane', 'Real height', 'Imaginary height']),
        slider('Trace', TRACE, [0, 1], t => Math.round(t * 100) + '%'),
        readout('Turns about −½ / +½', s => walk(s).at(-1).turns.map(fmt).join(' / ')),
        readout('Return', result),
      ], false),
    ]),
    group('One input, two readings', 'Height shows the imaginary part of log z, scaled to fit. For roots you choose the vertical component. Colour carries the other component. Different colours can cross in a 3D projection.', [
      readout('Input z', s => pair(s.values[FN] === 3 ? walk(s).at(-1).z : input(s.values[R], s.values[LAP]))),
      ...onCircle([
        readout('One branch', s => {
          const b = branch(s.values[LAP], s.values[CUT]);
          return b === null ? 'on cut' : pair(value(s.values[FN], s.values[R], b));
        }),
        readout('Return after', s => s.values[FN] ? (s.values[FN] + 1) + ' laps' : 'never'),
      ]),
      readout('Continued', s => pair(s.values[FN] === 3 ? walk(s).at(-1).w : value(s.values[FN], s.values[R], s.values[LAP]))),
    ]),
  ],
  viewNote: 'For two branch points, drag the left white bead to draw. For one, turn the white and gold beads. On the surface drag sideways to wind or up to widen the circle. Drag elsewhere to orbit.',
  tour, explorer: { title: 'Path explorer', subtitle: 'Two ways round a branch point', buttonTitle: 'Path explorer',
    blurb: 'Read the chosen branch and the continuous value along the same path.', pointTitle: '', coordinates: [],
    moveHint: '', initialProbe: () => [0, 0, 0, 0], report },
  shaderValues(s) { return [0, 0, s.values[GRID], 3]; },
  discreteValues: new Set([FN, VIEW, GRID, AXIS, PATH, OUTPUT]), encodeTrace, decodeTrace, cameraBacksAwayWhenMoving: false, mesh, grips,
};
