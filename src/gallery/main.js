import { sceneURL, mountTools, RenderQuality, reducedMotion } from '../site.js';
import { compileProgram, manageGraphics } from '../graphics.js';
// The art gallery page: drawing, walking, the address bar, the formula box,
// picture labels, the controls and the tour. The page's address after # is
// always the place on screen, in the same code the app's address bar takes.
import * as G from './logic.js';
import { VERTEX, FRAGMENT } from './shader.js';
import { TOUR } from './tour.js';
import { greet } from '../welcome.js';

const $ = id => document.getElementById(id);
const canvas = $('view');
const clamp = (value, lo, hi) => Math.min(Math.max(value, lo), hi);
const ZOOM_RANGE = [0.3, 1.6];

let scene = G.sceneAt(G.newPlace());
let dirty = true;
let tourIndex = null;
let animation = null;

const copyPlace = place => ({ ...place, design: { ...place.design, program: [...place.design.program] }, room: [...place.room] });

// MARK: Drawing

const gl = canvas.getContext('webgl2', { antialias: false, alpha: false });
let program = null;
const uniforms = {};
const quality = new RenderQuality();
const graphics = manageGraphics(canvas, () => {
  if (!gl) { throw new Error('WebGL 2 is unavailable.'); }
  program = compileProgram(gl, VERTEX, FRAGMENT);
  for (const name of ['uResolution', 'uCamera', 'uV']) {
    uniforms[name] = gl.getUniformLocation(program, name);
  }
  gl.bindVertexArray(gl.createVertexArray());
}, () => { dirty = true; });

/** True while a finger or the mouse is turning the view: that counts as
    moving, so the picture stays quick to follow the hand. */
let looking = false;
canvas.addEventListener('pointerdown', () => { looking = true; });
for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  addEventListener(end, () => { if (looking) { looking = false; dirty = true; } });
}

