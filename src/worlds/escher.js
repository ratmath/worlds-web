// The Escher stairs: three spiral staircases in one space, each walked on both
// faces, with doors that turn the walker onto another face. This is
// Worlds/Escher/EscherWorld.swift, without its explorer; the tour's words are
// copied from it.
import { newState, copyState, keyframe, movePad, readout, group } from './engine.js';
import { FRAGMENT } from './shaders/escher.js';
import { rideRandom, pick } from './ride-support.js';

// MARK: Geometry of the three staircases and their doors; mirrors Escher.metal.

const HALF_WIDTH = 3.2;
const STAIR_WIDTH = 1.6;
const TURN_RISE = 6.4;
const PERIOD = 12.8;
const THICKNESS = 0.1;
const EYE = 0.8;
const CENTRE = 2.4;

const REALM_NAMES = ['Wood', 'Marble', 'Brass', 'Slate', 'Iron', 'Tile'];

const clamp = (value, lo, hi) => Math.min(Math.max(value, lo), hi);
/** Rounds halves away from zero, as the app does. */
const round = value => Math.sign(value) * Math.round(Math.abs(value));
/** The remainder of a whole number, never negative. */
const wrap = (value, n) => ((value % n) + n) % n;
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = v => {
  const length = Math.hypot(...v);
  return v.map(c => c / length);
};

/** The screw S: a quarter turn about the staircase's axis and a rise of one flight. */
function screw(p, times) {
  // Four quarter turns cancel. Work is constant even for a distant landing.
  const q = turn(p, times);
  return [q[0], p[1] + times * TURN_RISE / 4, q[2]];
}

function turn(d, times) {
  let e = d;
  for (let i = 0; i < wrap(times, 4); i += 1) { e = [-e[2], e[1], e[0]]; }
  return e;
}

/** T, which carries the staircase about y to the one about z, and that to the
    one about x. */
function chart(p, c) {
  let q = p;
  for (let i = 0; i < c; i += 1) { q = [q[2] + PERIOD / 2, q[0] + PERIOD / 2, q[1]]; }
  return q;
}

function chartDirection(d, c) {
  let e = d;
  for (let i = 0; i < wrap(c, 3); i += 1) { e = [e[2], e[0], e[1]]; }
  return e;
}

/** Centre of the door above (side 0) or below (side 1) a landing, in the
    landing's own axes. */
const doorCentre = side => [CENTRE, side === 0 ? STAIR_WIDTH / 2 : -THICKNESS - STAIR_WIDTH / 2, HALF_WIDTH];

/** Whether landing m of a turn has a door, and where it leads. */
function partner(c, m, side) {
  switch (wrap(m, 4)) {
    case 0: return { chart: c, landingShift: 0, side: 1 - side };
    case 1: return { chart: (c + 1) % 3, landingShift: 2, side };
    case 3: return { chart: (c + 2) % 3, landingShift: -2, side };
    default: return null;
  }
}

/** The turn a door gives to offsets from its centre, landing them as offsets
    from its partner's centre. */
function doorTurn(d, m, side, partnerSide) {
  const sA = side === 0 ? 1 : -1;
  const sB = partnerSide === 0 ? 1 : -1;
  const a = [d[0] * sA, d[1] * sA];
  const rolled = wrap(m, 4) === 0 ? [-a[0], -a[1]] : [a[1], -a[0]];
  return [-rolled[0] * sB, rolled[1] * sB, -d[2]];
}

/** The roll a walker makes in a doorway. */
const roll = m => (wrap(m, 4) === 0 ? Math.PI : Math.PI / 2);

/** Where the ribbon's top is, and the way a walker is carried to face, for a
    place t (0 to 1) along the flight toward a landing, in that landing's axes. */
