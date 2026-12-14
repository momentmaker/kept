'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const tabstate = require('../extension/lib/tabstate.js');

// --- staleness / grace -----------------------------------------------------

test('a tab idle past the window with no engagement is stale; a fresh one is not', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 0, {});
  tabstate.recordActivated(s, 1, 0);          // observed once, long ago
  tabstate.recordCreated(s, 2, 9_000, {});
  tabstate.recordActivated(s, 2, 9_000);      // observed just now
  const now = 10_000, window = 5_000;
  assert.equal(tabstate.isStale(s[1], now, window), true);
  assert.equal(tabstate.isStale(s[2], now, window), false);
});

test('AE6: a tab idle past the window but recently re-activated is NOT stale', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 0, {});
  tabstate.recordActivated(s, 1, 0);
  tabstate.recordActivated(s, 1, 9_500);      // came back to it
  assert.equal(tabstate.isStale(s[1], 10_000, 5_000), false);
});

test('isStale falls back to createdAt for a record never activated', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 0, {});        // background tab, never activated
  assert.equal(tabstate.isStale(s[1], 10_000, 5_000), true);  // measured from createdAt
  assert.equal(tabstate.isStale(s[1], 3_000, 5_000), false);
});

test('gracePassed is false until the tab has been the active tab at least once', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 0, {});        // created in background, never activated
  assert.equal(tabstate.gracePassed(s[1]), false);
  tabstate.recordActivated(s, 1, 100);
  assert.equal(tabstate.gracePassed(s[1]), true);
});

// --- engagement (URL-drift safety, P0) -------------------------------------

test('a tab activated at/above the floor is engaged regardless of URL', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 0, { host: 'app.com' });
  tabstate.recordActivated(s, 1, 1, 'app.com/a');
  tabstate.recordActivated(s, 1, 2, 'app.com/b');   // navigated within the SPA
  tabstate.recordActivated(s, 1, 3, 'app.com/c');
  assert.equal(tabstate.isEngaged(s[1], 3), true);
  assert.equal(tabstate.isEngaged(s[1], 5), false);
});

// --- burst / restored session (AE3) ----------------------------------------

test('AE3: tabs created inside the post-startup grace window are flagged burst', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 1_000, { startupAt: 0, startupGraceMs: 5_000 });
  assert.equal(s[1].burst, 'restore');
  assert.equal(tabstate.isBurst(s[1]), true);
  tabstate.recordCreated(s, 2, 9_000, { startupAt: 0, startupGraceMs: 5_000 });
  assert.equal(s[2].burst, false);
});

test('AE3: a dense burst of opener-less tabs is flagged burst (open-all-bookmarks)', () => {
  const s = tabstate.emptyState();
  const opts = { burstWindowMs: 1_000, burstMinCluster: 3 };
  tabstate.recordCreated(s, 1, 100, opts);
  tabstate.recordCreated(s, 2, 200, opts);
  tabstate.recordCreated(s, 3, 300, opts);
  assert.deepEqual([s[1].burst, s[2].burst, s[3].burst], ['bulk', 'bulk', 'bulk']);
});

test('a tab opened from a link (has opener) is not treated as a burst', () => {
  const s = tabstate.emptyState();
  const opts = { burstWindowMs: 1_000, burstMinCluster: 2 };
  tabstate.recordCreated(s, 1, 100, Object.assign({ openerTabId: 7 }, opts));
  tabstate.recordCreated(s, 2, 150, Object.assign({ openerTabId: 7 }, opts));
  assert.equal(tabstate.isBurst(s[1]), false);
  assert.equal(tabstate.isBurst(s[2]), false);
});

// --- cold-start fail-safe --------------------------------------------------

test('a tab with no persisted record fails safe: not graced, not engaged, not stale', () => {
  const s = tabstate.emptyState();              // SW never saw this tab (asleep during restore)
  assert.equal(tabstate.gracePassed(s[999]), false);
  assert.equal(tabstate.isEngaged(s[999], 1), false);
  assert.equal(tabstate.isStale(s[999], 1e9, 1), false);
});

// --- dirty-state (U3 lands here) -------------------------------------------

test('dirtyOf: unknown when unobserved, reflects last-known when set', () => {
  const s = tabstate.emptyState();
  assert.equal(tabstate.dirtyOf(s[1], { id: 1 }), 'unknown');
  tabstate.recordCreated(s, 1, 0, {});
  assert.equal(tabstate.dirtyOf(s[1], { id: 1 }), 'unknown');  // created but never reported
  tabstate.setDirty(s, 1, false);
  assert.equal(tabstate.dirtyOf(s[1], { id: 1 }), false);
  tabstate.setDirty(s, 1, true);
  assert.equal(tabstate.dirtyOf(s[1], { id: 1 }), true);
});

