import test from 'node:test';
import assert from 'node:assert/strict';
import { copyState, Camera, pickGrip } from '../src/worlds/engine.js';
import { worldSceneText, readWorldScene } from '../src/scene-state.js';
import { world as riemann, branch, value } from '../src/worlds/riemann.js';
import { world as curvature, geometry } from '../src/worlds/curvature.js';
import { world as knots } from '../src/worlds/knots.js';
import { world as eversion } from '../src/worlds/eversion.js';

import { walk, result, safe } from '../src/worlds/branch-walk.js';
import { world as seams, strip } from '../src/worlds/seams.js';
import { world as transport, holonomy, frame } from '../src/worlds/transport.js';
import { dot, length, sub } from '../src/worlds/surface-kit.js';

const close = (a, b, tolerance = 1e-8) => assert.ok(Math.abs(a - b) < tolerance, a + ' ≠ ' + b);

test('the cut moves, analytic continuation does not', () => {
  assert.equal(branch(0.5, 180), null);
  assert.equal(branch(-0.5, 180), null);
  close(branch(0.75, 180), -0.25);
  close(branch(0.75, 300), 0.75);
  close(branch(-0.75, 180), 0.25);
  close(value(0, 1, 1)[1], 2 * Math.PI);
  close(value(1, 1, 1)[0], -1);
  close(value(1, 1, 2)[0], 1);
  close(value(2, 1, 3)[0], 1);
  const s = copyState(riemann.defaults);
  const before = riemann.explorer.report(null, s);
  s.values[4] = 300;
  const after = riemann.explorer.report(null, s);
  assert.equal(before.headline, after.headline);
  assert.notDeepEqual(before.rows.at(-1).cells, after.rows.at(-1).cells);
});

test('one continuous gesture can make three turns across the angle seam and unwind', () => {
  const s = copyState(riemann.defaults);
  s.values[2] = 0;
  const g = riemann.grips(copyState(s))[0];
  const r = s.values[3] * 0.78;
  for (const i of [...Array.from({ length: 49 }, (_, n) => n), ...Array.from({ length: 65 }, (_, n) => 48 - n)]) {
    const a = i * Math.PI / 8;
    g.move(s, [r * (Math.cos(a) - 1), r * Math.sin(a), 0]);
    close(s.values[2], i / 16);
    close(s.values[3], 1.12);
  }
});

test('mesh indices, normals and reports remain finite across all sheets, cuts and dents', () => {
  for (const w of [riemann, curvature, seams, transport]) {
    for (const stop of w.tour) {
      for (const { target } of stop.build(w.defaults)) {
        const { vertices, indices } = w.mesh(target, [0, 0, 0, 0]);
        assert.ok(vertices.every(Number.isFinite));
        assert.ok(indices.length && indices.every(i => 8 * i < vertices.length));
        assert.ok(w.explorer.report([0, 0, 0, 0], target).headline);
      }
    }
  }
});

test('discrete Gauss–Bonnet survives simultaneous pushes and pulls', () => {
  const s = copyState(curvature.defaults);
  s.values[1] = 0;
  const plain = geometry(s);
  close(plain.samples[2100].k, 1, 0.01);
  close(plain.samples[2100].h, 1, 0.01);
  for (const surface of [0, 1]) {
    for (const reach of [0.28, 0.85]) {
      s.values.splice(0, 5, surface, -1.6, 1.6, -1.6, reach);
      const mesh = geometry(s);
      close(mesh.total, surface ? 0 : 4 * Math.PI);
      assert.ok(mesh.negative < 0 && mesh.positive > 0);
      assert.ok(mesh.samples.every(v => Number.isFinite(v.k) && Number.isFinite(v.h)));
    }
  }
});

test('a screen-space drag picks the actual grip after rotation, without changing the view', () => {
  const s = copyState(curvature.defaults);
  const grips = curvature.grips(copyState(s));
  const v = grips[0].point.map((p, i) => p - Camera.position(s)[i]);
  const project = axis => Camera.rotate(axis, s.yaw, s.pitch).reduce((sum, c, i) => sum + c * v[i], 0);
  const scale = -1.65 / (0.72 * project([0, 0, 1]));
  const pick = pickGrip(s, grips, [project([1, 0, 0]) * scale, project([0, 1, 0]) * scale]);
  pick(s, 0, 0.2);
  close(s.values[1], curvature.defaults.values[1] + 0.48);
  assert.equal(s.yaw, curvature.defaults.yaw);
  assert.equal(pickGrip(s, grips, [3, 3]), undefined);
});

test('the trefoil keeps its determinant, rewinds and round-trips seven bounded pulls', () => {
  const s = copyState(knots.defaults);
  const first = knots.grips(s)[0].point;
  for (let n = 0; n < 7; ++n) {
    const g = knots.grips(copyState(s))[n * 20];
    g.move(s, [0.8 * Math.cos(n), 0.35 * Math.sin(n), 0.4]);
    assert.equal(knots.controlGroups.at(-1).controls[0].value(s), '3');
  }
  assert.equal(knots.grips(s).length, 0);
  const url = worldSceneText(s, knots);
  const saved = readWorldScene(url, knots);
  assert.equal(worldSceneText(saved, knots), url);
  assert.equal(knots.controlGroups.at(-1).controls[0].value(saved), '3');
  saved.values[2] = 0;
  assert.deepEqual(knots.grips(saved)[0].point, first);
});

