// A continuous journey through forty-three powers of ten.
// This is Worlds/Zoom/PowersOfTenWorld.swift for the web: the same numbers
// and the same words.
import { newState, copyState, keyframe, group, movePad, picker, readout, slider, toggle } from './engine.js';
import { FRAGMENT } from './shaders/powers-of-ten.js';

// Indices into the state's values.
const SUBJECT = 0;
const MOTION = 1;
const PACE = 2;
const OWN = 3;
const SECONDS = 4;
const INNER = 5;
const OUTER = 6;
const BACK = 7;
const SQUARE = 8;
const PAN_X = 9;
const PAN_Y = 10;
const DRAG = 11;
const SKY = 12; // Subject number for the upward-facing camera.

const defaults = newState();
defaults.values[PACE] = 2;
defaults.values[OWN] = 1;
defaults.values[SECONDS] = 10;
defaults.values[INNER] = -16;
defaults.values[OUTER] = 26.8;
defaults.values[BACK] = 1;
defaults.values[SQUARE] = 1;
defaults.yaw = 0;
defaults.pitch = 0;
defaults.cameraDistance = 1.26;

/** A copy of a state with some of its values and its camera changed. */
function at(base, values, camera = {}) {
  const state = Object.assign(copyState(base), camera);
  for (const [index, value] of Object.entries(values ?? {})) { state.values[index] = value; }
  return state;
}

/**
 * Each subject is a string of scenes from the largest to the smallest: the
 * scene's number in PowersOfTen.metal, and the power of ten (of half the
 * width of the view, in metres) at which the next takes over.
 */
const SUBJECTS = [
  { name: 'Skin', body: 0, scenes: [[0, 23.4], [1, 18.4], [2, 13.4], [3, 9.3], [4, 3.3], [5, 1.2], [6, -1.9], [7, -3.5], [8, -4.75], [9, -5.75], [10, -6.95], [20, -8.1], [21, -9.2], [25, -13.3], [24, -14.85], [26, -99]] },
  { name: 'Leaf', body: 0, scenes: [[0, 23.4], [1, 18.4], [2, 13.4], [3, 9.3], [4, 3.3], [5, 1.2], [6, -1.5], [11, -3.25], [12, -4.55], [13, -5.3], [14, -6.9], [15, -8.4], [22, -9.35], [25, -13.3], [24, -14.85], [26, -99]] },
  { name: 'Rock', body: 0, scenes: [[0, 23.4], [1, 18.4], [2, 13.4], [3, 9.3], [4, 3.3], [5, 1.2], [6, -1.1], [16, -4.2], [18, -8.3], [23, -9.5], [25, -13.3], [24, -14.85], [26, -99]] },
  { name: 'Centre of the Earth', body: 3, scenes: [[0, 23.4], [1, 18.4], [2, 13.4], [3, 9.3], [4, 6], [18, -8.3], [23, -9.5], [25, -13.3], [24, -14.85], [26, -99]] },
  { name: 'Mars', body: 1, scenes: [[0, 23.4], [1, 18.4], [2, 13.4], [3, 9.3], [4, 1.6], [17, -4.3], [18, -8.3], [23, -9.5], [25, -13.3], [24, -14.85], [26, -99]] },
  { name: 'The Moon', body: 2, scenes: [[0, 23.4], [1, 18.4], [2, 13.4], [3, 9.3], [4, 1.6], [17, -4.3], [18, -8.3], [23, -9.5], [25, -13.3], [24, -14.85], [26, -99]] },
  ...['Mercury', 'Venus', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'].map((name, i) => ({
    name, body: i + 4, scenes: [[0, 23.4], [1, 18.4], [2, 13.4], [3, 9.3], [4, -99]],
  })),
  { name: 'Sky', body: 0, scenes: [[19, -99]] },
];
/** The metres in the unit each scene is drawn in. */
const UNITS = { 0: 3e24, 1: 5e20, 2: 9.461e15, 3: 1.496e11, 5: 1, 6: 1, 7: 0.001, 8: 3e-5, 9: 1e-5, 10: 1e-6, 11:
  0.001, 12: 4e-5, 13: 5e-6, 14: 5e-7, 15: 1e-8, 16: 0.006, 17: 1, 18: 1, 20: 1e-8, 21: 1e-9, 22:
  1e-10, 23: 1e-9, 24: 1e-15, 25: 1e-10, 26: 1e-15 };