test('a frozen tab degrades to unknown even with a last-known clean value', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 0, {});
  tabstate.setDirty(s, 1, false);
  assert.equal(tabstate.dirtyOf(s[1], { id: 1, frozen: true }), 'unknown');
});

// --- persistence faithfulness + purge --------------------------------------

test('state round-trips through JSON (storage faithfulness, no in-memory-only fields)', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 0, { host: 'a.com' });
  tabstate.recordActivated(s, 1, 5, 'a.com/x');
  const revived = JSON.parse(JSON.stringify(s));
  assert.equal(tabstate.isEngaged(revived[1], 1), true);
  assert.equal(revived[1].lastActivatedAt, 5);
});

test('deleteByTabId and deleteByDomain purge per-tab records', () => {
  const s = tabstate.emptyState();
  tabstate.recordActivated(s, 1, 0, 'https://bank.com/a');
  tabstate.recordActivated(s, 2, 0, 'https://sub.bank.com/b');
  tabstate.recordActivated(s, 3, 0, 'https://news.com/c');
  tabstate.deleteByDomain(s, 'bank.com');
  assert.deepEqual(Object.keys(s), ['3']);
  tabstate.deleteByTabId(s, 3);
  assert.deepEqual(Object.keys(s), []);
});

// --- tab sprawl (spec §2): burst kinds, opener, restart-surviving clocks ----

test('the first activation clears a burst flag', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 1_000, { startupAt: 0, startupGraceMs: 5_000 });
  tabstate.recordActivated(s, 1, 2_000, 'https://a.com/');
  assert.equal(s[1].burst, false);
});

test('recordCreated keeps the opener tab id', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 2, 0, { openerTabId: 7 });
  tabstate.recordCreated(s, 3, 0, {});
  assert.equal(s[2].openerTabId, 7);
  assert.equal(s[3].openerTabId, null);
});

test('refTime is the last activation, else the creation time', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 100, {});
  assert.equal(tabstate.refTime(s[1]), 100);
  tabstate.recordActivated(s, 1, 500);
  assert.equal(tabstate.refTime(s[1]), 500);
  assert.equal(tabstate.refTime(undefined), null);
});

const keyOf = (u) => { try { const x = new URL(u); return x.origin + x.pathname; } catch { return ''; } };

test('restoreFrom: a URL seen open before the restart keeps its age and last view', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 9_000, {});
  const firstSeen = { 'https://a.com/x': 1_000 };
  const lastActiveAt = { 'https://a.com/x?q=1': 4_000 };
  tabstate.restoreFrom(s[1], 'https://a.com/x?q=1', { firstSeen, lastActiveAt, keyOf });
  assert.equal(s[1].createdAt, 1_000);
  assert.equal(s[1].lastActivatedAt, 4_000);
  assert.equal(s[1].activations, 0);
});

test('restoreFrom: no first-seen entry leaves the record fresh (an old visit is not an open tab)', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 9_000, {});
  tabstate.restoreFrom(s[1], 'https://a.com/x', { firstSeen: {}, lastActiveAt: { 'https://a.com/x': 10 }, keyOf });
  assert.equal(s[1].createdAt, 9_000);
  assert.equal(s[1].lastActivatedAt, null);
});

test('restoreFrom: a last view older than first-seen is ignored', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 9_000, {});
  tabstate.restoreFrom(s[1], 'https://a.com/x', { firstSeen: { 'https://a.com/x': 5_000 }, lastActiveAt: { 'https://a.com/x': 10 }, keyOf });
  assert.equal(s[1].createdAt, 5_000);
  assert.equal(s[1].lastActivatedAt, null);
});

test('noteFirstSeen adds once per address; duplicates share the oldest', () => {
  const fs = {};
  assert.equal(tabstate.noteFirstSeen(fs, 'https://a.com/x?1', 100, keyOf), true);
  assert.equal(tabstate.noteFirstSeen(fs, 'https://a.com/x?2', 900, keyOf), false);
  assert.deepEqual(fs, { 'https://a.com/x': 100 });
  assert.equal(tabstate.noteFirstSeen(fs, 'chrome://newtab/', 100, () => ''), false);
});

test('pruneFirstSeen keeps only addresses that are still open', () => {
  const fs = { 'https://a.com/x': 1, 'https://b.com/y': 2 };
  assert.equal(tabstate.pruneFirstSeen(fs, ['https://a.com/x?z'], keyOf), true);
  assert.deepEqual(fs, { 'https://a.com/x': 1 });
  assert.equal(tabstate.pruneFirstSeen(fs, ['https://a.com/x'], keyOf), false);
});

