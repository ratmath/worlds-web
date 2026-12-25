// Spheres packed together: Soddy's bowl filled with touching spheres of
// every size, and the regular packings of equal spheres, layer by layer.
// This is Worlds/Recursive/SpherePackingWorld.swift for the web: the same numbers
// and the same words.
import { newState, copyState, keyframe, group, Format, picker, readout, slider } from './engine.js';
import { FRAGMENT } from './shaders/sphere-packing.js';

// Indices into the state's values.
const PATTERN = 0;
const FINEST = 1;
const LEAST = 2;
const SHRINK = 3;
const CUT = 4;
const TILT = 5;
const SIDE = 6;
const APART = 7;

const defaults = newState();
defaults.values[FINEST] = 5;
defaults.values[CUT] = 1;
defaults.values[SIDE] = 5;
defaults.yaw = 0.5;
defaults.pitch = -0.35;
defaults.cameraDistance = 3.1;

/** A copy of a state with some of its values and its camera changed. */
function at(base, values, camera = {}) {
  const state = Object.assign(copyState(base), camera);
  for (const [index, value] of Object.entries(values ?? {})) { state.values[index] = value; }
  return state;
}

const kindOf = state => Math.min(Math.max(Math.round(state.values[PATTERN]), 0), 5);
const isBowl = state => kindOf(state) < 2;
/** The smallest sphere drawn, by its bend. */
const greatest = state => 2 ** state.values[FINEST];
const PACKED = [1, 1, Math.PI / 6, Math.PI * Math.sqrt(3) / 8, Math.PI / Math.sqrt(18), Math.PI / Math.sqrt(18)];

/**
 * The five spheres at the start, each as (centre × bend, bend), where bend is
 * one over the radius; then the mirror for each, square to the other four:
 * centre and squared radius, or for a flat mirror its direction and −1.
 */
const START = [
  [[0, 0, 0, -1], [0, 1, 0, 2], [0, -1, 0, 2], [2, 0, 0, 3], [1, 0, Math.sqrt(3), 3]],
  [[0, 0, 0, -1], [0, 1.2247449, 0, 2.2247449], [0, -0.4082483, 1.1547005, 2.2247449],
    [-1, -0.4082483, -0.5773503, 2.2247449], [1, -0.4082483, -0.5773503, 2.2247449]],
];
const MIRRORS = [
  [[0.25, 0, 0.1443376, 0.0833333], [1, -1, 0.5773503, 1.3333333], [1, 1, 0.5773503, 1.3333333],
    [0.8660254, 0, -0.5, -1], [0, 0, 1, -1]],
  [[0, 0, 0, 0.1010205], [0, -3, 0, 8], [0, 1, -2.8284271, 8], [2.4494897, 1, 1.4142136, 8], [-2.4494897, 1, 1.4142136, 8]],
];

/**
 * Swaps spheres until the five round about p are found, or the next would
 * have more than the greatest bend; keeps every stage.
 */
function swapsTo(p, kind, most) {
  let q = [...p];
  let five = START[kind].map(m => [...m]);
  const stages = [{ which: -1, five }];
  while (stages.length <= 40) {
    const sum = [0, 1, 2, 3].map(j => five.reduce((total, s) => total + s[j], 0));
    // Spheres that come after one too small are smaller still.
    const ways = [0, 1, 2, 3, 4].filter(i => {
      const m = MIRRORS[kind][i];
      const inside = m[3] < 0 ? q[0] * m[0] + q[1] * m[1] + q[2] * m[2]
        : (q[0] - m[0]) ** 2 + (q[1] - m[1]) ** 2 + (q[2] - m[2]) ** 2 - m[3];
      return inside < -1e-6 && sum[3] - 2 * five[i][3] < most + 0.01;
    });
    if (!ways.length) { break; }
    // The largest sphere comes first.
    const which = ways.reduce((a, b) => (five[b][3] > five[a][3] ? b : a));
    const m = MIRRORS[kind][which];
    const fresh = five[which].map((x, j) => sum[j] - 2 * x);
    five = five.map((s, i) => (i === which ? fresh : s));
    if (m[3] < 0) {
      const d = 2 * (q[0] * m[0] + q[1] * m[1] + q[2] * m[2]);
      q = q.map((x, i) => x - d * m[i]);
    } else {
      const away = q.map((x, i) => x - m[i]);
      const k = m[3] / Math.max(away[0] ** 2 + away[1] ** 2 + away[2] ** 2, 1e-15);
      q = away.map((x, i) => m[i] + x * k);
    }
    stages.push({ which, five });
  }
  return stages;
}