function draw() {
  if (!graphics.ready || document.hidden) { return; }
  const ratio = quality.ratio(canvas, animation !== null || held.size > 0 || stroll !== null || looking);
  const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
  const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  gl.viewport(0, 0, width, height);
  gl.useProgram(program);
  gl.uniform2f(uniforms.uResolution, width, height);
  gl.uniform2f(uniforms.uCamera, scene.yaw, clamp(scene.pitch, -1.45, 1.45));
  gl.uniform4fv(uniforms.uV, G.shaderValues(scene));
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

// MARK: Moving between scenes

/** Everything that depends on the scene is brought up to date. */
function changed() {
  dirty = true;
  refreshBar();
  refreshLabel();
  refreshStudio();
  refreshControls();
  scheduleURL();
}

function arrive(next) {
  animation = null;
  stroll = null;
  scene = next;
  setFailure(null);
  changed();
}

/** Plays keyframes: the place jumps, the viewer glides. */
function animate(frames) {
  if (reducedMotion()) {
    const target = frames.at(-1)?.scene;
    if (target) { scene = { ...target, place: copyPlace(target.place) }; changed(); }
    animation = null;
    return;
  }
  animation = { frames, index: 0, from: null, began: null };
}

function stepAnimation(now) {
  if (!animation) { return; }
  const frame = animation.frames[animation.index];
  if (animation.from === null) {
    animation.from = { x: scene.x, z: scene.z, yaw: scene.yaw, pitch: scene.pitch, zoom: scene.zoom };
    animation.began = now;
    scene.place = copyPlace(frame.scene.place);
  }
  const elapsed = (now - animation.began) / 1000;
  const linear = frame.duration > 0 ? Math.min(elapsed / frame.duration, 1) : 1;
  const eased = linear * linear * (3 - 2 * linear);
  for (const key of ['x', 'z', 'yaw', 'pitch', 'zoom']) {
    scene[key] = animation.from[key] + (frame.scene[key] - animation.from[key]) * eased;
  }
  if (elapsed >= frame.duration + frame.hold) {
    animation.index += 1;
    animation.from = null;
    if (animation.index >= animation.frames.length) { animation = null; }
  }
  changed();
}

// MARK: The address, in the bar and in the URL

const addressInput = $('address');
const formulaInput = $('formula');
let urlTimer = null;

function setFailure(message) {
  $('failure').textContent = message ?? '';
  $('failure').hidden = !message;
}

function refreshBar() {
  $('bar').hidden = tourIndex !== null || Boolean(scene.studio);
  if (document.activeElement !== addressInput) { addressInput.value = G.addressText(scene); }
  $('formulaRow').hidden = G.kindOfFloor(scene.place.room[2]) !== G.FORMULA;
  $('formulaStatus').hidden = $('formulaRow').hidden;
  if (document.activeElement !== formulaInput) {
    formulaInput.value = G.formulaText(scene.place.design);
    const analysis = G.analyzeFormula(formulaInput.value);
    formulaInput.setAttribute('aria-invalid', String(!analysis.valid));
    $('formulaStatus').textContent = analysis.message;
  }
}

function scheduleURL() {
  if (urlTimer !== null) { return; }
  urlTimer = setTimeout(() => {
    urlTimer = null;
    const hash = '#' + G.addressText(scene, true);
    if (decodeHash(location.hash) !== hash || new URLSearchParams(location.search).has('tourStep')) { history.replaceState(null, '', sceneURL(hash)); }
  }, 250);
}

// Browsers may escape some characters of what follows #.
const decodeHash = hash => hash.replaceAll('%7E', '~').replaceAll('%7e', '~').replaceAll('%2A', '*').replaceAll('%2a', '*');

function go(text) {
  try {
    arrive(G.parseAddress(text, scene));
    addressInput.blur();
    return true;
  } catch (error) {
    if (!(error instanceof G.AddressError)) { throw error; }
    setFailure(error.message);
    return false;
  }
}

$('bar').addEventListener('submit', event => {
  event.preventDefault();
  go(addressInput.value);
});
addressInput.addEventListener('blur', refreshBar);
$('random').addEventListener('click', () => {
  const pick = () => Math.floor(Math.random() * 200001) - 100000;
  const place = copyPlace(scene.place);
  place.room = [pick(), pick(), place.room[2]];
  G.clearPicture(place);
  const next = G.sceneAt(place);
  arrive(next);
});
$('copy').addEventListener('click', async () => {
  const link = location.origin + location.pathname + '#' + G.addressText(scene, true);
  try {
    await navigator.clipboard.writeText(link);
    $('copy').textContent = '✓';
    setTimeout(() => { $('copy').textContent = '⧉'; }, 1500);
  } catch {
    setFailure('The link could not be copied; it is in the address bar of the browser.');
  }
});
window.addEventListener('hashchange', () => {
  const hash = decodeHash(location.hash);
  if (hash.length > 1 && hash !== '#' + G.addressText(scene, true)) { endTour(); go(hash); }
});

// The pictures change as the formula is typed, whenever it can be read.
formulaInput.addEventListener('input', () => {
  const steps = G.programOf(formulaInput.value);
  const analysis = G.analyzeFormula(formulaInput.value);
  formulaInput.setAttribute('aria-invalid', String(!analysis.valid));
  $('formulaStatus').textContent = analysis.message;
  if (!analysis.valid) {
    setFailure(null);
    return;
  }
  setFailure(null);
  scene.place.design = G.normalized({ ...scene.place.design, program: steps });
  changed();
});
formulaInput.addEventListener('blur', refreshBar);

// MARK: The label of a picture

function refreshLabel() {
  const caption = G.caption(scene.place);
  $('label').hidden = !caption || Boolean(scene.studio);
  if (!caption) { return; }
  $('labelTitle').textContent = caption.title;
  $('labelLines').replaceChildren(...caption.lines.map(line => {
    const p = document.createElement('p');
    p.textContent = line;
    return p;
  }));
  $('stepBack').hidden = tourIndex !== null;
  $('explore').hidden = tourIndex !== null;
}

$('explore').addEventListener('click', openStudio);

$('stepBack').addEventListener('click', () => {
  animation = null;
  G.clearPicture(scene.place);
  scene.pitch = 0;
  scene.zoom = 1;
  changed();
});

// MARK: The close-up of one picture

function openStudio() {
  if (tourIndex !== null) { return; }
  animation = null;
  stroll = null;
  held.clear();
  G.openStudio(scene);
  studioKind = null;
  changed();
}

function closeStudio() {
  if (!scene.studio) { return; }
  scene.studio = null;
  G.standSensibly(scene);
  changed();
  canvas.focus();
}

/** The scheme whose knobs are built, so they are built again only for another. */
let studioKind = null;

function buildKnobs(kind) {
  studioKind = kind;
  $('studioKnobs').replaceChildren(...G.knobs(kind).map((knob, i) => {
    if (knob.options) {
      const group = document.createElement('div');
      group.className = 'segmented';
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', knob.title);
      knob.options.forEach((option, value) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = option;
        button.dataset.knob = String(i);
        button.dataset.option = String(value);
        group.append(button);
      });
      return group;
    }
    const label = document.createElement('label');
    label.className = 'row';
    label.innerHTML = `<span class="title"></span><span class="value"></span>
      <input type="range" min="${knob.min}" max="${knob.max}" step="${knob.whole ? 1 : 'any'}">`;
    label.querySelector('.title').textContent = knob.title;
    label.querySelector('input').dataset.knob = String(i);
    return label;
  }));
}

