// Orbiting a black hole: every ray of light is followed back from the eye
// along its true, bent path, past a glowing disc of gas and on to the stars.
// Lengths are in units of the radius of the hole.
// This is Worlds/Relativity/BlackHoleWorld.swift for the web: the same numbers
// and the same words.
import { newState, copyState, keyframe, group, picker, readout, slider, toggle } from './engine.js';
import { FRAGMENT } from './shaders/black-hole.js';

// Indices into the state's values.
const BEND = 0;
const DISC = 1;
const DOPPLER = 2;
const SKY = 3;
const INNER = 4;
const OUTER = 5;
const HEAT = 6;
const MOVING = 7;
const EXPOSURE = 8;

const defaults = newState();
defaults.values[BEND] = 1;
defaults.values[DISC] = 1;
defaults.values[DOPPLER] = 1;
defaults.values[INNER] = 3;
defaults.values[OUTER] = 11;
defaults.values[HEAT] = 5200;
defaults.values[MOVING] = 1;
defaults.values[EXPOSURE] = 1;
defaults.yaw = 0.5;
defaults.pitch = -0.14;
defaults.cameraDistance = 19;

/** A copy of a state with some of its values and its camera changed. */
function at(base, values, camera = {}) {
  const state = Object.assign(copyState(base), camera);
  for (const [index, value] of Object.entries(values ?? {})) { state.values[index] = value; }
  return state;
}

/** The aim at which light just fails to get away: 3√3 ⁄ 2 radii. */
const CRITICAL = 1.5 * Math.sqrt(3);
const FAR = 30;

/**
 * Follows light that would miss the centre by b if nothing bent it, by
 * u″ + u = (3 ⁄ 2) u² with u = 1 ⁄ r. Gives where it went, how far round it
 * turned, how near it came, and whether it fell in.
 */
function follow(b, path = false) {
  let phi = Math.asin(Math.min(b / FAR, 1));
  let u = 1 / FAR;
  let du = Math.sqrt(Math.max(1 / (b * b) - u * u + u * u * u, 0));
  const began = phi;
  const points = [];
  const h = 0.004;
  let nearest = FAR;
  const fell = b < CRITICAL;
  for (let i = 0; i < 12000; i += 1) {
    if (path && i % 12 === 0) { points.push([-Math.cos(phi) / u, Math.sin(phi) / u]); }
    nearest = Math.min(nearest, 1 / u);
    if (u >= 1 || (b === CRITICAL && u > 2 / 3 - 1e-5)) { break; }
    if (i > 10 && du < 0 && u <= 1 / FAR) { break; }
    // Tiny energy errors can send the ray across the capture threshold.
    // Take a fourth-order Runge–Kutta step for (u, du/dφ). At the
    // threshold stop on the limiting orbit before roundoff drives it away.
    const force = w => 1.5 * w * w - w;
    const a1 = force(u), v2 = du + 0.5 * h * a1;
    const a2 = force(u + 0.5 * h * du), v3 = du + 0.5 * h * a2;
    const a3 = force(u + 0.5 * h * v2), v4 = du + h * a3;
    const a4 = force(u + h * v3);
    const next = u + h * (du + 2 * v2 + 2 * v3 + v4) / 6;
    if (du < 0 && next < 1 / FAR) {
      phi += h * (u - 1 / FAR) / (u - next);
      u = 1 / FAR;
      break;
    }
    u = next;
    du += h * (a1 + 2 * a2 + 2 * a3 + a4) / 6;
    phi += h;
  }
  if (path) { points.push([-Math.cos(phi) / u, Math.sin(phi) / u]); }
  // Unbent, it would turn through π less the two small angles at the ends.
  const straight = Math.PI - began - Math.asin(Math.min(b / FAR, 1));
  return { fell, nearest, turn: phi - began, bent: phi - began - straight, points };
}

const degrees = (radians, digits = 1) => `${(radians * 180 / Math.PI).toFixed(digits)}°`;
const orbitSpeed = r => Math.sqrt(0.5 / (r - 1));
const AIMS = [1, 2, 2.5, 2.59, 2.61, 2.7, 3, 4, 6, 10, 20];

