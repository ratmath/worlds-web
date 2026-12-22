// Impossible objects built as real ones: the Penrose triangle, the endless
// staircase and the crazy crate, each with a break that is hidden from
// exactly one place.
// This is Worlds/Escher/ImpossibleWorld.swift for the web: the same numbers
// and the same words.
import { newState, copyState, keyframe, group, Format, picker, readout, slider, toggle } from './engine.js';
import { FRAGMENT } from './shaders/impossible.js';

// Indices into the state's values.
const OBJECT = 0;
const CUTS = 1;
const WALKER = 2;
const WALKED = 3;
const PACE = 4;

const defaults = newState();
defaults.values[WALKER] = 1;
defaults.values[PACE] = 1;
defaults.yaw = 0.6;
defaults.pitch = -0.55;
defaults.cameraDistance = 8;

/** A copy of a state with some of its values and its camera changed. */
function at(base, values, camera = {}) {
  const state = Object.assign(copyState(base), camera);
  for (const [index, value] of Object.entries(values ?? {})) { state.values[index] = value; }
  return state;
}

/** The way to the spot from the middle of the object. */
const SPOT_YAW = 0.6;
const SPOT_PITCH = -0.55;
const TOWARD = [Math.sin(SPOT_YAW) * Math.cos(SPOT_PITCH), -Math.sin(SPOT_PITCH), Math.cos(SPOT_YAW) * Math.cos(SPOT_PITCH)];
const RIGHT = [Math.cos(SPOT_YAW), 0, -Math.sin(SPOT_YAW)];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const UP = cross(TOWARD, RIGHT);
const sum = (...terms) => [0, 1, 2].map(i => terms.reduce((total, [k, v]) => total + k * v[i], 0));

const OBJECTS = ['Triangle', 'Staircase', 'Crate'];
const objectIndex = state => Math.min(Math.max(Math.round(state.values[OBJECT]), 0), 2);

/** Blocks along each stretch of the stairs: away, right, near, left, away. */
const FLIGHT = [1, 5, 5, 2, 1];
const STEPS = FLIGHT.reduce((a, b) => a + b, 0);

/** Each object's own axes, the size of a block, its middle, and the two
    ends of its break, in its own coordinates. */
const LAYOUTS = (() => {
  // The triangle: axes placed evenly round the line of sight, so that one
  // side of the triangle is level.
  const reach = 4;
  const triangle = {
    axes: [0, 1, 2].map(i => {
      const a = i * 2 * Math.PI / 3;
      return sum([Math.sqrt(1 / 3), TOWARD], [Math.sqrt(2 / 3) * Math.cos(a), RIGHT], [Math.sqrt(2 / 3) * Math.sin(a), UP]);
    }),
    size: 0.74, middle: [5 * reach / 6, reach / 2, reach / 6], extra: [reach, 0, 0],
    ends: [[0, 0, 0], [reach, reach, reach]],
  };
  const upright = angle => [[Math.cos(angle), 0, -Math.sin(angle)], [0, 1, 0], [Math.sin(angle), 0, Math.cos(angle)]];
  // The stairs: standing up, and seen corner on. They end three blocks
  // nearer both ways than they began, and must have climbed enough to match.
  const climb = 3 * Math.SQRT2 * Math.tan(-SPOT_PITCH);
  const rise = climb / STEPS;
  const stairs = {
    axes: upright(SPOT_YAW - Math.PI / 4), size: 0.74, middle: [1.9, 0.5 * climb - 0.35, 1.1], extra: [STEPS, rise, 1.25],
    ends: [[0, 0, 0], [3, climb, 3]],
  };
  const crate = { axes: upright(SPOT_YAW - 0.42), size: 0.78, middle: [0, 0, 0], extra: [0, 0, 0], ends: null };
  // Where the far post and the cut rail meet, as seen from the spot.
  const d = crate.axes.map(axis => dot(axis, TOWARD));
  const far = 4 / d[2];
  crate.ends = [[-2, 2 - far * d[1], -2], [-2 + far * d[0], 2, 2]];
  return [triangle, stairs, crate];
})();

/** From an object's own coordinates to the picture, made for an eye at D. */
function placeOf(x, layout, eye) {
  const q = sum(...layout.axes.map((axis, i) => [layout.size * (x[i] - layout.middle[i]), axis]));
  const w = 1 + dot(q, TOWARD) / eye;
  return q.map(c => c / w);
}

