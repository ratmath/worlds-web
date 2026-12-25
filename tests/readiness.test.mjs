import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MandelbulbModel } from '../src/model.js';
import { bulbSceneText, readBulbScene, worldSceneText, readWorldScene } from '../src/scene-state.js';
import { advancePlayback } from '../src/playback.js';
import { copyState } from '../src/worlds/engine.js';
import * as L from '../src/babel/library.js';
import * as W from '../src/babel/world.js';
import * as G from '../src/gallery/logic.js';
import { world as escher } from '../src/worlds/escher.js';
import { world as eversion } from '../src/worlds/eversion.js';
import { world as attractors } from '../src/worlds/attractors.js';
import { ImmersiveSession } from '../src/xr.js';
import { compileProgram, manageGraphics } from '../src/graphics.js';
import { RenderQuality, sceneURL } from '../src/site.js';

const root = new URL('../', import.meta.url);
const worlds = ['menger', 'hyperbolic-plane', 'hyperbolic-space', 'recursive-room', 'escher', 'four-d', 'quaternion-julia', 'topology', 'eversion', 'attractors', 'mandelbrot', 'flatland', 'logistic', 'newton', 'henon', 'chaos-game', 'pendulum', 'penrose', 'knots', 'riemann', 'curvature', 'seams', 'transport', 'spherical-space', 'geodesics', 'lorentz', 'apollonian', 'powers-of-ten', 'black-hole', 'hopf', 'gyroid', 'impossible', 'life-tower', 'sphere-packing'];

for (const name of worlds) {
  test(`${name}: defaults and every tour frame are finite and round-trip`, async () => {
    const { world } = await import(`../src/worlds/${name}.js`);
    const frames = world.tour.flatMap(stop => stop.build(copyState(world.defaults)));
    assert.ok(frames.length > 0);
    for (const state of [world.defaults, ...frames.map(frame => frame.target)]) {
      assert.equal(state.values.length, 32);
      assert.ok([...state.values, ...state.focus, state.yaw, state.pitch, state.cameraDistance].every(Number.isFinite));
      assert.ok(state.cameraDistance > 0);
      const encoded = worldSceneText(state, world);
      const restored = readWorldScene(encoded, world);
      for (let index = 0; index < 32; index++) {
        if (world.playback?.play === index) { assert.equal(restored.values[index], 0); }
        else { assert.ok(Math.abs(restored.values[index] - state.values[index]) < 0.000001); }
      }
      const canonical = worldSceneText(restored, world);
      assert.equal(worldSceneText(readWorldScene(canonical, world), world), canonical);
    }
  });
}

test('Escher distant positive and negative stair addresses take constant work', { timeout: 2000 }, () => {
  for (const stair of [1e12, -1e12, 1e12 + 3, -1e12 - 3]) {
    const state = readWorldScene(`#v=0,0,${stair}`, escher);
    assert.ok(escher.shaderValues(state).every(Number.isFinite));
  }
});

test('All Escher doors carry the view at the threshold and finish without a camera jump', () => {
  for (let realm = 0; realm < 6; realm++) {
    const chart = Math.floor(realm / 2), side = realm % 2;
    for (const stair of [0, 1, -1]) {
      const state = copyState(escher.defaults);
      state.values.splice(0, 4, chart, side, stair, 0.499);
      state.yaw = (side ? -1 : 1) * Math.PI / 4;
      assert.equal(escher.shaderValues(state)[1], realm);
      state.values[3] = 0.5;
      const target = stair === 0 ? realm ^ 1 : 2 * ((chart + stair + 3) % 3) + side;
      assert.equal(escher.shaderValues(state)[1], target);
      state.values[3] = 1;
      const before = escher.shaderValues(state);
      escher.step(state, null, 1, 0);
      const after = escher.shaderValues(state);
      assert.equal(after[1], target);
      assert.ok(after.every((x, i) => Math.abs(x - before[i]) < 1e-6));
    }
  }
});