function stairPose(t) {
  const inner = HALF_WIDTH - STAIR_WIDTH;
  const z = -CENTRE + 2 * CENTRE * t;
  // Level on the landings, sloping between them.
  const climb = clamp((z + inner) / (2 * inner), 0, 1);
  // Turning the corner takes place over the landing at each end.
  const zone = (STAIR_WIDTH / 2) / (2 * CENTRE);
  let heading = 0;
  if (t < zone) { heading = Math.PI / 4 * (1 - t / zone); }
  if (t > 1 - zone) { heading = -Math.PI / 4 * (1 - (1 - t) / zone); }
  return { floor: [CENTRE, -TURN_RISE / 4 * (1 - climb), z], heading };
}

// MARK: The walker

// Indices into the state's values.
const CHART = 0;
const SIDE = 1;
/** Place on the stairs: whole numbers are landings. */
const STAIR = 2;
/** Progress through the door of the landing: 0 on the landing, 1 through. */
const DOOR = 3;
const COUNT = 4;
/** The six most recent doors, newest first: staircase + 3 × face + 6 × landing, or −1. */
const HISTORY = 5;

const defaults = newState();
defaults.values[STAIR] = 0.5;
for (let i = 0; i < 6; i += 1) { defaults.values[HISTORY + i] = -1; }
defaults.yaw = 0;
defaults.pitch = 0.08;
defaults.cameraDistance = 1;

const chartIndex = state => clamp(round(state.values[CHART]), 0, 2);
const sideIndex = state => (state.values[SIDE] > 0.5 ? 1 : 0);
const realm = state => 2 * chartIndex(state) + sideIndex(state);
const landing = state => round(state.values[STAIR]);

const isAtLanding = state => Math.abs(state.values[STAIR] - round(state.values[STAIR])) < 0.07;

/** The door on the landing the walker is at, if there is one. */
function doorHere(state) {
  if (!(isAtLanding(state) || state.values[DOOR] > 0)) { return null; }
  return partner(chartIndex(state), landing(state), sideIndex(state));
}

