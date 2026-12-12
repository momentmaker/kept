'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const LN = require('../extension/lib/legacynames.js');

test('legacy names keep the exact pre-rename storage values', () => {
  assert.deepEqual({ ...LN }, {
    LEGACY_DB_NAME: 'ypuf',
    LEGACY_THEME_KEY: 'ypuf-theme',
    LEGACY_RECALL_PANEL_TYPE: 'ypuf',
    LEGACY_RECALL_PANEL_ID: 'ypuf-1',
    LEGACY_MODEL_CACHE: 'ypuf-semantic-v1',
    LEGACY_MODEL_CACHE_KEYS: LN.LEGACY_MODEL_CACHE_KEYS,   // exact strings pinned in tests/modelasset-cache.test.js
  });
});

test('legacy names are frozen', () => {
  assert.ok(Object.isFrozen(LN));
  assert.ok(Object.isFrozen(LN.LEGACY_MODEL_CACHE_KEYS));
});

test('the archive database and model cache are opened under the legacy names', () => {
  const store = require('../extension/lib/store.js');
  const modelasset = require('../extension/lib/modelasset.js');
  assert.equal(store.DB_NAME, LN.LEGACY_DB_NAME);
  assert.equal(modelasset.CACHE_NAME, LN.LEGACY_MODEL_CACHE);
});

test('theme-preinit reads the same localStorage key (it runs before the namespace exists)', () => {
  const src = read('extension/lib/theme-preinit.js');
  assert.ok(src.includes(`localStorage.getItem('${LN.LEGACY_THEME_KEY}')`));
});

test('the service worker loads legacynames before any lib that reads it', () => {
  const src = read('extension/background.js');
  const list = src.match(/importScripts\(([\s\S]*?)\);/)[1];
  const at = (f) => list.indexOf(`'${f}'`);
  assert.ok(at('lib/legacynames.js') >= 0, 'legacynames is imported');
  assert.ok(at('lib/legacynames.js') < at('lib/store.js'));
  assert.ok(at('lib/legacynames.js') < at('lib/modelasset.js'));
});

test('every overlay injection ships legacynames first', () => {
  const src = read('extension/background.js');
  const lists = [...src.matchAll(/files:\s*\[([^\]]*)\]/g)].map((m) => m[1]).filter((l) => l.includes('overlay/'));
  assert.equal(lists.length, 2, 'recall overlay + snooze overlay');
  for (const l of lists) assert.match(l.trim(), /^'lib\/legacynames\.js'/);
});

test('pages load legacynames before their main script', () => {
  for (const [page, main] of [['extension/newtab/newtab.html', 'newtab.js'], ['extension/popup/popup.html', 'popup.js']]) {
    const html = read(page);
    const ln = html.indexOf('../lib/legacynames.js');
    assert.ok(ln >= 0, `${page} loads legacynames`);
    assert.ok(ln < html.indexOf(`src="${main}"`), `${page} loads it before ${main}`);
  }
});

test('the default board and Recall panel registration use the legacy type, not a literal', () => {
  assert.match(read('extension/background.js'), /DEFAULT_BOARD = \{ panels: \[\{ id: legacyNames\.LEGACY_RECALL_PANEL_ID, type: legacyNames\.LEGACY_RECALL_PANEL_TYPE \}/);
  assert.match(read('extension/newtab/newtab.js'), /registerPanelType\(LEGACY\.LEGACY_RECALL_PANEL_TYPE,/);
});