test('Mandelbulb scene keeps parameters, camera and explorer without changing them', () => {
  const model = new MandelbulbModel();
  model.parameters.power = 11.25;
  model.parameters.juliaC = [0.2, -0.7, 0.4];
  model.parameters.focus = [-0.2, 0.1, 0.6];
  model.parameters.cameraDistance = 0.3;
  model.explorerIsOpen = true;
  model.probe = [0.4, 0.5, 0.6];
  model.probeStaysOnSurface = false;
  model.cameraFollowsProbe = false;
  const restored = new MandelbulbModel();
  restored.restoreScene(readBulbScene(bulbSceneText(model)));
  assert.deepEqual(restored.parameters, model.parameters);
  assert.deepEqual(restored.probe, model.probe);
  assert.equal(restored.explorerIsOpen, true);
  assert.equal(restored.probeStaysOnSurface, false);
  assert.equal(restored.cameraFollowsProbe, false);
});

test('Malformed Mandelbulb links and fractional tour stops are safe', () => {
  for (const text of ['#scene=%', '#scene=null', '#scene={}', '#scene=' + 'x'.repeat(8001)]) { assert.equal(readBulbScene(text), null); }
  const model = new MandelbulbModel();
  for (const stop of [0.5, -1, NaN, Infinity, 999]) { model.showTourStep(stop); assert.equal(model.tourIndex, null); }
  const scene = readBulbScene('#scene=' + encodeURIComponent(JSON.stringify({ p: { power: 1e100, pitch: -100, cameraDistance: 0 } })));
  assert.equal(scene.parameters.power, 12);
  assert.equal(scene.parameters.pitch, -1.45);
  assert.equal(scene.parameters.cameraDistance, 0.02);
});

test('Babel and gallery preserve zoom, position, and old four-number views', () => {
  const place = L.newPlace();
  const view = { x: 0, z: 1.23456, yaw: 0.7, pitch: -0.1, zoom: 0.65 };
  const parsed = L.parseAddress(L.addressText(place, view), place.design);
  assert.equal(W.sceneAt(parsed.place, parsed.view).zoom, view.zoom);
  assert.equal(parsed.view.z, view.z);
  const old = L.parseAddress('borges:0~0,1,0,0', place.design);
  assert.equal(W.sceneAt(old.place, old.view, 0.8).zoom, 0.8);
  const scene = G.sceneAt(G.newPlace());
  scene.zoom = 0.35;
  const next = G.parseAddress(G.addressText(scene, true), G.sceneAt(G.newPlace()));
  assert.equal(next.zoom, scene.zoom);
  assert.equal(G.parseAddress('gallery:0,0,0~0,1,0,0', scene).zoom, 0.35);
  assert.equal(G.parseAddress('gallery:0,0,0~0,1,0,0,999', scene).zoom, 1.6);
});

test('Empty Babel shelves do not pretend to contain a book', () => {
  const { place } = L.parseAddress('a2.p2.l1.c1:1:1.1.1.1', L.newPlace().design);
  assert.equal(L.bookOf(place), null);
});

for (const world of [eversion, attractors]) {
  test(`${world.title}: pause holds, resume advances, shared links hold the shown frame`, () => {
    const state = copyState(world.defaults);
    const { play, value } = world.playback;
    state.values[value] = 0.25;
    advancePlayback(state, world.playback, 1);
    const shown = state.values[value];
    state.values[play] = 0;
    assert.equal(advancePlayback(state, world.playback, 10), false);
    assert.equal(state.values[value], shown);
    state.values[play] = 1;
    advancePlayback(state, world.playback, 0.1);
    assert.notEqual(state.values[value], shown);
    const restored = readWorldScene(worldSceneText(state, world), world);
    assert.equal(restored.values[play], 0);
    assert.ok(Math.abs(restored.values[value] - state.values[value]) < 0.000001);
  });
}

test('Eversion resumes backward motion correctly across a pause', () => {
  const state = copyState(eversion.defaults);
  advancePlayback(state, eversion.playback, 20);
  const before = state.values[0];
  state.values[1] = 0;
  advancePlayback(state, eversion.playback, 10);
  state.values[1] = 1;
  advancePlayback(state, eversion.playback, 0.1);
  assert.ok(state.values[0] < before);
});

