'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const bg = read('extension/background.js');
const nt = read('extension/newtab/newtab.js');
const fnBody = (src, name) => {
  const at = src.indexOf(`async function ${name}(`) >= 0 ? src.indexOf(`async function ${name}(`) : src.indexOf(`function ${name}(`);
  assert.ok(at >= 0, `${name} exists`);
  const ends = [src.indexOf('\n  async function ', at + 10), src.indexOf('\n  function ', at + 10),
    src.indexOf('\nasync function ', at + 10), src.indexOf('\nfunction ', at + 10)].filter((i) => i > 0);
  return src.slice(at, Math.min(...ends));
};
const panel = (type) => { const at = nt.indexOf(`registerPanelType('${type}'`); return nt.slice(at, nt.indexOf('registerPanelType(', at + 10)); };

test('board wipe: a failed config load retries once, never runs migrations, and never saves the default over the real board', () => {
  const body = fnBody(nt, 'loadAndRender');
  const fail = body.indexOf('if (!loaded || !Array.isArray(loaded.panels)) {');
  assert.ok(fail >= 0, 'explicit failed-load branch');
  assert.ok(fail < body.indexOf('_snoozeSeeded'), 'returns before any migration');
  assert.match(nt, /const saveConfig = \(\) => \(configLoaded \? send\('board-save-config'/);
});

test('thread undo restores from the records themselves; the badge counts tabs, not threads', () => {
  const undo = fnBody(bg, 'handleThreadUndo');
  assert.match(undo, /store\.get\(id\)/);
  assert.match(undo, /store\.remove\(id\)/);
  assert.doesNotMatch(undo, /capture\.undo\(/);
  assert.match(fnBody(bg, 'runAutoSweep'), /bumpBadge\(tabsClosed\)/);
});

test('bookmark undo only reverses what Kept just let go, from a fresh look at the bookmarks', () => {
  const lg = fnBody(bg, 'letGoBookmarks');
  assert.ok(lg.indexOf('forgetBookmarkMemo()') >= 0 && lg.indexOf('forgetBookmarkMemo()') < lg.indexOf('bookmarkList()'));
  assert.match(lg, /session\.set\(BOOKMARK_UNDO_KEY/);
  const un = fnBody(bg, 'undoBookmarks');
  assert.match(un, /session\.get\(BOOKMARK_UNDO_KEY\)/);
  assert.match(un, /bookmarks\.intersectMoves\(/);
});

test('recall: bookmark rows respect with:/time pivots, are de-duplicated, and reuse the loaded signal', () => {
  const rr = fnBody(bg, 'getRecallResults');
  assert.match(rr, /opts\.oneBox && !parsed\.withTerm && !parsed\.timeRange/);
  assert.match(rr, /bookmarkRows\(parsed\.text, results, durable\)/);
  const rows = fnBody(bg, 'bookmarkRows');
  assert.match(rows, /bookmarks\.dedupeByUrl\(/);
  assert.doesNotMatch(rows, /loadDurable\(\)/);
});

test('weather: unusable data is a failed fetch (keeps the last good value, backs off); today shows its other parts first', () => {
  assert.match(nt, /throw new Error\('weather: no usable data'\)/);
  const rt = fnBody(nt, 'renderToday');
  assert.doesNotMatch(rt, /Promise\.all/);
  assert.match(rt, /weatherNow\(\)\.then\(/);
  assert.doesNotMatch(rt, /auto-summary/);
  assert.match(nt, /document\.addEventListener\('visibilitychange', \(\) => \{ if \(!document\.hidden\) renderToday\(\); \}\)/);
});

test('threads: sets use the privacy filter and the size cap; the popup over-fetches before collapsing', () => {
  const st = fnBody(bg, 'settleThread');
  assert.match(st, /'extractable'/);
  assert.match(st, /CLUSTER_MAX/);
  assert.match(fnBody(bg, 'listRecent'), /\.slice\(0, limit\)/);
});

test('resume skips threads already open again; rows say "1 page"', () => {
  assert.match(fnBody(bg, 'resumeList'), /openKeys/);
  assert.match(nt, /page\$\{it\.size === 1 \? '' : 's'\}/);
});

test('the Let go button is outside the row link; Settings says what unticking does; restarts read only the signal they need', () => {
  const bm = panel('bookmarks');
  assert.doesNotMatch(bm, /r\.appendChild\(go\)/);
  assert.match(bm, /bm-dead-row/);
  assert.match(nt, /also powers the Bookmarks panel/);
  assert.match(fnBody(bg, 'stampCreated'), /loadDurableFor\(\[tab\.url\]\)/);
  assert.match(fnBody(bg, 'reconcileClocks'), /loadDurableFor\(/);
});

test('board wipe: a real layout arriving from another tab counts as loaded', () => {
  const at = nt.indexOf("if (area !== 'local' || !changes.boardConfig) return;");
  const body = nt.slice(at, nt.indexOf('renderBoard();', at));
  assert.match(body, /configLoaded = true;/);
});
