// Spherical space, filled by the 120 dodecahedral rooms of the 120-cell.
// This is Worlds/Spherical/SphericalSpaceWorld.swift, without its explorer;
// the tour's words are copied from it.
import { newState, copyState, keyframe, toggle, movePad, readout, group, Camera } from './engine.js';
import { FRAGMENT } from './shaders/spherical-space.js';
import { rideRandom, pick } from './ride-support.js';

// Indices into the state's values: the frame takes the first sixteen.
const ALONG = 16;
const HEADING_YAW = 17;
const HEADING_PITCH = 18;
const FOG = 19;
const SHOW_YOU = 20;
const SHOW_BEACON = 21;
const LAYERS = 22;

const HOME = [0, 0, 0, 1];
const HOME_FRAME = { position: HOME, right: [1, 0, 0, 0], up: [0, 1, 0, 0], forward: [0, 0, 1, 0] };

const dot4 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
const comb = (pairs) => [0, 1, 2, 3].map(i => pairs.reduce((s, [k, v]) => s + k * v[i], 0));
const normal4 = v => { const l = Math.sqrt(dot4(v, v)); return v.map(c => c / l); };

function tidied(f) {
  const o = normal4(f.position);
  const r = normal4(comb([[1, f.right], [-dot4(f.right, o), o]]));
  const u = normal4(comb([[1, f.up], [-dot4(f.up, o), o], [-dot4(f.up, r), r]]));
  const w = normal4(comb([[1, f.forward], [-dot4(f.forward, o), o], [-dot4(f.forward, r), r], [-dot4(f.forward, u), u]]));
  return { position: o, right: r, up: u, forward: w };
}

const direction = (f, local) => normal4(comb([[local[0], f.right], [local[1], f.up], [-local[2], f.forward]]));

/** Walks along the great circle in direction d, carrying the frame. */
function walked(f, distance, d) {
  const o = f.position;
  const moved = comb([[Math.cos(distance), o], [Math.sin(distance), d]]);
  const carried = comb([[-Math.sin(distance), o], [Math.cos(distance), d]]);
  const carry = e => { const a = dot4(e, d); return comb([[1, e], [-a, d], [a, carried]]); };
  return tidied({ position: moved, right: carry(f.right), up: carry(f.up), forward: carry(f.forward) });
}

function store(f, state) {
  for (let i = 0; i < 4; i += 1) {
    state.values[i] = f.position[i];
    state.values[4 + i] = f.right[i];
    state.values[8 + i] = f.up[i];
    state.values[12 + i] = f.forward[i];
  }
}

function stored(state) {
  const v = start => state.values.slice(start, start + 4);
  return tidied({ position: v(0), right: v(4), up: v(8), forward: v(12) });
}

function frame(state) {
  const f = stored(state);
  if (state.values[ALONG] === 0) { return f; }
  const local = Camera.rotate([0, 0, -1], state.values[HEADING_YAW], state.values[HEADING_PITCH]);
  return walked(f, state.values[ALONG], direction(f, local));
}

const distanceFromHome = state => Math.acos(Math.min(Math.max(dot4(frame(state).position, HOME), -1), 1));
const degrees = radians => (radians * 180 / Math.PI).toFixed(1) + '°';

const defaults = newState();
store(HOME_FRAME, defaults);
defaults.values[FOG] = 1;
defaults.values[LAYERS] = 1;
defaults.yaw = 0.25;
defaults.pitch = 0.1;
defaults.cameraDistance = 1;

function walking(base, distance, yaw = 0, pitch = 0, lookYaw = 0, lookPitch = 0) {
  const state = copyState(base);
  state.values[ALONG] = distance;
  state.values[HEADING_YAW] = yaw;
  state.values[HEADING_PITCH] = pitch;
  state.yaw = lookYaw;
  state.pitch = lookPitch;
  return state;
}

// MARK: Guided tour

