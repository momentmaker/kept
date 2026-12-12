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

test('the sweep settles cold threads before single tabs; a thread counts as one close', () => {
  const body = fnBody('runAutoSweep');
  const t = body.indexOf('threads.group(');
  const single = body.indexOf('eligibility.classify(');
  assert.ok(t >= 0 && single > t, 'threads are evaluated first');
  assert.match(body, /threads\.isCold\(/);
  assert.match(body, /eagerness\.toThreadWindowMs\(/);
  assert.match(body, /settleThread\(/);
});

test('thread members pass only the never-touch gate; members of a settled thread are skipped as singles', () => {
  const body = fnBody('settleThread');
  assert.match(body, /eligibility\.neverTouch\(/);
  assert.match(body, /threadLead:/);
  assert.match(fnBody('runAutoSweep'), /settledIds/);
});

test('a settled thread gets one notification whose Undo restores every member that closed (Review Focus 4)', () => {
  assert.match(bg, /'kept-undo-thread:'/);
  assert.match(bg, /const THREAD_UNDO_KEY = 'threadUndo';/);
  const undo = fnBody('handleThreadUndo');
  assert.match(undo, /capture\.undo\(/);
  assert.match(undo, /recordIds/);
});

test('popup list and board browse collapse threads; restore-thread is routed', () => {
  assert.match(fnBody('listRecent'), /threads\.collapse\(/);
  assert.match(fnBody('getRecallResults'), /threads\.collapse\(/);
  assert.match(bg, /msg\.type === 'restore-thread'/);
  assert.match(read('extension/lib/store.js'), /threadId: v\.threadId/);
  assert.match(read('extension/popup/popup.js'), /threadSize/);
  assert.match(read('extension/newtab/newtab.js'), /threadSize/);
});