function refreshStudio() {
  const shown = scene.studio && G.pictureOf(scene.place);
  $('studio').hidden = !shown;
  if (!shown) { return; }
  const numbers = scene.studio.numbers;
  const caption = G.caption(scene.place, numbers);
  $('studioTitle').textContent = caption.title;
  $('studioLines').replaceChildren(...caption.lines.map(line => {
    const p = document.createElement('p');
    p.textContent = line;
    return p;
  }));
  if (studioKind !== shown.kind) { buildKnobs(shown.kind); }
  const knobs = G.knobs(shown.kind);
  for (const input of $('studioKnobs').querySelectorAll('input[data-knob]')) {
    const i = Number(input.dataset.knob);
    if (document.activeElement !== input) { input.value = String(numbers[i]); }
    input.parentElement.querySelector('.value').textContent = knobs[i].display(numbers[i]);
  }
  for (const button of $('studioKnobs').querySelectorAll('button[data-knob]')) {
    const selected = Math.round(numbers[Number(button.dataset.knob)]) === Number(button.dataset.option);
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-pressed', String(selected));
  }
  $('studioFormulaRow').hidden = shown.kind !== G.FORMULA;
  if (document.activeElement !== $('studioFormula')) { $('studioFormula').value = G.formulaText(scene.place.design); }
  $('studioZoom').textContent = `${(1 / scene.studio.scale).toFixed(1)}×`;
}

$('studioKnobs').addEventListener('input', event => {
  const i = event.target.dataset.knob;
  if (i === undefined || !scene.studio) { return; }
  const knob = G.knobs(G.pictureOf(scene.place).kind)[Number(i)];
  const value = Number(event.target.value);
  scene.studio.numbers[Number(i)] = knob.whole ? Math.round(value) : value;
  changed();
});
$('studioKnobs').addEventListener('click', event => {
  const button = event.target.closest('button[data-knob]');
  if (!button || !scene.studio) { return; }
  scene.studio.numbers[Number(button.dataset.knob)] = Number(button.dataset.option);
  changed();
});
$('studioFormula').addEventListener('input', () => {
  const analysis = G.analyzeFormula($('studioFormula').value);
  $('studioFormula').setAttribute('aria-invalid', String(!analysis.valid));
  if (!analysis.valid) { return; }
  scene.place.design = G.normalized({ ...scene.place.design, program: G.programOf($('studioFormula').value) });
  changed();
});
$('studioClose').addEventListener('click', closeStudio);
$('studioRestore').addEventListener('click', () => {
  const shown = G.pictureOf(scene.place);
  if (!shown || !scene.studio) { return; }
  scene.studio.numbers = G.defaultNumbers(shown.kind, shown.hash);
  changed();
});
$('studioFit').addEventListener('click', () => {
  if (!scene.studio) { return; }
  scene.studio.centre = [0, 0];
  scene.studio.scale = 1;
  changed();
});
$('studioFold').addEventListener('click', () => {
  const body = $('studioBody');
  body.hidden = !body.hidden;
  $('studioFold').textContent = body.hidden ? '⌄' : '⌃';
  $('studioFold').setAttribute('aria-expanded', String(!body.hidden));
  $('studioFold').setAttribute('aria-label', body.hidden ? 'Show the numbers' : 'Hide the numbers');
});