function ease(t) {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

/** The walker's eye, in the axes of a landing of their own staircase: its
    position, right, up and forward, and the landing whose axes they are
    written in. */
function localPose(state) {
  const sideNow = sideIndex(state);
  const sign = sideNow === 0 ? 1 : -1;
  const progress = clamp(state.values[DOOR], 0, 1);
  let position;
  let heading;
  let rollAngle = 0;
  let index;
  if (progress > 0) {
    // Straight through the door of this landing, rolling over on the way.
    index = landing(state);
    const centre = doorCentre(sideNow);
    position = [centre[0], centre[1], CENTRE + progress * STAIR_WIDTH];
    // The same heading as on the landing, so that a walker who has
    // turned to face the door keeps facing it.
    heading = -Math.PI / 4;
    rollAngle = roll(index) * ease((progress - 0.15) / 0.7);
  } else {
    const s = state.values[STAIR];
    const k = Math.floor(s);
    index = k + 1;
    const pose = stairPose(s - k);
    position = pose.floor;
    position[1] += sideNow === 0 ? EYE : -THICKNESS - EYE;
    heading = pose.heading;
  }

  const up0 = [0, sign, 0];
  const h = heading + sign * state.yaw;
  const p = state.pitch;
  let forward = [Math.sin(h) * Math.cos(p), sign * Math.sin(p), Math.cos(h) * Math.cos(p)];
  let right = normalize(cross(forward, up0));
  let up = cross(right, forward);
  if (rollAngle !== 0) {
    // Roll about the line straight through the door.
    const c = Math.cos(rollAngle), s = Math.sin(rollAngle);
    const rolled = v => [c * v[0] - s * v[1], s * v[0] + c * v[1], v[2]];
    forward = rolled(forward);
    right = rolled(right);
    up = rolled(up);
  }
  return { position, right, up, forward, landing: index };
}

/** The camera in the space itself. */
function camera(state) {
  const local = localPose(state);
  let c = chartIndex(state);
  let side = sideIndex(state);
  // At the threshold the eye itself follows the same map as a ray. The
  // walker's history still changes only when the whole passage is complete.
  const target = state.values[DOOR] >= 0.5 && doorHere(state);
  if (target) {
    const rotate = v => doorTurn(v, local.landing, side, target.side);
    const from = doorCentre(side);
    const to = doorCentre(target.side);
    local.position = rotate(local.position.map((x, i) => x - from[i])).map((x, i) => x + to[i]);
    local.right = rotate(local.right);
    local.up = rotate(local.up);
    local.forward = rotate(local.forward);
    local.landing += target.landingShift;
    c = target.chart;
    side = target.side;
  }
  const place = v => chartDirection(turn(v, local.landing), c);
  return {
    position: chart(screw(local.position, local.landing), c),
    right: place(local.right),
    up: place(local.up),
    forward: place(local.forward),
    realm: 2 * c + side,
  };
}

/** Finishes a passage: the walker now stands on the partner door's landing,
    with their back to it. The picture does not change. */
function arrive(state) {
  const index = landing(state);
  const c = chartIndex(state);
  const sideNow = sideIndex(state);
  const target = partner(c, index, sideNow);
  if (!target) {
    state.values[DOOR] = 0;
    return;
  }
  const through = copyState(state);
  through.values[DOOR] = 1;
  const before = localPose(through);
  const forward = doorTurn(before.forward, index, sideNow, target.side);
  const sign = target.side === 0 ? 1 : -1;

  for (let i = 5; i > 0; i -= 1) { state.values[HISTORY + i] = state.values[HISTORY + i - 1]; }
  state.values[HISTORY] = c + 3 * sideNow + 6 * wrap(index, 4);
  state.values[COUNT] += 1;

  state.values[CHART] = target.chart;
  state.values[SIDE] = target.side;
  state.values[STAIR] = index + target.landingShift;
  state.values[DOOR] = 0;
  state.pitch = Math.asin(clamp(forward[1] * sign, -1, 1));
  // On a landing the walker is carried to face 45° round the corner.
  const yaw = sign * (Math.atan2(forward[0], forward[2]) + Math.PI / 4);
  state.yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
}

/** One pace forward (positive) or back (negative), its size the size of
    `direction`: along whichever of the stairs ahead, the stairs behind, or
    the door the walker is facing. */
function walk(state, direction) {
  const v = state.values;
  const pace = Math.abs(direction);
  if (pace === 0) { return; }
  if (v[DOOR] > 0) {
    v[DOOR] += 0.04 * direction;
    if (v[DOOR] >= 1) { arrive(state); }
    if (v[DOOR] < 0) { v[DOOR] = 0; }
    return;
  }
  // Which way the walker faces, measured from the way the stairs lead.
  const sign = sideIndex(state) === 0 ? 1 : -1;
  let facing = sign * state.yaw + (direction < 0 ? Math.PI : 0);
  facing = Math.atan2(Math.sin(facing), Math.cos(facing));
  const near = (angle, within) =>
    Math.abs(Math.atan2(Math.sin(facing - angle), Math.cos(facing - angle))) < within;
  if (isAtLanding(state)) {
    // From a landing: the door is 45° to one side, the stairs onward
    // 45° to the other, and the stairs back are behind.
    if (doorHere(state) !== null && near(Math.PI / 4, 0.75)) {
      v[STAIR] = round(v[STAIR]);
      v[DOOR] = 0.04 * pace;
    } else if (near(-Math.PI / 4, 0.8)) {
      v[STAIR] += 0.03 * pace;
    } else if (near(-Math.PI * 0.75, 0.8) || near(Math.PI * 1.25, 0.8)) {
      v[STAIR] -= 0.03 * pace;
    }
  } else if (Math.cos(facing) > 0.2) {
    v[STAIR] += 0.03 * pace;
  } else if (Math.cos(facing) < -0.2) {
    v[STAIR] -= 0.03 * pace;
  }
}

// MARK: Tap to walk

/** A walk started by a tap: a turn toward the spot, then on to the next
    landing or through a door. */
let stroll = null;

function tap(state, viewPoint) {
  const zoom = defaults.cameraDistance / state.cameraDistance;
  stroll = {
    turnBy: Math.atan(viewPoint[0] * 1.15 / Math.max(zoom, 0.3)),
    yaw: state.yaw,
    pitch: state.pitch,
    turned: 0,
    walked: 0,
    count: state.values[COUNT],
    from: isAtLanding(state) ? landing(state) : null,
  };
}

function advance(state, dt) {
  if (stroll === null || dt <= 0) { return false; }
  const s = stroll;
  if (s.turned < 1) {
    s.turned = Math.min(1, s.turned + dt / 0.3);
    const t = s.turned * s.turned * (3 - 2 * s.turned);
    state.yaw = s.yaw - s.turnBy * t;
    state.pitch = s.pitch * (1 - t) + 0.05 * t;
    return true;
  }
  const before = [...state.values];
  s.walked += dt;
  const ramp = Math.min(1, 0.3 + s.walked / 0.3);
  walk(state, ramp * dt * 15);
  const moved = state.values.some((value, i) => value !== before[i]);
  if (!moved || state.values[COUNT] !== s.count || s.walked > 10) {
    stroll = null;
  } else if (state.values[DOOR] === 0 && isAtLanding(state) && landing(state) !== s.from && s.walked > 0.1) {
    state.values[STAIR] = round(state.values[STAIR]);
    stroll = null;
  }
  return moved;
}

// MARK: World

function axisName(v) {
  if (v[0] > 0.5) { return '+x'; }
  if (v[0] < -0.5) { return '−x'; }
  if (v[1] > 0.5) { return '+y'; }
  if (v[1] < -0.5) { return '−y'; }
  return v[2] > 0.5 ? '+z' : '−z';
}

const upName = state => axisName(chartDirection([0, sideIndex(state) === 0 ? 1 : -1, 0], chartIndex(state)));

// MARK: Guided tour

function at(base, stair, yaw = 0, pitch = 0.05, c = 0, side = 0) {
  const state = copyState(base);
  state.values[CHART] = c;
  state.values[SIDE] = side;
  state.values[STAIR] = stair;
  state.yaw = yaw;
  state.pitch = pitch;
  return state;
}

/** The state after walking through the door of the landing. */
function through(state) {
  const s = copyState(state);
  s.values[DOOR] = 1;
  arrive(s);
  return s;
}

/** Keyframes that face the door of a landing, walk through it, and look round. */
function passage(landingState, lookYaw, lookPitch) {
  const facing = copyState(landingState);
  facing.yaw = sideIndex(facing) === 0 ? Math.PI / 4 : -Math.PI / 4;
  facing.pitch = 0;
  const inDoor = copyState(facing);
  inDoor.values[DOOR] = 0.999;
  const beyond = through(inDoor);
  const looking = copyState(beyond);
  looking.yaw = beyond.yaw + lookYaw;
  looking.pitch = lookPitch;
  return [
    keyframe(facing, 3.0, 1.5),
    keyframe(inDoor, 11.0, 0, true),
    keyframe(beyond, 0),
    keyframe(looking, 5.0),
  ];
}

const tour = [
  {
    title: 'A staircase, and others at odd angles',
    body: `
      You are on a wooden staircase that winds round a square pillar.
      Look about. Other staircases cross the view on their sides,
      winding round pillars that run level instead of upright.

      They are all the same shape. Three of them share this space, one
      about each of its three directions, woven past one another
      without touching.`,
    tryIt: 'Drag to look around; tap a flight of stairs to walk to it',
    build(base) {
      const start = at(base, 0.5, 0.9, 0.1);
      const end = at(base, 1.6, 1.3, -0.25);
      return [keyframe(start, 3.0, 1.5), keyframe(end, 14.0)];
    },
  },
  {
    title: 'Underneath the wood is marble',
    body: `
      Look up at the flight overhead. Its underside is not a plain
      slope. It is a staircase too, made of marble, with treads and
      risers, the right way up for someone standing on the ceiling.

      A stepped ribbon is a staircase on both faces. The top of every
      wooden step is the bottom of a marble one.`,
    tryIt: 'Drag upward to look overhead',
    build(base) {
      const start = at(base, 1.5, 0.2, 0.3);
      const end = at(base, 1.5, 0.9, 1.05);
      return [keyframe(start, 3.0, 0.5), keyframe(end, 8.0)];
    },
  },
  {
    title: 'A marble door',
    body: `
      At this corner stands a door with a marble frame, which means it
      leads to marble. Through it you can see where you will come out:
      the same landing, from below.

      We walk through, and are rolled half-way over as we go. We arrive
      standing on the underside of the landing we just left. Down is
      now the other way, and the picture has turned to ink on paper:
      each of the six realms is drawn in a style of its own.`,
    tryIt: 'Tap a door to walk through it',
    explore: 'The explorer writes this door\'s turn as a matrix.',
    build: base => passage(at(base, 4), 0.6, -0.1),
  },
  {
    title: 'The same place, the other way up',
    body: `
      Look round from the marble side. The pillar beside you has the
      same band of markings as before, now upside down. The wooden
      treads you climbed are overhead, hanging from what was the
      floor.

      Nothing moved. This is the space you were already in, seen by
      someone whose down is its up.`,
    tryIt: 'Turn round and walk back through the wooden door',
    build(base) {
      const facing = at(base, 4, Math.PI / 4, 0);
      facing.values[DOOR] = 0.999;
      const beyond = through(facing);
      const first = copyState(beyond);
      first.yaw = beyond.yaw - 0.5;
      first.pitch = 0.5;
      const second = copyState(beyond);
      second.yaw = beyond.yaw + 1.2;
      second.pitch = -0.2;
      return [keyframe(first, 3.0, 1.0), keyframe(second, 10.0)];
    },
  },
  {
    title: 'A quarter-turn to brass',
    body: `
      One corner up the wooden stairs, the door is framed in brass. It
      leads to the brass staircase, one of those lying on its side.

      This time the roll is a quarter-turn. When it is done, the brass
      stairs are under our feet and feel upright, and it is the wooden
      staircase that crosses the view sideways.`,
    tryIt: 'Try corner 1 and corner 3',
    build: base => passage(at(base, 5), 0.9, 0.1),
  },
  {
    title: 'Two floors up is where you started',
    body: `
      We climb. Watch the pillar: a band of discs, then one of
      diamonds, then discs again. After two full turns we are not
      merely somewhere that looks the same. We are back.

      The space joins up with itself after two floors, in all three
      directions, the way a circle joins up with itself after one lap.
      Floors that pass out of sight above come back from below.`,
    tryIt: 'Hold the up arrow, or tap the stairs ahead, and count the bands',
    build(base) {
      const start = at(base, 0.5, 0.45, 0.15);
      const end = at(base, 8.5, 0.45, 0.15);
      return [keyframe(start, 2.5, 1.0), keyframe(end, 24.0, 0, true)];
    },
  },
  {
    title: 'How the picture is drawn',
    body: `
      Only one flight of stairs is described to the computer. A
      quarter-turn and a rise repeats it round its pillar; swapping the
      three directions carries it to the other two staircases; and the
      whole space is folded onto one block that repeats.

      A ray leaves your eye for each pixel. If it passes through a
      door, it is moved to the partner door and turned exactly as you
      would be, so what you see through a door is where you will
      arrive. It also takes on the style of the realm it comes out in,
      which is why a door can show an ink drawing or a blueprint from
      a room of varnished wood.`,
    build: base => [keyframe(at(base, 3, 0.6, 0.0), 4.0)],
  },
  {
    title: 'Your turn',
    body: `
      Tap where you want to go: a flight of stairs ahead or behind, or
      a door on a landing. Or hold the arrow keys: up and down to move,
      left and right to turn.

      There are six realms: wood, marble, brass, slate, iron and tile.
      See whether you can stand on all six, and then find your way
      back to the wooden stairs.`,
    build: base => [keyframe(base, 3.0)],
  },
];

// MARK: Ride

// The ride climbs: a landing or three up whichever stairs it is on, and
// then, where the landing has a door, more often than not through it, onto
// another face of the stairs.
const ride = {
  title: 'Ride',
  note: `
    The ride climbs the stairs by itself and takes doors as it meets them,
    so it wanders through all six realms. Touching the picture pauses it.`,
  where: state => `on ${REALM_NAMES[realm(state)].toLowerCase()}; up is ${upName(state)}`,
  settings: [
    { key: 'speed', title: 'Speed', range: [0.5, 2], initial: 1, display: value => `${value.toFixed(1)}× walking pace` },
    { key: 'doors', title: 'Doors taken', range: [0, 1], initial: 0.65, display: value => `${Math.round(value * 100)} in 100` },
  ],
  start(seed) {
    const random = rideRandom(seed);
    return {
      next(current, settings) {
        const speed = Math.min(Math.max(settings.speed ?? 1, 0.2), 5);
        const frames = [];
        // Whatever was under way, the ride sets off from the nearest landing.
        let here = copyState(current);
        if (here.values[DOOR] > 0.5) { here = through(here); }
        here.values[DOOR] = 0;
        const from = at(here, landing(here), 0, 0.05, chartIndex(here), sideIndex(here));
        const settle = keyframe(from, 1.6 / speed, 0, true);
        settle.caption = `Climbing the ${REALM_NAMES[realm(from)].toLowerCase()} stairs. The flights overhead and alongside are other faces of the same three staircases.`;
        frames.push(settle);
        const flights = pick(random, [1, 1, 2, 3]);
        const top = at(from, landing(from) + flights, 0, 0.05, chartIndex(from), sideIndex(from));
        frames.push(keyframe(top, 2.6 * flights / speed, 0, true));
        const door = partner(chartIndex(top), landing(top), sideIndex(top));
        if (door && random() < Math.min(Math.max(settings.doors ?? 0.65, 0), 1)) {
          const [facing, inDoor, beyond, looking] = passage(top, (random() * 2 - 1) * 0.8, (random() * 2 - 1) * 0.15);
          facing.duration = 1.8 / speed;
          facing.hold = 0.6;
          facing.caption = `A door framed in ${REALM_NAMES[2 * door.chart + door.side].toLowerCase()}: it leads there, and rolls you over on the way.`;
          inDoor.duration = 6.5 / speed;
          looking.duration = 3 / speed;
          looking.caption = `Now on ${REALM_NAMES[2 * door.chart + door.side].toLowerCase()}. Nothing moved: the stairs you left are still there, sideways or overhead.`;
          frames.push(facing, inDoor, beyond, looking);
        }
        return frames;
      },
    };
  },
};

// MARK: Explorer

/** The turn a door gives to directions in the space itself, as its three
    columns: where it sends x, y and z. */
function doorMatrix(c, m, side) {
  const target = partner(c, m, side);
  if (!target) { return null; }
  const image = v => {
    // Into the door's landing's axes, through the door, and out again.
    let local = v;
    for (let i = 0; i < (3 - c) % 3; i += 1) { local = chartDirection(local, 1); }
    local = turn(local, -m);
    const turned = doorTurn(local, m, side, target.side);
    return chartDirection(turn(turned, m + target.landingShift), target.chart);
  };
  return [image([1, 0, 0]), image([0, 1, 0]), image([0, 0, 1])];
}

/** What the explorer says about the doors passed: EscherWorld.report in the app. */
function explorerReport(state) {
  const passed = Math.trunc(state.values[COUNT]);
  const codes = [0, 1, 2, 3, 4, 5].map(i => Math.round(state.values[HISTORY + i])).filter(code => code >= 0);
  const whole = value => String(Math.round(value)).padStart(2, ' ');
  const rowText = (matrix, row) => matrix.map(column => whole(column[row])).join('  ');
  const rows = [];
  codes.forEach((code, offset) => {
    const c = code % 3;
    const sideThen = Math.floor(code / 3) % 2;
    const m = Math.floor(code / 6);
    const target = partner(c, m, sideThen);
    const matrix = doorMatrix(c, m, sideThen);
    if (!target || !matrix) { return; }
    const from = 2 * c + sideThen;
    const to = 2 * target.chart + target.side;
    const upBefore = chartDirection([0, sideThen === 0 ? 1 : -1, 0], c);
    const upAfter = chartDirection([0, target.side === 0 ? 1 : -1, 0], target.chart);
    const heading = chartDirection(turn([0, 0, 1], m), c);
    const out = [0, 1, 2].map(row => matrix[0][row] * heading[0] + matrix[1][row] * heading[1] + matrix[2][row] * heading[2]);
    const number = passed - offset;
    rows.push({
      id: number,
      cells: [String(number), `${REALM_NAMES[from]} → ${REALM_NAMES[to]}`, axisName(upAfter)],
      workedTitle: `Door ${number}, worked`,
      worked: [
        ['the door\'s turn, D', rowText(matrix, 0)],
        ['', rowText(matrix, 1)],
        ['', rowText(matrix, 2)],
        ['up before', axisName(upBefore)],
        ['roll in the doorway', m === 0 ? '180°' : '90°'],
        ['up after', axisName(upAfter)],
        ['you walk out heading', axisName(out)],
      ],
      note: 'Each column of D says where the door sends one of the three directions of space. A door takes the way you walk in to the way you walk out of its partner. It does not take your old up to your new up: the roll you make in the doorway makes up that difference, and is what you feel as the world turning.',
    });
  });
  rows.reverse();
  const details = ['The directions x, y and z belong to the space, and never change. Each of the six realms calls a different one of ±x, ±y, ±z up.'];
  if (passed === 0) {
    details.push('Walk through a door and it will be listed here with its turn.');
  } else if (passed > rows.length) {
    details.push(`Only the last ${rows.length} doors are listed.`);
  }
  return {
    headline: `You stand on ${REALM_NAMES[realm(state)].toLowerCase()}, and your up is ${upName(state)}`,
    details,
    tableTitle: rows.length ? 'Doors, in the order you took them' : '',
    columns: rows.length ? ['', 'door', 'up after'] : [],
    rows, markers: [],
  };
}

const explorer = {
  title: 'Turn explorer',
  subtitle: 'What each door did to your up',
  buttonTitle: 'Turn explorer',
  blurb: 'The explorer lists the doors you have passed, writes each one\'s turn as a matrix, and shows what it did to your idea of up.',
  pointTitle: '',
  coordinates: [],
  moveHint: '',
  initialProbe: () => [0, 0, 0, 0],
  report: (probe, state) => explorerReport(state),
};

export const world = {
  id: 'escher',
  title: 'Escher stairs',
  formula: 'One space, six ways up',
  summary: 'Three spiral staircases share one space, each walked on both faces: wood above and marble beneath, brass and slate, iron and tile. Doors turn you onto another face, where everything you just left is sideways or overhead.',
  fragment: FRAGMENT,
  defaults,
  cameraDistanceRange: [0.5, 2.2],
  paletteNames: ['Realms'],
  controlGroups: [
    group('Walk', `
      Tap a spot to turn toward it and walk there: to the next landing
      along the stairs, or through a door. The arrow keys walk while
      held: up and down move you forward and back along whatever you
      are facing, left and right turn you. W A S D and the buttons do
      the same, and dragging looks around.

      On a corner landing with a door, the door stands 45° to one
      side and the next flight 45° to the other. Turn to face the
      door and walk forward to go through it. You are rolled over
      on the way, and come out of its partner standing on another
      face of the stairs.`, [
      movePad('Move'),
      readout('Standing on', state => REALM_NAMES[realm(state)]),
      readout('Your up', upName),
      readout('Here', state => {
        if (state.values[DOOR] > 0) { return 'in the doorway'; }
        if (!isAtLanding(state)) { return 'on the stairs'; }
        const target = doorHere(state);
        if (!target) { return 'a landing with no door'; }
        return `door to ${REALM_NAMES[2 * target.chart + target.side].toLowerCase()}`;
      }),
      readout('Doors passed', state => String(Math.trunc(state.values[COUNT]))),
    ]),
    group('The space', `
      There are three staircases, one winding about each of the
      three directions of space. Each is a thin stepped ribbon, and
      a stepped ribbon is a staircase on both faces: the top of the
      wooden stairs is the underside of the marble ones. That makes
      six realms, each with its own down.

      Everything is in one space, which is why the stairs you left
      are still in view after a door, lying on their side or
      hanging overhead. The pillars carry a band of discs on one
      floor and diamonds on the next. Climb two floors and the
      discs are back: the space joins up with itself, in every
      direction.

      Look through a door to see the other side’s style. Wood is
      varnished, Marble is drawn in ink, Brass has clockwork inlays,
      Slate is a blueprint, Iron is cast in relief and Tile is
      painted ceramic.`, [
      readout('About y', () => 'wood above, marble below'),
      readout('About z', () => 'brass, slate'),
      readout('About x', () => 'iron, tile'),
      readout('Repeats every', () => '2 floors'),
    ]),
    group('Doors', `
      A door's frame is made of the material of the face it leads
      to. Three corners of each turn have a door. One leads to the
      other face of the same stairs, and rolls you a half-turn. The
      other two lead to the other two staircases, and roll you a
      quarter-turn.

      Doors come in pairs, and each undoes the other: turn round
      after a door, walk back through, and you are where you were.
      A door is a jump, not a passage: it joins two places in the
      same space.`, [
      readout('Corner 0', state => `to ${REALM_NAMES[realm(state) ^ 1].toLowerCase()}`),
      readout('Corner 1', state =>
        'to ' + REALM_NAMES[2 * ((chartIndex(state) + 1) % 3) + sideIndex(state)].toLowerCase()),
      readout('Corner 2', () => 'no door'),
      readout('Corner 3', state =>
        'to ' + REALM_NAMES[2 * ((chartIndex(state) + 2) % 3) + sideIndex(state)].toLowerCase()),
    ]),
  ],
  viewNote: `
    Zoom narrows the view like a longer lens; it does not move you.
    Reset view returns you to the wooden stairs where you began.`,
  tour,
  explorer,
  ride,
  shaderValues(state) {
    // The zoom and realm, then the camera's right, up, forward and position.
    const c = camera(state);
    const values = new Array(32).fill(0);
    values[0] = defaults.cameraDistance / state.cameraDistance;
    values[1] = c.realm;
    for (let i = 0; i < 3; i += 1) {
      values[4 + i] = c.right[i];
      values[8 + i] = c.up[i];
      values[12 + i] = c.forward[i];
      values[16 + i] = c.position[i];
    }
    return values;
  },
  discreteValues: new Set([CHART, SIDE, COUNT, ...[0, 1, 2, 3, 4, 5].map(i => HISTORY + i)]),
  cameraBacksAwayWhenMoving: false,
  step(state, probe, forward, right) {
    stroll = null;
    if (forward !== 0) { walk(state, forward); }
    if (right !== 0) { state.yaw -= 0.07 * right; }
  },
  tap,
  advance,
  stepHint: 'Tap where you want to go. Or hold the arrow keys or W A S D: up and down walk, left and right turn.',
  resetView(state) {
    state.values = [...defaults.values];
    state.yaw = defaults.yaw;
    state.pitch = defaults.pitch;
  },
  tourKeepsPalette: false,
  pitchRange: [-1.4, 1.4],
};