test('Formula diagnostics catch underflow, overflow and correctly model duplicate/swap', () => {
  assert.equal(G.analyzeFormula('xy*4*s').valid, true);
  assert.equal(G.analyzeFormula('+').valid, false);
  assert.equal(G.analyzeFormula('xw').valid, false);
  assert.equal(G.analyzeFormula('123456789').valid, false);
  assert.equal(G.analyzeFormula('xdw+').depth, 1);
  assert.equal(G.analyzeFormula('xyr').depth, 3);
  assert.equal(G.analyzeFormula('nope!').valid, false);
});

test('Reduced motion snaps the tour and canonical URLs discard launch overrides', () => {
  const original = globalThis.matchMedia;
  const originalLocation = globalThis.location;
  try {
    globalThis.matchMedia = () => ({ matches: true });
    globalThis.location = { pathname: '/world/mandelbulb.html', search: '?tourStep=4&explorer=1&keep=yes' };
    const model = new MandelbulbModel();
    model.showTourStep(0);
    assert.equal(model.isAnimating, false);
    assert.equal(model.tourIndex, 0);
    assert.equal(sceneURL('#scene=example'), '/world/mandelbulb.html?keep=yes#scene=example');
  } finally { globalThis.matchMedia = original; globalThis.location = originalLocation; }
});

test('Auto quality reduces resolution under slow moving frames and respects phone caps', () => {
  const original = globalThis.matchMedia, doc = globalThis.document;
  try {
    globalThis.document = { hidden: false };
    globalThis.matchMedia = () => ({ matches: true });
    const quality = new RenderQuality(), canvas = { clientWidth: 1200, clientHeight: 2000 };
    const first = quality.ratio(canvas, true, 0);
    for (let i = 1; i <= 30; i++) { quality.ratio(canvas, true, i * 60); }
    assert.ok(quality.ratio(canvas, true, 1860) < first);
    assert.ok(quality.ratio(canvas, false) * 2000 <= 1280);
  } finally { globalThis.matchMedia = original; globalThis.document = doc; }
});

test('An unhurried world keeps its resolution at thirty frames a second, where others give some up', () => {
  const original = globalThis.matchMedia, doc = globalThis.document;
  try {
    globalThis.document = { hidden: false };
    globalThis.matchMedia = () => ({ matches: false });
    const canvas = { clientWidth: 1200, clientHeight: 800 };
    const after = unhurried => {
      const quality = new RenderQuality();
      for (let i = 0; i <= 60; i++) { quality.ratio(canvas, true, i * 33, 1.5, unhurried); }
      return quality.ratio(canvas, true, 61 * 33, 1.5, unhurried);
    };
    assert.equal(after(true), 1);
    assert.ok(after(false) < 0.8);
  } finally { globalThis.matchMedia = original; globalThis.document = doc; }
});

test('XR startup failure ends acquired sessions, and concurrent starts are ignored', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let requested = 0, ended = 0;
  const session = { addEventListener() {}, async end() { ended++; } };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { xr: { async requestSession() { requested++; return session; } } } });
  try {
    const renderer = { graphics: { ready: true }, gl: { async makeXRCompatible() { throw new Error('simulated graphics failure'); } }, invalidate() {}, paused: false };
    const xr = new ImmersiveSession(renderer, new MandelbulbModel(), () => {});
    const start = xr.toggle();
    await xr.toggle();
    await assert.rejects(start, /simulated/);
    assert.equal(requested, 1); assert.equal(ended, 1); assert.equal(xr.isOpen, false); assert.equal(renderer.paused, false);
  } finally { Object.defineProperty(globalThis, 'navigator', original); }
});

