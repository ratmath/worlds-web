// Conway's Game of Life with time drawn upward: each generation is one floor
// of a tower that can be walked round and into.
// This is Worlds/Dynamics/LifeTowerWorld.swift for the web: the same numbers
// and the same words.
import { newState, copyState, keyframe, group, picker, readout, slider, toggle } from './engine.js';
import { FRAGMENT } from './shaders/life-tower.js';

// Indices into the state's values.
const PATTERN = 0;
const RULE = 1;
const SHOWN = 2;
const HEIGHT = 3;
const FILL = 4;
const FROM = 5;
const COLOURING = 6;
const GLOW = 7;
const PLAYING = 8;
const PACE = 9;
const SEED = 10;

const defaults = newState();
defaults.values[PATTERN] = 1;
defaults.values[SHOWN] = 120;
defaults.values[HEIGHT] = 0.62;
defaults.values[FILL] = 0.94;
defaults.values[GLOW] = 1;
defaults.values[PACE] = 8;
defaults.values[SEED] = 1;
defaults.yaw = 0.75;
defaults.pitch = -0.42;
defaults.cameraDistance = 9.5;
defaults.focus = [0, 1.9, 0];

/** A copy of a state with some of its values and its camera changed. */
function at(base, values, camera = {}) {
  const state = Object.assign(copyState(base), camera);
  for (const [index, value] of Object.entries(values ?? {})) { state.values[index] = value; }
  return state;
}

const SIZE = 64;
// Keep one extra cell around the visible board for the explorer and the
// neighbour colours. Four 17-bit words fit a row exactly in four floats.
const ROWS = SIZE + 2;
const BITS = 17;
/** Cells kept beyond each edge of the picture, so gliders leave it freely. */
const MARGIN = 48;
const FIELD = SIZE + 2 * MARGIN;
const GENERATIONS = 160;

const RULES = [
  { name: 'Life', born: [3], stays: [2, 3] },
  { name: 'HighLife', born: [3, 6], stays: [2, 3] },
  { name: 'Day and Night', born: [3, 6, 7, 8], stays: [3, 4, 6, 7, 8] },
  { name: 'Seeds', born: [2], stays: [] },
];

/** Starting patterns: rows of cells, and where their corners go. */
const PATTERNS = [
  { name: 'Four gliders', parts: [
    [6, 6, '.O.', '..O', 'OOO'], [54, 8, '.O.', 'O..', 'OOO'], [8, 54, 'OOO', '..O', '.O.'], [52, 40, 'OOO', 'O..', '.O.']] },
  { name: 'Glider gun', parts: [[2, 4,
    '........................O...........', '......................O.O...........',
    '............OO......OO............OO', '...........O...O....OO............OO',
    'OO........O.....O...OO..............', 'OO........O...O.OO....O.O...........',
    '..........O.....O.......O...........', '...........O...O....................',
    '............OO......................']] },
  { name: 'R-pentomino', parts: [[31, 31, '.OO', 'OO.', '.O.']] },
  { name: 'Pulsar and friends', parts: [
    [25, 25, '..OOO...OOO..', '.............', 'O....O.O....O', 'O....O.O....O', 'O....O.O....O', '..OOO...OOO..',
      '.............', '..OOO...OOO..', 'O....O.O....O', 'O....O.O....O', 'O....O.O....O', '.............', '..OOO...OOO..'],
    [8, 12, 'OOO'], [48, 10, 'OO', 'OO'], [10, 48, '.OOO', 'OOO.'], [46, 50, '..O....O..', 'OO.OOOO.OO', '..O....O..'], [2, 30, '.O..O', 'O....', 'O...O', 'OOOO.']] },
  { name: 'Acorn', parts: [[28, 30, '.O.....', '...O...', 'OO..OOO']] },
  { name: 'Random soup', parts: [] },
];

const patternIndex = state => Math.min(Math.max(Math.round(state.values[PATTERN]), 0), PATTERNS.length - 1);
const ruleIndex = state => Math.min(Math.max(Math.round(state.values[RULE]), 0), RULES.length - 1);

/** Four-byte random numbers from a seed, the same here and in the app. */
function generator(seed) {
  let a = (seed * 2654435761 + 12345) >>> 0;
  return () => {
    a ^= a << 13; a >>>= 0;
    a ^= a >>> 17;
    a ^= a << 5; a >>>= 0;
    return a / 4294967296;
  };
}

let history = null;

