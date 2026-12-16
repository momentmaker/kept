'use strict';

// Pages opened from the new-tab board land in the board's own tab; the popup and the
// overlay keep opening new tabs. These pin the wiring; the rule itself is in
// tests/opentarget.test.js.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const bg = read('extension/background.js');
const fnBody = (src, name) => {
  const asyncAt = src.indexOf(`async function ${name}(`);
  const at = asyncAt >= 0 ? asyncAt : src.indexOf(`function ${name}(`);
  assert.ok(at >= 0, `${name} exists`);
  const ends = [src.indexOf('\nasync function ', at + 10), src.indexOf('\nfunction ', at + 10)].filter((i) => i > 0);
  return src.slice(at, Math.min(...ends));
};

test('the worker loads the placement rule', () => {
  assert.match(bg, /'lib\/opentarget\.js'/);
  assert.match(bg, /\bopentarget\b[^;]*\} = self\.kept;/);
});

test('only the board page may ask to open a page in its own tab', () => {
  const body = fnBody(bg, 'openOptsOf');
  assert.match(body, /sender\.url/);
  assert.match(body, /BOARD_URL/);
  assert.match(body, /hereTabId: sender\.tab\.id/);
  assert.match(body, /opentarget\.whereOf\(msg\.where\)/);
  assert.match(bg, /const BOARD_URL = chrome\.runtime\.getURL\('newtab\/newtab\.html'\)/);
});

test('every page-opening request from a page passes its open options', () => {
  for (const route of ['recall-open', 'focus-tab', 'restore-set', 'restore-thread', 'open-bookmark']) {
    const at = bg.indexOf(`msg.type === '${route}'`);
    assert.ok(at >= 0, `${route} route exists`);
    const line = bg.slice(at, bg.indexOf('\n', at));
    assert.match(line, /openOptsOf\(msg, sender\)/, `${route} passes openOptsOf`);
  }
});

test('reopening a page and switching to a tab both go through the placement rule', () => {
  assert.match(fnBody(bg, 'reopenUrl'), /opentarget\.place\(/);
  assert.match(fnBody(bg, 'focusTab'), /opentarget\.place\(/);
  assert.match(fnBody(bg, 'applyPlacement'), /chrome\.tabs\.update\(step\.tabId, \{ url \}\)/);
  assert.match(fnBody(bg, 'applyPlacement'), /chrome\.tabs\.remove\(step\.closeTabId\)/);
});

test('sets and threads open their first page in place and the rest behind it', () => {
  assert.match(fnBody(bg, 'restoreSet'), /opentarget\.groupWhere\(opts\.where, /);
  assert.match(fnBody(bg, 'restoreThread'), /opentarget\.groupWhere\(opts\.where, /);
});

test('a snooze returning on its own still opens in the background', () => {
  assert.match(fnBody(bg, 'reopenUrl'), /opts\.background \? 'background' : opts\.where/);
});

// --- the board side -------------------------------------------------------------

const nt = read('extension/newtab/newtab.js');
const sandbox = read('extension/panels/sandbox.js');

test('the board marks each open as here, or background on Cmd/Ctrl, with fresh from history', () => {
  assert.match(nt, /const openOpts = \(e\) => \(\{ where: \(e && \(e\.metaKey \|\| e\.ctrlKey\)\) \? 'background' : 'here', fresh: history\.length <= 1 \}\);/);
});

test('every board send that opens a page carries openOpts', () => {
  const opens = nt.match(/send\('(recall-open|open-bookmark|focus-tab|restore-set|restore-thread)', \{[^}]*\}/g) || [];
  assert.ok(opens.length >= 7, `found ${opens.length} page-opening sends`);
  for (const call of opens) assert.match(call, /\.\.\.openOpts\(/, call);
});

test('RSS headlines open here, or behind the board on Cmd/Ctrl+click', () => {
  assert.match(sandbox, /postIntent\('open', line\.open, !!\(ev\.metaKey \|\| ev\.ctrlKey\)\)/);
  const at = nt.indexOf('channel.resolveOpen(intent.index, links)');
  const block = nt.slice(at, at + 300);
  assert.match(block, /intent\.bg \? chrome\.tabs\.create\(\{ url, active: false \}\) : location\.assign\(url\)/);
});

test('top sites: a plain click follows the link here; a modified click opens behind the board', () => {
  const at = nt.indexOf("a.className = 'topsite';");
  const block = nt.slice(at, at + 1200);
  assert.match(block, /openOpts\(e\)\.where === 'background'/);
  assert.match(block, /chrome\.tabs\.create\(\{ url: a\.href, active: false \}\)/);
});

test('O and F click with the new-tab modifiers', () => {
  assert.match(nt, /case 'openNew':[^\n]*clickIn\(cursorRow\(\), '\.title\.clickable', true\)/);
  assert.match(nt, /case 'hintsNew':[^\n]*enterHints\(true\)/);
  assert.match(nt, /new MouseEvent\('click', \{ bubbles: true, cancelable: true, ctrlKey: true, metaKey: true \}\)/);
});