const tour = [
  {
    title: 'A room with twelve walls',
    body: `
      You are in the middle of a room shaped like a dodecahedron:
      twelve pentagon walls, of which only the edges are drawn, as
      beams. Through the walls are more rooms, all exactly alike.

      Three rooms meet round every beam. In flat space dodecahedra
      cannot do that: they would need 116.6° each, and three of those
      leave a gap. Here the walls meet at 120°, and the rooms fit
      perfectly.`,
    tryIt: 'Drag to look around',
    build: base => [keyframe(walking(base, 0, 0, 0, 0.8, 0.3), 3.0), keyframe(walking(base, 0, 0, 0, -0.4, -0.1), 9.0)],
  },
  {
    title: 'Ten rooms, and home again',
    body: `
      We walk straight ahead, through the middle of a wall, into the
      next room and on. Each room's middle is a tenth of the way
      round. After ten rooms the walk arrives back in the room it
      started from, from behind, without ever turning.

      This space has no edge, and yet it is finite: 120 rooms fill it
      completely, the way six squares make a cube's surface.`,
    tryIt: 'Walk with W or the up arrow',
    explore: 'The explorer lists the rooms by distance from home.',
    build: base => [keyframe(walking(base, 0), 1.5, 0.5), keyframe(walking(base, 2 * Math.PI), 30.0, 0, true)],
  },
  {
    title: 'Farther looks bigger',
    body: `
      A red beacon hangs at the point opposite home, as far away as
      anything can be. Light from it reaches us along every direction
      at once, so it fills the whole sky behind the beams.

      Rays from your eye spread apart until a quarter of the way
      round, then close in again. So past that, the farther away
      something is, the larger it looks, and the beams of the far
      rooms seem to swell as the fog lifts.`,
    tryIt: 'Seeing far → Fog off, Beacon opposite home',
    build(base) {
      const state = walking(base, 0, 0, 0, 0.2, 0.1);
      state.values[FOG] = 0;
      state.values[SHOW_BEACON] = 1;
      return [keyframe(state, 3.0)];
    },
  },
  {
    title: 'The back of your own head',
    body: `
      Now the beacon is gone and you are drawn as a gold ball. Light
      that leaves you and goes all the way round comes back to you
      from behind. Wherever the beams leave a gap, the gold you see is
      yourself, a whole great circle away.`,
    tryIt: 'Seeing far → Show yourself',
    build(base) {
      const state = walking(base, 0.3, 0, 0, 0.3, 0.2);
      state.values[FOG] = 0;
      state.values[SHOW_YOU] = 1;
      return [keyframe(state, 3.0)];
    },
  },
  {
    title: 'Rooms in layers',
    body: `
      The colours show distance from home. Next door are 12 rooms,
      one through each wall. Then come 20, 12, 30, 12, 20 and 12, and
      finally one room, opposite home: 120 in all.

      The layers grow and then shrink again, like circles of latitude
      on a globe, which grow to the equator and shrink to the far
      pole.`,
    explore: 'The explorer counts the rooms in each layer.',
    build(base) {
      const state = walking(base, 0.25, 0.7, 0.3, 0.9, 0.2);
      state.values[FOG] = 0;
      return [keyframe(state, 6.0)];
    },
  },
  {
    title: 'Less room than flat space',
    body: `
      In the hyperbolic room, space grows faster than in flat space:
      within a few rooms there are thousands. Here it grows more
      slowly, and then stops. The whole space has volume 2π², about
      19.7, and a straight walk of 2π covers everything.

      Einstein's first model of the universe, in 1917, was this
      space. Whether our own universe curves this way, the other, or
      not at all is measured from the pattern of the oldest light; so
      far it looks flat to within about half a percent.`,
    build: base => [keyframe(walking(base, 0.9, -0.4, 0.2, -0.3, 0.1), 8.0)],
  },
  {
    title: 'Your turn',
    body: `
      Walk with W A S D or the arrows and drag to look. Count the rooms
      on the way round, find the room opposite home, and turn the fog
      off to see all the way round. Every group of controls has an ⓘ
      note.

      The address of this page always holds the view on screen, so a
      copied link brings anyone to the very same spot.`,
    build: base => [keyframe(base, 3.0)],
  },
];

// MARK: World

// MARK: Ride

// The ride is a wandering walk: turn to face somewhere new, walk straight
// that way through a few rooms, and again. Now and then it walks the whole
// way round a great circle, and arrives where it set off.
const ride = {
  title: 'Ride',
  note: `
    The ride walks through the rooms by itself: it turns to face a new way,
    walks straight on for a few rooms, and turns again. Now and then it goes
    all the way round. Touching the picture pauses it.`,
  where: state => `${degrees(distanceFromHome(state))} from home`,
  settings: [
    { key: 'speed', title: 'Speed', range: [0.1, 0.8], initial: 0.28, display: value => `${(value * 180 / Math.PI).toFixed(0)}° a second` },
  ],
  start(seed) {
    const random = rideRandom(seed);
    let round = 0;
    return {
      next(current, settings) {
        const speed = Math.min(Math.max(settings.speed ?? 0.28, 0.02), 3);
        // Where the walk has got to becomes the place to walk on from.
        const standing = copyState(current);
        store(frame(current), standing);
        const yaw = current.yaw + (random() * 2 - 1) * 1.0;
        const pitch = (random() * 2 - 1) * 0.3;
        standing.values[ALONG] = 0;
        standing.values[HEADING_YAW] = yaw;
        standing.values[HEADING_PITCH] = pitch;
        const facing = copyState(standing);
        facing.yaw = yaw;
        facing.pitch = pitch;
        const allRound = round % 5 === 4;
        const distance = allRound ? 2 * Math.PI : Math.PI / 5 * pick(random, [1, 2, 2, 3, 4]);
        const arrived = copyState(facing);
        arrived.values[ALONG] = distance;
        const turn = keyframe(facing, 1.8, 0, true);
        turn.caption = allRound
          ? 'Straight on, all the way round: after ten rooms the walk arrives where it set off, from behind.'
          : pick(random, [
            'A wandering walk. Every room is the same: twelve pentagon walls, three rooms round each beam.',
            'There are only 120 rooms. Walk far enough and you start meeting them again.',
            'The far beams swell as they recede: past a quarter of the way round, farther looks larger.',
          ]);
        round += 1;
        return [keyframe(standing, 0, 0, true), turn, keyframe(arrived, distance / speed, 0.6, true)];
      },
    };
  },
};