test('adopt records unrecorded open tabs, restoring what it can', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 50, {});
  const tabs = [{ id: 1, url: 'https://a.com/' }, { id: 2, url: 'https://b.com/p' }, { id: 3, url: 'https://c.com/' }];
  const n = tabstate.adopt(s, tabs, 9_000, { firstSeen: { 'https://b.com/p': 2_000 }, lastActiveAt: {}, keyOf });
  assert.equal(n, 2);
  assert.equal(s[1].createdAt, 50);
  assert.equal(s[2].createdAt, 2_000);
  assert.equal(s[3].createdAt, 9_000);
  assert.equal(s[2].host, 'b.com');
});

test('dirtyOf: an unloaded or discarded tab with no report is clean; a report wins', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 0, {});
  assert.equal(tabstate.dirtyOf(s[1], { status: 'unloaded' }), false);
  assert.equal(tabstate.dirtyOf(s[1], { discarded: true }), false);
  tabstate.setDirty(s, 1, true);
  assert.equal(tabstate.dirtyOf(s[1], { discarded: true }), true);
  assert.equal(tabstate.dirtyOf(s[1], { frozen: true }), 'unknown');
});

test('stalestFirst orders by oldest reference time; unknown last', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 300, {});
  tabstate.recordCreated(s, 2, 100, {});
  tabstate.recordCreated(s, 3, 200, {}); tabstate.recordActivated(s, 3, 900);
  const out = tabstate.stalestFirst([{ id: 1 }, { id: 9 }, { id: 2 }, { id: 3 }], s).map((t) => t.id);
  assert.deepEqual(out, [2, 1, 3, 9]);
});

test('I2: deleteKeysByDomain drops a forgotten domain from an address-keyed map', () => {
  const m = { 'https://a.com/x': 1, 'https://www.a.com/y': 2, 'https://b.com/z': 3 };
  assert.equal(tabstate.deleteKeysByDomain(m, 'a.com'), true);
  assert.deepEqual(m, { 'https://b.com/z': 3 });
  assert.equal(tabstate.deleteKeysByDomain(m, 'a.com'), false);
});

// A dirty report can land before the tab has any clock (the worker just reloaded and
// re-checked open tabs). That report must not invent a clock at time zero, which would
// make the tab look ancient.
test('setDirty on an unrecorded tab records the report but no clock', () => {
  const s = tabstate.emptyState();
  tabstate.setDirty(s, 1, false);
  assert.equal(s[1].dirty, false);
  assert.equal(tabstate.refTime(s[1]), null);
});

test('adopt gives a report-only record its clock and keeps the report', () => {
  const s = tabstate.emptyState();
  tabstate.setDirty(s, 2, false);
  const n = tabstate.adopt(s, [{ id: 2, url: 'https://b.com/p' }], 9_000, { firstSeen: { 'https://b.com/p': 2_000 }, lastActiveAt: {}, keyOf });
  assert.equal(n, 1);
  assert.equal(s[2].createdAt, 2_000);
  assert.equal(s[2].host, 'b.com');
  assert.equal(s[2].dirty, false);
});

test('adopt keeps an activation already recorded on a report-only record', () => {
  const s = tabstate.emptyState();
  tabstate.setDirty(s, 2, false);
  tabstate.recordActivated(s, 2, 8_000, 'https://b.com/p');
  tabstate.adopt(s, [{ id: 2, url: 'https://b.com/p' }], 9_000, { firstSeen: { 'https://b.com/p': 2_000 }, lastActiveAt: {}, keyOf });
  assert.equal(s[2].lastActivatedAt, 8_000);
  assert.equal(s[2].activations, 1);
});

// --- the tab in front counts as visited only after VISIT_MS ------------------

test('leaveFront after a glance leaves the tab clock alone', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 100, {});
  assert.equal(tabstate.leaveFront(s, { tabId: 1, since: 1000 }, 3999, 3000), false);
  assert.equal(s[1].lastActivatedAt, null);
  assert.equal(s[1].activations, 0);
});

test('leaveFront after VISIT_MS records the activation at leave time', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 100, {});
  assert.equal(tabstate.leaveFront(s, { tabId: 1, since: 1000 }, 4000, 3000), true);
  assert.equal(s[1].lastActivatedAt, 4000);
  assert.equal(s[1].activations, 1);
});

test('a glance does not clear a restored tab\'s burst', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 100, { startupAt: 100, startupGraceMs: 1000 });
  tabstate.leaveFront(s, { tabId: 1, since: 1000 }, 1500, 3000);
  assert.equal(s[1].burst, 'restore');
});

test('leaveFront with nothing in front is a no-op', () => {
  const s = tabstate.emptyState();
  assert.equal(tabstate.leaveFront(s, null, 4000, 3000), false);
  assert.deepEqual(s, {});
});