const RADII = [6.371e6, 3.3895e6, 1.7374e6, 6.371e6, 2.44e6, 6.052e6, 6.991e7, 5.823e7, 2.536e7, 2.462e7];
const NAMES = {
  0: 'Threads of galaxies',
  1: 'The Milky Way and its neighbours',
  2: 'Between the stars',
  3: 'The planets',
  5: 'Woods and fields',
  6: 'A few steps of meadow',
  7: 'The back of a hand',
  8: 'Dead cells on the skin',
  9: 'A living cell',
  10: 'Inside the nucleus of the cell',
  11: 'Veins of the leaf',
  12: 'The skin of the leaf',
  13: 'Chloroplasts',
  14: 'Stacks of green membrane',
  15: 'Machines that catch light',
  16: 'Crystals in granite',
  17: 'Stones and dust',
  18: 'The face of a crystal',
  20: 'DNA wound on beads',
  21: 'The double helix',
  22: 'A chlorophyll molecule',
  23: 'Atoms in rows',
  24: 'The nucleus of the atom',
  25: 'One atom',
  26: 'Inside a proton',
};
const PLANET_NAMES = ['The Earth', 'Mars', 'The Moon', 'The Earth, cut open', ...SUBJECTS.slice(6, SKY).map(s => s.name)];
const FACTORS = [1.2, 2, 10, 20, 100];

const clampTo = (x, lo, hi) => Math.min(Math.max(x, lo), hi);
const subjectOf = state => SUBJECTS[clampTo(Math.round(state.values[SUBJECT]), 0, SUBJECTS.length - 1)];

const lookingUp = state => Math.round(state.values[SUBJECT]) === SKY;
// All zoom inputs decrease cameraDistance to approach. In the sky, use
// reciprocal altitude so approaching a cloud means climbing towards it.
function zoomRange(state) {
  const { body } = subjectOf(state);
  return lookingUp(state) ? [1 / 180000, 2] : [body >= 4 ? 0.16 * RADII[body] : 3e-17, 1.2e27];
}

// Stretch the keyboard flight over 800–3,550 m so the cloud crossing
// takes about two seconds. Use the inverse of the same curve going back.
function approach(state, forward) {
  const d = state.cameraDistance;
  const amount = 0.052 * forward;
  if (subjectOf(state).body !== 0) { return clampTo(d * 10 ** -amount, ...zoomRange(state)); }
  const sign = lookingUp(state) ? -1 : 1;
  const h = sign * Math.log10(d);
  const path = h + 3 * clampTo(h - 2.9, 0, 0.65) - sign * amount;
  const altitude = path - 0.75 * clampTo(path - 2.9, 0, 2.6);
  return clampTo(10 ** (sign * altitude), ...zoomRange(state));
}

const canTurn = state => lookingUp(state) || state.cameraDistance > 2e5;

function ends(state) {
  const [lo, hi] = zoomRange(state).map(Math.log10);
  if (lookingUp(state)) { return [lo, hi]; }
  const high = clampTo(state.values[OUTER], lo + 0.1, hi);
  return [clampTo(state.values[INNER], lo, high - 0.1), high];
}

// The hand is the origin. Ease the framing back to the whole reader as
// the view widens. Labels, taps and the shader all use this same offset.
function offset(state) {
  const v = state.values, d = state.cameraDistance;
  const t = clampTo((d - 0.22) / 0.98, 0, 1);
  const f = Math.round(v[SUBJECT]) === 0 && d > 0.22 ? t * t * (3 - 2 * t) / d : 0;
  return [v[PAN_X] + 0.25 * f, v[PAN_Y] + 0.76 * f];
}

function visit(state, subject, distance) {
  state.values[SUBJECT] = subject;
  state.values[MOTION] = state.values[PAN_X] = state.values[PAN_Y] = 0;
  state.yaw = state.pitch = 0;
  const body = SUBJECTS[subject].body;
  state.cameraDistance = distance ?? RADII[body] * (body === 7 ? 2.65 : 1.38);
}

function flip(state, up) {
  if (lookingUp(state) === up) { return; }
  visit(state, up ? SKY : 0, up ? 1 / clampTo(state.cameraDistance, 0.5, 180000) : 1 / state.cameraDistance);
}

const destinations = [
  ['Look up here', s => flip(s, true)], ['Look down here', s => flip(s, false)],
  ['Reader', s => visit(s, 0, defaults.cameraDistance)], ['Clouds', s => visit(s, SKY, 1 / 850)],
  ['Earth', s => visit(s, 0)], ['Earth and Moon', s => visit(s, 0, 4.95e8)],
  ['The Moon', s => visit(s, 5)], ['Inner planets', s => visit(s, 0, 3.5e11)],
  ['Solar system', s => visit(s, 0, 5.15e12)], ['Milky Way', s => visit(s, 0, 9e20)],
  ...[6, 7, 4, 8, 9, 10, 11].map(i => [SUBJECTS[i].name, s => visit(s, i)]),
];

// Positions match the illustrative circular orbits in ptPlanets and ptBody.
const orbits = [[6, 0.387, 0.9], [7, 0.723, 4.1], [0, 1, 2.7], [4, 1.524, 2.2],
  [8, 5.20, 5.6], [9, 9.58, 0.6], [10, 19.2, 3.6], [11, 30.05, 1.7]];