// MARK: Looking and walking

/** The walk a click has set going: { goal, climb }. */
let stroll = null;
let drag = null;

/** A point of the page as a point of the view: the shorter side spans −1 to 1, y up. */
function viewPoint(event) {
  const box = canvas.getBoundingClientRect();
  const aspect = box.width / box.height;
  const fit = Math.min(aspect, 1);
  return [((((event.clientX - box.left) / box.width) * 2 - 1) * aspect) / fit, (1 - ((event.clientY - box.top) / box.height) * 2) / fit];
}

// Fingers on the close-up, for pinching: pointerId → [x, y].
const fingers = new Map();
let pinch = null;

canvas.addEventListener('pointerdown', event => {
  fingers.set(event.pointerId, [event.clientX, event.clientY]);
  if (fingers.size === 2 && scene.studio) {
    const [a, b] = [...fingers.values()];
    pinch = Math.hypot(a[0] - b[0], a[1] - b[1]);
    drag = null;
    return;
  }
  drag = { x: event.clientX, y: event.clientY, moved: 0 };
  try { canvas.setPointerCapture(event.pointerId); } catch { /* a pointer that cannot be captured still drags */ }
  canvas.focus();
});
canvas.addEventListener('pointermove', event => {
  if (fingers.has(event.pointerId)) { fingers.set(event.pointerId, [event.clientX, event.clientY]); }
  if (pinch !== null && fingers.size === 2 && scene.studio) {
    const [a, b] = [...fingers.values()];
    const apart = Math.hypot(a[0] - b[0], a[1] - b[1]);
    const middle = viewPoint({ clientX: (a[0] + b[0]) / 2, clientY: (a[1] + b[1]) / 2 });
    if (pinch > 0 && apart > 0) { G.zoomStudio(scene, apart / pinch, ...middle); }
    pinch = apart;
    changed();
    return;
  }
  if (!drag) { return; }
  const unit = Math.max(Math.min(canvas.clientWidth, canvas.clientHeight) / 2, 1);
  const dx = (event.clientX - drag.x) / unit;
  const dy = (event.clientY - drag.y) / unit;
  drag.moved += Math.abs(event.clientX - drag.x) + Math.abs(event.clientY - drag.y);
  drag.x = event.clientX;
  drag.y = event.clientY;
  if (drag.moved < 4) { return; }
  animation = null;
  if (scene.studio) {
    G.panStudio(scene, dx, dy);
    changed();
    return;
  }
  scene.yaw += dx * 1.7;
  scene.pitch = clamp(scene.pitch + dy * 1.7, -1.45, 1.45);
  changed();
});
function endFinger(event) {
  fingers.delete(event.pointerId);
  if (fingers.size < 2) { pinch = null; }
}

