// Sphere eversion: a sphere turned inside out with no hole and no crease.
// This is Worlds/Eversion/EversionWorld.swift, without its explorer; the
// tour's words are copied from it.
import { Camera, newState, copyState, keyframe, slider, toggle, readout, group, Format } from './engine.js';
import { FRAGMENT } from './shaders/backdrop.js';

// MARK: The eversion
//
// The sphere eversion of Adam and Witold Bednorz ("Analytic sphere eversion
// using ruled surfaces", 2017), which gives the whole motion as explicit
// formulas.
//
// A point of the sphere at latitude θ and longitude φ is first placed on an
// infinite twisted cylinder made of straight lines, at height
// h = ω sin θ ⁄ cos²θ. The cylinder turns inside out as one number t runs
// from negative to positive. Two further maps damp it at large distances
// and close its two ends up, turning it back into a sphere.

const N = 2;
const KAPPA = 0.25; // (n − 1) ⁄ 2n
const OMEGA = 2;
const BIG_Q = 2 / 3;
const ETA = 1;
const BETA = 1;

const STAGE_NAMES = ['Twisting the poles', 'Opening the ends', 'Letting the sheets cross', 'Passing through'];

/**
 * The numbers that drive the formulas at one moment. Progress 0 is the
 * sphere, 0.5 the half-way surface, 1 the sphere inside out. The second half
 * retraces the first with t reversed.
 */
function parameters(progress) {
  const tau = Math.min(Math.max(progress, 0), 1);
  const s = tau <= 0.5 ? tau : 1 - tau;
  const sign = tau <= 0.5 ? -1 : 1;
  const limit = 1 / BIG_Q;
  const a = 0.15, b = 0.27, c = 0.38, d = 0.5;
  if (s < a) {
    return { t: sign * limit, q: BIG_Q, xi: 0, alpha: 0, lambda: s / a, stage: 0 };
  }
  if (s < b) {
    // Squared, so the surface starts to move gently: the closing-up
    // map depends on √α.
    const u = (s - a) / (b - a);
    return { t: sign * limit, q: BIG_Q, xi: u * u, alpha: u * u, lambda: 1, stage: 1 };
  }
  if (s < c) {
    const u = (s - b) / (c - b);
    return { t: sign * limit, q: BIG_Q * (1 - u), xi: 1, alpha: 1, lambda: 1, stage: 2 };
  }
  const u = (s - c) / (d - c);
  return { t: sign * limit * (1 - u), q: 0, xi: 1, alpha: 1, lambda: 1, stage: 3 };
}

/** Where a point of the sphere is, turned so that the poles are up and down;
    written into `out` at `at`. */
function point(theta, phi, m, out, at) {
  const c = Math.cos(theta), s = Math.sin(theta);
  const cn = c * c;
  const t = m.t;

  if (m.lambda < 1) {
    // The last stage, written so that nothing is divided by cos θ.
    const g = m.lambda * cn + (1 - m.lambda);
    const ax = t * g * Math.cos(phi) - m.lambda * OMEGA * s * Math.sin(phi);
    const ay = t * g * Math.sin(phi) + m.lambda * OMEGA * s * Math.cos(phi);
    const size = t * t * g * g + m.lambda * m.lambda * OMEGA * OMEGA * s * s;
    const scale = ETA ** KAPPA * c / size ** (1 - KAPPA);
    const zc = m.lambda * (OMEGA * s * (Math.sin(N * phi) - m.q * t) * cn - (t / N) * Math.cos(N * phi) * cn * cn)
      - (1 - m.lambda) * ETA ** (1 + KAPPA) * t * Math.abs(t) ** (2 * KAPPA) * s;
    out[at] = scale * ax;
    out[at + 1] = -(zc / ETA) / size;
    out[at + 2] = -scale * ay;
    return;
  }

  // The twisted cylinder of straight lines.
  const p = 1 - Math.abs(m.q * t);
  const h = OMEGA * s / Math.max(cn, 1e-12);
  const x = t * Math.cos(phi) + p * Math.sin((N - 1) * phi) - h * Math.sin(phi);
  const y = t * Math.sin(phi) + p * Math.cos((N - 1) * phi) + h * Math.cos(phi);
  const z = h * Math.sin(N * phi) - (t / N) * Math.cos(N * phi) - m.q * t * h;

  // Damping at large distances.
  const denominator = m.xi + ETA * (x * x + y * y);
  const shrink = denominator ** -KAPPA;
  const x1 = x * shrink, y1 = y * shrink, z1 = z / denominator;

  // Closing the two ends: a relative of stereographic projection.
  const rho = x1 * x1 + y1 * y1;
  const gamma = 2 * Math.sqrt(m.alpha * BETA);
  const spread = Math.exp(gamma * z1) / (m.alpha + BETA * rho);
  const lift = gamma < 1e-9 ? z1 : Math.expm1(gamma * z1) / gamma;
  const z2 = (m.alpha - BETA * rho) / (m.alpha + BETA * rho) * lift
    + (gamma / 2) * (1 - rho) / ((m.alpha + BETA * rho) * (m.alpha + BETA));
  out[at] = x1 * spread;
  out[at + 1] = z2;
  out[at + 2] = -y1 * spread;
}