function targets(state) {
  const d = state.cameraDistance;
  if (lookingUp(state) || d < 1.7e8 || d > 1.4e13) { return []; }
  const body = subjectOf(state).body, [ox, oy] = offset(state);
  const tilt = Math.cos(clampTo(0.75 + state.pitch, -1.44, 1.44));
  const spot = (subject, x, y) => ({ subject, x: ox + x, y: oy + y * tilt,
    text: subject === 0 ? 'Earth' : SUBJECTS[subject].name });
  if (d < 2e9) {
    if (![0, 2, 3].includes(body)) { return []; }
    const angle = state.yaw + 0.535, r = (body === 2 ? -1 : 1) * 3.844e8 / d;
    return [spot(body === 2 ? 5 : 0, 0, 0), spot(body === 2 ? 0 : 5, r * Math.cos(angle), r * Math.sin(angle))];
  }
  const projected = orbits.map(([i, a, angle]) => [i, a * Math.cos(angle + state.yaw), a * Math.sin(angle + state.yaw)]);
  const [, hx, hy] = projected.find(([i]) => SUBJECTS[i].body === body) ?? projected[2];
  const scale = UNITS[3] / d;
  const planets = projected.map(([i, x, y]) => spot(i, (x - hx) * scale, (y - hy) * scale));
  // At the widest views the four inner planets sit within a few pixels
  // of the Sun. One label opens the inner system for a second selection.
  if (d < 1.9e12) { return planets; }
  return [...planets.slice(4), { subject: null, x: ox - hx * scale, y: oy - hy * scale * tilt, text: 'Inner planets' }];
}

function focusTarget(state, [x, y]) {
  let nearest, best = 0.16;
  for (const p of targets(state)) {
    const d = Math.hypot(x - p.x, y - p.y);
    if (d < best) { best = d; nearest = p; }
  }
  if (nearest?.subject === null) { visit(state, 0, 3.5e11); }
  else if (nearest) { visit(state, nearest.subject); }
}

/** How many times larger things get in one stretch of time. */
function factorOf(state) {
  const choice = Math.round(state.values[PACE]);
  return choice < FACTORS.length ? FACTORS[Math.max(choice, 0)] : 10 ** state.values[OWN];
}

/** Which two scenes are showing at a width, and the share of the second. */
function scenesAt(state) {
  const { scenes } = subjectOf(state);
  const power = Math.log10(state.cameraDistance);
  let i = scenes.findIndex(([, end]) => power > end);
  if (i < 0) { i = scenes.length - 1; }
  const fade = 0.22;
  const soft = t => { const s = clampTo(t, 0, 1); return s * s * (3 - 2 * s); };
  if (i > 0 && power > scenes[i - 1][1] - fade) {
    return { a: scenes[i - 1][0], b: scenes[i][0], share: soft(0.5 + (scenes[i - 1][1] - power) / (2 * fade)) };
  }
  if (i + 1 < scenes.length && power < scenes[i][1] + fade) {
    return { a: scenes[i][0], b: scenes[i + 1][0], share: soft(0.5 + (scenes[i][1] - power) / (2 * fade)) };
  }
  return { a: scenes[i][0], b: scenes[i][0], share: 0 };
}

const SUPERSCRIPTS = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const raised = n => (n < 0 ? '⁻' : '') + [...String(Math.abs(n))].map(d => SUPERSCRIPTS[Number(d)]).join('');
const short = x => (x >= 1000 ? Math.round(x).toLocaleString('en-US') : x >= 99.5 ? x.toFixed(0) : x >= 9.95 ? x.toFixed(0) : x.toFixed(1));

/** A length in the unit people use for it. */
function lengthText(metres) {
  const units = [[9.461e24, 'billion light years'], [9.461e21, 'million light years'], [9.461e15, 'light years'],
    [1e12, 'billion km'], [1e9, 'million km'], [1e3, 'km'], [1, 'm'], [1e-2, 'cm'], [1e-3, 'mm'],
    [1e-6, 'micrometres'], [1e-9, 'nanometres'], [1e-12, 'picometres'], [1e-15, 'femtometres']];
  for (const [size, name] of units) {
    if (metres >= size * 0.9995) { return `${short(metres / size)} ${name}`; }
  }
  return `${(metres / 1e-15).toPrecision(2)} femtometres`;
}