function explorerReport(b, row) {
  const rows = AIMS.map((aim, index) => {
    const f = follow(aim);
    return {
      id: index,
      cells: [aim.toFixed(2), f.fell ? 'falls in' : f.nearest.toFixed(3), f.fell ? '' : degrees(f.bent)],
      workedTitle: `Aimed ${aim.toFixed(2)} from the centre, worked`,
      worked: [
        ['energy left over at r = 3 ⁄ 2: 1 ⁄ b² − 4 ⁄ 27', (1 / (aim * aim) - 4 / 27).toFixed(5)],
        ['nearest, r', f.fell ? 'reaches the hole' : f.nearest.toFixed(4)],
        ['turned round the hole', degrees(f.turn)],
        ['bent by', f.fell ? '' : degrees(f.bent, 3)],
        ['first guess, 2 ⁄ b', degrees(2 / aim, 3)],
      ],
      note: f.fell
        ? 'The first line is above zero: this light gets over the top of the hill at r = 3 ⁄ 2 and falls in.'
        : 'The first line is below zero: this light is turned back before it reaches r = 3 ⁄ 2. The first guess is good only far from the hole.',
    };
  });
  const f = follow(b, true);
  const every = Math.max(1, Math.ceil(f.points.length / 88));
  const shown = f.points.filter((p, i) => i % every === 0 || i === f.points.length - 1);
  const markers = shown.map(([x, y], i) => ({
    position: [x, y, 0], size: 0.32, color: f.fell ? [1.0, 0.42, 0.18] : [1.0, 0.86, 0.45],
    connectsToNext: i + 1 < shown.length,
  }));
  return {
    headline: b === CRITICAL ? 'It approaches the circular orbit at 1.5 radii' : f.fell ? 'It falls in'
      : (f.bent > 2 * Math.PI ? 'It goes right round the hole, and gets away' : `It gets away, bent by ${degrees(f.bent)}`),
    details: [
      `The light sets out from far to the left, aimed to miss the centre by ${b.toFixed(3)} radii.`,
      f.fell
        ? `Anything aimed nearer than 3√3 ⁄ 2 = ${CRITICAL.toFixed(4)} radii is lost. That is why the shadow is 2.6 times as wide as the hole.`
        : `It came as near as ${f.nearest.toFixed(3)} radii. The edge of the shadow is light aimed at 3√3 ⁄ 2 = ${CRITICAL.toFixed(4)}, which circles at 1.5 for ever.`,
    ],
    tableTitle: 'Other aims', columns: ['aim b', 'nearest', 'bent by'], rows, markers,
  };
}

// MARK: Guided tour