test('a hand interrupts the eversion and can reverse it', () => {
  const s = copyState(eversion.defaults);
  eversion.grips(copyState(s))[0].move(s, [0, -0.5, 0]);
  close(s.values[0], 0.35);
  assert.equal(s.values[1], 0);
  eversion.grips(copyState(s))[0].move(s, [0, 0.5, 0]);
  close(s.values[0], 0);
});

test('a tap finds the near surface and can miss through the torus hole', () => {
  const s = copyState(curvature.defaults);
  s.yaw = s.pitch = s.values[1] = 0;
  const p = curvature.explorer.pick([0, 0], s);
  close(p[0], 0);
  close(p[1], 0);
  s.values[0] = 1;
  s.pitch = -1.45;
  assert.equal(curvature.explorer.pick([0, 0], s), null);
});

test('the marked film bends isometrically and only has a grip on its mesh', async () => {
  const { world: film } = await import('../src/worlds/gyroid.js');
  const s = copyState(film.defaults);
  assert.deepEqual(film.grips(s), []);
  s.values[0] = 3;
  s.values[7] = 0;
  const before = film.explorer.report([0, 0, 0], s);
  const grip = film.grips(copyState(s))[0];
  grip.move(s, [1, 0, -1]);
  const after = film.explorer.report([0, 0, 0], s);
  assert.equal(s.values[7], 1);
  assert.equal(before.headline, after.headline);
  assert.notDeepEqual(grip.point, film.grips(s)[0].point);
  assert.ok(film.mesh(s).vertices.every(Number.isFinite));
});

test('the two branch points contribute independently to the lifted square root', () => {
  const s = copyState(riemann.defaults);
  s.values[0] = 3;
  for (const [path, left, right] of [[1, 0, 1], [2, 1, 1], [3, -1, 1]]) {
    s.values[7] = path;
    const samples = walk(s);
    for (const axis of [1, 2]) {
      s.values[9] = axis;
      const { vertices, indices } = riemann.mesh(s);
      assert.ok(vertices.every(Number.isFinite));
      assert.ok(indices.length && indices.every(i => 8 * i < vertices.length));
      assert.deepEqual(walk(s).at(-1), samples.at(-1));
    }
    close(samples.at(-1).turns[0], left);
    close(samples.at(-1).turns[1], right);
    for (const { z: [x, y], w: [u, v] } of samples) {
      close(u * u - v * v, x * x - y * y - 0.25);
      close(u * v, x * y);
    }
    assert.equal(result(s), path === 1 ? 'Opposite root' : 'Original root');
  }
  assert.equal(safe([1, 0], [-1, 0]), false);
});

test('freehand path can be replayed, shared, rewound and continued without mutating its initial state', () => {
  const s = copyState(riemann.defaults);
  s.values[0] = 3;
  const original = copyState(s);
  const g = riemann.grips(s)[0];
  for (const [x, y] of [[0.8, -0.5], [0, -0.2], [0, 0.35], [0.7, 0.56], [1.05, 0]]) {
    g.move(s, [x - 1.05, y, 0]);
  }
  assert.equal(result(s), 'Opposite root');
  assert.equal(original.trace.length, 0);
  const restored = readWorldScene(worldSceneText(s, riemann), riemann);
  close(walk(restored).at(-1).turns[1], -1);
  s.values[8] = 0.4;
  riemann.grips(s)[0].move(s, [0, -0.1, 0]);
  assert.equal(s.trace.length, 3);
  assert.equal(s.values[8], 1);
  for (const bad of ['-1,0', '3,4', '0', 'NaN,1', '0,1,'.repeat(600)]) {
    assert.deepEqual(readWorldScene('path=' + bad, riemann).trace, []);
  }
});

test('a freehand endpoint just outside a branch point survives sharing and old rounded links', () => {
  const s = copyState(riemann.defaults);
  s.values[0] = 3;
  const grip = riemann.grips(s)[0];
  const angle = Math.PI / 180, radius = 0.0450001;
  grip.move(s, [0.5 + radius * Math.cos(angle) - 1.05, radius * Math.sin(angle), 0]);
  assert.equal(s.trace.length, 1);
  assert.ok(safe([1.05, 0], s.trace[0]));
  const url = worldSceneText(s, riemann);
  const restored = readWorldScene('#' + url, riemann);
  assert.deepEqual(restored.trace, s.trace);
  assert.equal(worldSceneText(restored, riemann), url);

  const old = readWorldScene('#v=3&path=0.544993,0.000785', riemann);
  assert.equal(old.trace.length, 1);
  assert.equal(safe([1.05, 0], old.trace[0]), false, 'interactive clearance is still strict');
  const resumed = riemann.grips(old)[0];
  resumed.move(old, [-0.1, 0, 0]);
  assert.equal(old.trace.length, 1, 'a recovered endpoint cannot cross the branch point');
  resumed.move(old, [0.123456789, 0.01, 0]);
  assert.equal(old.trace.length, 2);
  assert.deepEqual(readWorldScene(worldSceneText(old, riemann), riemann).trace, old.trace);
  for (const invalid of ['0.544999,0', '0.5449992,0', '0.4,0']) {
    assert.deepEqual(readWorldScene('#v=3&path=' + invalid, riemann).trace, []);
  }
});