const mod = (a, n) => a - n * Math.floor(a / n);

/** The spheres of a regular packing round about p, and their radius. */
function regularNear(p, state) {
  const kind = kindOf(state);
  const side = Math.round(state.values[SIDE]);
  const open = 1 + 3 * state.values[APART];
  const found = [];
  if (kind < 4) {
    const r = kind === 2 ? 0.60 / side : 0.62 / (side - 1 + 1.1547005) * 0.8660254;
    const a = kind === 2 ? 2 * r : 2.3094011 * r;
    const pitch = [a, a * open, a];
    for (let k = 0; k < (kind === 2 ? 1 : 2); k += 1) {
      const many = side - k;
      found.push(p.map((x, i) => (Math.min(Math.max(Math.floor(x / pitch[i] + 0.5 * many), 0), many - 1) - 0.5 * (many - 1)) * pitch[i]));
    }
    return { found, r };
  }
  const pile = kind === 4;
  const r = (pile ? 0.86 : 0.80) / side;
  const a = 2 * r;
  const rise = a * 0.8164966 * open;
  const base = (pile ? -0.25 : -0.5) * (side - 1) * rise;
  const level = Math.round((p[1] - base) / rise);
  for (let layer = Math.max(level - 1, 0); layer <= Math.min(level + 1, side - 1); layer += 1) {
    const corner = pile ? [-0.5 * a * (side - 1 - layer), -0.2886751 * a * (side - 1 - layer)]
      : [0, 0.5773503 * a * mod(layer, 2) - 0.2886751 * a];
    const f = [(p[0] - corner[0]) / a, (p[2] - corner[1]) / a];
    const low = [Math.floor(f[0] - 0.5773503 * f[1]), Math.floor(1.1547005 * f[1])];
    for (let i = 0; i < 4; i += 1) {
      const at = [low[0] + (i & 1), low[1] + (i >> 1)];
      const kept = pile ? at[0] >= 0 && at[1] >= 0 && at[0] + at[1] < side - layer
        : Math.max(Math.abs(at[0]), Math.abs(at[1]), Math.abs(at[0] + at[1])) <= Math.floor(0.5 * side);
      if (kept) { found.push([corner[0] + a * (at[0] + 0.5 * at[1]), base + layer * rise, corner[1] + a * 0.8660254 * at[1]]); }
    }
  }
  return { found, r };
}

const gapTo = (p, centre, r) => Math.hypot(p[0] - centre[0], p[1] - centre[1], p[2] - centre[2]) - r;

/** How far p is from the nearest sphere, at least: for flying to a tapped one. */
function distance(p, state) {
  const v = state.values;
  let best = Infinity;
  if (isBowl(state)) {
    const { five } = swapsTo(p, kindOf(state), greatest(state)).at(-1);
    for (const [x, y, z, b] of five) {
      if (b <= 0) { continue; }
      const c = [x / b, y / b, z / b];
      best = Math.min(best, b < v[LEAST] - 0.01 ? Math.abs(gapTo(p, c, 1 / b)) + 0.004 : gapTo(p, c, (1 - v[SHRINK]) / b));
    }
  } else {
    const { found, r } = regularNear(p, state);
    best = 0.45 * r;
    if (found.length) { best = Math.min(0.9 * r, ...found.map(c => gapTo(p, c, r * (1 - v[SHRINK])))); }
  }
  if (v[CUT] < 1) { best = Math.max(best, p[1] * Math.sin(v[TILT]) + p[2] * Math.cos(v[TILT]) - v[CUT]); }
  return Math.max(best, Math.hypot(...p) - 1.4 - v[APART]);
}

/** The sphere the explorer's point is in, or is nearest to. */
function chosenSphere(probe, state) {
  let all;
  if (isBowl(state)) {
    all = swapsTo(probe, kindOf(state), greatest(state)).at(-1).five
      .map(([x, y, z, b], which) => ({ which, bend: b, r: 1 / b, c: [x / b, y / b, z / b] })).filter(s => s.bend > 0);
  } else {
    const { found, r } = regularNear(probe, state);
    all = found.map(c => ({ which: 0, bend: 1 / r, r, c }));
  }
  if (!all.length) { return { which: 0, bend: 1, r: 0, c: [0, 0, 0] }; }
  return all.reduce((a, b) => (gapTo(probe, b.c, b.r) < gapTo(probe, a.c, a.r) ? b : a));
}