function sceneName(state) {
  const { a, b, share } = scenesAt(state);
  const scene = share > 0.5 ? b : a;
  const { body } = subjectOf(state);
  if (scene === 19) {
    const h = 1 / state.cameraDistance;
    return h < 1200 ? 'Below the clouds' : h < 2800 ? 'Through the clouds' : h < 80000 ? 'Above the clouds' : 'Space';
  }
  if (scene === 4) {
    if (body >= 4 && state.cameraDistance <= 2.4 * RADII[body]) { return PLANET_NAMES[body]; }
    if (state.cameraDistance > (body === 7 ? 3 : 2.4) * RADII[body]) { return `${PLANET_NAMES[body]} and its neighbours`; }
    return state.cameraDistance > 0.35 * RADII[body] ? PLANET_NAMES[body] : 'The ground from above';
  }
  if (scene === 18 && body === 3) { return state.cameraDistance > 1e5 ? 'The inner core' : 'Crystals of iron'; }
  if (scene === 6 && state.values[SUBJECT] === 0 && state.cameraDistance >= 0.35 && state.cameraDistance < 5) { return 'Reader in the meadow'; }
  if (scene === 6 && state.cameraDistance < 0.35) { return ['A hand', 'A plant in the grass', 'A boulder'][Math.round(state.values[SUBJECT])] ?? NAMES[scene]; }
  return NAMES[scene];
}

/** The way there is still to go, in seconds. */
function timeLeft(state) {
  const way = Math.round(state.values[MOTION]);
  const power = Math.log10(state.cameraDistance);
  const [low, high] = ends(state);
  const left = way === 1 ? power - low : way === 2 ? high - power : high - low;
  return Math.max(left, 0) / Math.log10(factorOf(state)) * state.values[SECONDS];
}

function timeText(seconds) {
  if (seconds < 90) { return `${Math.round(seconds)} seconds`; }
  if (seconds < 5400) { return `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`; }
  return `${(seconds / 3600).toFixed(1)} hours`;
}

const markedSize = state => !lookingUp(state) && state.values[SQUARE] > 0.5 && !targets(state).length ? 0.1 : 0;

function sceneNumbers(scene, state) {
  const { body } = subjectOf(state);
  const w = state.cameraDistance;
  if (scene === 19) { return { w: 1 / w, turn: 0, size: 0 }; }
  const unit = scene === 4 ? RADII[body] : UNITS[scene];
  // Solid things turn a little as you go in.
  const turn = scene > 19 ? ((0.55 * Math.log(w)) % (2 * Math.PI)) : 0;
  return { w: w / unit, turn, size: Math.log2(w / (scene === 4 ? 1.1 * RADII[body] : 1)) };
}

/** Things of every size, with their width or length in metres. */
const THINGS = [
  [8.8e26, 'the universe that can be seen', 'Light has had 13.8 billion years to reach us, and meanwhile space has stretched, so the edge is 46 billion light years off.'],
  [5e24, 'our supercluster, Laniakea', 'A hundred thousand galaxies, drifting toward one another.'],
  [9.5e22, 'the Local Group of galaxies', 'The Milky Way, Andromeda and some eighty small ones.'],
  [2.4e22, 'the way to the Andromeda galaxy', 'Its light has been on the road for two and a half million years.'],
  [9.5e20, 'the Milky Way', 'A hundred thousand light years, and more than a hundred billion stars.'],
  [4.01e16, 'the way to the nearest star', 'Proxima Centauri, 4.24 light years off.'],
  [9e12, 'the orbit of Neptune', 'The space the planets move in.'],
  [1.496e11, 'the way to the Sun', 'Light takes eight minutes and twenty seconds.'],
  [1.39e9, 'the Sun', 'A hundred and nine Earths side by side.'],
  [3.84e8, 'the way to the Moon', 'Thirty Earths side by side. Nobody has been further.'],
  [1.274e7, 'the Earth', 'Forty thousand kilometres round.'],
  [6.78e6, 'Mars', 'A little more than half as wide as the Earth.'],
  [3.47e6, 'the Moon', 'A little more than a quarter as wide as the Earth.'],
  [2.44e6, 'the inner core of the Earth', 'A ball of solid iron, as hot as the face of the Sun, found by Inge Lehmann in 1936.'],
  [8850, 'the height of Mount Everest', 'Above the sea.'],
  [828, 'the tallest building', 'The Burj Khalifa in Dubai.'],
  [30, 'a blue whale', 'The largest animal there has ever been, as far as anyone knows.'],
  [1.7, 'a person', 'You are here.'],
  [0.18, 'a hand', 'From the wrist to the tip of the middle finger.'],
  [0.012, 'a fingernail', 'Across.'],
  [0.0005, 'a grain of sand', 'A middling one.'],
  [7e-5, 'the thickness of a hair', 'About the smallest thing that can be seen unaided.'],
  [3e-5, 'a flake of skin', 'One dead cell from the surface.'],
  [7.5e-6, 'a red blood cell', 'Across. Five million of them in a drop the size of a pinhead.'],
  [5e-6, 'a chloroplast', 'Its forebears were bacteria that lived on their own.'],
  [2e-6, 'a bacterium', 'Escherichia coli, lengthwise.'],
  [5.5e-7, 'a wave of green light', 'Nothing smaller can be seen in an ordinary microscope.'],
  [1e-7, 'a virus', 'The coronavirus of 2019 is this wide.'],
  [1.1e-8, 'a bead of chromatin', 'A hundred and forty-seven steps of DNA, wound nearly twice round eight proteins.'],
  [2e-9, 'the width of DNA', 'The length in one human cell is two metres.'],
  [2.8e-10, 'a molecule of water', 'One of ten thousand million million million in a drop.'],
  [1.54e-10, 'from one carbon atom to the next', 'In diamond.'],
  [1.06e-10, 'an atom of hydrogen', 'The smallest atom but one: helium is smaller.'],
  [9.2e-15, 'the nucleus of an iron atom', 'Fifty-six protons and neutrons, usually.'],
  [5.4e-15, 'the nucleus of a carbon atom', 'Six protons and six neutrons.'],
  [1.68e-15, 'a proton', 'Three quarks and the storm that binds them.'],
  [1e-19, 'a quark, at the most', 'No experiment has found any size at all. This is only how far they have looked.'],
];