test('rounding a near-tangent segment at either branch point preserves the entire walk', () => {
  for (const centre of [-0.5, 0.5]) {
    const s = copyState(riemann.defaults);
    s.values[0] = 3;
    const grip = riemann.grips(s)[0];
    const t = 5 * Math.PI / 180, gap = 0.04500004;
    const edge = d => [centre + gap * Math.cos(t) - d * Math.sin(t), gap * Math.sin(t) + d * Math.cos(t)];
    const path = [[0, -0.3], edge(-0.15), edge(0.15), [0, 0.3], [1.05, 0]];
    for (const [x, y] of path) { grip.move(s, [x - 1.05, y, 0]); }
    assert.equal(s.trace.length, path.length);
    const rounded = s.trace.map(p => p.map(x => Number(x.toFixed(6))));
    assert.ok(!safe(rounded[1], rounded[2]));
    const old = readWorldScene('v=3&path=' + rounded.flat().join(','), riemann);
    assert.deepEqual(old.trace, rounded);
    s.values[8] = 0.75;
    const url = worldSceneText(s, riemann);
    const restored = readWorldScene(url, riemann);
    assert.deepEqual(restored.trace.slice(1, 3), s.trace.slice(1, 3));
    assert.equal(restored.trace.length, s.trace.length);
    assert.equal(restored.values[8], 0.75);
    restored.values[8] = 1;
    assert.equal(result(restored), result(old));

    // Rewinding cuts a legacy segment at a new, interpolated coordinate.
    old.values[8] = 0.5;
    riemann.grips(old)[0].move(old, [0.123456789, 0.02345, 0]);
    assert.equal(old.trace.length, 4);
    assert.deepEqual(readWorldScene(worldSceneText(old, riemann), riemann).trace, old.trace);
    assert.equal(worldSceneText(readWorldScene(url, riemann), riemann), url);
  }
});

test('different handles keep their pickup values when the two hands alternate updates', () => {
  const s = copyState(curvature.defaults);
  const [a, b] = curvature.grips(s);
  a.move(s, [], [0, 0.25]); b.move(s, [], [0, -0.25]); a.move(s, [], [0, 0.1]);
  close(s.values[1], curvature.defaults.values[1] + 0.24);
  close(s.values[2], curvature.defaults.values[2] - 0.60);
});

test('joined ends and rims agree in space, with the chosen orientation', () => {
  const s = copyState(seams.defaults);
  for (const [kind, join, cut, curl, pieces, rims, chi, orientable] of [
    [0, 0, 0, 0, 1, 1, 1, true], [1, 0.7, 1, 0, 2, 2, 2, true], [0, 1, 1, 0, 2, 4, 0, true],
    [1, 1, 0, 0, 1, 1, 0, false], [1, 1, 1, 0, 1, 2, 0, true], [2, 1, 0, 1, 1, 0, 0, true],
  ]) {
    s.values.splice(0, 4, kind, join, cut, curl);
    const a = strip(s);
    assert.deepEqual([a.pieces, a.rims, a.chi, a.orientable], [pieces, rims, chi, orientable]);
    if (join === 1) {
      for (const t of [0.1, 0.6, 1]) {
        close(length(sub(a.point(0, t), a.point(1, kind === 1 ? -t : t))), 0);
        if (curl === 1) { close(length(sub(a.point(t, -1), a.point(t, 1))), 0); }
      }
    }
  }
});

test('transport stays tangent, preserves length, and agrees with signed area modulo 2π', () => {
  const s = copyState(transport.defaults);
  close(holonomy(s), Math.PI / 2);
  for (const loop of [0, 1]) {
    for (const reverse of [0, 1]) {
      for (const latitude of [0, 15, 30, 70]) {
        s.values.splice(0, 6, loop, 1, 110, latitude, 73, reverse);
        const a = frame(s, 0);
        close(length(sub(a.p, frame(s, 1).p)), 0);
        close(Math.cos(holonomy(s) - a.area), 1);
        for (const t of [0.08, 0.5, 0.9]) {
          const { p, v } = frame(s, t);
          close(dot(p, v), 0);
          close(length(v), 1);
          const dv = sub(frame(s, t + 1e-5).v, frame(s, t - 1e-5).v);
          close(length(sub(dv, p.map(x => x * dot(dv, p)))), 0);
        }
      }
    }
  }
});
