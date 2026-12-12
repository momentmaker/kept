'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const bg = read('extension/background.js');
const nt = read('extension/newtab/newtab.js');

test('resume: SW lists recent threads; the panel restores a thread; new installs get it by default', () => {
  assert.match(bg, /msg\.type === 'resume-list'/);
  assert.match(bg, /threads\.recent\(/);
  assert.match(nt, /registerPanelType\('resume', \{/);
  assert.match(nt, /send\('restore-thread', \{ recordId: it\.id \}\)/);
  assert.match(bg, /\{ id: 'resume-1', type: 'resume', col: 2 \}/);
});

test('scratchpad: one local note, capped, autosaved, never sent', () => {
  assert.match(nt, /registerPanelType\('scratchpad', \{/);
  assert.match(nt, /const SCRATCH_KEY = 'scratchpad';/);
  assert.match(nt, /maxLength = 10000/);
  assert.match(nt, /setTimeout\(save, 600\)/);
  const at = nt.indexOf("registerPanelType('scratchpad'");
  const body = nt.slice(at, nt.indexOf('registerPanelType(', at + 10));
  assert.doesNotMatch(body, /fetch\(|send\(/);
});
