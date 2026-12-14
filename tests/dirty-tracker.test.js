'use strict';

// The dirty tracker runs in a page's isolated world. When Kept reloads or updates, the
// copy injected by the previous load can be left behind in an already-open page, cut off
// from the extension. A fresh injection must still install and report, or that tab stays
// 'unknown' — and an unknown tab is never let go.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'extension/content/dirty-tracker.js'), 'utf8');

function fakePage() {
  const listeners = [];
  const on = (type, fn) => listeners.push({ type, fn });
  const window = { addEventListener: on };
  const document = { addEventListener: on };
  return { window, document, listeners };
}

function inject(page, load) {
  const sent = [];
  page.window.__keptTrackerLoad = load;
  const chrome = { runtime: { sendMessage: (m) => sent.push(JSON.parse(JSON.stringify(m))) } };
  vm.runInNewContext(SRC, { window: page.window, document: page.document, chrome });
  return sent;
}

const edit = (page) => {
  const target = { matches: () => true };
  for (const l of page.listeners) if (l.type === 'input') l.fn({ target });
};

test('a first injection reports a clean baseline', () => {
  const sent = inject(fakePage(), 'load-A');
  assert.deepEqual(sent, [{ type: 'dirty', dirty: false }]);
});

test('a second injection from the same extension load is a no-op', () => {
  const page = fakePage();
  inject(page, 'load-A');
  const sent = inject(page, 'load-A');
  assert.deepEqual(sent, []);
});

test('an injection from a newer extension load takes over from the stranded copy', () => {
  const page = fakePage();
  inject(page, 'load-A');
  const sent = inject(page, 'load-B');
  assert.deepEqual(sent, [{ type: 'dirty', dirty: false }]);
});

test('the newer copy reports edits through its own live connection', () => {
  const page = fakePage();
  inject(page, 'load-A');
  const sent = inject(page, 'load-B');
  edit(page);
  assert.deepEqual(sent.at(-1), { type: 'dirty', dirty: true });
});

test('a copy left by a pre-fix build (flag set to true) does not block a fresh injection', () => {
  const page = fakePage();
  page.window.__keptDirtyTracker = true;
  const sent = inject(page, 'load-B');
  assert.deepEqual(sent, [{ type: 'dirty', dirty: false }]);
});