/** Every generation of the game now chosen, worked out once and kept. */
function game(state) {
  const pattern = patternIndex(state), rule = ruleIndex(state), seed = Math.round(state.values[SEED]);
  const key = `${pattern}/${rule}/${pattern === 5 ? seed : 0}`;
  if (history?.key === key) { return history; }
  let now = new Uint8Array(FIELD * FIELD);
  for (const [x, z, ...rows] of PATTERNS[pattern].parts) {
    rows.forEach((row, j) => [...row].forEach((c, i) => { if (c === 'O') { now[(MARGIN + z + j) * FIELD + MARGIN + x + i] = 1; } }));
  }
  if (pattern === 5) {
    const random = generator(seed);
    for (let z = 20; z < 44; z += 1) {
      for (let x = 20; x < 44; x += 1) { now[(MARGIN + z) * FIELD + MARGIN + x] = random() < 0.35 ? 1 : 0; }
    }
  }
  const { born, stays } = RULES[rule];
  const next = [0, 1].map(alive => Uint8Array.from({ length: 9 }, (_, n) => ((alive ? stays : born).includes(n) ? 1 : 0)));
  const table = new Float32Array(4 * ROWS * GENERATIONS);
  const counts = [];
  for (let g = 0; g < GENERATIONS; g += 1) {
    let living = 0;
    for (let z = -1; z <= SIZE; z += 1) {
      for (let x = -1; x <= SIZE; x += 1) {
        if (now[(MARGIN + z) * FIELD + MARGIN + x]) {
          if (x >= 0 && z >= 0 && x < SIZE && z < SIZE) { living += 1; }
          table[4 * (g * ROWS + z + 1) + Math.floor((x + 1) / BITS)] += 2 ** ((x + 1) % BITS);
        }
      }
    }
    counts.push(living);
    const after = new Uint8Array(FIELD * FIELD);
    for (let z = 1; z + 1 < FIELD; z += 1) {
      for (let x = 1; x + 1 < FIELD; x += 1) {
        const i = z * FIELD + x;
        const n = now[i - FIELD - 1] + now[i - FIELD] + now[i - FIELD + 1] + now[i - 1] + now[i + 1]
          + now[i + FIELD - 1] + now[i + FIELD] + now[i + FIELD + 1];
        after[i] = next[now[i]][n];
      }
    }
    now = after;
  }
  history = { key, table, counts };
  return history;
}

function alive(state, x, z, g, border = 0) {
  if (x < -border || z < -border || g < 0 || x >= SIZE + border || z >= SIZE + border || g >= GENERATIONS) { return false; }
  const word = game(state).table[4 * (g * ROWS + z + 1) + Math.floor((x + 1) / BITS)];
  return (word >> ((x + 1) % BITS) & 1) === 1;
}

const topFloor = state => Math.min(Math.max(Math.floor(state.values[SHOWN] + 0.001), 1), GENERATIONS) - 1;

function explorerReport(probe, state, row) {
  const [x, z, g] = probe.map(Math.round);
  const rule = RULES[ruleIndex(state)];
  const now = alive(state, x, z, g);
  const rows = [];
  const markers = [];
  const height = state.values[HEIGHT];
  const at = (cx, cz, cg) => [(cx + 0.5 - 32) / 16, (cg + 0.5) * height / 16, (cz + 0.5 - 32) / 16];
  // The nearest markers are the size of a cell, whatever the zoom.
  const size = 0.024 / (0.013 * state.cameraDistance);
  markers.push({ position: at(x, z, g), size: size * 1.3, color: now ? [1, 1, 1] : [0.35, 0.65, 1.0] });
  for (let step = 0; step < 10; step += 1) {
    const generation = g + step;
    if (generation >= GENERATIONS) { break; }
    const here = alive(state, x, z, generation);
    const near = [];
    for (let j = -1; j <= 1; j += 1) {
      for (let i = -1; i <= 1; i += 1) {
        if ((i || j) && alive(state, x + i, z + j, generation, 1)) { near.push([i, j]); }
      }
    }
    const lives = (here ? rule.stays : rule.born).includes(near.length);
    if (step === 0) {
      for (const [i, j] of near) { markers.push({ position: at(x + i, z + j, g), size, color: [1.0, 0.72, 0.15] }); }
    }
    const line = [-1, 0, 1].map(j => [-1, 0, 1].map(i => (alive(state, x + i, z + j, generation, 1) ? '●' : '·')).join(' '));
    rows.push({
      id: step,
      cells: [String(generation), here ? 'alive' : 'dead', String(near.length), lives ? 'alive' : 'dead'],
      workedTitle: `Generation ${generation}, worked`,
      worked: [
        ['row behind', line[0]], ['its own row', line[1]], ['row in front', line[2]],
        ['live neighbours', String(near.length)],
        [here ? 'stays alive with' : 'comes alive with', (here ? rule.stays : rule.born).join(' or ') || 'none'],
        ['so next it is', lives ? 'alive' : 'dead'],
      ],
      note: here
        ? (lives ? 'It has company, but not a crowd, and lives on.' : (near.length < 2 ? 'Too few neighbours: it dies.' : 'It dies of overcrowding, or because the rule says so.'))
        : (lives ? 'Just the right number of neighbours: a cell is born.' : 'Nothing happens in an empty cell without the right number of neighbours.'),
    });
  }
  return {
    headline: rows.length ? `${now ? 'Alive' : 'Dead'}, with ${rows[0].cells[2]} live neighbour${rows[0].cells[2] === '1' ? '' : 's'}: next it is ${rows[0].cells[3]}` : 'Past the last generation',
    details: [
      `Cell (${x}, ${z}) at generation ${g}. Its live neighbours are marked in gold.`,
      `The rule is ${rule.name}: a dead cell comes alive with ${rule.born.join(', ')} live neighbours, and a live one stays alive with ${rule.stays.join(', ') || 'none'}.`,
    ],
    tableTitle: 'The same cell in generations to come', columns: ['generation', 'now', 'neighbours', 'next'], rows, markers,
  };
}

