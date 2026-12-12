'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const bg = read('extension/background.js');
const fnBody = (name) => {
  const at = bg.indexOf(`async function ${name}(`);
  assert.ok(at >= 0, `${name} exists`);
  const next = bg.indexOf('\nasync function ', at + 10);
  const next2 = bg.indexOf('\nfunction ', at + 10);
  const end = Math.min(...[next, next2].filter((i) => i > 0));
  return bg.slice(at, end);
};

test('first-seen lives in local storage (survives restart), tabstate stays in session', () => {
  assert.match(bg, /const FIRST_SEEN_KEY = 'tabFirstSeen';/);
  assert.match(bg, /local\.get\(FIRST_SEEN_KEY\)/);
});

test('restore inheritance happens only for restore-burst tabs, never for a normal new tab (Review Focus 3)', () => {
  const body = fnBody('stampCreated');
  assert.match(body, /burst === 'restore'/);
  assert.match(body, /tabstate\.restoreFrom\(/);
});

test('the sweep adopts unrecorded tabs and prunes first-seen to open tabs before classifying', () => {
  const body = fnBody('runAutoSweep');
  const rec = body.indexOf('reconcileClocks(');
  const cls = body.indexOf('eligibility.classify(');
  assert.ok(rec >= 0 && cls > rec, 'reconcileClocks runs before classify');
  const r = fnBody('reconcileClocks');
  assert.match(r, /tabstate\.adopt\(/);
  assert.match(r, /tabstate\.pruneFirstSeen\(/);
});

test('the sweep closes stalest first and stops at SWEEP_CLOSE_CAP', () => {
  assert.match(bg, /const SWEEP_CLOSE_CAP = 5;/);
  const body = fnBody('runAutoSweep');
  assert.match(body, /tabstate\.stalestFirst\(/);
  assert.match(body, /closed >= SWEEP_CLOSE_CAP/);
});