const tour = [
  {
    title: 'A shadow on the sky',
    body: `
      Nothing here gives any light. In the middle is a black hole, and
      behind it a sky full of stars and the band of a galaxy.

      The dark disc is the hole's shadow: every direction in which
      light, followed backwards, ends in the hole. Round it the stars
      are smeared into arcs, because light from behind the hole reaches
      you by going round it on every side at once.`,
    tryIt: 'Drag to go round it, and watch the stars slide',
    explore: 'The explorer aims one ray of light past the hole and follows it.',
    build: base => [
      keyframe(at(base, { [DISC]: 0 }, { yaw: 0.5, pitch: -0.14, cameraDistance: 26 }), 4),
      keyframe(at(base, { [DISC]: 0 }, { yaw: 1.5, pitch: -0.05, cameraDistance: 15 }), 14),
    ],
  },
  {
    title: 'What the bending does',
    body: `
      Here the sky is a coloured globe instead. With the light going
      straight, it is as regular as a map. Now the bending comes on.

      The squares are pushed outward and squeezed, and just outside the
      shadow there is a second, whole copy of the sky, back to front,
      and inside that a third, and so on without end, each thinner than
      the last. Light that has gone half a turn, one and a half turns,
      two and a half turns round the hole makes each of them.`,
    tryIt: 'Light → Bending',
    build: base => [
      keyframe(at(base, { [DISC]: 0, [SKY]: 1, [BEND]: 0 }, { yaw: 0.3, pitch: -0.2, cameraDistance: 15 }), 3, 1.5),
      keyframe(at(base, { [DISC]: 0, [SKY]: 1, [BEND]: 1 }, { yaw: 0.3, pitch: -0.2, cameraDistance: 15 }), 10, 3),
      keyframe(at(base, { [DISC]: 0, [SKY]: 1, [BEND]: 1 }, { yaw: 1.7, pitch: -0.2, cameraDistance: 12 }), 9),
    ],
  },
  {
    title: 'A disc of falling gas',
    body: `
      Gas on its way in settles into a thin flat disc and glows. Drawn
      with light going straight, it looks like the rings of Saturn: the
      hole hides part of the far side.

      Let the light bend and the far side comes into view above the
      hole. Light that left the disc behind the hole, going up, is
      pulled over the top and down to you. The underside of the disc
      shows below in the same way. The disc is still perfectly flat.`,
    tryIt: 'Light → Bending',
    build: base => [
      keyframe(at(base, { [BEND]: 0, [DOPPLER]: 0 }, { yaw: 0.4, pitch: -0.16, cameraDistance: 19 }), 4, 2),
      keyframe(at(base, { [BEND]: 1, [DOPPLER]: 0 }, { yaw: 0.4, pitch: -0.16, cameraDistance: 19 }), 12, 2),
      keyframe(at(base, { [BEND]: 1, [DOPPLER]: 0 }, { yaw: 0.9, pitch: -0.05, cameraDistance: 17 }), 8),
    ],
  },
  {
    title: 'One side is brighter',
    body: `
      The gas nearest the hole goes round at half the speed of light. On
      the side where it comes toward you, its light is crowded together,
      bluer and many times brighter. On the other side it is redder and
      nearly dark.

      The first pictures of a real black hole's surroundings, taken by
      the Event Horizon Telescope in 2017 of the hole in the galaxy M87,
      show a ring brighter on one side for this reason.`,
    tryIt: 'Disc → Doppler and gravity',
    build: base => [
      keyframe(at(base, { [DOPPLER]: 0 }, { yaw: 0.9, pitch: -0.12, cameraDistance: 17 }), 3, 3),
      keyframe(at(base, {}, { yaw: 0.9, pitch: -0.12, cameraDistance: 17 }), 3, 3),
      keyframe(at(base, {}, { yaw: 2.6, pitch: -0.3, cameraDistance: 17 }), 12),
    ],
  },
  {
    title: 'The ring of light',
    body: `
      Come closer, and look at the edge of the shadow. There is a thin
      bright line round it, separate from the disc.

      At one and a half radii light can go round in a circle, though the
      least nudge sends it in or away. Light from the disc that nearly
      did this, and went round once or more before escaping, makes the
      line. It is the whole disc seen again, squeezed into a thread, and
      within it is a thinner thread still.`,
    tryIt: 'Zoom in on the edge of the shadow',
    explore: 'Try aims a little above 2.598 in the explorer.',
    build: base => [
      keyframe(at(base, {}, { yaw: 2.4, pitch: -0.35, cameraDistance: 9 }), 9, 1),
      keyframe(at(base, {}, { yaw: 3.2, pitch: -0.12, cameraDistance: 6.5 }), 12),
    ],
  },
  {
    title: 'Over the top',
    body: `
      From above there is nothing behind the hole for the light to bring
      round, and the picture calms down. The disc is a ring, and the gap
      between it and the shadow is the place where gas can no longer
      hold an orbit and drops in.

      The shadow still looks 2.6 times as wide as the hole. From here
      the two sides of the disc are equally bright, because the gas goes
      neither toward you nor away.`,
    tryIt: 'Drag down to go over the top',
    build: base => [keyframe(at(base, {}, { yaw: 3.6, pitch: -1.35, cameraDistance: 20 }), 12)],
  },
  {
    title: 'Your turn',
    body: `
      Go round, go near, and turn the bending, the disc and the Doppler
      shift on and off. Move the inner edge of the disc in to 1.6 radii
      to see the light from gas that no real disc could hold there.

      The light explorer aims a single ray past the hole, draws the path
      it takes, and works out how far it is bent. Every group of
      controls has an ⓘ note.`,
    explore: 'Find the aim at which light just gets away.',
    build: base => [keyframe(base, 4)],
  },
];

// MARK: Explorer

