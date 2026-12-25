// The Hopf fibration: the sphere in four dimensions filled with linked
// circles, one for each point of an ordinary sphere, and brought into our
// space by stereographic projection.
// This is Worlds/Spherical/HopfWorld.swift for the web: the same numbers
// and the same words.
import { newState, copyState, keyframe, group, Format, picker, slider } from './engine.js';
import { FRAGMENT } from './shaders/hopf.js';

// Indices into the state's values.
const PATTERN = 0;
const COUNT = 1;
const RINGS = 2;
const LATITUDE = 3;
const TURN = 4;
const ROLL = 5;
const THICKNESS = 6;
const REACH = 7;

const defaults = newState();
defaults.values[COUNT] = 14;
defaults.values[RINGS] = 3;
defaults.values[THICKNESS] = 0.05;
defaults.values[REACH] = 4.2;
defaults.yaw = 0.6;
defaults.pitch = -0.42;
defaults.cameraDistance = 8.2;

/** A copy of a state with some of its values and its camera changed. */
function at(base, values, camera = {}) {
  const state = Object.assign(copyState(base), camera);
  for (const [index, value] of Object.entries(values ?? {})) { state.values[index] = value; }
  return state;
}

/** A point of the ordinary sphere from its latitude and longitude in degrees. */
function basePoint(latitude, longitude) {
  const a = latitude * Math.PI / 180;
  const b = longitude * Math.PI / 180;
  return [Math.cos(a) * Math.cos(b), Math.sin(a), Math.cos(a) * Math.sin(b)];
}

/**
 * The point at angle t round the circle over a point of the ordinary sphere:
 * two complex numbers whose squared sizes add to one, and where that lands
 * in our space, seen with no turn in four dimensions.
 */
function onCircle(latitude, longitude, t) {
  const half = (90 - latitude) * Math.PI / 360;
  const b = longitude * Math.PI / 180;
  const s = [Math.cos(half) * Math.cos(t), Math.cos(half) * Math.sin(t), Math.sin(half) * Math.cos(t + b), Math.sin(half) * Math.sin(t + b)];
  // The pole has no finite image. Rationalize 1 − w near it to avoid
  // catastrophic cancellation on neighbouring circles.
  const xyz = [s[0], s[2], s[1]];
  const r2 = xyz.reduce((sum, x) => sum + x * x, 0);
  if (s[3] > 0 && r2 < 1e-29) { return { s, p: null }; }
  const k = s[3] > 0 ? (1 + s[3]) / r2 : 1 / (1 - s[3]);
  return { s, p: xyz.map(x => x * k) };
}

const f3 = x => x.toFixed(3);

function explorerReport(latitude, longitude) {
  const q = basePoint(latitude, longitude);
  const rows = [];
  for (let i = 0; i < 8; i += 1) {
    const t = i * Math.PI / 4;
    const { s, p } = onCircle(latitude, longitude, t);
    const back = [2 * (s[0] * s[2] + s[1] * s[3]), s[0] ** 2 + s[1] ** 2 - s[2] ** 2 - s[3] ** 2, 2 * (s[0] * s[3] - s[1] * s[2])];
    rows.push({
      id: i,
      cells: [`${45 * i}°`, `(${s.map(x => x.toFixed(2)).join(', ')})`, p ? Format.vector(p, 2) : '∞'],
      workedTitle: `At ${45 * i}° round the circle, worked`,
      worked: [
        ['z₁', `${f3(s[0])} ${s[1] < 0 ? '−' : '+'} ${f3(Math.abs(s[1]))}i`],
        ['z₂', `${f3(s[2])} ${s[3] < 0 ? '−' : '+'} ${f3(Math.abs(s[3]))}i`],
        ['|z₁|² + |z₂|²', f3(s.reduce((sum, x) => sum + x * x, 0))],
        ['|z₁|² − |z₂|², the height', f3(back[1])],
        ['2 z̄₁ z₂, the place across', `${f3(back[0])} ${back[2] < 0 ? '−' : '+'} ${f3(Math.abs(back[2]))}i`],
        ['in our space, ÷ (1 − last)', p ? Format.vector(p, 3) : '∞ (projection pole)'],
      ],
      note: 'The height and the place across are the same all the way round: every point of the circle is sent to the one point you chose.',
    });
  }
  // With no turn, the projection makes a circle of radius 1 ⁄ cos h of it.
  const half = (90 - latitude) * Math.PI / 360;
  const ring = 1 / Math.cos(half);
  const line = latitude === -90;
  return {
    headline: line ? 'This circle passes through infinity, and looks like a straight line'
      : `A circle of radius ${ring.toFixed(3)}`,
    details: [
      `You chose latitude ${latitude.toFixed(0)}°, longitude ${longitude.toFixed(0)}°: the point ${Format.vector(q, 3)} of the ordinary sphere. Its circle is drawn in white.`,
      'The circle over the opposite point is drawn in orange. The two are linked, and so are every two circles in the picture: none can be pulled away from another.',
    ],
    tableTitle: 'Round the circle', columns: ['angle', 'in four dimensions', 'in our space'], rows, markers: [],
  };
}

