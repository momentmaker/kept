'use strict';

// A page you reopen from Kept leaves the lists you browse until it is let go again; search
// still finds it. The rule itself is in tests/recallpage.test.js; these pin where it applies.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const bg = read('extension/background.js');
const nt = read('extension/newtab/newtab.js');
const fnBody = (name) => {
  const at = bg.indexOf(`async function ${name}(`);
  assert.ok(at >= 0, `${name} exists`);
  const ends = [bg.indexOf('\nasync function ', at + 10), bg.indexOf('\nfunction ', at + 10)].filter((i) => i > 0);
  return bg.slice(at, Math.min(...ends));
};

test('the board, the popup and resume all list only pages still let go', () => {
  for (const name of ['getRecallResults', 'listRecent', 'resumeList']) {
    assert.match(fnBody(name), /recallpage\.stillLetGo\(/, name);
  }
});

test('search does not hide reopened pages', () => {
  const body = fnBody('getRecallResults');
  const searchPath = body.slice(0, body.indexOf('} else if (parsed.withTerm'));
  assert.doesNotMatch(searchPath, /stillLetGo/);
});

test('bringing back a set marks its pages reopened', () => {
  const body = fnBody('restoreSet');
  assert.match(body, /store\.getByCanonicalKey\(/);
  assert.match(body, /store\.touch\(/);
});

test('bringing back a thread clears its row, as opening a page does', () => {
  const at = nt.indexOf('registerPanelType(LEGACY.LEGACY_RECALL_PANEL_TYPE');
  const handlers = nt.slice(at, nt.indexOf('let destroyed = false;', at));
  assert.equal((handlers.match(/dismissRow\(id\);/g) || []).length, 2);
});