// MARK: Explorer

/** The four mirrors of the symmetry group H4: unit normals whose angles are
    π ⁄ 5, π ⁄ 3 and π ⁄ 3 along the chain, and right angles otherwise. */
const MIRRORS = [
  [1, 0, 0, 0],
  [-0.809016994374947, 0.587785252292473, 0, 0],
  [0, -0.850650808352040, 0.525731112119134, 0],
  [0, 0, -0.951056516295154, 0.309016994374947],
];
const angle4 = (a, b) => Math.acos(Math.min(Math.max(dot4(a, b), -1), 1));

/** The middles of all 120 rooms: every image of home in the mirrors. Worked
    out the first time it is asked for. */
let roomMiddles = null;
function rooms() {
  if (roomMiddles) { return roomMiddles; }
  const found = [HOME];
  let frontier = [HOME];
  const known = q => found.some(p => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2], q[3] - p[3]) < 1e-6);
  while (frontier.length) {
    const next = [];
    for (const p of frontier) {
      for (const n of MIRRORS) {
        const along = 2 * dot4(p, n);
        const q = p.map((c, i) => c - along * n[i]);
        if (!known(q)) {
          found.push(q);
          next.push(q);
        }
      }
    }
    frontier = next;
  }
  roomMiddles = found;
  return found;
}

/** What the explorer says about the rooms and where you are: SphericalSpaceWorld.report in the app. */
function explorerReport(state) {
  const layers = [];
  for (const c of rooms()) {
    const a = angle4(c, HOME);
    const layer = layers.find(one => Math.abs(one.angle - a) < 1e-6);
    if (layer) { layer.count += 1; } else { layers.push({ angle: a, count: 1 }); }
  }
  layers.sort((a, b) => a.angle - b.angle);
  let total = 0;
  const rows = layers.map((layer, i) => {
    total += layer.count;
    // The volume of a ball of radius r in this space: π(2r − sin 2r).
    const r = layer.angle;
    return {
      id: i,
      cells: [String(i), degrees(r), String(layer.count), String(total)],
      workedTitle: `Layer ${i}, worked`,
      worked: [
        ['distance of the middles', `${r.toFixed(5)} rad`],
        ['as a fraction of a half-turn', `${(r / Math.PI).toFixed(3)} π`],
        ['rooms in this layer', String(layer.count)],
        ['rooms so far', `${total} of 120`],
        ['volume within that distance, π(2r − sin 2r)', (Math.PI * (2 * r - Math.sin(2 * r))).toFixed(4)],
        ['in flat space, 4⁄3 πr³', (4 / 3 * Math.PI * r ** 3).toFixed(4)],
      ],
      note: i === 0 ? 'Home.' : (r > Math.PI / 2 + 1e-9
        ? 'Past a quarter-turn the layers shrink again, as circles of latitude do past the equator.'
        : 'Each room\'s middle is 36° from its neighbours\', so ten rooms fit round any great circle.'),
    };
  });
  // The room you are in: the one whose middle is nearest.
  const here = frame(state).position;
  let nearest = HOME;
  let best = -2;
  for (const c of rooms()) {
    const d = dot4(here, c);
    if (d > best) { best = d; nearest = c; }
  }
  return {
    headline: `You are ${degrees(distanceFromHome(state))} from home, in a room whose middle is ${degrees(angle4(nearest, HOME))} from home`,
    details: [
      'The whole space has volume 2π² ≈ 19.74; each room has a 120th of it, about 0.1645.',
      'A flat ball of radius π would have volume about 129.9. This space holds only 19.74 within the same distance: room grows slower than in flat space, the opposite of the hyperbolic room.',
    ],
    tableTitle: 'Layers of rooms, from home', columns: ['', 'distance', 'rooms', 'so far'], rows, markers: [],
  };
}