// MARK: Guided tour

const tour = [
  {
    title: 'One circle for each dot',
    body: `
      The small sphere in the corner has two dots on it, and the picture
      has two circles. Each dot stands for the circle of its colour.

      The two circles are linked, like two links of a chain. That is not
      because of these particular dots. Take any two different points of
      the small sphere, and their circles are linked exactly once.`,
    tryIt: 'Points → Pattern, All over',
    explore: 'The explorer finds the circle over any point you choose.',
    build: base => [
      keyframe(at(base, { [PATTERN]: 3, [COUNT]: 2, [THICKNESS]: 0.09 }, { yaw: 0, pitch: -0.4, cameraDistance: 9 }), 4, 2),
      keyframe(at(base, { [PATTERN]: 3, [COUNT]: 2, [THICKNESS]: 0.09 }, { yaw: 1.5, pitch: -0.25, cameraDistance: 8 }), 12),
    ],
  },
  {
    title: 'A ring of dots makes a torus',
    body: `
      Now the dots go all the way round a circle of latitude. Their
      circles lie side by side, never touching, and together cover a
      torus.

      They are not the circles you would first draw on a torus, going
      round the hole or round the tube. Each one goes once round both
      ways at the same time. These slanting circles on a torus are named
      for Yvon Villarceau, who described them in 1848.`,
    tryIt: 'Points → Latitude',
    build: base => [
      keyframe(at(base, { [PATTERN]: 1, [COUNT]: 24, [THICKNESS]: 0.04 }, { yaw: 0.8, pitch: -0.6, cameraDistance: 6.5 }), 4, 2),
      keyframe(at(base, { [PATTERN]: 1, [COUNT]: 24, [LATITUDE]: 0.9, [THICKNESS]: 0.04 }, { yaw: 1.2, pitch: -0.6, cameraDistance: 6.5 }), 6, 1),
      keyframe(at(base, { [PATTERN]: 1, [COUNT]: 24, [LATITUDE]: -0.7, [THICKNESS]: 0.04 }, { yaw: 1.8, pitch: -0.6, cameraDistance: 8.5 }), 8),
    ],
  },
  {
    title: 'Torus inside torus',
    body: `
      Each circle of latitude gives a torus of its own, and the tori sit
      one inside another. As the latitude goes toward one pole the torus
      shrinks onto a single circle. Toward the other it swells until it
      is wrapped round a straight line.

      Between them they use up every point of space, once each. So all
      of space is made of circles, with no gaps and no crossings.`,
    tryIt: 'Points → Rings',
    build: base => [
      keyframe(at(base, { [RINGS]: 3, [COUNT]: 16 }, { yaw: 0.6, pitch: -0.5, cameraDistance: 8.5 }), 5, 2),
      keyframe(at(base, { [RINGS]: 5, [COUNT]: 18, [THICKNESS]: 0.035, [REACH]: 5.5 }, { yaw: 2.2, pitch: -0.35, cameraDistance: 10 }), 12),
    ],
  },
  {
    title: 'In among them',
    body: `
      Come inside. Each strand near you is part of a circle that closes
      up somewhere, and each goes through all the others.

      One more circle runs up the middle of the picture, and would be
      drawn as a straight line. It passes through the point we are
      projecting from, and closes up at infinity.`,
    tryIt: 'Zoom in, and drag',
    build: base => [
      keyframe(at(base, { [RINGS]: 4, [COUNT]: 16, [THICKNESS]: 0.022 }, { yaw: 2.8, pitch: -0.2, cameraDistance: 3.4 }), 9, 1),
      keyframe(at(base, { [RINGS]: 4, [COUNT]: 16, [THICKNESS]: 0.022 }, { yaw: 4.4, pitch: -0.75, cameraDistance: 2.3 }), 12),
    ],
  },
  {
    title: 'Turning in four dimensions',
    body: `
      On the sphere in four dimensions all these circles are the same
      size, and any one can be carried to any other by a turn. Here is
      such a turn.

      Tori swell, open out through infinity, and close up again on the
      other side, with outside and inside changed over. No circle breaks
      and no two cross, because nothing is happening except a rotation.`,
    tryIt: 'Four dimensions → Turn',
    build: base => [
      keyframe(at(base, { [RINGS]: 3, [COUNT]: 14 }, { yaw: 0.6, pitch: -0.45, cameraDistance: 9 }), 4, 1),
      keyframe(at(base, { [RINGS]: 3, [COUNT]: 14, [TURN]: 3.14159 }, { yaw: 1.2, pitch: -0.45, cameraDistance: 9 }), 16),
    ],
  },
  {
    title: 'Why it mattered',
    body: `
      Before Hopf, it seemed that a sphere of three dimensions wrapped
      onto one of two could always be slid down to a single point,
      because there is a dimension to spare. The linking shows that it
      cannot. If the map could be undone, the circles could be unlinked
      on the way, and linked circles stay linked.

      That was the first sign of how much is hidden in the ways spheres
      wrap round spheres. The same picture describes the state of an
      electron's spin: the small sphere is what can be measured, and the
      place round the circle is the phase, which cannot.`,
    build: base => [keyframe(at(base, { [PATTERN]: 2, [COUNT]: 24, [THICKNESS]: 0.045 }, { yaw: 2.4, pitch: -0.6, cameraDistance: 8 }), 10)],
  },
  {
    title: 'Your turn',
    body: `
      Choose the dots, and see what their circles make. A wavy loop of
      dots gives a torus with a wavy cross-section. Spread them all
      over, and every circle is linked with every other at once.

      The circle explorer takes one point of the small sphere and works
      its circle out, in four dimensions and in ours. Every group of
      controls has an ⓘ note.`,
    explore: 'Choose a point and see its circle, with the numbers.',
    build: base => [keyframe(base, 4)],
  },
];