function scientific(metres) {
  const n = Math.floor(Math.log10(metres));
  return `${(metres / 10 ** n).toFixed(2)} × 10${raised(n)} m`;
}

function explorerReport(power) {
  const size = 10 ** power;
  const rows = THINGS.map((thing, id) => ({ thing, id, off: Math.abs(Math.log10(thing[0]) - power) }))
    .sort((a, b) => a.off - b.off).slice(0, 9).sort((a, b) => a.id - b.id)
    .map(({ thing: [metres, name, note], id }) => {
      const p = Math.log10(metres);
      const tens = p - Math.log10(1.7);
      return {
        id,
        cells: [name, lengthText(metres), `10${raised(Math.round(p))} m`],
        workedTitle: name[0].toUpperCase() + name.slice(1),
        worked: [
          ['size', scientific(metres)],
          ['beside a person', tens >= 0 ? `${short(metres / 1.7)} times as large` : `${short(1.7 / metres)} times smaller`],
          ['steps of ten from a person', `${Math.abs(tens).toFixed(1)} ${tens >= 0 ? 'out' : 'in'}`],
          ['doublings from a person', `${Math.abs(tens / Math.log10(2)).toFixed(1)} ${tens >= 0 ? 'out' : 'in'}`],
          ['light crosses it in', secondsText(metres / 299792458)],
        ],
        note,
      };
    });
  const nearest = THINGS.reduce((a, b) => (Math.abs(Math.log10(b[0]) - power) < Math.abs(Math.log10(a[0]) - power) ? b : a));
  const ratio = nearest[0] / size;
  return {
    headline: `${lengthText(size)}: ${Math.abs(Math.log10(ratio)) < 0.12 ? 'about the size of' : ratio > 1 ? `${short(ratio)} times smaller than` : `${short(1 / ratio)} times larger than`} ${nearest[1]}`,
    details: [
      `This is ten to the power ${power.toFixed(1).replace('-', '−')}, in metres. Each step of one is ten times in size, however large or small.`,
      'Out of forty-four steps from a quark to the edge of what can be seen, a person stands at about the nineteenth.',
    ],
    tableTitle: 'Things of about this size', columns: ['thing', 'across', 'power'], rows, markers: [],
  };
}

function secondsText(t) {
  if (t > 3.156e13) { return `${short(t / 3.156e13)} million years`; }
  if (t > 3.156e7) { return `${short(t / 3.156e7)} years`; }
  if (t > 3600) { return `${short(t / 3600)} hours`; }
  if (t > 60) { return `${short(t / 60)} minutes`; }
  if (t > 1) { return `${short(t)} seconds`; }
  const n = Math.floor(Math.log10(t));
  return `${(t / 10 ** n).toFixed(1)} × 10${raised(n)} seconds`;
}

function labels(state, size) {
  if (!(size.width > 0 && size.height > 0)) { return []; }
  const short2 = Math.min(size.width, size.height) / 2;
  const [ox, oy] = offset(state);
  const middle = { x: size.width / 2 + ox * short2, y: size.height / 2 - (size.verticalShift + oy) * short2 };
  const out = [];
  const marked = markedSize(state);
  if (marked > 0) {
    out.push({ text: lengthText(2 * marked * state.cameraDistance), x: middle.x, y: middle.y + marked * short2 + 12 });
  }
  const foot = size.height / 2 - size.verticalShift * short2 + 0.80 * short2;
  for (const p of targets(state)) {
    const x = size.width / 2 + p.x * short2;
    const y = size.height / 2 - (size.verticalShift + p.y) * short2 + (p.subject === null ? -22 : 16);
    if (x < 22 || x > size.width - 22 || y < 20 || y > size.height - 8 || Math.abs(y - foot) < 22) { continue; }
    if (out.every(q => Math.abs(q.x - x) > 65 || Math.abs(q.y - y) > 20)) { out.push({ text: p.text, x, y }); }
  }
  const measure = lookingUp(state) ? lengthText(1 / state.cameraDistance) + ' altitude' : lengthText(2 * state.cameraDistance) + ' across';
  out.push({ text: `${sceneName(state)} · ${measure}`, x: size.width / 2, y: foot });
  return out;
}