/** How far the camera's direction is from the spot's, in degrees. */
function offSpot(state) {
  const look = [Math.sin(state.yaw) * Math.cos(state.pitch), -Math.sin(state.pitch), Math.cos(state.yaw) * Math.cos(state.pitch)];
  return Math.acos(Math.min(Math.max(dot(look, TOWARD), -1), 1)) * 180 / Math.PI;
}

/** The object is made to suit the distance it is looked at from. */
const eyeDistance = state => Math.min(Math.max(state.cameraDistance, 6.5), 18);

const TURNS = [0, 0.5, 1, 2, 5, 10, 20, 45, 90];

function explorerReport(turn, tip, state) {
  const layout = LAYOUTS[objectIndex(state)];
  const eye = eyeDistance(state);
  const [a, b] = layout.ends.map(x => placeOf(x, layout, eye));
  const between = b.map((x, i) => x - a[i]);
  const real = Math.hypot(...between);
  const from = (t, p) => {
    const y = SPOT_YAW + t * Math.PI / 180, q = SPOT_PITCH + p * Math.PI / 180;
    return [eye * Math.sin(y) * Math.cos(q), -eye * Math.sin(q), eye * Math.cos(y) * Math.cos(q)];
  };
  const seen = e => {
    const u = a.map((x, i) => x - e[i]), v = b.map((x, i) => x - e[i]);
    const c = cross(u, v);
    return Math.atan2(Math.hypot(...c), dot(u, v)) * 180 / Math.PI;
  };
  const rows = TURNS.map((t, index) => {
    const e = from(t, 0);
    const u = a.map((x, i) => x - e[i]), v = b.map((x, i) => x - e[i]);
    return {
      id: index,
      cells: [`${t}°`, `${seen(e).toFixed(2)}°`],
      workedTitle: `Turned ${t}° round, worked`,
      worked: [
        ['your eye', Format.vector(e, 3)],
        ['one end', Format.vector(a, 3)],
        ['the other end', Format.vector(b, 3)],
        ['how far off they are', `${Math.hypot(...u).toFixed(3)} and ${Math.hypot(...v).toFixed(3)}`],
        ['angle between them', `${seen(e).toFixed(3)}°`],
      ],
      note: t === 0
        ? 'From the spot the two ends are exactly in line, one behind the other, and the eye takes them for one place.'
        : 'Off the spot they come apart.',
    };
  });
  const now = seen(from(turn, tip));
  return {
    headline: now < 0.02 ? 'From here the ends meet' : `From here the ends are ${now.toFixed(2)}° apart`,
    details: [
      `The two ends marked in the picture are really ${real.toFixed(2)} apart, about ${(real / layout.size).toFixed(1)} blocks. They look like one place only along the line that joins them.`,
      'Half a degree is the width of the full Moon. The eye notices a gap of about a sixtieth of a degree.',
    ],
    tableTitle: 'Walking round it', columns: ['turned', 'gap you see'], rows,
    markers: [
      { position: a, size: 1.2, color: [0.2, 0.75, 1.0], connectsToNext: true },
      { position: b, size: 1.2, color: [1.0, 0.75, 0.1] },
    ],
  };
}

// MARK: Guided tour