// MARK: Explorer

const explorer = {
  title: 'Circle explorer',
  subtitle: 'The circle over one point',
  buttonTitle: 'Circle explorer',
  blurb: 'The explorer takes one point of the small sphere, draws the circle it stands for in white and the circle over the opposite point in orange, and works out points round it in four dimensions and in our space.',
  pointTitle: 'Point of the ordinary sphere',
  coordinates: [{ label: 'latitude°', range: [-90, 90] }, { label: 'longitude°', range: [-180, 180] }],
  moveHint: 'Left and right arrows change the longitude, up and down the latitude.',
  initialProbe: () => [20, 40, 0, 0],
  report: probe => explorerReport(probe[0], probe[1]),
  move: (probe, right, up) => [Math.min(Math.max(probe[0] + 3 * up, -90), 90), ((probe[1] + 3 * right + 540) % 360) - 180, 0, 0],
};

export const world = {
  id: 'hopf',
  title: 'Hopf fibration',
  formula: '(z₁, z₂) → (2 z̄₁ z₂, |z₁|² − |z₂|²)',
  summary: 'Fill all of space with circles that never touch, each one linked through every other. Heinz Hopf found in 1931 that there is one circle for each point of an ordinary sphere; choose the points, and see the circles they stand for.',
  fragment: FRAGMENT,
  defaults,
  cameraDistanceRange: [0.6, 16],
  paletteNames: ['Hues', 'Tori', 'Chalk'],
  controlGroups: [
    group('Points', `
      Hopf's map takes each point of the three-dimensional sphere to a
      point of an ordinary sphere. The points taken to one place make a
      circle. So each dot on the small sphere in the corner stands for
      one whole circle in the picture, of the same colour.

      Nested tori takes several rings of latitude. One torus takes a
      single ring, whose latitude you can move: its circles lie side by
      side and make up a torus. A loop follows a wavy path, and All over
      spreads the points evenly.`, [
      picker('Pattern', PATTERN, ['Nested tori', 'One torus', 'A wavy loop', 'All over']),
      slider('Points', COUNT, [2, 24], value => String(Math.round(value))),
      slider('Rings', RINGS, [1, 5], value => String(Math.round(value)),
        state => state.values[PATTERN] < 0.5),
      slider('Latitude', LATITUDE, [-1.4, 1.4], value => (value * 180 / Math.PI).toFixed(0) + '°',
        state => state.values[PATTERN] > 0.5 && state.values[PATTERN] < 2.5),
    ]),
    group('Four dimensions', `
      The circles live on the sphere in four-dimensional space, where
      they are all the same size. To see them they are projected into
      our space, as a globe is projected to a flat map, from one point.
      Circles near that point look huge, and the one through it looks
      like a straight line.

      Turn and Roll turn the sphere in four dimensions before it is
      projected, so that each circle gets its chance to be the large
      one. Nothing is stretched except by the projection.`, [
      slider('Turn', TURN, [-3.14159, 3.14159], value => (value * 180 / Math.PI).toFixed(0) + '°'),
      slider('Roll', ROLL, [-3.14159, 3.14159], value => (value * 180 / Math.PI).toFixed(0) + '°'),
      slider('Thickness', THICKNESS, [0.012, 0.14], value => value.toFixed(3)),
      slider('Draw out to', REACH, [2, 7], value => value.toFixed(1)),
    ]),
  ],
  viewNote: `
    Drag to turn the circles and zoom to go in among them. The small
    sphere in the corner turns with the picture; each of its dots is
    one circle.`,
  tour,
  explorer,
  discreteValues: new Set([PATTERN, COUNT, RINGS]),
  shaderValues(state, probe) {
    const v = state.values;
    const values = [Math.round(v[PATTERN]), Math.round(v[COUNT]), Math.round(v[RINGS]), v[LATITUDE], v[TURN], v[ROLL], v[THICKNESS], v[REACH]];
    if (probe) {
      const q = basePoint(probe[0], probe[1]);
      values.push(...q, 1, ...q.map(x => -x), 1);
    }
    return values;
  },
  cameraBacksAwayWhenMoving: false,
  tourKeepsPalette: false,
};
