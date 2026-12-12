'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { scene, BOX, BACK, FRONT, DOT } = require('../extension/lib/markscene.js');
const { compute } = require('../extension/lib/barometer.js');

const ROLES = new Set(['tab', 'core', 'particle', 'dot']);
const only = (prims, role) => prims.filter((p) => p.role === role);
const inside = (pt, box) => pt.x > box.x && pt.x < box.x + box.w && pt.y > box.y && pt.y < box.y + box.h;
const CLEAR = compute({ back: 0, snoozed: 0 });
const SCHEDULED = compute({ back: 0, snoozed: 2 });
const SCHEDULED_MAX = compute({ back: 0, snoozed: 99 });
const BACKNOW = compute({ back: 3, snoozed: 0 });
const BACKNOW_MAX = compute({ back: 99, snoozed: 0 });

test('every primitive is well-formed and inside the box', () => {
  for (const b of [CLEAR, SCHEDULED_MAX, BACKNOW_MAX]) {
    for (const p of scene(b, 0.5)) {
      assert.ok(ROLES.has(p.role), `role ${p.role} known`);
      const keys = p.role === 'tab' ? ['x', 'y', 'w', 'h', 'r', 'sw', 'opacity'] : ['x', 'y', 'r', 'opacity'];
      for (const k of keys) assert.ok(Number.isFinite(p[k]), `${p.role}.${k} finite`);
      assert.ok(p.opacity >= 0 && p.opacity <= 1, 'opacity in [0,1]');
      if (p.role === 'tab') assert.ok(p.x >= 0 && p.y >= 0 && p.x + p.w <= BOX && p.y + p.h <= BOX, 'tab inside the box');
      else assert.ok(p.x - p.r >= 0 && p.x + p.r <= BOX && p.y - p.r >= 0 && p.y + p.r <= BOX, `${p.role} circle inside the box`);
    }
  }
});

test('the mark is a back tab, then a front tab, then the dot — drawn in that order', () => {
  const prims = scene(CLEAR, 0.5);
  assert.deepEqual(prims.map((p) => p.layer || p.role), ['back', 'front', 'core']);
});

test('the back tab is fainter and thinner than the front tab', () => {
  const [back, front] = scene(CLEAR, 0.5);
  assert.ok(back.opacity < front.opacity);
  assert.ok(back.sw < front.sw);
});

test('the dot sits inside the front tab', () => {
  assert.ok(inside(only(scene(CLEAR, 0.5), 'core')[0], FRONT));
});

test('scheduled → particles inside the back tab, above the front tab (heading out, kept behind)', () => {
  const particles = only(scene(SCHEDULED_MAX, 0.5), 'particle');
  assert.equal(particles.length, SCHEDULED_MAX.particles);
  for (const p of particles) {
    assert.ok(inside(p, BACK), 'in the back tab');
    assert.ok(p.y < FRONT.y, 'above the front tab');
  }
});

test('back-now → particles settled low inside the front tab + exactly one dot', () => {
  const prims = scene(BACKNOW_MAX, 0.5);
  const particles = only(prims, 'particle');
  assert.equal(particles.length, BACKNOW_MAX.particles);
  for (const p of particles) {
    assert.ok(inside(p, FRONT), 'in the front tab');
    assert.ok(p.y > BOX / 2, 'settled low');
  }
  assert.equal(only(prims, 'dot').length, 1);
  assert.equal(prims[prims.length - 1].role, 'dot', 'the amber signal draws last so nothing occludes it');
});

test('the dot appears only in back-now', () => {
  assert.equal(only(scene(CLEAR, 0.5), 'dot').length, 0);
  assert.equal(only(scene(SCHEDULED, 0.5), 'dot').length, 0);
  assert.equal(only(scene(BACKNOW, 0.5), 'dot').length, 1);
});

test('breath modulates the core and the particles', () => {
  assert.notEqual(only(scene(SCHEDULED, 0), 'core')[0].r, only(scene(SCHEDULED, 1), 'core')[0].r);
  assert.notEqual(only(scene(SCHEDULED, 0), 'particle')[0].y, only(scene(SCHEDULED, 1), 'particle')[0].y);
  assert.notEqual(only(scene(BACKNOW, 0), 'particle')[0].y, only(scene(BACKNOW, 1), 'particle')[0].y);
});

test('reduced-motion still frame keeps scheduled distinct from clear', () => {
  assert.equal(only(scene(CLEAR, 0.5), 'particle').length, 0);
  assert.equal(only(scene(SCHEDULED, 0.5), 'particle').length, SCHEDULED.particles);
});

test('breath clamps to [0,1]; NaN / missing breath is the still frame', () => {
  assert.deepEqual(scene(SCHEDULED, -1), scene(SCHEDULED, 0));
  assert.deepEqual(scene(SCHEDULED, 2), scene(SCHEDULED, 1));
  assert.deepEqual(scene(SCHEDULED, NaN), scene(SCHEDULED, 0.5));
});

test('deterministic', () => {
  assert.deepEqual(scene(BACKNOW, 0.37), scene(BACKNOW, 0.37));
});

test('a null barometer → the bare mark, no particles, no dot, no throw', () => {
  const prims = scene(null, 0.5);
  assert.equal(only(prims, 'particle').length, 0);
  assert.equal(only(prims, 'dot').length, 0);
  assert.equal(only(prims, 'tab').length, 2);
});

test('exported geometry is frozen and matches the dot', () => {
  assert.ok(Object.isFrozen(BACK) && Object.isFrozen(FRONT) && Object.isFrozen(DOT));
  assert.ok(inside(DOT, FRONT));
});

test('the board loads the mark modules (not the retired puff ones) and paints tab primitives', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '../extension/newtab/newtab.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '../extension/newtab/newtab.js'), 'utf8');
  assert.ok(html.includes('../lib/markscene.js') && html.includes('../lib/markmoment.js'));
  assert.ok(!/puffscene|puffmoment/.test(html + js), 'no reference to the deleted puff modules');
  assert.ok(js.includes("p.role === 'tab'"), 'the favicon painter strokes tab primitives');
});
