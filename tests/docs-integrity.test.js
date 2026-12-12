'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const LN = require('../extension/lib/legacynames.js');

test('every local image and link in the README resolves', () => {
  const targets = [...read('README.md').matchAll(/(?:src="|\]\()((?!https?:|#|mailto:)[^")#]+)/g)].map((m) => m[1]);
  const missing = targets.filter((t) => !fs.existsSync(path.join(ROOT, t)));
  assert.deepEqual(missing, []);
});

test('the dogfood checklist uses the real panel message key and archive database name', () => {
  const md = read('tests/MANUAL-DOGFOOD.md');
  assert.ok(!/\{\s*Kept\s*:/.test(md), 'panel envelopes use the lowercase `kept` key');
  assert.ok(md.includes(`IndexedDB → ${LN.LEGACY_DB_NAME} → signal`), 'the archive DB keeps its legacy name');
});

test('no doc spells a code identifier with a capital Kept', () => {
  let out = '';
  try {
    out = execFileSync('git', ['grep', '-n', '-E', String.raw`\b(self|root|window)\.Kept\b|\{ ?Kept ?:|Recall = .{1,2}Kept`, '--', 'docs', 'tests', 'README.md', 'CLAUDE.md'], { cwd: ROOT, encoding: 'utf8' });
  } catch (e) {
    if (e.status !== 1) throw e;   // 1 = no match
  }
  assert.equal(out, '');
});

test('the legacy-name guard allowlists files, not whole directories', () => {
  const src = read('tests/legacy-name.test.js');
  assert.ok(!src.includes('ALLOWED_DIRS'), 'no directory-wide exemption');
});

test('both copies of the privacy policy show the date of the latest change (bookmarks + weather)', () => {
  assert.match(read('PRIVACY.md'), /Effective date:\*\* 2026-12-12/);
  assert.match(read('site/privacy.html'), /Effective 2026-12-12/);
});

test('weather is disclosed as optional location sharing wherever data handling is listed', () => {
  const store = read('docs/store/permissions-and-data.md');
  assert.match(store, /\| Location \| Yes \(optional\) \|/);
  assert.doesNotMatch(store, /transfers user data to \*no one\*/);
  const site = read('site/privacy.html');
  assert.match(site, /<td>Location<\/td><td>Yes \(optional\)<\/td>/);
  assert.doesNotMatch(site, /health · location · communications/);
});

test('bookmark ranking is described as it works (most recent use), and disclosures point where they live', () => {
  for (const f of ['CHANGELOG.md', 'PRIVACY.md', 'site/privacy.html']) assert.doesNotMatch(read(f), /how often you open them/);
  assert.doesNotMatch(read('PRIVACY.md'), /each is disclosed in the panel\nfooter/);
  const ctx = read('docs/CONTEXT.md');
  const f5 = ctx.indexOf('### f. New-tab widget board'), s6 = ctx.indexOf('## 6.');
  const bullet = ctx.indexOf('Panels added: **Bookmarks**');
  const sep = ctx.lastIndexOf('\n---', s6);
  assert.ok(bullet > f5 && bullet < sep, 'the v2.1.0 bullet sits inside §5f, before the section separator');
});