const explorer = {
  title: 'Room explorer',
  subtitle: 'The 120 rooms, layer by layer',
  buttonTitle: 'Room explorer',
  blurb: 'The explorer lists the rooms by their distance from home, works out where you are, and compares the space with flat space.',
  pointTitle: '',
  coordinates: [],
  moveHint: '',
  initialProbe: () => [0, 0, 0, 0],
  report: (probe, state) => explorerReport(state),
};

export const world = {
  id: 'spherical-space',
  title: 'Spherical space',
  formula: '{5, 3, 3}: 120 rooms with twelve walls',
  summary: 'The hyperbolic room\'s opposite: a space that curves back on itself, finite but without an edge. 120 rooms, each with twelve pentagon walls, fill it exactly. Walk straight ahead through ten of them and you are home; look far enough and you see the back of your own head.',
  fragment: FRAGMENT,
  defaults,
  cameraDistanceRange: [0.5, 2.2],
  paletteNames: ['Rooms'],
  controlGroups: [
    group('Walk', `
      Drag to look round. W and S, or the arrows, walk forward and
      back along whatever you face; A and D step sideways. Each
      step is a hundredth of a radian of the great circle you walk
      along.

      The space is the surface of a ball in four dimensions, of
      radius 1. Every straight line is a great circle of length 2π,
      and the farthest anything can be is π, the point opposite.`, [
      movePad('Move'),
      readout('From home', state => degrees(distanceFromHome(state))),
    ]),
    group('The rooms', `
      Every room is a regular dodecahedron, with twelve pentagon
      walls. Three rooms meet round every beam. In flat space a
      dodecahedron's walls meet at 116.6°, so three of them would leave a
      gap; here each wall meets the next at exactly 120°. 120 rooms fill the
      whole space: the 120-cell, a regular solid of four dimensions.

      Seen from one room, the others come in layers: 12 next door,
      then 20, 12, 30, 12, 20, 12, and a single room opposite. The
      colours follow the layers.`, [
      toggle('Colour by layer', LAYERS),
      readout('Rooms', () => '120'),
      readout('Volume of the space', () => '2π² ≈ 19.74'),
    ]),
    group('Seeing far', `
      Light travels on great circles. Rays leaving your eye spread
      apart until they are a quarter of the way round, then close
      in again, and all meet at the point opposite you. So beyond a
      quarter of the way round, things look larger the farther
      away they are, and a ball at the opposite point fills the
      whole sky.

      Rays that go all the way round come back to you from behind.
      Turn off the fog to see that far, and turn on yourself.`, [
      toggle('Fog', FOG),
      toggle('Show yourself', SHOW_YOU),
      toggle('Beacon opposite home', SHOW_BEACON),
    ]),
  ],
  viewNote: `
    Zoom narrows the view like a longer lens. Reset view returns you to
    the middle of the home room.`,
  tour,
  explorer,
  ride,
  shaderValues(state) {
    const f = frame(state);
    const values = new Array(32).fill(0);
    for (let i = 0; i < 4; i += 1) {
      values[i] = f.position[i];
      values[4 + i] = f.right[i];
      values[8 + i] = f.up[i];
      values[12 + i] = f.forward[i];
    }
    values[16] = state.values[FOG] > 0.5 ? 1 : 0;
    values[17] = state.values[SHOW_YOU] > 0.5 ? 1 : 0;
    values[18] = state.values[SHOW_BEACON] > 0.5 ? 1 : 0;
    values[19] = state.values[LAYERS] > 0.5 ? 1 : 0;
    values[20] = defaults.cameraDistance / state.cameraDistance;
    return values;
  },
  discreteValues: new Set([FOG, SHOW_YOU, SHOW_BEACON, LAYERS]),
  cameraBacksAwayWhenMoving: false,
  step(state, probe, forward, right) {
    let f = frame(state);
    state.values[ALONG] = 0;
    const size = 0.01;
    if (forward !== 0) { f = walked(f, size * forward, direction(f, Camera.rotate([0, 0, -1], state.yaw, state.pitch))); }
    if (right !== 0) { f = walked(f, size * right, direction(f, Camera.rotate([1, 0, 0], state.yaw, state.pitch))); }
    store(f, state);
  },
  stepHint: 'Arrow keys or W A S D walk; drag to look.',
  resetView(state) {
    state.values = [...defaults.values];
    state.yaw = defaults.yaw;
    state.pitch = defaults.pitch;
  },
  tourKeepsPalette: false,
  pitchRange: [-1.5, 1.5],
};