const FAMILY = ['bowl', 'gold', 'coral', 'blue', 'silver'];
const bends = (five, kind) => five.map(s => (kind === 0 ? String(Math.round(s[3])) : s[3].toFixed(2)).replace('-', '−'));

function bowlReport(probe, state) {
  const kind = kindOf(state);
  const stages = swapsTo(probe, kind, greatest(state));
  const chosen = chosenSphere(probe, state);
  const digits = kind === 0 ? 0 : 2;
  const rows = stages.map(({ which, five }, i) => {
    const b = five.map(s => s[3]);
    const sum = b.reduce((x, y) => x + y, 0);
    const squares = b.reduce((x, y) => x + y * y, 0);
    const before = i ? stages[i - 1].five[which][3] : 0;
    const names = bends(five, kind);
    return {
      id: i,
      cells: [String(i), i ? `the ${FAMILY[which]} one` : 'start', names.join('  ')],
      workedTitle: i ? `Swap ${i}, worked` : 'The first five, worked',
      worked: [
        ...(i ? [
          ['sum of the other four', (sum - b[which]).toFixed(digits)],
          ['bend taken away', before.toFixed(digits)],
          ['bend put in: sum − old', b[which].toFixed(digits)],
        ] : []),
        ['sum of all five', sum.toFixed(digits)],
        ['sum, squared', Format.fixed(sum * sum, digits)],
        ['3 × sum of the squares', Format.fixed(3 * squares, digits)],
      ],
      note: i ? 'Four spheres stay, and the fifth is changed for the only other one that touches all four.'
        : 'Five spheres that all touch one another. The bowl has a negative bend, because the rest touch it from inside.',
    };
  });
  return {
    headline: `A sphere of bend ${chosen.bend.toFixed(digits)}: its radius is 1/${chosen.bend.toFixed(digits)} of the bowl's`,
    details: [
      `Its centre is at ${Format.vector(chosen.c, 4)}. It is found from the first five spheres in ${stages.length - 1} swap${stages.length === 2 ? '' : 's'}.`,
      'For five spheres that all touch one another, the square of the sum of the bends is three times the sum of their squares.',
    ],
    tableTitle: 'From the first five spheres to this one', columns: ['swap', 'changed', 'bends of the five'], rows, markers: [],
  };
}

/** How many spheres lie at each distance from one of them, in diameters. */
// Lifting stretches one lattice axis. Shrink changes the diameter used
// for the distance table and the volume occupied by each sphere.
const filled = state => PACKED[kindOf(state)] * (1 - state.values[SHRINK]) ** 3 / (1 + 3 * state.values[APART]);

function shells(state) {
  const kind = kindOf(state), diameter = 1 - state.values[SHRINK];
  const counts = new Map();
  for (let k = -4; k <= 4; k += 1) {
    for (let j = -6; j <= 6; j += 1) {
      for (let i = -6; i <= 6; i += 1) {
        let v;
        if (kind === 2) { v = [i, k, j]; }
        if (kind === 3) { const a = 2 / Math.sqrt(3), h = mod(k, 2) / 2; v = [a * (i + h), a * k / 2, a * (j + h)]; }
        if (kind > 3) { v = [i + j / 2, k * Math.sqrt(2 / 3), j * Math.sqrt(3) / 2 + mod(k, kind === 4 ? 3 : 2) / Math.sqrt(3)]; }
        v[1] *= 1 + 3 * state.values[APART];
        const d = Math.round(Math.hypot(...v) / diameter * 1e8) / 1e8;
        if (d > 0) { counts.set(d, (counts.get(d) ?? 0) + 1); }
      }
    }
  }
  return [...counts].sort((a, b) => a[0] - b[0]).slice(0, 6);
}

const NAMES = ['', '', 'simple cubic packing', 'body-centred packing', 'cannonball packing', 'hexagonal packing'];

