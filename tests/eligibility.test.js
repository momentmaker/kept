'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const eligibility = require('../extension/lib/eligibility.js');
const tabstate = require('../extension/lib/tabstate.js');
const exclusion = require('../extension/lib/exclusion.js');

// A graced, stale, lightly-touched, known-clean record — the zombie shape.
function zombieRec(over = {}) {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 0, {});
  tabstate.recordActivated(s, 1, 0, 'https://news.com/a'); // observed once, long ago
  tabstate.setDirty(s, 1, false);
  return Object.assign(s[1], over);
}

const TAB = { id: 1, url: 'https://news.com/a', incognito: false, audible: false, pinned: false, frozen: false };

const D = (over = {}) => Object.assign({
  rec: zombieRec(),
  tabstate,
  signal: { dwell: {}, revisits: {} },
  isProtected: () => false,
  classify: exclusion.classify,
  userBlocklist: [],
  now: 10_000,
  staleWindowMs: 1_000,
  dwellFloorMs: 5_000,
  activationFloor: 3,
}, over);

test('AE1: a stale, unengaged, never-touch-clear, capturable tab is a zombie', () => {
  assert.equal(eligibility.classify(TAB, D()), 'zombie');
});

test('AE2: audible / pinned / dirty / protected tabs are kept', () => {
  assert.equal(eligibility.classify({ ...TAB, audible: true }, D()), 'keep');
  assert.equal(eligibility.classify({ ...TAB, pinned: true }, D()), 'keep');
  assert.equal(eligibility.classify(TAB, D({ rec: zombieRec({ dirty: true }) })), 'keep');
  assert.equal(eligibility.classify(TAB, D({ isProtected: () => true })), 'keep');
});

test('unknown or frozen dirty-state fails safe (keep)', () => {
  assert.equal(eligibility.classify(TAB, D({ rec: zombieRec({ dirty: 'unknown' }) })), 'keep');
  assert.equal(eligibility.classify({ ...TAB, frozen: true }, D()), 'keep'); // frozen → dirtyOf unknown
});

test('P0 URL-drift: an engaged tab gets twice the window even with zero per-URL signal', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 0, {});
  tabstate.recordActivated(s, 1, 0, 'https://app.com/a');
  tabstate.recordActivated(s, 1, 1, 'https://app.com/b');
  tabstate.recordActivated(s, 1, 2, 'https://app.com/c');
  tabstate.setDirty(s, 1, false);
  const tab = { ...TAB, url: 'https://app.com/c' };
  assert.equal(eligibility.classify(tab, D({ rec: s[1], now: 1_500 })), 'keep');    // past W, inside 2W
  assert.equal(eligibility.classify(tab, D({ rec: s[1], now: 2_500 })), 'zombie');  // past 2W
});

test('a revisit or dwell above the floor doubles the window instead of keeping forever', () => {
  const revisited = D({ signal: { dwell: {}, revisits: { 'https://news.com/a': 2 } } });
  const dwelled = D({ signal: { dwell: { 'https://news.com/a': 6_000 }, revisits: {} } });
  for (const d of [revisited, dwelled]) {
    assert.equal(eligibility.classify(TAB, { ...d, now: 1_500 }), 'keep');
    assert.equal(eligibility.classify(TAB, { ...d, now: 2_500 }), 'zombie');
  }
});

test('AE3: a burst flag is no longer immunity; a missing record still keeps', () => {
  assert.equal(eligibility.classify(TAB, D({ rec: zombieRec({ burst: 'restore' }) })), 'zombie');
  assert.equal(eligibility.classify(TAB, D({ rec: zombieRec({ burst: 'bulk' }) })), 'zombie');
  assert.equal(eligibility.classify(TAB, D({ rec: undefined })), 'keep');
  assert.equal(eligibility.classify(TAB, D({ now: 500 })), 'keep');   // not yet stale
});