const tour = [
  {
    title: 'Three right angles',
    body: `
      Look at any one corner of this triangle. Two square beams meet
      there at a right angle, and nothing is wrong. All three corners
      are like that. But the angles of a triangle add up to 180°, and
      here are three of 90°.

      Each part makes sense, and the whole does not. Roger Penrose
      called it impossibility in its purest form.`,
    explore: 'The explorer measures the gap that you do not see.',
    build: base => [
      keyframe(at(base, {}, { yaw: 0.6, pitch: -0.55, cameraDistance: 11 }), 4),
      keyframe(at(base, {}, { yaw: 0.6, pitch: -0.55, cameraDistance: 8.6 }), 7),
    ],
  },
  {
    title: 'Take one step aside',
    body: `
      Here is the same object. Nothing about it is going to change; only
      we move.

      It was never a triangle. It is three beams in a row, each at a
      right angle to the one before, and its two ends are nowhere near
      each other. From the spot, one end stood exactly in front of the
      other.`,
    tryIt: 'Drag, then View → Reset view',
    build: base => [
      keyframe(at(base, {}, { yaw: 0.6, pitch: -0.55, cameraDistance: 9 }), 3, 1.5),
      keyframe(at(base, {}, { yaw: 2.5, pitch: -0.35, cameraDistance: 10 }), 16, 2),
      keyframe(at(base, {}, { yaw: 0.6, pitch: -0.55, cameraDistance: 9 }), 9),
    ],
  },
  {
    title: 'The cut',
    body: `
      There is one more trick, painted red. The near end would hide a
      little of the beam behind it, and spoil the corner. So a notch is
      cut out of it, straight along the line of sight. From the spot the
      notch cannot be seen, only what is behind it.

      A triangle made this way, 13 metres high, stands in Perth in
      Australia. Visitors have to find the place in the road from which
      it closes.`,
    tryIt: 'Object → Paint the cuts red',
    build: base => [
      keyframe(at(base, { [CUTS]: 1 }, { yaw: 0.6, pitch: -0.55, cameraDistance: 8 }), 3, 1),
      keyframe(at(base, { [CUTS]: 1 }, { yaw: 1.05, pitch: -0.75, cameraDistance: 7 }), 9, 1.5),
      keyframe(at(base, { [CUTS]: 1 }, { yaw: -0.1, pitch: -0.3, cameraDistance: 8 }), 8),
    ],
  },
  {
    title: 'Always climbing',
    body: `
      This staircase goes up at every step, all the way round, and comes
      back to the step it started from. The ball has been climbing since
      you arrived.

      Lionel Penrose drew it in the 1950s and he and his son Roger sent
      it to Escher, who built a monastery round it in Ascending and
      Descending, with monks trudging up and down it for ever.`,
    tryIt: 'Object → Staircase',
    build: base => [
      keyframe(at(base, { [OBJECT]: 1, [WALKED]: 7 }, { yaw: 0.6, pitch: -0.55, cameraDistance: 9.5 }), 5),
      keyframe(at(base, { [OBJECT]: 1, [WALKED]: 42 }, { yaw: 0.6, pitch: -0.55, cameraDistance: 7.6 }), 20),
    ],
  },
  {
    title: 'What the ball does',
    body: `
      From the side, the top step hangs far in front of the bottom one
      and well above it. The ball climbs from bottom to top like any
      other ball, and is then put back.

      Each step is only a little higher than the last, and there are
      more steps on the sides that come toward you than on the sides
      that go away. From the spot those two facts cancel exactly.`,
    tryIt: 'Drag round to the side',
    build: base => [
      keyframe(at(base, { [OBJECT]: 1, [WALKED]: 13 }, { yaw: 2.1, pitch: -0.2, cameraDistance: 9.5 }), 8),
      keyframe(at(base, { [OBJECT]: 1, [WALKED]: 26 }, { yaw: 2.3, pitch: -0.2, cameraDistance: 9.5 }), 8),
      keyframe(at(base, { [OBJECT]: 1, [WALKED]: 41 }, { yaw: 0.6, pitch: -0.55, cameraDistance: 8 }), 9),
    ],
  },
  {
    title: 'In front and behind',
    body: `
      In this crate one of the far posts passes in front of the near top
      rail. A figure on a bench in Escher's Belvedere is puzzling over a
      cube of this sort, and the building behind him is made the same
      way.

      Go round it. The rail has a gap, and the post is simply seen
      through it.`,
    tryIt: 'Object → Crate',
    build: base => [
      keyframe(at(base, { [OBJECT]: 2 }, { yaw: 0.6, pitch: -0.55, cameraDistance: 9 }), 4, 4),
      keyframe(at(base, { [OBJECT]: 2, [CUTS]: 1 }, { yaw: 1.5, pitch: -0.45, cameraDistance: 9 }), 12, 2),
      keyframe(at(base, { [OBJECT]: 2 }, { yaw: 0.6, pitch: -0.55, cameraDistance: 9 }), 8),
    ],
  },
  {
    title: 'Your turn',
    body: `
      Choose an object, walk right round it, and then try to find the
      spot again by eye. The panel tells you how many degrees off you
      are.

      The gap explorer marks the two ends of the break and works out how
      far apart they look from anywhere. Every group of controls has an
      ⓘ note.`,
    explore: 'See how fast the gap opens as you leave the spot.',
    build: base => [keyframe(at(base, {}, { yaw: 1.1, pitch: -0.4, cameraDistance: 9 }), 4)],
  },
];