canvas.addEventListener('pointerup', event => {
  const wasClick = drag && drag.moved < 4;
  drag = null;
  endFinger(event);
  if (!wasClick || tourIndex !== null || scene.studio) { return; }
  const box = canvas.getBoundingClientRect();
  const aspect = box.width / box.height;
  const fit = Math.min(aspect, 1);
  const u = ((((event.clientX - box.left) / box.width) * 2 - 1) * aspect) / fit;
  const v = (1 - ((event.clientY - box.top) / box.height) * 2) / fit;
  stroll = null;
  const hit = G.under(scene, u, v);
  if (!hit) { return; }
  animation = null;
  if (hit.picture) {
    if (hit.picture.wall === scene.place.wall && hit.picture.picture === scene.place.picture) {
      // A second click on the picture opens its close-up.
      openStudio();
      return;
    }
    // A click on a picture stands the viewer in front of it.
    Object.assign(scene.place, hit.picture);
    G.standSensibly(scene);
    changed();
  } else {
    stroll = { goal: hit.floor ?? null, climb: hit.climb ?? 0 };
  }
});
canvas.addEventListener('pointercancel', event => { drag = null; endFinger(event); });
canvas.addEventListener('dblclick', event => {
  if (!scene.studio || tourIndex !== null) { return; }
  // The spot comes to the middle, three times closer.
  const spot = G.studioPoint(scene, ...viewPoint(event));
  scene.studio.centre = spot.map(c => clamp(c, -4, 4));
  G.zoomStudio(scene, 3);
  changed();
});
canvas.addEventListener('wheel', event => {
  event.preventDefault();
  if (scene.studio) {
    G.zoomStudio(scene, Math.exp(-event.deltaY * 0.0025), ...viewPoint(event));
    changed();
    return;
  }
  scene.zoom = clamp(scene.zoom * Math.exp(event.deltaY * 0.0015), ...ZOOM_RANGE);
  changed();
}, { passive: false });

const MOVES = {
  w: [1, 0], s: [-1, 0], a: [0, -1], d: [0, 1],
  arrowup: [1, 0], arrowdown: [-1, 0], arrowleft: [0, -1], arrowright: [0, 1],
};
const held = new Set();

function climb(up) {
  animation = null;
  if (scene.studio) {
    G.zoomStudio(scene, up > 0 ? 1.25 : 0.8);
    changed();
    return;
  }
  G.walk(scene, 0, 0, up);
  changed();
}

window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && scene.studio && tourIndex === null && !event.target.closest('dialog')) {
    closeStudio();
    return;
  }
  if (event.target.closest('input, textarea, select, dialog') || event.metaKey || event.ctrlKey || event.altKey) { return; }
  if (tourIndex !== null) { return; }
  const key = event.key.toLowerCase();
  if (scene.studio) {
    // In the close-up the keys pan, E and Q zoom, and Esc goes back.
    if (key === 'escape') { closeStudio(); }
    else if (key in MOVES) { G.panStudio(scene, MOVES[key][1] * 0.1, -MOVES[key][0] * 0.1); changed(); event.preventDefault(); }
    else if (key === 'e' || key === 'q') { G.zoomStudio(scene, key === 'e' ? 1.25 : 0.8); changed(); }
    return;
  }
  if (key in MOVES) {
    held.add(key);
    event.preventDefault();
  } else if ((key === 'e' || key === 'q') && !event.repeat) {
    climb(key === 'e' ? 1 : -1);
  }
});
window.addEventListener('keyup', event => held.delete(event.key.toLowerCase()));
window.addEventListener('blur', () => held.clear());
canvas.addEventListener('webglcontextlost', () => { held.clear(); animation = null; stroll = null; lastFrame = null; });
window.addEventListener('visibilitychange', () => { held.clear(); lastFrame = null; if (document.hidden) { animation = null; stroll = null; } quality.lastFrame = null; dirty = true; });

function stepStroll(dt) {
  if (!stroll) { return; }
  if (tourIndex !== null || held.size > 0) {
    stroll = null;
    return;
  }
  if (stroll.goal) {
    // Short paces, however long the frame took, so no wall is stepped over.
    for (let left = dt; left > 0 && stroll.goal; left -= 0.03) {
      stroll.goal = G.pace(scene, stroll.goal, 3.3 * Math.min(left, 0.03));
    }
  } else {
    if (stroll.climb !== 0) { G.walk(scene, 0, 0, stroll.climb); }
    stroll = null;
  }
  changed();
}

let lastFrame = null;
function stepWalk(now) {
  const elapsed = lastFrame === null ? 0 : (now - lastFrame) / 1000;
  const dt = Math.min(elapsed, 0.05);
  lastFrame = now;
  stepStroll(Math.min(elapsed, 0.5));
  if (held.size === 0 || tourIndex !== null || scene.studio) { return; }
  let forward = 0;
  let right = 0;
  for (const key of held) {
    forward += MOVES[key][0];
    right += MOVES[key][1];
  }
  if (forward === 0 && right === 0) { return; }
  animation = null;
  const speed = (2.3 * dt) / Math.hypot(forward, right);
  G.walk(scene, forward * speed, right * speed, 0);
  changed();
}