// MARK: The world

// Indices into the state's values.
const PROGRESS = 0;
const PLAY = 1;
const SPEED = 29;
const SLATS = 2;
const CUT = 3;
const GRID = 4;

const ROWS = 96;
const COLUMNS = 192;

const defaults = newState();
defaults.values[GRID] = 1;
defaults.values[PLAY] = 1;
defaults.values[SPEED] = 1;
defaults.yaw = 0.5;
defaults.pitch = -0.4;
defaults.cameraDistance = 4.4;

/** The progress shown: the slider's, or a slow back-and-forth when playing. */
function shownProgress(state) { return state.values[PROGRESS]; }

const VERTEX_COUNT = (ROWS + 1) * (COLUMNS + 1);
const points = new Float64Array(3 * VERTEX_COUNT);
// The explorer's point is a small white ball, kept after the surface.
const BALL_STACKS = 8;
const BALL_SLICES = 12;
const BALL_VERTICES = (BALL_STACKS + 1) * (BALL_SLICES + 1);
const vertices = new Float32Array(8 * (VERTEX_COUNT + BALL_VERTICES));
const indices = new Uint32Array(6 * ROWS * COLUMNS);
for (let i = 0, n = 0; i < ROWS; i += 1) {
  for (let j = 0; j < COLUMNS; j += 1) {
    const a = i * (COLUMNS + 1) + j;
    const b = a + 1;
    const c = a + COLUMNS + 1;
    const d = c + 1;
    indices.set([a, c, b, b, c, d], n);
    n += 6;
  }
}
// The same triangles, and then the ball's.
const indicesWithBall = new Uint32Array(indices.length + 6 * BALL_STACKS * BALL_SLICES);
indicesWithBall.set(indices);
for (let i = 0, n = indices.length; i < BALL_STACKS; i += 1) {
  for (let j = 0; j < BALL_SLICES; j += 1) {
    const a = VERTEX_COUNT + i * (BALL_SLICES + 1) + j;
    const c = a + BALL_SLICES + 1;
    indicesWithBall.set([a, c, a + 1, a + 1, c, c + 1], n);
    n += 6;
  }
}
const surfaceWithBall = { vertices, indices: indicesWithBall };
/** The progress the vertices were last worked out for. */
let meshProgress = null;
const ballCentre = [0, 0, 0];

// Choose a visible handle on the near side, including on the self-intersecting
// halfway surface. The grip scrubs the regular homotopy in either direction.
function handle(s) {
  const m = parameters(s.values[PROGRESS]);
  const eye = Camera.rotate([0, 0, 1], s.yaw, s.pitch);
  let score = -Infinity, result;
  for (let i = -6; i <= 6; i++) {
    for (let j = 0; j < 24; j++) {
      const p = [];
      point(i * Math.PI / 14, j * Math.PI / 12, m, p, 0);
      const d = p[0] * eye[0] + p[1] * eye[1] + p[2] * eye[2];
      if (d > score) { score = d; result = { point: p, angles: [i * 180 / 14, j * 15] }; }
    }
  }
  return result;
}

function grips(s) {
  return [{ point: handle(s).point, radius: 0.15, move(state, d, screen) {
    state.values[PLAY] = 0;
    state.values[PROGRESS] = Math.max(0, Math.min(1, s.values[PROGRESS] - (screen ? screen[1] : d[1]) * 0.7));
  } }];
}