// MARK: Guided tour

const tour = [
  {
    title: 'One metre',
    body: `
      Someone lies reading on a blanket in a meadow. The view is about
      two metres across. The square around one hand shows what will
      fill the view after a tenfold zoom.

      In 1957 a Dutch schoolteacher, Kees Boeke, drew a book of pictures
      like this, each ten times wider than the last. Charles and Ray
      Eames made it a film. This one you can stop, turn round, and
      steer.`,
    tryIt: 'Camera → Go to → Look up here',
    explore: 'The explorer lists things of every size.',
    build: base => [keyframe(at(base, {}, { cameraDistance: 1.1 }), 3, 2)],
  },
  {
    title: 'Going out',
    body: `
      Every few seconds the view is ten times as wide. The meadow is a
      gap in a wood, the wood a patch among fields, and then there is a
      coast, and the whole round Earth.

      A hundred thousand times as wide as the blanket, and there is no
      more sign of anyone.`,
    tryIt: 'Journey → Go out',
    build: base => [keyframe(at(base, { [SQUARE]: 0 }, { cameraDistance: 15000000 }), 24, 2)],
  },
  {
    title: 'To the stars',
    body: `
      The path of the Moon goes by, then those of the planets. After
      that there is almost nothing for a very long way: the nearest star
      is seven thousand times as far as Neptune.

      Then the stars crowd together into a cloud, and the cloud has
      arms.`,
    tryIt: 'Pace → Times larger',
    build: base => [
      keyframe(at(base, { [SQUARE]: 0 }, { cameraDistance: 500000000 }), 9, 1),
      keyframe(at(base, { [SQUARE]: 0 }, { cameraDistance: 6e12 }), 9, 1),
      keyframe(at(base, { [SQUARE]: 0 }, { cameraDistance: 6e17 }), 10),
      keyframe(at(base, { [SQUARE]: 0 }, { cameraDistance: 6e20 }), 9, 2),
    ],
  },
  {
    title: 'As far as can be seen',
    body: `
      Galaxies gather in clusters, and the clusters in threads, with
      great empty rooms between. Wider still, the threads blur into an
      even grain.

      The bright ring is not a wall. It is the oldest light there is,
      from when the universe was four hundred thousand years old and
      first became clear. What lies further off has not had time to
      reach us.`,
    tryIt: 'Ends → Go out as far as',
    build: base => [
      keyframe(at(base, { [SQUARE]: 0 }, { cameraDistance: 6e24 }), 12, 1),
      keyframe(at(base, { [SQUARE]: 0 }, { cameraDistance: 6.5e26 }), 9, 2),
    ],
  },
  {
    title: 'Into the hand',
    body: `
      Now the other way. Lines cut the skin into little plates, with a
      hair here and there. The surface is made of dead cells, flat and
      dry, which flake away a few at a time.

      Below them the cells are alive. The purple ball is the nucleus,
      and the orange things are where sugar is burned.`,
    tryIt: 'Journey → Go in',
    build: base => [
      keyframe(at(base, { [SQUARE]: 0 }, { cameraDistance: 0.35 }), 2),
      keyframe(at(base, { [SQUARE]: 0 }, { cameraDistance: 0.004 }), 9, 1),
      keyframe(at(base, { [SQUARE]: 0 }, { cameraDistance: 9e-05 }), 7, 1),
      keyframe(at(base, { [SQUARE]: 0 }, { cameraDistance: 1.1e-05 }), 7, 2),
    ],
  },
  {
    title: 'Thread, helix, atom',
    body: `
      Two metres of DNA are folded into that nucleus. It is wound round
      beads, and the beads are coiled again. Then come the two strands
      themselves, and the steps between them, ten and a half to a turn.

      A single atom of carbon is a cloud: the electrons are not anywhere
      in particular, only more likely here than there.`,
    build: base => [
      keyframe(at(base, { [SQUARE]: 0 }, { cameraDistance: 9e-7 }), 5, 1),
      keyframe(at(base, { [SQUARE]: 0 }, { cameraDistance: 4e-8 }), 7, 1),
      keyframe(at(base, { [SQUARE]: 0 }, { cameraDistance: 2.6e-9 }), 7, 1),
      keyframe(at(base, { [SQUARE]: 0 }, { cameraDistance: 1.6e-10 }), 7, 2),
    ],
  },
  {
    title: 'Nearly all is empty',
    body: `
      To come from the edge of the atom to its nucleus we have to go in
      by twenty thousand times, with nothing on the way. If the atom
      were as wide as a football ground, the nucleus would be a pea at
      the centre.

      Inside a proton are three quarks, and the fields that hold them
      make up almost all of its weight, and so of yours. Nobody knows
      what is smaller.`,
    build: base => [
      keyframe(at(base, { [SQUARE]: 0 }, { cameraDistance: 8e-15 }), 13, 1),
      keyframe(at(base, { [SQUARE]: 0 }, { cameraDistance: 9e-16 }), 8, 2),
    ],
  },
  {
    title: 'Down through the Earth',
    body: `
      The same journey can go elsewhere. Here the Earth is cut open:
      under a crust as thin as the skin of an apple are the mantle,
      which is rock, the outer core of liquid iron, and the inner core,
      solid, and as hot as the face of the Sun.

      Nobody has been there. It is known from the way the waves of
      earthquakes bend. What crystals of iron look like under that
      weight is a guess.`,
    tryIt: 'Journey → At the middle, Centre of the Earth',
    build: base => [
      keyframe(at(base, { [SUBJECT]: 3, [SQUARE]: 0 }, { cameraDistance: 11000000 }), 4, 2),
      keyframe(at(base, { [SUBJECT]: 3, [SQUARE]: 0 }, { cameraDistance: 1500000 }), 8, 1),
      keyframe(at(base, { [SUBJECT]: 3, [SQUARE]: 0 }, { cameraDistance: 0.5 }), 12),
    ],
  },
  {
    title: 'Your turn',
    body: `
      Choose a middle, a factor and a number of seconds, and press Go in
      or Go out. Try Mars by twenty times, stopping at the dust, or a
      leaf all the way to the green molecule that feeds nearly
      everything alive.

      The scale explorer sets things of like size side by side. Every
      group of controls has an ⓘ note.`,
    explore: 'Choose a power of ten and see what is that big.',
    build: base => [keyframe(at(base, { [SUBJECT]: 1 }, { cameraDistance: 0.35 }), 4)],
  },
];