// MARK: Controls

const NOTES = {
  Walk: [
    'The arrows, or W A S D, walk you about. Drag to look round. Click the floor to walk to that spot, through a doorway if need be, and a picture to stand in front of it and read what it is.',
    'Click the picture again, or ⊕ on its label, to see it close up: scroll or pinch to zoom, drag to move it, double-click to dive toward a spot. The numbers its scheme drew from the picture’s hash become sliders, a Julia set’s c, an automaton’s rule, a rose’s petals, to change as you watch.',
    'Each floor has its own scheme. Up and down, or E and Q, change floor; so does clicking the spiral stair in a vestibule, or clicking up or down the shaft. The floors run mixed, plasma, Truchet tiles, Mondrian, automaton, Julia set, rose, bit games, Voronoi, formula, and then round again.',
    'The address at the top is design, then column, row and floor, then wall and picture; type one to go there. The address of this page always holds the same thing, with where you stand.',
  ],
  Rooms: [
    'The rooms are those of the Library of Babel: a many-sided gallery round an air shaft, with pictures on some walls and doorways in the rest, at least two. Choose the number of sides, how many walls are hung, how many pictures hang side by side on a wall, and in how many rows.',
    'Every frame has its own number, worked out from the room and its place on the wall, so the same address always shows the same picture. Key reshuffles them all.',
  ],
  Formula: [
    'Floor 9, and every tenth floor from it, shows your own rule. Type it in the box at the top while you stand there, or put it in the address after an equals sign.',
    'A formula is read left to right, one character a step, and keeps a stack of numbers: x y are the point, from −1 to 1; r a its distance and angle; t u two numbers that change from picture to picture; 0 to 9 are themselves. + − * / join the top two numbers. s c are sine and cosine of π times the top; q square root, b size, f fraction, o whole part, z minus, i one over, e exp, h 1 if positive. l g take the lesser and greater, p a power, m a remainder, n smooth noise, d copies the top, w swaps. At most 52 steps.',
    'One number left at the end picks a colour from a wheel; three are red, green and blue. So xy*4*s is sin(4π·x·y).',
  ],
  View: ['Zoom narrows the view like a longer lens; it does not move you. Reset takes you back to the first room. In a picture’s close-up, zoom goes up to 5,000 times and Reset shows the whole picture again.'],
};

const SLIDERS = [
  ['Sides', 'sides', 4, 12, 2, String],
  ['Hung walls', 'walls', 1, 10, 1, String],
  ['Pictures in a row', 'perRow', 1, 6, 1, String],
  ['Rows', 'rows', 1, 3, 1, String],
  ['Ceiling', 'height', 26, 50, 1, v => (v / 10).toFixed(1) + ' m'],
  ['Key', 'key', 0, 99, 1, String],
];

const PAD = [['↑', 'Forward', 'w'], ['↓', 'Back', 's'], ['←', 'Left', 'a'], ['→', 'Right', 'd'], ['⤒', 'Up a floor', 'e'], ['⤓', 'Down a floor', 'q']];

function section(title, inner) {
  return `<section><header><h3>${title}</h3>
    <button class="info" data-note="${title}" aria-label="About ${title}" aria-expanded="false">ⓘ</button></header>
    <p class="note" data-note-for="${title}" hidden>${NOTES[title].map(p => `<span>${p}</span>`).join('')}</p>
    ${inner}</section>`;
}

const slider = ([title, field, min, max, step]) => `<label class="row"><span class="title">${title}</span>
  <span class="value" data-value="${field}"></span>
  <input type="range" data-field="${field}" min="${min}" max="${max}" step="${step}"></label>`;

const readout = (title, id) => `<div class="readout"><span>${title}</span><span id="${id}"></span></div>`;

