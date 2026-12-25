// Soap films that go on for ever: the gyroid and the two surfaces of
// Schwarz, and the catenoid that bends into a helicoid without stretching.
// This is Worlds/Topology/GyroidWorld.swift for the web: the same numbers
// and the same words.
import { newState, copyState, keyframe, group, Format, picker, slider, toggle } from './engine.js';
import { Surface, clamp } from './surface-kit.js';
import { FRAGMENT } from './shaders/gyroid.js';

// Indices into the state's values.
const SURFACE = 0;
const LEVEL = 1;
const CELL = 2;
const SOLID = 3;
const BLOCK = 4;
const SIZE = 5;
const FILM = 6;
const MORPH = 7;
const GRID = 8;

const defaults = newState();
defaults.values[CELL] = 1.5;
defaults.values[SOLID] = 0.12;
defaults.values[SIZE] = 1.9;
defaults.values[FILM] = 330;
defaults.values[GRID] = 1;
defaults.yaw = 0.7;
defaults.pitch = -0.4;
defaults.cameraDistance = 5.6;

/** A copy of a state with some of its values and its camera changed. */
function at(base, values, camera = {}) {
  const state = Object.assign(copyState(base), camera);
  for (const [index, value] of Object.entries(values ?? {})) { state.values[index] = value; }
  return state;
}

const surfaceIndex = state => Math.min(Math.max(Math.round(state.values[SURFACE]), 0), 3);
const isMaze = state => surfaceIndex(state) < 3;

/** The sum of sines and cosines whose zero is the film, in Gyroid.metal. */
function field(p, kind) {
  const [x, y, z] = p;
  if (kind === 0) { return Math.sin(x) * Math.cos(y) + Math.sin(y) * Math.cos(z) + Math.sin(z) * Math.cos(x); }
  if (kind === 1) { return Math.cos(x) + Math.cos(y) + Math.cos(z); }
  return 1.2 * (Math.cos(x) * Math.cos(y) * Math.cos(z) - Math.sin(x) * Math.sin(y) * Math.sin(z));
}

function gradient(p, kind) {
  const e = 1e-4;
  return [0, 1, 2].map(i => {
    const a = [...p], b = [...p];
    a[i] += e; b[i] -= e;
    return (field(a, kind) - field(b, kind)) / (2 * e);
  });
}

const size3 = v => Math.hypot(...v);

function insideBlock(p, state) {
  const size = state.values[SIZE];
  const block = Math.round(state.values[BLOCK]);
  if (block === 0) { return size - size3(p); }
  if (block === 1) { return 0.86 * size - Math.max(...p.map(Math.abs)); }
  return 1e3;
}

/** How far p is from the film, at least: for flying to a spot that is tapped. */
function distance(p, state) {
  if (!isMaze(state)) { return size3(p) > 9 ? size3(p) - 8 : Infinity; }
  const k = 2 * Math.PI / state.values[CELL];
  const d = Math.abs(field(p.map(x => x * k), surfaceIndex(state)) - state.values[LEVEL]) / (1.8 * k);
  return Math.max(d - 0.002, -insideBlock(p, state));
}

const ALONG = 97;
const ACROSS = 37;
const meshIndices = (() => {
  const out = new Uint32Array(6 * (ALONG - 1) * (ACROSS - 1));
  let n = 0;
  for (let i = 0; i + 1 < ALONG; i += 1) {
    for (let j = 0; j + 1 < ACROSS; j += 1) {
      const a = i * ACROSS + j;
      out.set([a, a + 1, a + ACROSS, a + 1, a + ACROSS + 1, a + ACROSS], n);
      n += 6;
    }
  }
  return out;
})();
const meshVertices = new Float32Array(8 * ALONG * ACROSS);
let meshShown = null, bentFilm;

// Follow one material point (u = 0, v = −1.05) under the isometry.
// Both the metric and K at this point are independent of the bend.
const vGrip = -1.05;
const filmK = v => -1 / (0.72 ** 2 * Math.cosh(v) ** 4);
function filmPoint(bend) {
  const a = bend * Math.PI / 2;
  return [0.72 * Math.sin(a) * Math.cosh(vGrip), 0.72 * Math.sin(a) * vGrip, -0.72 * Math.cos(a) * Math.sinh(vGrip)];
}