function mesh(state, probe, clock) {
  if (!probe) { probe = handle(state).angles; }
  const progress = shownProgress(state, clock);
  // The explorer's probe replaces the white grip while open.
  surfaceOnly(progress);
  point(probe[0] * Math.PI / 180, probe[1] * Math.PI / 180, parameters(progress), ballCentre, 0);
  for (let i = 0; i <= BALL_STACKS; i += 1) {
    const theta = -Math.PI / 2 + Math.PI * i / BALL_STACKS;
    for (let j = 0; j <= BALL_SLICES; j += 1) {
      const phi = 2 * Math.PI * j / BALL_SLICES;
      const n = [Math.cos(theta) * Math.cos(phi), Math.sin(theta), Math.cos(theta) * Math.sin(phi)];
      vertices.set([ballCentre[0] + n[0] * 0.045, ballCentre[1] + n[1] * 0.045, ballCentre[2] + n[2] * 0.045, -1, n[0], n[1], n[2], 0],
        8 * (VERTEX_COUNT + i * (BALL_SLICES + 1) + j));
    }
  }
  surfaceWithBall.revision = `${progress}|${probe[0]},${probe[1]}`;
  return surfaceWithBall;
}

/** Works the surface out for a progress, unless it already stands. */
function surfaceOnly(progress) {
  // A surface that is holding still is not worked out again.
  if (progress === meshProgress) { return; }
  meshProgress = progress;
  const m = parameters(progress);
  // The very poles are left out by a hair; the formulas divide by cos θ.
  const edge = 0.002;
  for (let i = 0; i <= ROWS; i += 1) {
    // Rows crowd toward the poles, where the surface is stretched most.
    const along = 2 * i / ROWS - 1;
    const theta = (Math.PI / 2 - edge) * (1.5 * along - 0.5 * along * along * along);
    for (let j = 0; j <= COLUMNS; j += 1) {
      point(theta, 2 * Math.PI * j / COLUMNS, m, points, 3 * (i * (COLUMNS + 1) + j));
    }
  }
  for (let i = 0; i <= ROWS; i += 1) {
    for (let j = 0; j <= COLUMNS; j += 1) {
      // Normals from neighbouring points; longitude wraps round.
      const up = 3 * (Math.min(i + 1, ROWS) * (COLUMNS + 1) + j);
      const down = 3 * (Math.max(i - 1, 0) * (COLUMNS + 1) + j);
      const east = 3 * (i * (COLUMNS + 1) + (j === COLUMNS ? 1 : j + 1));
      const west = 3 * (i * (COLUMNS + 1) + (j === 0 ? COLUMNS - 1 : j - 1));
      const ax = points[up] - points[down], ay = points[up + 1] - points[down + 1], az = points[up + 2] - points[down + 2];
      const bx = points[east] - points[west], by = points[east + 1] - points[west + 1], bz = points[east + 2] - points[west + 2];
      let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      const length = Math.hypot(nx, ny, nz);
      if (length > 1e-14) {
        nx /= length;
        ny /= length;
        nz /= length;
      } else {
        nx = 0;
        ny = 1;
        nz = 0;
      }
      const index = i * (COLUMNS + 1) + j;
      const at = 8 * index;
      vertices[at] = points[3 * index];
      vertices[at + 1] = points[3 * index + 1];
      vertices[at + 2] = points[3 * index + 2];
      vertices[at + 3] = i / ROWS;
      vertices[at + 4] = nx;
      vertices[at + 5] = ny;
      vertices[at + 6] = nz;
      vertices[at + 7] = j / COLUMNS;
    }
  }
}

const three = value => Format.number(value, 3);

// MARK: Guided tour

function at(base, value) {
  const s = copyState(base);
  s.values[PROGRESS] = value;
  s.values[PLAY] = 0;
  return s;
}