function buildControls() {
  $('controls').innerHTML = `
    <a class="back" href="index.html">‹ All worlds</a> <a class="back" href="babel.html">‹ Library of Babel</a>
    <div><p class="eyebrow">Art gallery</p><h2 class="compact">picture = scheme(place)</h2></div>
    <button id="tourStart">▶ Guided tour</button>
    ${section('Walk', `<div class="pad">${PAD.map(([symbol, label, key]) =>
      `<button data-key="${key}" aria-label="${label}">${symbol}</button>`).join('')}</div>
      <p class="caption">Keys: W A S D or the arrows walk; E and Q go up and down a floor.</p>
      ${readout('Room', 'roomText')}${readout('This floor', 'floorKind')}`)}
    ${section('Rooms', `${SLIDERS.map(slider).join('')}${readout('Pictures in a room', 'perRoom')}`)}
    ${section('Formula', readout('Now', 'formulaNow'))}
    ${section('View', `<label class="row"><span class="title">Zoom</span><span class="value" id="zoomValue"></span>
      <input type="range" id="zoom" min="${-Math.log(ZOOM_RANGE[1])}" max="${-Math.log(ZOOM_RANGE[0])}" step="0.01"></label>
      <button id="reset">Reset</button>`)}`;

  const panel = $('controls');
  panel.addEventListener('click', event => {
    const info = event.target.closest('.info');
    if (info) {
      const note = panel.querySelector(`[data-note-for="${info.dataset.note}"]`);
      note.hidden = !note.hidden;
      info.setAttribute('aria-expanded', String(!note.hidden));
    }
  });
  panel.addEventListener('input', event => {
    const field = event.target.dataset.field;
    if (event.target.id === 'zoom' && scene.studio) {
      scene.studio.scale = clamp(Math.exp(-Number(event.target.value)), ...G.STUDIO_ZOOM);
      changed();
    } else if (event.target.id === 'zoom') {
      scene.zoom = clamp(Math.exp(-Number(event.target.value)), ...ZOOM_RANGE);
      changed();
    } else if (field) {
      animation = null;
      stroll = null;
      scene.place.design = G.normalized({ ...scene.place.design, [field]: Number(event.target.value) });
      G.tidy(scene.place);
      if (G.hasPicture(scene.place) || !G.geometry(scene.place.design).allows([scene.x, scene.z])) {
        G.standSensibly(scene);
      }
      changed();
    }
  });
  // The pad's buttons act as held keys, so a press walks until it is let go.
  for (const button of panel.querySelectorAll('.pad button')) {
    const key = button.dataset.key;
    if (key === 'e' || key === 'q') {
      button.addEventListener('click', () => climb(key === 'e' ? 1 : -1));
      continue;
    }
    button.addEventListener('click', event => {
      if (event.detail !== 0) { return; } // Keyboard and assistive technology activation.
      animation = null;
      if (scene.studio) { G.panStudio(scene, MOVES[key][1] * 0.1, -MOVES[key][0] * 0.1); }
      else { G.walk(scene, MOVES[key][0] * 0.25, MOVES[key][1] * 0.25, 0); }
      changed();
    });
    button.addEventListener('pointerdown', () => held.add(key));
    for (const end of ['pointerup', 'pointerleave', 'pointercancel']) {
      button.addEventListener(end, () => held.delete(key));
    }
  }
  $('tourStart').addEventListener('click', () => showTourStep(0));
  $('reset').addEventListener('click', () => {
    if (scene.studio) {
      scene.studio.centre = [0, 0];
      scene.studio.scale = 1;
      changed();
      return;
    }
    const place = G.newPlace(scene.place.design);
    arrive(G.sceneAt(place));
  });
}

function refreshControls() {
  const place = scene.place;
  const d = place.design;
  for (const input of $('controls').querySelectorAll('[data-field]')) {
    if (document.activeElement !== input) { input.value = d[input.dataset.field]; }
  }
  for (const [, field, , , , display] of SLIDERS) {
    $('controls').querySelector(`[data-value="${field}"]`).textContent = display(d[field]);
  }
  $('roomText').textContent = `column ${place.room[0]}, row ${place.room[1]}, floor ${place.room[2]}`;
  $('floorKind').textContent = G.TITLES[G.kindOfFloor(place.room[2])];
  $('perRoom').textContent = String(d.walls * G.picturesPerWall(d));
  $('formulaNow').textContent = G.formulaText(d);
  const zoom = scene.studio ? scene.studio.scale : scene.zoom;
  $('zoom').min = String(-Math.log(scene.studio ? G.STUDIO_ZOOM[1] : ZOOM_RANGE[1]));
  $('zoom').max = String(-Math.log(scene.studio ? G.STUDIO_ZOOM[0] : ZOOM_RANGE[0]));
  if (document.activeElement !== $('zoom')) { $('zoom').value = -Math.log(zoom); }
  $('zoomValue').textContent = (1 / zoom).toFixed(1) + '×';
}