function grips(s) {
  if (isMaze(s)) { return []; }
  const bend = s.values[MORPH];
  return [{ point: filmPoint(bend), radius: 0.16, move(state, d, screen) {
    const amount = screen ? screen[0] : (d[0] - d[2]) / 2;
    state.values[MORPH] = clamp(bend + amount, 0, 1);
  } }];
}
let meshRevision = 0;

/**
 * The film that bends from a helicoid (0) to a catenoid (1). Every stage is
 * a soap film, and none stretches it: only u, v and the angle change.
 */
function mesh(state) {
  if (isMaze(state)) { return { vertices: meshVertices, indices: new Uint32Array(0), revision: meshRevision }; }
  const morph = state.values[MORPH];
  if (meshShown !== morph) {
    meshShown = morph;
    meshRevision += 1;
    const c = Math.cos(morph * Math.PI / 2), s = Math.sin(morph * Math.PI / 2);
    for (let i = 0; i < ALONG; i += 1) {
      const u = (i / (ALONG - 1) - 0.5) * 2 * Math.PI;
      for (let j = 0; j < ACROSS; j += 1) {
        const v = (j / (ACROSS - 1) - 0.5) * 2.7;
        const sh = Math.sinh(v), ch = Math.cosh(v);
        meshVertices.set([
          0.72 * (c * sh * Math.sin(u) + s * ch * Math.cos(u)),
          0.72 * (c * u + s * v),
          0.72 * (-c * sh * Math.cos(u) + s * ch * Math.sin(u)),
          i / (ALONG - 1),
          Math.cos(u) / ch, -sh / ch, Math.sin(u) / ch,
          j / (ACROSS - 1),
        ], 8 * (i * ACROSS + j));
      }
    }
    const film = new Surface();
    film.vertices = Array.from(meshVertices);
    film.indices = Array.from(meshIndices);
    film.ball(filmPoint(morph), 0.07);
    bentFilm = { ...film.finish(), revision: meshRevision };
  }
  return bentFilm;
}

const f4 = x => x.toFixed(4).replace('-', '−');

