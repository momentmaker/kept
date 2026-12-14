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
  assert.match(bg, /loadLocalMap\(FIRST_SEEN_KEY\)/);
  assert.match(bg, /const loadLocalMap = async \(key\) => \(await local\.get\(key\)\)/);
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
  assert.match(undo, /store\.remove\(id\)/);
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

test('C1: the sweep sees which tab is in front and when each was last viewed', () => {
  assert.match(bg, /active: t\.active/);
  const body = fnBody('runAutoSweep');
  assert.match(body, /threads\.anyActive\(/);
  assert.match(body, /lastActiveAt/);
});

test('I1: settling re-checks the remaining members are still cold before each close', () => {
  const body = fnBody('settleThread');
  assert.match(body, /loadTabstate\(\)/);
  assert.match(body, /threads\.isCold\(/);
  assert.match(body, /break;/);
});

test('I2: first-seen writes are gated, cleared on disable, purged on forget, pruned before the observation bar', () => {
  const note = fnBody('noteSeen');
  assert.match(note, /isAutoEnabled\(\)/);
  assert.match(note, /extractable/);
  assert.match(fnBody('autoDisable'), /FIRST_SEEN_KEY/);
  assert.match(fnBody('purgeDomainStores'), /deleteKeysByDomain/);
  const sweep = fnBody('runAutoSweep');
  assert.ok(sweep.indexOf('reconcileClocks(') < sweep.indexOf('meetsObservationBar('), 'pruning does not wait for the observation bar');
});

test('I3: a dirty report is remembered per address across restarts and fed to the gate', () => {
  assert.match(bg, /const DIRTY_MARKS_KEY = 'tabDirtyMarks';/);
  assert.match(fnBody('writeDirty'), /DIRTY_MARKS_KEY/);
  assert.match(bg, /dirtyMarked:/);
});

test('C2/I5: browse collapses threads before de-duplicating; restoreThread uses member records', () => {
  assert.match(fnBody('getRecallResults'), /dedupeRecords\(threads\.collapse\(/);
  const r = fnBody('restoreThread');
  assert.match(r, /threads\.restoreUrls\(/);
  assert.match(r, /threadId/);
});

test('already-open tabs get the dirty tracker when Kept loads or auto-let-go is enabled', () => {
  assert.match(fnBody('trackOpenTabs'), /maybeInjectDirty\(/);
  assert.match(bg, /onInstalled\.addListener\([\s\S]{0,300}trackOpenTabs\(\)/);
  assert.match(fnBody('autoEnable'), /trackOpenTabs\(\)/);
});

test('each injection carries this extension load\'s id so a stranded tracker cannot block it', () => {
  const body = fnBody('maybeInjectDirty');
  const stamp = body.indexOf('__keptTrackerLoad');
  const file = body.indexOf("'content/dirty-tracker.js'");
  assert.ok(stamp >= 0 && file > stamp, 'the load id is stamped before the tracker file runs');
});

test('the tab clock is stamped when a tab leaves the front, not when it arrives', () => {
  assert.doesNotMatch(bg, /stampActivated/);
  const body = fnBody('setFront');
  assert.match(body, /tabstate\.leaveFront\([\s\S]*signal\.VISIT_MS/);
  assert.match(body, /FRONT_KEY/);
  assert.match(bg, /onActivated\.addListener\([\s\S]{0,200}setFront\(tab\)/);
});

test('leaving the browser or switching windows ends the front tab\'s stint', () => {
  const at = bg.indexOf('chrome.windows.onFocusChanged.addListener');
  const listener = bg.slice(at, at + 400);
  assert.match(listener, /setFront\(null\)/);
  assert.match(listener, /setFront\(tab\)/);
});

test('closing the front tab forgets it, so no ghost record is stamped later', () => {
  assert.match(fnBody('purgeTab'), /FRONT_KEY/);
});