$('controlsToggle').addEventListener('click', () => {
  const hidden = !$('controls').hidden;
  $('controls').hidden = hidden;
  $('controlsToggle').textContent = hidden ? '☰' : '✕';
  $('controlsToggle').setAttribute('aria-label', hidden ? 'Show controls' : 'Hide controls');
});

// MARK: Guided tour

function showTourStep(index) {
  tourIndex = index;
  scene.studio = null;
  held.clear();
  stroll = null;
  const step = TOUR[index];
  const last = index === TOUR.length - 1;
  $('tourCard').innerHTML = `
    <header><p class="eyebrow">Guided tour · ${index + 1} of ${TOUR.length}</p>
      <button id="tourEnd" class="plain" aria-label="End tour">✕</button></header>
    <h2>${step.title}</h2>
    <div class="body">${step.body.map(p => `<p>${p}</p>`).join('')}</div>
    ${step.tryIt ? `<p class="caption">☰ ${step.tryIt}</p>` : ''}
    <footer><button id="tourBack" ${index === 0 ? 'disabled' : ''}>‹ Back</button>
      <button id="tourReplay">↺ Replay</button><span class="spacer"></span>
      <button id="tourNext" class="prominent">${last ? '✓ Finish' : 'Next ›'}</button></footer>`;
  $('tourCard').hidden = false;
  $('controls').classList.add('touring');
  $('controlsToggle').hidden = true;
  $('tourEnd').addEventListener('click', endTour);
  $('tourBack').addEventListener('click', () => showTourStep(index - 1));
  $('tourReplay').addEventListener('click', () => showTourStep(index));
  $('tourNext').addEventListener('click', () => (last ? endTour() : showTourStep(index + 1)));
  // Stops are fully specified, so the tour looks the same whatever came before.
  animate(step.build());
  changed();
}

function endTour() {
  if (tourIndex === null) { return; }
  tourIndex = null;
  animation = null;
  $('tourCard').hidden = true;
  $('controls').classList.remove('touring');
  $('controlsToggle').hidden = false;
  changed();
}

// MARK: Start

buildControls();
if (matchMedia('(max-width: 700px)').matches) { $('controlsToggle').click(); }

mountTools($('controls'), { link: () => sceneURL('#' + G.addressText(scene, true)), quality, invalidate: () => { dirty = true; } });
const query = new URLSearchParams(location.search);
const startHash = decodeHash(location.hash);
if (startHash.length > 1) { go(startHash); }
// ?studio opens the chosen picture's close-up, for checks.
if (query.has('studio') && G.hasPicture(scene.place)) { openStudio(); }
if (location.hash.length <= 1 && query.has('tourStep')) {
  const index = Number(query.get('tourStep'));
  if (Number.isInteger(index) && index >= 0 && index < TOUR.length) { showTourStep(index); }
}
greet({
  title: 'Art gallery',
  summary: 'The Library\'s rooms, hung with pictures that nobody painted. Each is worked out on the spot from a rule and the place it hangs, with a different rule on every floor: tilings, automata, Julia sets, bit games, or a formula you write yourself.',
  stops: TOUR.map(stop => stop.title), showStop: showTourStep, canvas,
});
changed();

new ResizeObserver(() => { dirty = true; }).observe(canvas);

function loop(now) {
  if (document.hidden || !graphics.ready) { lastFrame = null; requestAnimationFrame(loop); return; }
  stepAnimation(now);
  stepWalk(now);
  if (dirty) {
    dirty = false;
    draw();
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
