'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const bg = read('extension/background.js');
const fnBody = (src, name) => {
  const at = src.indexOf(`async function ${name}(`) >= 0 ? src.indexOf(`async function ${name}(`) : src.indexOf(`function ${name}(`);
  assert.ok(at >= 0, `${name} exists`);
  const ends = [src.indexOf('\n  async function ', at + 10), src.indexOf('\n  function ', at + 10),
    src.indexOf('\nasync function ', at + 10), src.indexOf('\nfunction ', at + 10)].filter((i) => i > 0);
  return src.slice(at, Math.min(...ends));
};

test('after a restore the SW rebuilds its index and re-arms clock snoozes only (Review Focus 4)', () => {
  assert.match(bg, /msg\.type === 'backup-restored'/);
  const body = fnBody(bg, 'afterRestore');
  assert.match(body, /search\.buildFrom\(/);
  assert.match(body, /persistSnapshot\(\)/);
  assert.match(body, /snooze\.pendingClock\(/);
  assert.doesNotMatch(body, /pendingStartup|flipBackNow/);
});

test('no downloads permission was added', () => {
  const m = JSON.parse(read('extension/manifest.json'));
  assert.ok(!m.permissions.includes('downloads') && !(m.optional_permissions || []).includes('downloads'));
});