// MARK: Explorer

const explorer = {
  title: 'Gap explorer',
  subtitle: 'How far apart the two ends look',
  buttonTitle: 'Gap explorer',
  blurb: 'The explorer marks the two ends of the break, gives their real places, and works out the angle between them as seen from the spot and from places round about it.',
  pointTitle: 'Your eye, away from the spot',
  coordinates: [{ label: 'round°', range: [-90, 90] }, { label: 'up°', range: [-50, 50] }],
  moveHint: 'Arrow keys move the eye for the reckoning; drag the picture to see it.',
  initialProbe: () => [3, 0, 0, 0],
  report: (probe, state) => explorerReport(probe[0], probe[1], state),
  move: (probe, right, up) => [Math.min(Math.max(probe[0] + 0.5 * right, -90), 90), Math.min(Math.max(probe[1] + 0.5 * up, -50), 50), 0, 0],
};

export const world = {
  id: 'impossible',
  title: 'Impossible objects',
  formula: 'p = q ⁄ (1 + q·d ⁄ D)',
  summary: 'A triangle with three right angles, a staircase that climbs for ever and arrives where it began, a crate whose far post stands in front. Each is a real, solid thing here. Walk round it, and find the one spot from which it looks impossible.',
  fragment: FRAGMENT,
  defaults,
  cameraDistanceRange: [6.5, 18],
  paletteNames: ['Poster', 'Blueprint', 'Wood'],
  controlGroups: [
    group('Object', `
      The triangle was drawn by Oscar Reutersvärd in 1934 and again,
      without knowing of him, by Roger Penrose in the 1950s. The endless
      staircase is by Lionel Penrose, his father, and M. C. Escher made
      both famous in his prints. The crate comes from the cube held by a
      figure in Escher's Belvedere.

      Each of them is solid here, and none is bent. Each has a break:
      two ends that are far apart, one behind the other. From one spot
      they line up, and the eye joins them, because it would be such an
      unlikely accident for them to line up by chance.`, [
      picker('Object', OBJECT, ['Triangle', 'Staircase', 'Crate']),
      toggle('Paint the cuts red', CUTS),
      readout('You are', state => (offSpot(state) < 0.05 ? 'at the spot' : `${offSpot(state).toFixed(1)}° from the spot`)),
    ]),
    group('Walker', `
      A ball goes up the staircase, one step after another, for ever.
      From the spot it goes round and round, always climbing. From
      anywhere else you see what really happens at the top: it is
      carried back to the bottom, a long way behind.`, [
      toggle('Send a ball up the stairs', WALKER),
      slider('Pace', PACE, [0.2, 3], value => value.toFixed(1) + '×',
        state => objectIndex(state) === 1),
    ]),
  ],
  viewNote: `
    Drag to walk round the object. Reset view puts you back at the
    spot. The object is remade to suit how far away you stand, so that
    zooming does not give it away.`,
  tour,
  explorer,
  discreteValues: new Set([OBJECT, CUTS, WALKER]),
  shaderValues(state) {
    const layout = LAYOUTS[objectIndex(state)];
    const values = new Array(32).fill(0);
    values[0] = objectIndex(state);
    values[1] = eyeDistance(state);
    values[2] = state.values[CUTS];
    values[3] = state.values[WALKER] > 0.5 ? state.values[WALKED] % STEPS : -1;
    values.splice(4, 4, ...TOWARD, layout.size);
    layout.axes.forEach((axis, i) => values.splice(8 + 4 * i, 4, ...axis, layout.middle[i]));
    values.splice(20, 4, ...layout.extra, offSpot(state) < 0.7 ? 1 : 0);
    values.splice(24, FLIGHT.length, ...FLIGHT);
    return values;
  },
  advance(state, dt) {
    if (objectIndex(state) !== 1 || !(state.values[WALKER] > 0.5)) { return false; }
    state.values[WALKED] = (state.values[WALKED] + dt * 1.6 * state.values[PACE]) % STEPS;
    return true;
  },
  advanceInTours: true,
  cameraBacksAwayWhenMoving: false,
  tourKeepsPalette: true,
};
