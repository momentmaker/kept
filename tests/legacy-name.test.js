'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

// The old product name may appear only where it names saved data or records the rename.
// Each cap is the exact number of lines allowed to mention it, so a new stray mention in
// an allowed file still fails.
const OLD_NAME = ['y', 'p', 'u', 'f'].join('');
const ALLOWED = {
  'extension/lib/legacynames.js': 8,       // the persisted storage names
  'extension/lib/theme-preinit.js': 1,     // pre-paint theme key literal (can't import)
  'extension/newtab/newtab.css': 2,        // Recall panel data-type selector + pointer comment
  'tests/legacynames.test.js': 5,
  'tests/modelasset-cache.test.js': 1,
  'tests/boardclean.test.js': 3,           // v1 board fixtures
  'tests/brand.test.js': 1,                // asserts the old mark file is gone
  'tests/MANUAL-DOGFOOD.md': 3,            // the real Cache Storage bucket + archive DB names testers see
  'CHANGELOG.md': 1,                       // "… is now Kept"
  'CLAUDE.md': 2,                          // rename note + legacy storage pointer
  'docs/CONTEXT.md': 1,                    // rename history
  'docs/superpowers/specs/2026-12-11-rename-to-kept-design.md': 28,   // the rename's own spec
  'docs/superpowers/plans/2026-12-11-rename-to-kept.md': 86,          // and its plan
};

function mentions() {
  let out = '';
  try {
    out = execFileSync('git', ['grep', '-n', '-i', '-I', OLD_NAME, '--', '.', ':!extension/vendor'], {
      cwd: path.join(__dirname, '..'), encoding: 'utf8',
    });
  } catch (e) {
    if (e.status === 1) return {};   // git grep exits 1 when nothing matches
    throw e;
  }
  const counts = {};
  for (const line of out.split('\n').filter(Boolean)) {
    const file = line.split(':')[0];
    counts[file] = (counts[file] || 0) + 1;
  }
  return counts;
}

test('the old name appears only in allowlisted files', () => {
  const stray = Object.keys(mentions()).filter((f) => !(f in ALLOWED));
  assert.deepEqual(stray, [], `remove the old name from: ${stray.join(', ')}`);
});

test('allowlisted files do not grow new mentions', () => {
  const counts = mentions();
  for (const [file, max] of Object.entries(ALLOWED)) {
    assert.ok((counts[file] || 0) <= max, `${file} has ${counts[file]} mentions (max ${max})`);
  }
});