// MARK: Guided tour

const tour = [
  {
    title: 'One floor for each moment',
    body: `
      This tower is a game that plays itself. The bottom floor is a
      board of cells, some alive and some dead. Each floor above is the
      same board one step later, and the glowing one at the top is now.

      The rule is short. A dead cell with exactly three live neighbours
      comes alive. A live cell with two or three stays alive. All others
      die. Watch the floors go up.`,
    tryIt: 'Tower → Build',
    explore: 'The explorer counts the neighbours of any cell.',
    build: base => [
      keyframe(at(base, { [PATTERN]: 2, [SHOWN]: 1 }, { yaw: 0.75, pitch: -0.75, cameraDistance: 5, focus: [0, 0.2, 0] }), 3, 1),
      keyframe(at(base, { [PATTERN]: 2, [SHOWN]: 110 }, { yaw: 1.6, pitch: -0.4, cameraDistance: 9, focus: [0, 1.9, 0] }), 16),
    ],
  },
  {
    title: 'A walk becomes a beam',
    body: `
      Here are four gliders. A glider is five cells which, after four
      steps, make the same shape again one cell along, so it walks
      across the board.

      In the tower a walk is a slanting beam, twisted like a rope with
      one turn for every four floors. It cannot lean over much further:
      nothing in the Game of Life can travel faster than one cell for
      each step, and a glider goes at a quarter of that, slantwise.`,
    tryIt: 'Game → Start with, Four gliders',
    build: base => [
      keyframe(at(base, { [PATTERN]: 0, [SHOWN]: 30 }, { yaw: 0.7, pitch: -0.5, cameraDistance: 7, focus: [0, 0.8, 0] }), 4),
      keyframe(at(base, { [PATTERN]: 0, [SHOWN]: 90 }, { yaw: 1.5, pitch: -0.3, cameraDistance: 8, focus: [0, 1.6, 0] }), 12),
      keyframe(at(base, { [PATTERN]: 0, [SHOWN]: 150 }, { yaw: 2, pitch: -0.35, cameraDistance: 10, focus: [0, 2.4, 0] }), 6),
    ],
  },
  {
    title: 'Pillars and lattices',
    body: `
      Things that never change become plain pillars, like the block of
      four cells at one corner. Things that repeat become lattices. The
      row of three that flips between lying and standing makes a stack
      of crossed bars, and the large one in the middle, the pulsar,
      comes round every three steps.

      In a tower you see the whole life of a thing at once, and its
      rhythm is a pattern in the brickwork.`,
    tryIt: 'Game → Start with, Pulsar and friends',
    build: base => [
      keyframe(at(base, { [PATTERN]: 3, [SHOWN]: 40 }, { yaw: 0.4, pitch: -0.5, cameraDistance: 7.5, focus: [0, 0.8, 0] }), 4),
      keyframe(at(base, { [PATTERN]: 3, [SHOWN]: 60 }, { yaw: 1.9, pitch: -0.25, cameraDistance: 6, focus: [0, 1.1, 0] }), 14),
    ],
  },
  {
    title: 'A gun',
    body: `
      Conway offered fifty dollars to anyone who could show that a
      pattern can grow for ever. In 1970 Bill Gosper and his friends won
      it with this. Two clumps shuttle back and forth between two
      blocks, and each time they meet, a glider flies out.

      The gliders make a row of parallel beams, one every thirty floors.
      Streams of gliders can be crossed and made to carry signals, and
      from such parts whole computers have been built in the Game of
      Life.`,
    tryIt: 'Game → Start with, Glider gun',
    build: base => [
      keyframe(at(base, { [PATTERN]: 1, [SHOWN]: 30 }, { yaw: 0.6, pitch: -0.6, cameraDistance: 7, focus: [0, 0.6, -0.6] }), 3),
      keyframe(at(base, { [PATTERN]: 1, [SHOWN]: 160 }, { yaw: 1.3, pitch: -0.3, cameraDistance: 9.5, focus: [0, 2.6, 0] }), 18),
    ],
  },
  {
    title: 'In among the beams',
    body: `
      Come inside. All that you see round you was settled by the bottom
      floor and the rule: there is no chance in it anywhere.

      But there is no short cut either. To know what a floor far up
      looks like, there is in general no way but to build every floor
      beneath it.`,
    tryIt: 'Zoom in, and drag',
    build: base => [
      keyframe(at(base, { [PATTERN]: 1, [SHOWN]: 160, [GLOW]: 0 }, { yaw: 2.3, pitch: 0.35, cameraDistance: 2.4, focus: [0.3, 1.6, 0] }), 9, 1),
      keyframe(at(base, { [PATTERN]: 1, [SHOWN]: 160, [GLOW]: 0 }, { yaw: 3.6, pitch: -0.15, cameraDistance: 2.6, focus: [0.6, 2.8, 0.6] }), 12),
    ],
  },
  {
    title: 'Three cells and two',
    body: `
      This tower grew from five cells in the shape of a letter r. It
      looks as if it would settle at once. It takes 1,103 steps, and
      leaves blocks, blinkers and six gliders behind.

      The colours here show each cell's fate: teal if it will still be
      alive at the next step, coral if it is about to die. The settled
      parts turn teal, and the coral shows where something is still
      going on.`,
    tryIt: 'Tower → Colours show, Fate',
    build: base => [keyframe(at(base, { [PATTERN]: 2, [SHOWN]: 160, [COLOURING]: 1 }, { yaw: 2.6, pitch: -0.3, cameraDistance: 9.5, focus: [0, 2.7, 0] }), 14)],
  },
  {
    title: 'Your turn',
    body: `
      Choose a start, or a number for a random soup, and press Build.
      Change the rule and see which kinds of tower it makes: in HighLife
      there is a pattern that copies itself, and Seeds explodes from
      almost anything.

      The cell explorer counts the neighbours of one cell and follows it
      up through ten floors. Every group of controls has an ⓘ note.`,
    explore: 'Choose a cell and follow it up the tower.',
    build: base => [keyframe(at(base, { [SHOWN]: 120 }), 4)],
  },
];

