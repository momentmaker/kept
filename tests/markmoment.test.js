'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { arrival, letGo, BOX } = require('../extension/lib/markmoment.js');
const markscene = require('../extension/lib/markscene.js');

const inside = (pt, box) => pt.x > box.x && pt.x < box.x + box.w && pt.y > box.y && pt.y < box.y + box.h;
const samples = (fn) => Array.from({ length: 11 }, (_, i) => fn(i / 10));

test('arrival starts above the mark, faint, and lands inside the front tab, bright', () => {
  const a = arrival(0), b = arrival(1);
  assert.ok(a.y < markscene.BACK.y, 'starts above the whole mark');
  assert.ok(a.opacity < 0.2, 'starts faint');
  assert.ok(inside(b, markscene.FRONT), 'lands in the front tab');
  assert.ok(b.opacity > 0.7, 'present once it lands');
});

test('arrival descends and fades in monotonically', () => {
  const s = samples(arrival);
  for (let i = 1; i < s.length; i++) {
    assert.ok(s[i].y >= s[i - 1].y - 1e-9, 'never rises');
    assert.ok(s[i].opacity >= s[i - 1].opacity - 1e-9, 'never fades back');
  }
});

test('let-go starts at the dot and settles inside the back tab — archived, not gone', () => {
  const a = letGo(0), b = letGo(1);
  assert.ok(Math.hypot(a.x - markscene.DOT.x, a.y - markscene.DOT.y) < 1, 'starts at the dot');
  assert.ok(inside(b, markscene.BACK), 'ends in the back tab');
  assert.ok(!inside(b, markscene.FRONT), 'visibly out of the front tab');
  assert.ok(b.opacity >= 0.2, 'still visible at rest — it is kept, not vanished');
  assert.ok(Math.hypot(b.x - a.x, b.y - a.y) > 12, 'travels a readable distance');
});

test('let-go moves up-right and dims monotonically', () => {
  const s = samples(letGo);
  for (let i = 1; i < s.length; i++) {
    assert.ok(s[i].y <= s[i - 1].y + 1e-9, 'never drops');
    assert.ok(s[i].x >= s[i - 1].x - 1e-9, 'never moves left');
    assert.ok(s[i].opacity <= s[i - 1].opacity + 1e-9, 'never brightens');
  }
});

test('progress clamps — out of range / NaN / undefined match an endpoint', () => {
  assert.deepEqual(arrival(-1), arrival(0));
  assert.deepEqual(arrival(2), arrival(1));
  assert.deepEqual(letGo(5), letGo(1));
  assert.deepEqual(arrival(NaN), arrival(0));
  assert.deepEqual(letGo(undefined), letGo(0));
});

test('shares markscene\'s BOX space', () => {
  assert.equal(BOX, markscene.BOX);
});

test('every sample is finite, in-box, opacity in [0,1]', () => {
  for (const fn of [arrival, letGo]) {
    for (const s of samples(fn)) {
      for (const k of ['x', 'y', 'r', 'opacity']) assert.ok(Number.isFinite(s[k]), `${k} finite`);
      assert.ok(s.x >= 0 && s.x <= BOX && s.y >= 0 && s.y <= BOX);
      assert.ok(s.opacity >= 0 && s.opacity <= 1);
    }
  }
});