test('a never-activated tab is judged from when it opened', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 0, {});
  tabstate.setDirty(s, 1, false);
  assert.equal(eligibility.classify(TAB, D({ rec: s[1], now: 500 })), 'keep');
  assert.equal(eligibility.classify(TAB, D({ rec: s[1], now: 1_500 })), 'zombie');
});

test('AE4/R10: blocklisted, incognito, and restricted-scheme tabs are excluded', () => {
  assert.equal(eligibility.classify({ ...TAB, url: 'https://www.chase.com/x' }, D()), 'excluded');
  assert.equal(eligibility.classify({ ...TAB, incognito: true }, D()), 'excluded');
  assert.equal(eligibility.classify({ ...TAB, url: 'chrome://settings' }, D()), 'excluded');
  assert.equal(eligibility.classify({ ...TAB, url: 'https://site.com/a.pdf' }, D()), 'excluded');
});

test('a never-loaded restored tab with no dirty report counts as clean', () => {
  const rec = zombieRec({ dirty: 'unknown' });
  assert.equal(eligibility.classify({ ...TAB, status: 'unloaded' }, D({ rec })), 'zombie');
  assert.equal(eligibility.classify({ ...TAB, discarded: true }, D({ rec })), 'zombie');
});

test('a discarded tab that last reported typing stays (Review Focus 2)', () => {
  assert.equal(eligibility.classify({ ...TAB, discarded: true }, D({ rec: zombieRec({ dirty: true }) })), 'keep');
});

test('neverTouch reports only the hard signals', () => {
  assert.equal(eligibility.neverTouch(TAB, D()), null);
  assert.equal(eligibility.neverTouch({ ...TAB, pinned: true }, D()), 'keep');
  assert.equal(eligibility.neverTouch({ ...TAB, incognito: true }, D()), 'excluded');
  assert.equal(eligibility.neverTouch(TAB, D({ isProtected: () => true })), 'keep');
  assert.equal(eligibility.neverTouch(TAB, D({ rec: zombieRec({ dirty: true }) })), 'keep');
});

test('windowFor doubles for any engagement signal', () => {
  assert.equal(eligibility.windowFor(TAB, D()), 1_000);
  assert.equal(eligibility.windowFor(TAB, D({ rec: zombieRec({ activations: 3 }) })), 2_000);
  assert.equal(eligibility.windowFor(TAB, D({ signal: { dwell: {}, revisits: { 'https://news.com/a': 2 } } })), 2_000);
});

test('C1: the tab in front of any window is never let go', () => {
  assert.equal(eligibility.classify({ ...TAB, active: true }, D()), 'keep');
});

test('C1: a recent view from window focus (durable signal) keeps a tab fresh', () => {
  const signal = { dwell: {}, revisits: {}, lastActiveAt: { 'https://news.com/a': 9_500 } };
  assert.equal(eligibility.classify(TAB, D({ signal })), 'keep');
});

test('M1: a first view alone is not a revisit (the signal counts every foreground)', () => {
  assert.equal(eligibility.windowFor(TAB, D({ signal: { dwell: {}, revisits: { 'https://news.com/a': 1 } } })), 1_000);
  assert.equal(eligibility.windowFor(TAB, D({ signal: { dwell: {}, revisits: { 'https://news.com/a': 2 } } })), 2_000);
});

test('I3: an unloaded tab whose address was marked dirty before the restart stays', () => {
  const rec = zombieRec({ dirty: 'unknown' });
  const dirtyMarked = (u) => u === 'https://news.com/a';
  assert.equal(eligibility.classify({ ...TAB, status: 'unloaded' }, D({ rec, dirtyMarked })), 'keep');
  assert.equal(eligibility.classify({ ...TAB, discarded: true }, D({ rec, dirtyMarked })), 'keep');
});

test('a record with no clock yet is kept, never judged stale from time zero', () => {
  const s = tabstate.emptyState();
  tabstate.setDirty(s, 1, false);
  assert.equal(eligibility.classify(TAB, D({ rec: s[1] })), 'keep');
});