test('Context loss stops rendering and restoration rebuilds resources', () => {
  const doc = globalThis.document;
  const element = () => ({ append() {}, setAttribute() {}, remove() {}, addEventListener() {} });
  globalThis.document = { createElement: element, body: element() };
  try {
    const canvas = new EventTarget();
    canvas.dataset = {};
    let initialized = 0, invalidated = 0;
    const graphics = manageGraphics(canvas, () => initialized++, () => invalidated++);
    assert.equal(graphics.ready, true);
    const lost = new Event('webglcontextlost', { cancelable: true });
    canvas.dispatchEvent(lost);
    assert.equal(lost.defaultPrevented, true); assert.equal(graphics.ready, false);
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    assert.equal(graphics.ready, true); assert.equal(initialized, 2); assert.equal(invalidated, 2);
  } finally { globalThis.document = doc; }
});

test('Compile failures clean shader resources and never link a broken program', () => {
  let deleted = 0, linked = 0, programsDeleted = 0;
  const gl = { VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, createProgram: () => ({}), createShader: () => ({}), shaderSource() {}, compileShader() {}, getShaderParameter: () => false, getShaderInfoLog: () => 'broken', attachShader() {}, linkProgram() { linked++; }, deleteShader() { deleted++; }, deleteProgram() { programsDeleted++; } };
  assert.throws(() => compileProgram(gl, '', ''), /broken/);
  assert.equal(linked, 0); assert.equal(deleted, 1); assert.equal(programsDeleted, 1);
});