function regularReport(probe, state) {
  const kind = kindOf(state);
  const chosen = chosenSphere(probe, state);
  let total = 0;
  const neighbours = shells(state);
  const contacts = neighbours[0][0] === 1 ? neighbours[0][1] : 0;
  const rows = neighbours.map(([d, n], i) => {
    total += n;
    return {
      id: i, cells: [d.toFixed(4), String(n), String(total)],
      workedTitle: `At ${d.toFixed(4)} diameters, worked`,
      worked: [['distance between centres', `${d.toFixed(4)} diameters`], ['squared', (d * d).toFixed(3)], ['gap between the skins', `${(d - 1).toFixed(4)} diameters`], ['how many', String(n)]],
      note: d === 1 ? 'These are the ones that touch it. Twelve is the most there can ever be.' : 'These do not touch it. The list tells one packing from another: the cannonballs and the hexagonal packing agree at first and then differ.',
    };
  });
  return {
    headline: `In the full lattice it touches ${contacts} others`,
    details: [
      `One sphere of the ${NAMES[kind]}, with its centre at ${Format.vector(chosen.c, 3)}. Far from the edges, every sphere has the same number of neighbours.`,
      `If the packing goes on for ever, the spheres fill ${(100 * filled(state)).toFixed(2)}% of space.`,
    ],
    tableTitle: 'Neighbours by distance', columns: ['diameters away', 'how many', 'in all'], rows, markers: [],
  };
}

// MARK: Guided tour