/** How a surface field = level bends at p: its two principal curvatures. */
function bending(p, kind) {
  const e = 1e-3;
  const g = gradient(p, kind);
  const size = size3(g);
  const n = g.map(x => x / size);
  const helper = Math.abs(n[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const a0 = cross(n, helper);
  const a = a0.map(x => x / size3(a0));
  const b = cross(n, a);
  const second = (v, w) => {
    const at = (i, j) => field(p.map((x, q) => x + e * (i * v[q] + j * w[q])), kind);
    return (at(1, 1) - at(1, -1) - at(-1, 1) + at(-1, -1)) / (4 * e * e) / size;
  };
  const aa = second(a, a), bb = second(b, b), ab = second(a, b);
  const middle = (aa + bb) / 2, spread = Math.hypot((aa - bb) / 2, ab);
  return [middle + spread, middle - spread];
}

const NAMES = ['gyroid', 'P surface', 'D surface'];

function explorerReport(probe, state) {
  const p0 = [probe[0], probe[1], probe[2]];
  if (!isMaze(state)) {
    const rows = [0, 0.25, 0.5, 0.75, 1].map((f, id) => ({
      id, cells: [f.toFixed(2), f4(filmK(vGrip)), '0'], workedTitle: 'Bend ' + f.toFixed(2),
      worked: [['Place in space', Format.vector(filmPoint(f), 3)], ['Local length scale', f4(0.72 * Math.cosh(vGrip))],
        ['Gaussian curvature', f4(filmK(vGrip))], ['Mean curvature', '0']],
    }));
    return { headline: 'At the bead, K = ' + f4(filmK(vGrip)) + ' and H = 0',
      details: ['The white bead stays at u = 0 and v = −1.05. Its position changes but lengths on the film stay fixed.',
        'Position ' + Format.vector(filmPoint(state.values[MORPH]), 3) + '. Gaussian curvature is −1 / (0.72² cosh⁴ v).'],
      tableTitle: 'The same patch during the bend', columns: ['Bend', 'K', 'H'], rows, markers: [] };
  }
  const kind = surfaceIndex(state);
  const level = state.values[LEVEL];
  const k = 2 * Math.PI / state.values[CELL];
  const start = p0.map(x => x * k);
  const value = field(start, kind);
  // Walk to the film along the steepest way.
  let foot = [...start];
  const rows = [];
  for (let i = 0; i < 6; i += 1) {
    const f = field(foot, kind) - level;
    const g = gradient(foot, kind);
    const g2 = g.reduce((sum, x) => sum + x * x, 0);
    const next = foot.map((x, q) => x - f * g[q] / Math.max(g2, 0.05));
    rows.push({
      id: i,
      cells: [String(i), Format.vector(foot.map(x => x / k), 3), f4(f)],
      workedTitle: `Step ${i}, worked`,
      worked: [
        ['x, y, z in the formula', Format.vector(foot, 4)],
        ['the sum, less the level', f4(f)],
        ['steepest direction', Format.vector(g, 4)],
        ['how steep, squared', f4(g2)],
        ['next place = place − sum × direction ⁄ max(steepness², 0.05)', Format.vector(next, 4)],
      ],
      note: 'Each step goes as far as would reach zero if the sum went on changing at the same rate.',
    });
    foot = next;
  }
  // A critical point can leave every iterate at the starting point. Only
  // measure a displacement and curvature after reaching a regular level.
  if (Math.abs(field(foot, kind) - level) > 1e-5 || size3(gradient(foot, kind)) < 1e-6) {
    return {
      headline: Math.abs(value - level) < 1e-5 ? 'On a singular point of the film'
        : `In the ${value > level ? 'first' : 'second'} maze`,
      details: ['The steps did not reach a regular point on the film. Move the probe slightly to estimate distance and curvature.'],
      tableTitle: 'Walking to the film', columns: ['step', 'place', 'sum'], rows,
      markers: [{ position: p0, size: 1.1, color: [1, 1, 1] }],
    };
  }
  const [k1, k2] = bending(foot, kind);
  const near = size3(foot.map((x, q) => x - start[q])) / k;
  return {
    headline: Math.abs(value - level) < 0.002 ? 'On the film'
      : `In the ${value > level ? 'first' : 'second'} maze, about ${near.toFixed(3)} from the film`,
    details: [
      `The sum here is ${f4(value)}. It is above the level in one maze of the ${NAMES[kind]} and below it in the other, and no path leads between them except through the film.`,
      `At the point we reached, the film bends by ${f4(k1 * k)} one way and ${f4(k2 * k)} the other. In a true soap film the two cancel exactly; this formula comes close.`,
    ],
    tableTitle: 'Walking to the film', columns: ['step', 'place', 'sum'], rows,
    markers: [
      { position: p0, size: 1.1, color: [1, 1, 1], connectsToNext: true },
      { position: foot.map(x => x / k), size: 0.8, color: [1.0, 0.55, 0.15] },
    ],
  };
}

// MARK: Guided tour

const tour = [
  {
    title: 'A film with no edge',
    body: `
      This ball is cut from a surface that goes on for ever. It is
      called the gyroid, and it is what a soap film would do if it had
      no wire to hold on to and had to repeat itself in every direction.

      At every point it is a saddle: it curves up one way and down the
      other by the same amount. That balance is what makes it a soap
      film. The wire round the cut is only there because the cut needs
      an edge.`,
    tryIt: 'Drag to turn it',
    explore: 'The explorer measures how the film bends at any place.',
    build: base => [
      keyframe(at(base, {}, { yaw: 0.7, pitch: -0.4, cameraDistance: 6 }), 4),
      keyframe(at(base, {}, { yaw: 2.5, pitch: -0.25, cameraDistance: 5.4 }), 14),
    ],
  },
  {
    title: 'Two mazes',
    body: `
      Now the two sides are painted. Follow the gold side round and you
      never come to the blue.

      So the gyroid cuts space into two parts, and each part is all in
      one piece: a maze of tunnels going everywhere. The two are wound
      through each other and have exactly the same shape, one
      left-handed and one right-handed. A fly in one maze could visit
      any part of the picture, and never meet a fly in the other.`,
    tryIt: 'View → Colour, Two mazes',
    build: base => [
      keyframe(at(base, { [SOLID]: 1 }, { palette: 1, yaw: 2.5, pitch: -0.3, cameraDistance: 5.6 }), 5, 1),
      keyframe(at(base, { [SOLID]: 1, [BLOCK]: 1 }, { palette: 1, yaw: 3.8, pitch: -0.45, cameraDistance: 5.8 }), 12),
    ],
  },
  {
    title: 'Down a tunnel',
    body: `
      Here the film is not cut at all, and we fly along one of the few
      straight ways through. The tunnel winds round us as we go, but its
      middle stays clear.

      Every opening leads to another tunnel of the same maze. The other
      maze is just behind the walls.`,
    tryIt: 'Block → Cut to, Endless',
    build: base => [
      keyframe(at(base, { [SOLID]: 1, [BLOCK]: 2, [CELL]: 1.6 }, { palette: 1, yaw: -1.5708, pitch: 0, cameraDistance: 0.3, focus: [-6, 0.4, 0] }), 0.1, 0.5),
      keyframe(at(base, { [SOLID]: 1, [BLOCK]: 2, [CELL]: 1.6 }, { palette: 1, yaw: -1.5708, pitch: 0, cameraDistance: 0.3, focus: [4, 0.4, 0] }), 26, 0, true),
    ],
  },
  {
    title: 'One maze wins',
    body: `
      Slide the film off the middle, and one maze widens while the other
      shrinks. The thin one becomes a net of struts joined three by
      three.

      Go far enough and the struts pinch off. Real materials do this:
      some soaps in water, and the plastics called block copolymers,
      settle into gyroids. In the wing scales of some green butterflies
      there is a gyroid of chitin whose cells are the size of a wave of
      light, and that is where the green comes from.`,
    tryIt: 'Film → Uneven',
    build: base => [
      keyframe(at(base, { [SOLID]: 1 }, { palette: 1, yaw: 0.8, pitch: -0.4, cameraDistance: 5.6 }), 4, 1),
      keyframe(at(base, { [SOLID]: 1, [LEVEL]: 1.05 }, { palette: 1, yaw: 1.4, pitch: -0.4, cameraDistance: 5.6 }), 9, 1.5),
      keyframe(at(base, { [SOLID]: 1, [LEVEL]: 0.6 }, { palette: 1, yaw: 1.8, pitch: -0.4, cameraDistance: 5.4 }), 7),
    ],
  },
  {
    title: 'Schwarz, a century earlier',
    body: `
      The P surface, whose tunnels meet six by six like the pipes of a
      climbing frame, and the D surface, whose tunnels meet four by four
      like the bonds in a diamond, were found by Hermann Schwarz in the
      1860s.

      They are closely related to the gyroid. A small piece of any one
      of them can be bent into a piece of either of the others without
      stretching it at all, staying a soap film the whole way. The
      gyroid lies part of the way from one to the other, and nobody
      noticed for a hundred years.`,
    tryIt: 'Film → Surface',
    build: base => [
      keyframe(at(base, { [SURFACE]: 1 }, { yaw: 0.6, pitch: -0.4, cameraDistance: 5.8 }), 4, 3),
      keyframe(at(base, { [SURFACE]: 2, [CELL]: 2.1 }, { yaw: 1.4, pitch: -0.4, cameraDistance: 5.8 }), 6),
    ],
  },
  {
    title: 'Bending without stretching',
    body: `
      The same bending can be seen whole in a simpler pair. A spiral
      ramp, the helicoid, is one soap film. The waisted tube between two
      rings, the catenoid, is another.

      Watch the ramp bend into the tube. The squares drawn on it keep
      their size and their corners the whole way, so nothing is
      stretched, and at every moment it is a soap film. Its upright axis
      becomes the waist of the tube.`,
    tryIt: 'Film → Bend',
    build: base => [
      keyframe(at(base, { [SURFACE]: 3, [MORPH]: 0 }, { yaw: 0.5, pitch: -0.35, cameraDistance: 6.4 }), 3, 2),
      keyframe(at(base, { [SURFACE]: 3, [MORPH]: 1 }, { yaw: 1.6, pitch: -0.35, cameraDistance: 6.4 }), 12, 2.5),
      keyframe(at(base, { [SURFACE]: 3, [MORPH]: 0.45 }, { yaw: 2.2, pitch: -0.35, cameraDistance: 6.4 }), 8),
    ],
  },
  {
    title: 'Your turn',
    body: `
      Choose a surface, cut it to a ball or a cube or leave it endless,
      and make it more solid or more like clear film. Change the film's
      thickness and watch its colours run.

      The film explorer takes any point, says which maze it is in, and
      walks to the nearest part of the film. Every group of controls has
      an ⓘ note.`,
    explore: 'Move a point about and see which maze it is in.',
    build: base => [keyframe(base, 4)],
  },
];

// MARK: Explorer

const explorer = {
  title: 'Film explorer',
  subtitle: 'Which maze a point is in',
  buttonTitle: 'Film explorer',
  blurb: 'The explorer takes one point, works out which side of the film it is on, walks step by step to the nearest part of the film, and measures how the film bends there.',
  pointTitle: 'Point',
  coordinates: [{ label: 'x', range: [-3, 3] }, { label: 'y', range: [-3, 3] }, { label: 'z', range: [-3, 3] }],
  moveHint: 'Arrow keys move the point across the view.',
  initialProbe: () => [0.2, 0.5, 1.2, 0],
  report: (probe, state) => explorerReport(probe, state),
};

export const world = {
  id: 'gyroid',
  title: 'Soap films and the gyroid',
  formula: 'sin x cos y + sin y cos z + sin z cos x = 0',
  summary: 'A soap film pulls itself as small as it can. Some of the shapes it could take go on for ever: the gyroid is one endless surface that splits all of space into two mazes which never meet. Fly down its tunnels, and bend one film into another.',
  fragment: FRAGMENT,
  defaults,
  cameraDistanceRange: [0.15, 14],
  paletteNames: ['Soap film', 'Two mazes', 'Chalk'],
  controlGroups: [
    group('Film', `
      Dip a bent wire in soapy water and the film that fills it is the
      smallest surface with that edge, at least among those near it. At
      every point it bends as much one way as the other, like a saddle,
      so that the pulls cancel. Surfaces like this are called minimal.

      Hermann Schwarz found in the 1860s minimal surfaces that repeat
      for ever in three directions. The P and D surfaces are his. Alan
      Schoen found the gyroid in 1970 while looking for strong, light
      structures for NASA. It contains no straight line and no mirror
      symmetry.

      The last choice is a different pair: the catenoid, the film
      between two rings, and the helicoid, a spiral ramp.`, [
      picker('Surface', SURFACE, ['Gyroid', 'Schwarz P', 'Schwarz D', 'Catenoid and helicoid']),
      slider('Uneven', LEVEL, [-1.35, 1.35], value => value.toFixed(2),
        isMaze),
      slider('Cell', CELL, [0.7, 3], value => value.toFixed(2),
        isMaze),
      slider('Solid', SOLID, [0, 1], value => value.toFixed(2),
        isMaze),
      slider('Bend', MORPH, [0, 1], value => (value < 0.02 ? 'helicoid' : (value > 0.98 ? 'catenoid' : value.toFixed(2))),
        state => !isMaze(state)),
    ]),
    group('Block', `
      The film has no edge of its own, so a piece is cut out of it to
      look at: a ball, a cube, or no cut at all, with the film going on
      until it is lost in the haze.

      Uneven moves the film off the middle, so that one maze gets wider
      and the other narrower, until one of them breaks up into separate
      drops. Away from zero it is no longer quite a soap film: it is
      more like a film with a difference of pressure across it.

      Film thickness sets the colours. A soap film is a few hundred
      millionths of a millimetre thick, about the length of a wave of
      light, and which colours it reflects depends on exactly how thick.`, [
      picker('Cut to', BLOCK, ['Ball', 'Cube', 'Endless']),
      slider('Size', SIZE, [0.8, 3.2], value => value.toFixed(1)),
      slider('Film thickness', FILM, [80, 900], value => Math.round(value) + ' nm'),
      toggle('Lines on the bent film', GRID),
    ]),
  ],
  viewNote: `
    Drag to turn, zoom to go in through the film, and double-click a
    spot to fly to it. Two mazes paints the two sides of the film in
    different colours: gold faces one maze, blue the other. On the bent film, drag the white bead sideways to bend it.`,
  tour,
  explorer,
  discreteValues: new Set([SURFACE, BLOCK, GRID]),
  distance,
  mesh, grips,
  shaderValues(state) {
    const v = state.values;
    return [0, 0, v[GRID], 0, surfaceIndex(state), v[LEVEL], v[CELL], v[SOLID], Math.round(v[BLOCK]), v[SIZE], v[FILM]];
  },
  cameraBacksAwayWhenMoving: false,
  tourKeepsPalette: false,
};