const tour = [
  {
    title: 'The challenge',
    body: `
      Here is a sphere, gold outside and violet inside. The challenge
      is to turn it inside out, so that the violet is outside.

      The sphere is made of something that can stretch and bend as much
      as you like, and can even pass through itself like a ghost. Two
      things are forbidden: you may not tear it, and you may never make
      a sharp crease.`,
    tryIt: 'See inside → Cut away, to check the inside is violet',
    build(base) {
      const whole = at(base, 0);
      whole.yaw = 0.3;
      const open = copyState(whole);
      open.values[CUT] = 0.3;
      open.yaw = 1.2;
      return [keyframe(whole, 2.5, 1.0), keyframe(open, 7.0)];
    },
  },
  {
    title: 'Why it seems impossible',
    body: `
      The obvious way is to push the top down through the bottom. But
      that leaves a loop round the middle which tightens into a sharp
      crease. Forbidden.

      Try the same game with a circle in a plane: turn it inside out
      without a kink. It cannot be done. A circle's tangent turns once
      anticlockwise as you go round, and no smooth motion can change
      that to clockwise. So in 1958, when Stephen Smale proved that a
      sphere can be everted, his own adviser did not believe it.`,
    build(base) {
      const s = at(base, 0);
      s.values[CUT] = 0.3;
      s.yaw = 1.2;
      const turned = copyState(s);
      turned.yaw = 2.0;
      return [keyframe(s, 2.0, 0.5), keyframe(turned, 8.0)];
    },
  },
  {
    title: 'Twist the caps',
    body: `
      Smale's proof showed that a way exists without showing one. It
      took years for anyone to find an eversion that could be watched.
      This one was published in 2017 and is given entirely by formulas.

      It starts by turning the two polar caps against each other and
      pushing them through each other. Violet appears on the outside
      where the surface has passed through itself, but nothing has been
      creased.`,
    tryIt: 'Eversion → Progress, from 0 to 0.15',
    explore: 'Follow one point through the formulas.',
    build(base) {
      const start = at(base, 0);
      start.pitch = -0.7;
      const end = at(base, 0.15);
      end.pitch = -0.7;
      end.yaw = 1.2;
      return [keyframe(start, 2.5, 0.5), keyframe(end, 12.0)];
    },
  },
  {
    title: 'Open it out',
    body: `
      Next the surface is opened into something like a tunnel with a
      twist in it, and its sheets are let cross one another.

      Slats have been cut in it here so you can see the layers. The
      lines on the surface are the sphere's own latitude and longitude,
      carried along: they show where it is being stretched, and that
      it is never pinched to a point or folded flat.`,
    tryIt: 'See inside → Slats',
    build(base) {
      const start = at(base, 0.15);
      start.values[SLATS] = 8;
      start.yaw = 0.4;
      const end = at(base, 0.38);
      end.values[SLATS] = 8;
      end.yaw = 1.4;
      end.pitch = -0.6;
      return [keyframe(start, 2.5, 0.5), keyframe(end, 14.0)];
    },
  },
  {
    title: 'Half-way',
    body: `
      This is the middle of the eversion. Look at it from above and
      from below: the two views are the same shape, with gold and
      violet exchanged. Neither side is the outside any more.

      At the very centre four sheets of the surface pass through one
      point. It has been proved that every eversion of the sphere must
      have a moment like that.`,
    tryIt: 'Eversion → Progress at 0.5',
    build(base) {
      const above = at(base, 0.5);
      above.pitch = -1.2;
      above.yaw = 0.2;
      const below = copyState(above);
      below.pitch = 1.2;
      below.yaw = 0.2 + Math.PI / 2;
      return [keyframe(above, 4.0, 2.5), keyframe(below, 9.0)];
    },
  },
  {
    title: 'Through, and back out',
    body: `
      From the half-way surface the rest is easy: do everything again
      in reverse, with gold and violet exchanged.

      The sheets uncross, the tunnel closes, the caps untwist. What
      is left is a round sphere with the violet side out. Not one
      point was torn from its neighbours, and there was never a crease.`,
    tryIt: 'Eversion → Progress, from 0.5 to 1',
    build(base) {
      const start = at(base, 0.5);
      start.yaw = 0.5;
      const end = at(base, 1.0);
      end.yaw = 2.2;
      return [keyframe(start, 2.5, 0.5), keyframe(end, 22.0)];
    },
  },
  {
    title: 'The whole thing',
    body: `
      Here it is from start to finish, without stopping.

      The secret is in the twist. A plain push-through creases because
      the loop round the middle has nowhere to go. Here the surface is
      first given a twist, which is free in three dimensions, and the
      twist is what lets the loop slide through itself instead of
      tightening.`,
    tryIt: 'Eversion → Play',
    build(base) {
      const start = at(base, 0);
      start.yaw = 0.3;
      const end = at(base, 1);
      end.yaw = 2.6;
      return [keyframe(start, 2.0, 0.5), keyframe(end, 30.0)];
    },
  },
  {
    title: 'How the picture is drawn',
    body: `
      Most worlds in this app are drawn from a formula evaluated
      at every pixel. This surface moves and passes through itself, so
      it is drawn the older way: about nineteen thousand points of the
      sphere are run through the eversion formulas, joined into
      triangles, and painted gold or violet according to which face is
      toward you.

      Each point keeps its latitude and longitude from start to finish.`,
    explore: 'The explorer runs one point through the formulas, step by step.',
    build(base) {
      const s = at(base, 0.3);
      s.values[SLATS] = 0;
      s.yaw = 0.8;
      return [keyframe(s, 4.0)];
    },
  },
  {
    title: 'Your turn',
    body: `
      Move Progress slowly and stop wherever something puzzling
      happens. Turn the surface round, cut slats in it, cut it open.
      Or turn on Play and watch it go back and forth.

      The address of this page always holds the view on screen, so a
      copied link brings anyone to the very same spot.`,
    build: base => [keyframe(base, 3.0)],
  },
];