const tour = [
  {
    title: 'Five that touch',
    body: `
      Two gold and coral spheres stand one on the other, just fitting in
      a bowl you cannot see. Round their waist there is room for exactly
      six more, each two thirds as large, and each touching its
      neighbours, the first two, and the bowl.

      Frederick Soddy, a chemist with a Nobel prize, found in 1936 that
      this always works: whatever the sizes, a ring round two touching
      spheres in a bowl closes up after six.`,
    tryIt: 'Spheres → Bends up to',
    explore: 'The explorer finds the bend of any sphere.',
    build: base => [
      keyframe(at(base, { [FINEST]: 1.6 }, { yaw: 0.2, pitch: -0.2, cameraDistance: 3.6 }), 4, 2),
      keyframe(at(base, { [FINEST]: 1.6 }, { yaw: 0.8, pitch: -0.5, cameraDistance: 3.4 }), 5, 2),
      keyframe(at(base, { [FINEST]: 1.6 }, { yaw: 1.7, pitch: -0.9, cameraDistance: 3.2 }), 6),
    ],
  },
  {
    title: 'Fill every gap',
    body: `
      Take four spheres that touch one another. There are just two more
      spheres that touch all four, one on each side. If one is there,
      the other can be put into the gap.

      Each new sphere makes new gaps, and each gap takes a new sphere.
      The smallest size allowed goes down here, and the bowl fills.`,
    tryIt: 'Spheres → Bends up to',
    build: base => [
      keyframe(at(base, { [FINEST]: 2.4 }, { yaw: 1.7, pitch: -0.6, cameraDistance: 3.1 }), 4, 1),
      keyframe(at(base, { [FINEST]: 3.6 }, { yaw: 1.9, pitch: -0.5, cameraDistance: 2.8 }), 4, 1),
      keyframe(at(base, { [FINEST]: 8.5 }, { yaw: 2.5, pitch: -0.4, cameraDistance: 2.3 }), 8),
    ],
  },
  {
    title: 'Only whole numbers',
    body: `
      Here the colours show size. The bend of a sphere is one over its
      radius. The bowl has bend −1, since it is touched from inside, and
      the first spheres have 2, 2, 3 and 3.

      When one of five is swapped, the new bend is the sum of the other
      four less the old one. So from whole numbers only whole numbers
      can come: 5, 6, 11, and so on for ever, with no fraction anywhere
      in the bowl.`,
    tryIt: 'View → Palette, By size',
    explore: 'The explorer follows the swaps to any sphere, with the bends worked out.',
    build: base => [
      keyframe(at(base, { [FINEST]: 8.5 }, { yaw: 0.6, pitch: -0.35, cameraDistance: 2.9, palette: 1 }), 6, 1),
      keyframe(at(base, { [FINEST]: 10 }, { yaw: 1, pitch: -0.1, cameraDistance: 1.5, focus: [0.35, 0, 0.35], palette: 1 }), 12),
    ],
  },
  {
    title: 'Cut it open',
    body: `
      A flat cut goes through the bowl. Where it meets the spheres there
      are circles, and they too touch one another and fill the whole
      disc.

      At the middle of the bowl the cut goes through the centres of the
      two largest spheres and two of the ring. A little further on the
      pattern is quite different.`,
    tryIt: 'Look inside → Cut',
    build: base => [
      keyframe(at(base, { [FINEST]: 10, [CUT]: 0.95 }, { yaw: 0.25, pitch: -0.15, cameraDistance: 2.9 }), 4, 1),
      keyframe(at(base, { [FINEST]: 10, [CUT]: 0 }, { yaw: 0.15, pitch: -0.1, cameraDistance: 2.6 }), 14, 1),
      keyframe(at(base, { [FINEST]: 10, [CUT]: -0.45 }, { yaw: 0.3, pitch: -0.2, cameraDistance: 2.6 }), 9),
    ],
  },
  {
    title: 'Cannonballs',
    body: `
      Now all spheres are equal. Lay some out in a flat triangle, put
      the next layer in the dips, and go on: this is how a grocer stacks
      oranges. Each touches six in its own layer, three below and three
      above.

      The spheres fill 74.05% of space. Johannes Kepler wrote in 1611
      that nothing could do better. It took until 1998 for Thomas Hales
      to prove it, and until 2014 for a computer to check every step of
      the proof.`,
    tryIt: 'Spheres → Packing, Cannonballs',
    build: base => [
      keyframe(at(base, { [PATTERN]: 4, [SIDE]: 6 }, { yaw: 0.5, pitch: -0.3, cameraDistance: 4 }), 5, 2),
      keyframe(at(base, { [PATTERN]: 4, [SIDE]: 6, [APART]: 0.3 }, { yaw: 1, pitch: -0.2, cameraDistance: 5 }), 6, 1),
      keyframe(at(base, { [PATTERN]: 4, [SIDE]: 6 }, { yaw: 1.6, pitch: -0.45, cameraDistance: 4 }), 6),
    ],
  },
  {
    title: 'Every other layer',
    body: `
      There are two sets of dips on a layer, and only one can be used.
      In the cannonball pile three kinds of layer take turns. Here the
      third layer goes straight above the first, so there are only two
      kinds.

      The spheres fill space just as well, and each still touches
      twelve. Copper and gold atoms sit the first way, zinc and
      magnesium the second, and since the choice is free at every layer,
      there are endlessly many best packings.`,
    tryIt: 'Spheres → Lift the layers apart',
    build: base => [
      keyframe(at(base, { [PATTERN]: 5, [SIDE]: 6 }, { yaw: 0.4, pitch: -0.5, cameraDistance: 4 }), 5, 1),
      keyframe(at(base, { [PATTERN]: 5, [SIDE]: 6, [APART]: 0.35 }, { yaw: 1.3, pitch: -0.2, cameraDistance: 5 }), 10),
    ],
  },
  {
    title: 'Looser ways',
    body: `
      Stack spheres straight above one another in cubes and they fill
      only 52.36% of space, with six touching each. Put one more in the
      middle of each cube, and they fill 68.02%, with eight touching:
      iron at room temperature is like this.

      In eight dimensions, and in twenty-four, the best packing is known
      too. Maryna Viazovska found the proof for eight in 2016.`,
    tryIt: 'Spheres → Packing',
    build: base => [
      keyframe(at(base, { [PATTERN]: 2, [SIDE]: 5 }, { yaw: 0.6, pitch: -0.4, cameraDistance: 4 }), 6, 1),
      keyframe(at(base, { [PATTERN]: 3, [SIDE]: 5, [SHRINK]: 0.15 }, { yaw: 1.3, pitch: -0.35, cameraDistance: 4 }), 10),
    ],
  },
  {
    title: 'Your turn',
    body: `
      Fill the bowl, slice it, or hide the large spheres and see what is
      left between them. Zoom into any gap: there is no smallest sphere.

      The sphere explorer takes the sphere nearest to a point and
      follows the swaps that lead to it, or counts its neighbours. Every
      group of controls has an ⓘ note.`,
    explore: 'Click a sphere to find its bend.',
    build: base => [keyframe(base, 4)],
  },
];

// MARK: Explorer