// MARK: Explorer

const explorer = {
  title: 'Cell explorer',
  subtitle: 'Why a cell lives or dies',
  buttonTitle: 'Cell explorer',
  blurb: 'The explorer takes one cell on one floor, counts its live neighbours, applies the rule, and follows the same cell up through the next ten floors.',
  pointTitle: 'Cell and generation',
  coordinates: [{ label: 'across', range: [0, 63] }, { label: 'deep', range: [0, 63] }, { label: 'floor', range: [0, 159] }],
  moveHint: 'Arrow keys move the cell across the board. Change the floor to go up and down in time.',
  initialProbe: state => [26, 10, topFloor(state), 0],
  report: (probe, state, row) => explorerReport([probe[0], probe[1], probe[2]], state, row),
  move: (probe, right, up) => [Math.min(Math.max(Math.round(probe[0] + right), 0), 63), Math.min(Math.max(Math.round(probe[1] - up), 0), 63), probe[2], 0],
};

export const world = {
  id: 'life-tower',
  title: 'Game of Life tower',
  formula: 'Born with 3 neighbours, stays with 2 or 3',
  summary: 'Conway\'s Game of Life is played on a flat board, one generation after another. Stack the generations up and time becomes height: still things turn into pillars, blinking things into lattices, and gliders into beams that slant across the tower.',
  fragment: FRAGMENT,
  defaults,
  cameraDistanceRange: [0.4, 22],
  paletteNames: ['Enamel', 'Plaster'],
  controlGroups: [
    group('Game', `
      The board is a grid of cells, each alive or dead. At every step
      each cell counts its eight neighbours. A dead cell with exactly
      three live neighbours comes alive, a live cell with two or three
      stays alive, and every other cell is dead at the next step. John
      Conway settled on this rule in 1970.

      That is all there is. Nobody moves the pieces. The other rules
      differ only in the numbers: HighLife also lets six neighbours give
      birth, Day and Night treats live and dead alike, and in Seeds
      nothing survives but two neighbours give birth.`, [
      picker('Start with', PATTERN, ['Four gliders', 'Glider gun', 'R-pentomino', 'Pulsar and friends', 'Acorn', 'Random soup']),
      picker('Rule', RULE, ['Life (3 / 2, 3)', 'HighLife (3, 6 / 2, 3)', 'Day and Night', 'Seeds (2 / none)']),
      slider('Soup number', SEED, [1, 60], value => String(Math.round(value)),
        state => patternIndex(state) === 5),
      readout('Alive on the top floor', state => String(game(state).counts[topFloor(state)])),
    ]),
    group('Tower', `
      Each floor of the tower is the board at one generation, with the
      first at the bottom. Build raises it floor by floor, and the
      glowing floor on top is the game as you would see it played.

      A block is alive because of the nine cells just below it and
      nothing else, so the tower holds itself up: a cell with nothing
      under or near it cannot appear. Start from floor cuts away the
      early generations, to look in from below.

      Colours can show the generation, or whether a cell will be alive
      at the next step (teal) or not (coral), or how many live
      neighbours it has.`, [
      toggle('Build', PLAYING),
      slider('Generations', SHOWN, [1, 160], value => String(Math.round(value))),
      slider('Floors a second', PACE, [1, 30], value => String(Math.round(value))),
      slider('Start from floor', FROM, [0, 150], value => String(Math.round(value))),
      slider('Floor height', HEIGHT, [0.15, 1.6], value => value.toFixed(2)),
      slider('Block size', FILL, [0.4, 1], value => value.toFixed(2)),
      picker('Colours show', COLOURING, ['Generation', 'Fate', 'Neighbours']),
      toggle('Light the newest floor', GLOW),
    ]),
  ],
  viewNote: `
    Drag to go round the tower, and zoom to go in among the beams.
    Double-click a block to fly to it. The board goes on beyond its
    edges, so what leaves it does not bounce back.`,
  tour,
  explorer,
  discreteValues: new Set([PATTERN, RULE, COLOURING, GLOW, PLAYING, SEED]),
  /** For flying to a block that is tapped: how far p is from the nearest. */
  distance(p, state) {
    const height = state.values[HEIGHT];
    const x = p[0] * 16 + 32, z = p[2] * 16 + 32, g = p[1] * 16 / height;
    const top = topFloor(state) + 1;
    const out = Math.max(-x, x - SIZE, -z, z - SIZE, -g, g - top) / 16;
    if (out > 0.03) { return out * Math.min(height, 1); }
    let best = 1;
    for (let i = -1; i <= 1; i += 1) {
      for (let j = -1; j <= 1; j += 1) {
        for (let k = -1; k <= 1; k += 1) {
          const c = [Math.floor(x) + i, Math.floor(g) + j, Math.floor(z) + k];
          if (c[1] >= state.values[FROM] - 0.5 && c[1] < top && alive(state, c[0], c[2], c[1])) {
            const q = [Math.abs(x - c[0] - 0.5) - 0.48, (Math.abs(g - c[1] - 0.5) - 0.48) * height, Math.abs(z - c[2] - 0.5) - 0.48];
            best = Math.min(best, Math.hypot(...q.map(v => Math.max(v, 0))) + Math.min(Math.max(...q), 0));
          }
        }
      }
    }
    return Math.min(best, 0.5) / 16;
  },
  shaderValues(state) {
    const v = state.values;
    return [v[SHOWN], v[HEIGHT], v[FILL], v[GLOW], GENERATIONS, v[FROM], Math.round(v[COLOURING])];
  },
  shaderData: state => game(state).table,
  advance(state, dt) {
    if (!(state.values[PLAYING] > 0.5)) { return false; }
    state.values[SHOWN] += dt * state.values[PACE];
    // At the top it waits a moment, and is then built again.
    if (state.values[SHOWN] >= GENERATIONS + 2 * state.values[PACE]) { state.values[SHOWN] = 1; }
    return true;
  },
  cameraBacksAwayWhenMoving: false,
};