// MARK: Explorer

/** Every step of the computation for one point, kept for display:
    EversionMath.trace in the app. */
function trace(theta, phi, m) {
  const c = Math.cos(theta), s = Math.sin(theta);
  const cn = c * c;
  const t = m.t;
  if (m.lambda < 1) {
    const g = m.lambda * cn + (1 - m.lambda);
    const ax = t * g * Math.cos(phi) - m.lambda * OMEGA * s * Math.sin(phi);
    const ay = t * g * Math.sin(phi) + m.lambda * OMEGA * s * Math.cos(phi);
    const size = t * t * g * g + m.lambda * m.lambda * OMEGA * OMEGA * s * s;
    const scale = ETA ** KAPPA * c / size ** (1 - KAPPA);
    const zc = m.lambda * (OMEGA * s * (Math.sin(N * phi) - m.q * t) * cn - (t / N) * Math.cos(N * phi) * cn * cn)
      - (1 - m.lambda) * ETA ** (1 + KAPPA) * t * Math.abs(t) ** (2 * KAPPA) * s;
    return { h: null, ruled: [ax, ay, zc], damped: null, closed: [scale * ax, scale * ay, -(zc / ETA) / size] };
  }
  const p = 1 - Math.abs(m.q * t);
  const h = OMEGA * s / Math.max(cn, 1e-12);
  const x = t * Math.cos(phi) + p * Math.sin((N - 1) * phi) - h * Math.sin(phi);
  const y = t * Math.sin(phi) + p * Math.cos((N - 1) * phi) + h * Math.cos(phi);
  const z = h * Math.sin(N * phi) - (t / N) * Math.cos(N * phi) - m.q * t * h;
  const denominator = m.xi + ETA * (x * x + y * y);
  const shrink = denominator ** -KAPPA;
  const x1 = x * shrink, y1 = y * shrink, z1 = z / denominator;
  const rho = x1 * x1 + y1 * y1;
  const gamma = 2 * Math.sqrt(m.alpha * BETA);
  const spread = Math.exp(gamma * z1) / (m.alpha + BETA * rho);
  const lift = gamma < 1e-9 ? z1 : Math.expm1(gamma * z1) / gamma;
  const z2 = (m.alpha - BETA * rho) / (m.alpha + BETA * rho) * lift
    + (gamma / 2) * (1 - rho) / ((m.alpha + BETA * rho) * (m.alpha + BETA));
  return { h, ruled: [x, y, z], damped: [x1, y1, z1], closed: [x1 * spread, y1 * spread, z2] };
}

