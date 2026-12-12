'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { dropUnknownPanels, staleCacheKeys } = require('../extension/lib/boardclean.js');
const LN = require('../extension/lib/legacynames.js');

const KNOWN = [LN.LEGACY_RECALL_PANEL_TYPE, 'rss', 'topsites', 'snooze'];

test('an unregistered panel type is dropped and the board reports a change', () => {
  const panels = [{ id: 'ypuf-1', type: 'ypuf', col: 0 }, { id: 'crypto-1', type: 'crypto', col: 2, config: { tokens: ['bitcoin'] } }];
  const out = dropUnknownPanels(panels, KNOWN);
  assert.deepEqual(out.panels.map((p) => p.id), ['ypuf-1']);
  assert.equal(out.changed, true);
});

test('the legacy Recall panel from a v1 board survives (it is a known type)', () => {
  const out = dropUnknownPanels([{ id: LN.LEGACY_RECALL_PANEL_ID, type: LN.LEGACY_RECALL_PANEL_TYPE }], KNOWN);
  assert.equal(out.panels.length, 1);
  assert.equal(out.changed, false);
});

test('known panels keep their order, columns and config untouched', () => {
  const panels = [
    { id: 'snooze-1', type: 'snooze', col: 1 },
    { id: 'crypto-9', type: 'crypto', col: 0 },
    { id: 'rss-1', type: 'rss', col: 2, config: { url: 'https://e.test/feed' } },
  ];
  const out = dropUnknownPanels(panels, KNOWN);
  assert.deepEqual(out.panels, [panels[0], panels[2]]);
});

test('a board with nothing unknown is unchanged (so it is not re-saved)', () => {
  const panels = [{ id: 'rss-1', type: 'rss', col: 0 }];
  assert.equal(dropUnknownPanels(panels, KNOWN).changed, false);
});

test('the input array is not mutated', () => {
  const panels = [{ id: 'c', type: 'crypto' }];
  dropUnknownPanels(panels, KNOWN);
  assert.equal(panels.length, 1);
});

test('null entries and a non-array input are tolerated', () => {
  assert.deepEqual(dropUnknownPanels([null, { id: 'r', type: 'rss' }], KNOWN).panels, [{ id: 'r', type: 'rss' }]);
  assert.deepEqual(dropUnknownPanels(undefined, KNOWN), { panels: [], changed: false });
});

test('staleCacheKeys selects every crypto cache key (current and CoinGecko-era) and nothing else', () => {
  const keys = [
    'panel:crypto:DefiLlama:bitcoin,ethereum',
    'panel:crypto:bitcoin',
    'panel:rss:https://e.test/feed',
    'panel:oneline:gh',
    'boardConfig',
    'ypuf-theme',
  ];
  assert.deepEqual(staleCacheKeys(keys), ['panel:crypto:DefiLlama:bitcoin,ethereum', 'panel:crypto:bitcoin']);
});

test('staleCacheKeys ignores non-strings and empty input', () => {
  assert.deepEqual(staleCacheKeys([1, null, 'panel:crypto:x']), ['panel:crypto:x']);
  assert.deepEqual(staleCacheKeys(undefined), []);
});

// --- wiring (static: the SW and the board page aren't loadable in node) ------
const fs = require('node:fs');
const path = require('node:path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('the service worker imports boardclean and clears stale caches on install/update and on startup', () => {
  const src = read('extension/background.js');
  assert.ok(src.match(/importScripts\(([\s\S]*?)\);/)[1].includes("'lib/boardclean.js'"));
  const onInstalled = src.match(/chrome\.runtime\.onInstalled\.addListener\(\(\) => \{([^\n]*)\}\);/)[1];
  assert.ok(onInstalled.includes('clearStaleCaches()'), 'onInstalled runs the cleanup');
  const onStartup = src.match(/chrome\.runtime\.onStartup\.addListener\(\(\) => \{([\s\S]*?)\n\}\);/)[1];
  assert.ok(onStartup.includes('clearStaleCaches()'), 'onStartup runs the cleanup');
});

test('the board drops unknown panels both when it loads and when another tab syncs', () => {
  const src = read('extension/newtab/newtab.js');
  assert.ok(read('extension/newtab/newtab.html').includes('../lib/boardclean.js'));
  const uses = src.match(/boardclean\.dropUnknownPanels\(/g) || [];
  assert.equal(uses.length, 2, 'loadAndRender + storage.onChanged');
});

test('no user-facing copy still advertises the removed price panel', () => {
  for (const f of ['README.md', 'PRIVACY.md', 'site/index.html', 'site/privacy.html', 'docs/store/listing.md']) {
    const text = read(f).replace(/\s+/g, ' ');
    assert.doesNotMatch(text, /\bcrypto\b|panels \(RSS, prices/i, `${f} still mentions the price panel`);
  }
});