const explorer = {
  title: 'Sphere explorer',
  subtitle: 'One sphere and its bend',
  buttonTitle: 'Sphere explorer',
  blurb: 'In a bowl, the explorer takes the sphere at a point and lists the swaps that lead to it from the first five, with every bend worked out. In a regular packing it counts the neighbours of a sphere, near and far.',
  pointTitle: 'Point',
  coordinates: [{ label: 'x', range: [-1, 1] }, { label: 'y', range: [-1, 1] }, { label: 'z', range: [-1, 1] }],
  moveHint: 'Arrow keys move the point across the view.',
  initialProbe: state => (isBowl(state) ? [0.3, 0.33, 0.72, 0] : [0.2, 0.3, 0.5, 0]),
  report: (probe, state) => (isBowl(state) ? bowlReport : regularReport)([probe[0], probe[1], probe[2]], state),
};

export const world = {
  id: 'sphere-packing',
  title: 'Sphere packing',
  formula: '(a + b + c + d + e)² = 3 (a² + b² + c² + d² + e²)',
  summary: 'Fill a bowl with spheres that touch, and fill every gap with the largest sphere that fits, for ever: every radius turns out to be one over a whole number. Then stack equal spheres like oranges, and see why the grocer\'s way cannot be beaten.',
  fragment: FRAGMENT,
  defaults,
  cameraDistanceRange: [0.02, 8],
  paletteNames: ['Families', 'By size', 'Marble'],
  controlGroups: [
    group('Spheres', `
      Bowl of whole numbers starts with two spheres of half the bowl's
      radius and a ring of six of a third. Whatever four spheres touch
      one another, there are just two more that touch all four; if one
      is there already, the other can be put in. Going on like this
      fills the bowl. The bend of a sphere is one over its radius, and
      here every bend is a whole number.

      Bowl of four does the same from four equal spheres. The other
      choices are regular packings, with all the spheres the same size:
      Cubic, Body-centred (as the atoms sit in iron), Cannonballs
      (copper, silver, gold), and Hexagonal (zinc and magnesium).`, [
      picker('Packing', PATTERN, ['Bowl of whole numbers', 'Bowl of four', 'Cubic', 'Body-centred', 'Cannonballs', 'Hexagonal']),
      slider('Bends up to', FINEST, [1.6, 14], value => String(Math.floor(2 ** value)),
        isBowl),
      slider('Hide bends below', LEAST, [0, 30], value => String(Math.round(value)),
        isBowl),
      slider('Spheres along a side', SIDE, [2, 9], value => String(Math.round(value)),
        state => !isBowl(state)),
      slider('Lift the layers apart', APART, [0, 0.5], value => value.toFixed(2),
        state => !isBowl(state)),
      readout('Space filled', state => (isBowl(state) ? 'all, in the end' : `${(100 * filled(state)).toFixed(2)}%`)),
    ]),
    group('Look inside', `
      Cut takes away everything in front of a flat plane, and shows the
      spheres sliced through. Move it slowly and circles open and close
      as the plane goes through them. In Soddy's bowl the slice is
      itself filled with touching circles.

      Shrink draws every sphere smaller about its own centre, so that
      you can see between them.`, [
      slider('Cut', CUT, [-1, 1], value => (value > 0.995 ? 'none' : value.toFixed(2))),
      slider('Tilt of the cut', TILT, [-1.5708, 1.5708], value => (value * 180 / Math.PI).toFixed(0) + '°'),
      slider('Shrink', SHRINK, [0, 0.6], value => value.toFixed(2)),
    ]),
  ],
  viewNote: `
    Drag to turn the packing, and zoom into the gaps: in the two bowls
    there are always more spheres. Double-click a sphere to fly to it.
    The bowl itself is not drawn.`,
  tour,
  explorer,
  discreteValues: new Set([PATTERN, SIDE]),
  distance,
  shaderValues(state, probe) {
    const v = state.values;
    const values = [kindOf(state), greatest(state), v[LEAST], v[SHRINK], v[CUT] > 0.995 ? 2 : v[CUT], v[TILT], v[APART], Math.round(v[SIDE])];
    if (probe) {
      const chosen = chosenSphere([probe[0], probe[1], probe[2]], state);
      values.push(...chosen.c, chosen.r * (1 - v[SHRINK]));
    }
    return values;
  },
  cameraBacksAwayWhenMoving: false,
};