/** What the explorer says about one point of the sphere: EversionWorld.report in the app. */
function explorerReport(latitude, longitude, state) {
  const m = parameters(state.values[PROGRESS]);
  const theta = latitude * Math.PI / 180;
  const phi = longitude * Math.PI / 180;
  const found = trace(theta, phi, m);
  const v2 = v => Format.vector(v, 2);
  const p = 1 - Math.abs(m.q * m.t);
  const rows = [];
  if (found.h !== null) {
    rows.push({
      id: 1, cells: ['1', 'height on the cylinder', three(found.h)], workedTitle: 'Onto the cylinder, worked',
      worked: [['sin θ', three(Math.sin(theta))], ['cos² θ', three(Math.cos(theta) ** 2)], ['h = ω sin θ ⁄ cos² θ', three(found.h)]],
      note: 'The sphere without its two poles is a cylinder. Latitude becomes a height h that runs off to infinity as the point nears a pole; longitude φ is unchanged.',
    }, {
      id: 2, cells: ['2', 'on the ruled surface', v2(found.ruled)], workedTitle: 'The ruled surface, worked',
      worked: [
        ['t, p, q', `${three(m.t)}, ${three(p)}, ${three(m.q)}`],
        ['x = t cos φ + p sin φ − h sin φ', three(found.ruled[0])],
        ['y = t sin φ + p cos φ + h cos φ', three(found.ruled[1])],
        ['z = h sin 2φ − ½t cos 2φ − qth', three(found.ruled[2])],
      ],
      note: 'For a fixed longitude these are straight lines in h: the surface is swept out by a line that turns as φ goes round. As t passes from negative to positive the whole family of lines passes through itself, and that is the eversion. At t = 0 four sheets meet at one point.',
    }, {
      id: 3, cells: ['3', 'damped', v2(found.damped)], workedTitle: 'Damping, worked',
      worked: [
        ['s = ξ + η(x² + y²)', three(m.xi + ETA * (found.ruled[0] ** 2 + found.ruled[1] ** 2))],
        ['x′ = x ⁄ s^¼', three(found.damped[0])],
        ['y′ = y ⁄ s^¼', three(found.damped[1])],
        ['z′ = z ⁄ s', three(found.damped[2])],
      ],
      note: 'The cylinder is infinite. This squeezes its far reaches so that the next step can close them up smoothly.',
    }, {
      id: 4, cells: ['4', 'closed up', v2(found.closed)], workedTitle: 'Closing the ends, worked',
      worked: [
        ['α, β', `${three(m.alpha)}, ${three(BETA)}`],
        ['γ = 2√(αβ)', three(2 * Math.sqrt(m.alpha * BETA))],
        ['x″', three(found.closed[0])],
        ['y″', three(found.closed[1])],
        ['z″', three(found.closed[2])],
      ],
      note: 'A relative of the map that flattens a globe onto a plane, run in reverse: it gathers each infinite end of the cylinder to a single point, which becomes a pole of the sphere again.',
    });
  } else {
    rows.push({
      id: 1, cells: ['1', 'twisted', v2(found.ruled)], workedTitle: 'Twisting the poles, worked',
      worked: [
        ['λ', three(m.lambda)], ['t', three(m.t)],
        ['x · cos² θ', three(found.ruled[0])], ['y · cos² θ', three(found.ruled[1])], ['z · cos⁴ θ', three(found.ruled[2])],
      ],
      note: 'In this first stage λ goes from 0 to 1. At λ = 0 the formulas give a plain sphere. As λ grows, the two caps are turned against each other and pushed through each other, which is allowed, until the surface matches the closed-up cylinder.',
    }, {
      id: 2, cells: ['2', 'closed up', v2(found.closed)], workedTitle: 'Position, worked',
      worked: [
        ['x″', three(found.closed[0])], ['y″', three(found.closed[1])], ['z″', three(found.closed[2])],
        ['distance from centre', three(Math.hypot(...found.closed))],
      ],
      note: 'At λ = 0 every point is at distance |t|^(−½) ≈ 0.816 from the centre: a sphere.',
    });
  }
  return {
    headline: STAGE_NAMES[m.stage] + (state.values[PROGRESS] > 0.5 ? ', reversed' : ''),
    details: [
      `t = ${three(m.t)}, q = ${three(m.q)}, λ = ${three(m.lambda)}, ξ = α = ${three(m.alpha)}.`,
      `The formulas are those of Adam and Witold Bednorz (2017). The point keeps its latitude ${Math.trunc(latitude)}° and longitude ${Math.trunc(longitude)}° throughout.`,
    ],
    tableTitle: 'From the sphere to the picture', columns: ['', 'step', 'value'], rows, markers: [],
  };
}