// MARK: Explorer

const explorer = {
  title: 'Scale explorer',
  subtitle: 'What is this big?',
  buttonTitle: 'Scale explorer',
  blurb: 'The explorer takes one length, as a power of ten in metres, and lists the things nearest to it in size, from a quark to the universe, each measured against a person.',
  pointTitle: 'Power of ten',
  coordinates: [{ label: 'power', range: [-19, 27] }],
  moveHint: 'Left and right arrows change the power by a tenth, up and down by one.',
  initialProbe: state => [Math.log10(lookingUp(state) ? 1 / state.cameraDistance : 2 * state.cameraDistance), 0, 0, 0],
  report: probe => explorerReport(probe[0]),
  move: (probe, right, up) => [clampTo(probe[0] + 0.1 * right + up, -19, 27), 0, 0, 0],
};

export const world = {
  id: 'powers-of-ten',
  title: 'Powers of ten',
  formula: '10²⁷ m … 1 m … 10⁻¹⁶ m',
  summary: 'Zoom from the Milky Way to a reader in a meadow and into a single atom. Fly up through the clouds, turn the Earth or visit any planet.',
  fragment: FRAGMENT,
  textures: ['reader', 'earth', 'moon'].map(name => new URL(`./textures/ten-${name}.jpg`, import.meta.url)),
  defaults,
  zoomRange,
  cameraDistanceRange: [3e-17, 1.2e27],
  paletteNames: ['Natural', 'Black and white'],
  controlGroups: [
    group('Camera', `
      Drag to pan close to the ground or turn in space. Choose Pan to
      move sideways at any scale. Tap a planet or the Moon to visit.
      Look up here turns you towards the clouds. Look down here returns
      to the meadow at the same height. The orbits are illustrative,
      with enlarged markers for distant planets.`, [
      { kind: 'destinations', title: 'Go to', options: destinations.map(d => d[0]),
        choose: (state, index) => destinations[index][1](state), visible: () => true },
      picker('Drag', DRAG, ['Explore', 'Pan']),
      movePad('Move'),
    ]),
    group('Journey', `
      Follow skin, a leaf, rock, Earth’s core, Mars or the Moon down to
      atoms and protons. The other planets stop near their surfaces.
      In the sky, Go in climbs and Go out descends. Pinch or scroll
      to zoom by hand. The arrow keys pause the automatic journey.`, [
      picker('At the middle', SUBJECT, SUBJECTS.map(s => s.name)),
      picker('Journey', MOTION, ['Hold still', 'Go in', 'Go out']),
      readout('You are seeing', sceneName),
      { ...readout('Width of the view', state => lengthText(2 * state.cameraDistance)), visible: s => !lookingUp(s) },
      { ...readout('Altitude', state => lengthText(1 / state.cameraDistance)), visible: lookingUp },
    ]),
    group('Pace', `
      Things grow by the same factor in every stretch of time. The film
      Powers of Ten, by Charles and Ray Eames (1977), went out by ten
      times every ten seconds. Here the factor and the seconds are both
      yours: 1.2 times in ten seconds is slow enough to look round, and
      a hundred times in ten seconds takes you from a hand to a proton
      in under a minute and a half.

      With a steady factor each power of ten takes as long as any other,
      though the first metres shrink as fast as whole galaxies did.`, [
      picker('Times larger', PACE, ['1.2 times', '2 times', '10 times', '20 times', '100 times', 'My own factor']),
      slider('My own factor', OWN, [0.0212, 3], value => `${(10 ** value).toPrecision(3)} times`,
        state => Math.round(state.values[PACE]) === FACTORS.length),
      slider('Every so many seconds', SECONDS, [1, 60], value => Math.round(value) + ' s'),
      readout('Time to the end', state => timeText(timeLeft(state))),
    ]),
    group('Ends', `
      You do not have to go all the way. Set how close to come and how
      far to go out; the journey stops there, or turns round and goes
      back if you like.

      The square marks a tenth of the picture around the target.
      Zoom in tenfold to fill the view with that area. At orbital
      scales the planet names take its place.`, [
      slider('Come as close as', INNER, [-16.4, 8], value => lengthText(2 * 10 ** value)),
      slider('Go out as far as', OUTER, [-8, 27], value => lengthText(2 * 10 ** value)),
      toggle('Turn back at the ends', BACK),
      toggle('Mark the next ten times', SQUARE),
    ]),
  ],
  viewNote: `
    ↑ approaches and ↓ backs away. E looks up and Q looks down.
    The reader is an illustration. Earth and the Moon use NASA maps.
    The clouds, lighting and microscopic scenes are simulations.`,
  tour,
  explorer,
  discreteValues: new Set([SUBJECT, MOTION, PACE, BACK, SQUARE, DRAG]),
  labels,
  shaderValues(state) {
    const { a, b, share } = scenesAt(state);
    const { body } = subjectOf(state);
    const one = sceneNumbers(a, state), two = sceneNumbers(b, state);
    const v = state.values;
    return [a, one.w, b, two.w, share, body, Math.round(v[SUBJECT]), markedSize(state), ...offset(state), one.turn, one.size, two.turn, two.size];
  },
  /** Takes the zoom on by some seconds, and says whether it moved. */
  advance(state, dt) {
    const v = state.values;
    const way = Math.round(v[MOTION]);
    if (way === 0) { return false; }
    const step = Math.log10(factorOf(state)) * dt / Math.max(v[SECONDS], 0.1);
    let power = Math.log10(state.cameraDistance) + (way === 1 ? -step : step);
    const [low, high] = ends(state);
    if (way === 1 && power <= low) {
      power = low;
      v[MOTION] = v[BACK] > 0.5 ? 2 : 0;
    } else if (way === 2 && power >= high) {
      power = high;
      v[MOTION] = v[BACK] > 0.5 ? 1 : 0;
    }
    state.cameraDistance = 10 ** power;
    return true;
  },
  drag(state, probe, dx, dy) {
    const mode = Math.round(state.values[DRAG]);
    if (mode !== 1 && canTurn(state)) {
      state.yaw += 3.4 * dx;
      state.pitch = clampTo(state.pitch + 3.4 * dy, -1.45, 1.45);
    } else {
      state.values[PAN_X] = clampTo(state.values[PAN_X] + 2 * dx, -4, 4);
      state.values[PAN_Y] = clampTo(state.values[PAN_Y] - 2 * dy, -4, 4);
    }
  },
  step(state, probe, forward, right, up) {
    if (up) { flip(state, up > 0); }
    state.values[MOTION] = 0;
    if (canTurn(state)) { state.yaw += 0.075 * right; }
    else { state.values[PAN_X] = clampTo(state.values[PAN_X] - 0.055 * right, -4, 4); }
    if (forward) { state.cameraDistance = approach(state, forward); }
  },
  stepHint: '↑ approaches, ↓ backs away. ← → turn or pan. E looks up, Q looks down.',
  tap: focusTarget,
  resetView(state) {
    visit(state, lookingUp(state) || subjectOf(state).body >= 4 ? 0 : Math.round(state.values[SUBJECT]), defaults.cameraDistance);
  },
  cameraBacksAwayWhenMoving: false,
  unhurried: true,
};