test('Every JavaScript module parses and every local page asset/link exists', async () => {
  async function walk(folder) {
    const files = [];
    for (const item of await readdir(folder, { withFileTypes: true })) {
      const url = new URL(item.name, folder);
      if (item.isDirectory()) { files.push(...await walk(new URL(item.name + '/', folder))); }
      else { files.push(url); }
    }
    return files;
  }
  for (const file of await walk(new URL('src/', root))) { if (file.pathname.endsWith('.js')) { execFileSync(process.execPath, ['--check', fileURLToPath(file)]); } }
  const pages = (await readdir(root)).filter(name => name.endsWith('.html'));
  for (const page of pages) {
    const source = await readFile(new URL(page, root), 'utf8');
    for (const match of source.matchAll(/(?:href|src)="([^"#]+)"|from ['"]([^'"]+)['"]/g)) {
      const path = (match[1] || match[2]).split(/[?#]/)[0];
      if (/^(https?:|mailto:|data:)/.test(path)) { continue; }
      assert.ok((await stat(new URL(path, root))).isFile(), `${page}: ${path}`);
    }
  }
});

test('the homepage links to both printable guides and their previews', async () => {
  const index = await readFile(new URL('index.html', root), 'utf8');
  for (const name of ['First-Questions', 'Manual']) {
    const base = 'guides/RatMath-Worlds-' + name;
    assert.ok(index.includes('href="' + base + '.pdf"'), name);
    assert.ok(index.includes('src="' + base + '.png"'), name);
    const pdf = await readFile(new URL(base + '.pdf', root));
    assert.equal(pdf.toString('ascii', 0, 5), '%PDF-');
    assert.ok(pdf.subarray(-64).includes('%%EOF'));
  }
});

test('The library says how many 2D worlds there are, and every card has its picture', async () => {
  const { readFile, access } = await import('node:fs/promises');
  const root = new URL('../', import.meta.url);
  const [index, flat] = await Promise.all(['index.html', 'flat.html'].map(name => readFile(new URL(name, root), 'utf8')));
  const cards = [...flat.matchAll(/<a class="card" href="([a-z0-9-]+)\.html">/g)].map(match => match[1]);
  assert.equal(Number(index.match(/(\d+) worlds inside/)[1]), cards.length);
  const all = cards.concat([...index.matchAll(/<a class="card" href="([a-z0-9-]+)\.html">/g)].map(match => match[1]));
  for (const world of all) { await access(new URL(`thumbs/${world}.jpg`, root)); }
});

test('every world has further reading, with a title, a note and an address', async () => {
  const { REFERENCES } = await import('../src/references.js');
  for (const name of [...worlds, 'mandelbulb', 'babel', 'gallery', 'newton-lab', 'hyperbolic-plane']) {
    const links = REFERENCES[name];
    assert.ok(links?.length >= 2, name);
    assert.equal(new Set(links.map(link => link[2])).size, links.length, name);
    for (const [title, note, address] of links) {
      assert.ok(title && note, name);
      assert.match(new URL(address).protocol, /^https?:$/);
    }
  }
});

test('powers of ten: the pace is a factor in so many seconds, and the ends hold', async () => {
  const { world } = await import('../src/worlds/powers-of-ten.js');
  const value = title => world.controlGroups.flatMap(group => group.controls).find(control => control.title === title).index;
  const set = (state, title, number) => { state.values[value(title)] = number; };
  for (const [choice, factor] of [[0, 1.2], [1, 2], [2, 10], [3, 20], [4, 100]]) {
    const state = copyState(world.defaults);
    set(state, 'Journey', 2);
    set(state, 'Times larger', choice);
    const before = state.cameraDistance;
    for (let i = 0; i < 100; i++) { assert.ok(world.advance(state, 0.1)); }
    assert.ok(Math.abs(state.cameraDistance / before / factor - 1) < 1e-9, `${factor} times in ten seconds`);
  }
  // It stops where it was told to, or turns round there.
  for (const back of [0, 1]) {
    const state = copyState(world.defaults);
    set(state, 'Journey', 1);
    set(state, 'Come as close as', -3);
    set(state, 'Turn back at the ends', back);
    for (let i = 0; i < 1000 && Math.round(state.values[value('Journey')]) === 1; i++) { world.advance(state, 0.1); }
    assert.ok(Math.abs(state.cameraDistance - 1e-3) < 1e-12);
    assert.equal(state.values[value('Journey')], back ? 2 : 0);
  }
  // Every journey names a scene and gives finite numbers at every width.
  for (let subject = 0; subject < 6; subject++) {
    const state = copyState(world.defaults);
    set(state, 'At the middle', subject);
    for (let power = -16.4; power < 27; power += 0.05) {
      state.cameraDistance = 10 ** power;
      assert.ok(world.shaderValues(state).every(Number.isFinite));
      assert.doesNotMatch(world.labels(state, { width: 800, height: 600, verticalShift: 0 })[1].text, /undefined|NaN/);
    }
  }
});

test('powers of ten: approach works both ways, pans and tilted planet hits agree with the labels', async () => {
  const { world } = await import('../src/worlds/powers-of-ten.js');
  const menu = world.controlGroups.flatMap(g => g.controls).find(c => c.kind === 'destinations');
  const s = copyState(world.defaults);
  const go = name => menu.choose(s, menu.options.indexOf(name));
  const step = (forward, up = 0) => world.step(s, null, forward, 0, up);
  const view = { width: 1200, height: 800, verticalShift: 0 };
  const caption = () => world.labels(s, view).at(-1).text;
  for (const name of menu.options) {
    go(name);
    assert.ok(world.shaderValues(s).every(Number.isFinite), name);
    const [lo, hi] = world.zoomRange(s);
    assert.ok(s.cameraDistance >= lo && s.cameraDistance <= hi, name);
  }
  go('Reader');
  step(0, 1);
  assert.equal(world.shaderValues(s)[0], 19);
  assert.equal(world.shaderValues(s)[1], world.defaults.cameraDistance);
  step(85);
  assert.match(caption(), /Through the clouds.*altitude/);
  step(17);
  assert.match(caption(), /Above the clouds/);
  assert.match(world.labels(readWorldScene(worldSceneText(s, world), world), view).at(-1).text, /Above the clouds/);
  step(-102);
  step(0, -1);
  assert.ok(Math.abs(s.cameraDistance - world.defaults.cameraDistance) < 1e-9);
  const tap = name => {
    const p = world.labels(s, view).find(label => label.text === name);
    assert.ok(p, name);
    world.tap(s, [(p.x - 600) / 400, (400 - p.y) / 400]);
  };
  go('Earth and Moon');
  world.drag(s, null, 0.21, -0.13);
  tap('The Moon');
  assert.equal(world.shaderValues(s)[5], 2);
  go('Solar system');
  tap('Inner planets');
  assert.equal(s.cameraDistance, 3.5e11);
  go('Solar system');
  world.drag(s, null, -0.1, 0.05);
  tap('Saturn');
  assert.equal(world.shaderValues(s)[5], 7);
  step(100);
  assert.equal(s.cameraDistance, world.zoomRange(s)[0]);
  go('Milky Way');
  s.values[11] = 1;
  world.drag(s, null, 0.5, -0.25);
  assert.deepEqual(world.shaderValues(s).slice(8, 10), [1, 0.5]);
  assert.equal(s.yaw, 0);
  assert.equal(s.pitch, 0);
});

test('Life Tower counts the simulated neighbours just beyond the visible board', async () => {
  const { world } = await import('../src/worlds/life-tower.js');
  const state = copyState(world.defaults);
  state.values[0] = 3;
  const rows = world.explorer.report([0, 30, 6, 0], state, 0).rows;
  assert.deepEqual(rows[0].cells, ['6', 'dead', '3', 'alive']);
  for (const [x, z] of [[0, 30], [0, 0], [63, 15], [55, 63], [12, 0]]) {
    for (let start = 0; start < 159; start += 9) {
      const { rows } = world.explorer.report([x, z, start, 0], state, 0);
      for (let i = 1; i < rows.length; i++) { assert.equal(rows[i - 1].cells[3], rows[i].cells[1]); }
    }
  }
});

test('Hopf and Gyroid explorers handle projection poles and critical points', async () => {
  const { world: hopf } = await import('../src/worlds/hopf.js');
  assert.equal(hopf.explorer.report([-90, 0, 0, 0]).rows[2].cells[2], '∞');
  assert.match(hopf.explorer.report([-89.9, 0, 0, 0]).headline, /radius/);
  const { world } = await import('../src/worlds/gyroid.js');
  const s = copyState(world.defaults);
  s.values[0] = 1;
  const report = world.explorer.report([0, 0, 0, 0], s);
  assert.equal(report.headline, 'In the first maze');
  assert.doesNotMatch(report.details.join(' '), /NaN|Infinity/);
});

test('lifting or shrinking a regular packing changes its contact count and volume fraction', async () => {
  const { world } = await import('../src/worlds/sphere-packing.js');
  const state = copyState(world.defaults);
  const report = () => world.explorer.report([0, 0, 0, 0], state);
  for (const [kind, touching, lifted] of [[2, 6, 4], [3, 8, 0], [4, 12, 6], [5, 12, 6]]) {
    state.values[0] = kind;
    state.values[7] = state.values[3] = 0;
    assert.equal(report().rows.length, 6);
    assert.equal(report().headline, `In the full lattice it touches ${touching} others`);
    state.values[7] = 1 / 3;
    assert.equal(report().headline, `In the full lattice it touches ${lifted} others`);
    if (kind === 2) { assert.match(report().details[1], /26\.18%/); }
    state.values[3] = 0.25;
    assert.match(report().headline, /touches 0 others/);
  }
});

test('the critical light ray approaches 1.5 radii and either side takes the correct path', async () => {
  const { world } = await import('../src/worlds/black-hole.js');
  const report = delta => world.explorer.report([1.5 * Math.sqrt(3) + delta, 0, 0, 0], world.defaults, 0);
  const last = delta => Math.hypot(...report(delta).markers.at(-1).position);
  assert.ok(last(-1e-7) <= 1);
  assert.ok(Math.abs(last(0) - 1.5) < 0.0001);
  assert.match(report(0).headline, /circular orbit/);
  assert.ok(Math.abs(last(1e-7) - 30) < 1e-8);
});

test('all three impossible objects separate away from the initial eye position', async () => {
  const { world } = await import('../src/worlds/impossible.js');
  const state = copyState(world.defaults);
  for (let i = 0; i < 3; i++) {
    state.values[0] = i;
    assert.match(world.explorer.report([0, 0, 0, 0], state).headline, /ends meet/);
    assert.match(world.explorer.report([20, 0, 0, 0], state).headline, /apart/);
  }
});