const explorer = {
  title: 'Point explorer',
  subtitle: 'Follow one point of the sphere',
  buttonTitle: 'Point explorer',
  blurb: 'The explorer takes one point of the sphere, by its latitude and longitude, and works out where the formulas put it at this moment, step by step.',
  pointTitle: 'Point on the sphere (white ball)',
  coordinates: [{ label: 'lat °', range: [-85, 85] }, { label: 'long °', range: [0, 360] }],
  moveHint: 'Left and right arrows change the longitude, up and down the latitude. The point keeps its latitude and longitude throughout; move Progress to see where the eversion carries it.',
  initialProbe: () => [30, 40, 0, 0],
  report: (probe, state) => explorerReport(probe[0], probe[1], state),
  move: (probe, right, up) => [Math.min(Math.max(probe[0] + up * 2, -85), 85), (probe[1] + right * 3 + 360) % 360, 0, 0],
};

export const world = {
  id: 'eversion',
  title: 'Sphere eversion',
  formula: 'Inside out, with no hole and no crease',
  summary: 'A sphere can be turned inside out if it may pass through itself but must never be torn or creased. It sounds impossible, and it took a proof to find out that it is not. Watch one way of doing it, and stop it anywhere.',
  fragment: FRAGMENT,
  defaults,
  cameraDistanceRange: [2.0, 14.0],
  paletteNames: ['Gold and violet', 'Red and blue', 'Chalk'],
  controlGroups: [
    group('Eversion', `
      Progress runs from 0, an ordinary sphere with its gold side
      out, to 1, the same sphere with its violet side out. At every
      moment in between the surface is smooth: it has no tear and
      no sharp fold, though it passes through itself.

      The second half is the first half run backwards and seen in a
      mirror, which is what makes the half-way surface special: at
      progress 0.5 neither side is favoured.`, [
      slider('Progress', PROGRESS, [0, 1], value => value.toFixed(3), state => state.values[PLAY] < 0.5),
      toggle('Play', PLAY),
      slider('Playback speed', SPEED, [0.25, 2], value => value.toFixed(2) + '×'),
      readout('Stage', state => {
        if (!(state.values[PLAY] < 0.5)) { return 'playing'; }
        const m = parameters(state.values[PROGRESS]);
        return STAGE_NAMES[m.stage] + (state.values[PROGRESS] > 0.5 ? ', reversed' : '');
      }),
      readout('t', state => (state.values[PLAY] > 0.5 ? '' : three(parameters(state.values[PROGRESS]).t))),
    ]),
    group('See inside', `
      The surface hides most of itself. Slats removes alternate
      strips running from pole to pole, the way the makers of the
      film Outside In did, so the layers behind show through the
      gaps. Cut away removes a wedge instead.

      Grid draws the sphere's own lines of latitude and longitude,
      which are carried along with the surface and show how it is
      being stretched and twisted.`, [
      slider('Slats', SLATS, [0, 16], value => (Math.round(value) === 0 ? 'Off' : String(Math.round(value)))),
      slider('Cut away', CUT, [0, 0.6], value => (value < 0.01 ? 'Off' : (value * 100).toFixed(0) + '%')),
      toggle('Grid', GRID),
    ]),
  ],
  viewNote: `
    Drag the white bead down to turn the sphere inside out or up to reverse. Drag elsewhere to orbit. Gold marks the side
    that began outside and violet the side that began inside, whichever
    way they now face.`,
  tour,
  explorer,
  shaderValues(state) {
    // What the mesh's shader reads: slats, the cut-away fraction, the grid.
    const values = new Array(32).fill(0);
    values[0] = Math.round(state.values[SLATS]);
    values[1] = state.values[CUT];
    values[2] = state.values[GRID] > 0.5 ? 1 : 0;
    return values;
  },
  discreteValues: new Set([PLAY, GRID]),
  mesh, grips,
  playback: { play: PLAY, speed: SPEED, value: PROGRESS, rate: 1 / 18, period: 2, bounce: true },
};