const explorer = {
  title: 'Light explorer',
  subtitle: 'Aim a ray past the hole and follow it',
  buttonTitle: 'Light explorer',
  blurb: 'The explorer draws a plain map of the hole, with nothing bent, and sends one ray of light past it. You choose how far from the centre it is aimed; the explorer follows it by Einstein\'s equation and says where it goes.',
  pointTitle: 'Aimed to miss the centre by',
  coordinates: [{ label: 'b, in radii', range: [0.5, 12] }],
  moveHint: 'Arrow keys change the aim, by less when it is near the edge of the shadow.',
  initialProbe: () => [3, 0, 0, 0],
  report: (probe, state, row) => explorerReport(probe[0], row),
  move: (probe, right, up) => {
    const fine = Math.min(0.1, Math.max(0.002, 0.25 * Math.abs(probe[0] - CRITICAL)));
    return [Math.min(Math.max(probe[0] + fine * (right + up), 0.5), 12), 0, 0, 0];
  },
};

export const world = {
  id: 'black-hole',
  title: 'Black hole',
  formula: 'u″ + u = (3 ⁄ 2) rₛ u²',
  summary: 'Orbit a black hole and see what it does to light. The sky slides round its edge, the far side of its glowing disc rises over the top of it, and a thin bright ring marks where light itself can go in circles.',
  fragment: FRAGMENT,
  defaults,
  cameraDistanceRange: [1.6, 60],
  paletteNames: ['Glow'],
  controlGroups: [
    group('Light', `
      Light passing a mass is bent toward it. Close to a black hole it
      is bent so much that it can go right round. Bending turns the
      effect up from nothing to all of it, so you can see the same hole
      and the same disc with light going straight, and then as it is.

      Light aimed nearer to the centre than 2.6 times the radius of the
      hole falls in, so the dark shape you see is not the hole itself
      but its shadow, 2.6 times as wide. The coloured globe puts a map
      on the sky in place of the stars, which shows where each patch of
      sky has been moved to.`, [
      slider('Bending', BEND, [0, 1], value => (value * 100).toFixed(0) + '%'),
      picker('Sky', SKY, ['Stars', 'Coloured globe']),
      readout('Your distance', state => `${state.cameraDistance.toFixed(1)} radii`),
      readout('Your clock runs at', state => `${(100 * Math.sqrt(Math.max(1 - 1 / state.cameraDistance, 0))).toFixed(1)}%`),
    ]),
    group('Disc', `
      Gas falling toward a black hole circles it first, in a flat disc,
      and rubbing makes it glow. No orbit nearer than 3 radii is stable,
      so the disc ends there and the gas drops in.

      At 3 radii the gas goes round at half the speed of light. Its
      light is bluer and far brighter on the side coming toward you, and
      redder and dimmer on the side going away; it also loses energy
      climbing out. Doppler and gravity turns all of that on and off.
      Films often leave it out, because it makes the picture lopsided.

      The heat is a setting for the picture. Round a real hole a few
      times as heavy as the Sun the gas would be millions of degrees,
      and shine in X-rays.`, [
      toggle('Show the disc', DISC),
      toggle('Doppler and gravity', DOPPLER),
      toggle('Gas moves', MOVING),
      slider('Inner edge', INNER, [1.6, 6], value => value.toFixed(1) + ' radii'),
      slider('Outer edge', OUTER, [7, 18], value => value.toFixed(1) + ' radii'),
      slider('Heat', HEAT, [2500, 9000], value => Math.round(value) + ' K'),
      slider('Exposure', EXPOSURE, [0.3, 2.5], value => value.toFixed(2) + '×'),
      readout('Gas at the inner edge', state => `${orbitSpeed(state.values[INNER]).toFixed(2)} c`),
    ]),
  ],
  viewNote: `
    Drag to go round the hole and over it, and zoom to go nearer. You
    are held still at each place, as if by a rocket, rather than
    falling. Sizes are in radii of the hole: one radius is 3 km for
    each Sun's worth of mass.`,
  tour,
  explorer,
  discreteValues: new Set([DISC, DOPPLER, SKY, MOVING]),
  shaderValues(state, probe) {
    const v = state.values;
    return [v[BEND], v[DISC], v[DOPPLER], v[SKY], v[INNER], v[OUTER], v[HEAT], v[MOVING], probe ? 1 : 0, v[EXPOSURE]];
  },
  cameraBacksAwayWhenMoving: false,
  tourKeepsPalette: false,
  animates: true,
  pitchRange: [-1.5, 1.5],
};
