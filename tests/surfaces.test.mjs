import test from 'node:test';
import assert from 'node:assert/strict';
import { copyState, Camera, pickGrip } from '../src/worlds/engine.js';
import { worldSceneText, readWorldScene } from '../src/scene-state.js';
import { world as riemann, branch, value } from '../src/worlds/riemann.js';
import { world as curvature, geometry } from '../src/worlds/curvature.js';
import { world as knots } from '../src/worlds/knots.js';
import { world as eversion } from '../src/worlds/eversion.js';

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
  for (const w of [riemann, curvature]) {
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
