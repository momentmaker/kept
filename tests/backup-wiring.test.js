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

const nt = read('extension/newtab/newtab.js');
const html = read('extension/newtab/newtab.html');

test('the board loads the store and backup libs before newtab.js', () => {
  for (const lib of ['../lib/store.js', '../lib/signalstore.js', '../lib/backup.js', '../lib/backupcrypto.js']) {
    assert.ok(html.indexOf(lib) >= 0 && html.indexOf(lib) < html.indexOf('src="newtab.js"'), lib);
  }
});

test('Settings has a Backup group: optional password, readable-file note, restore', () => {
  assert.match(nt, /function buildBackupGroup\(/);
  assert.match(nt, /Without a password the file is readable; it holds the text of pages you let go\./);
  assert.match(nt, /async function exportBackup\(/);
  assert.match(nt, /async function restoreBackup\(/);
});

test('restore validates (and decrypts) before any write; merges, never deletes (Review Focus 1/3)', () => {
  const body = nt.slice(nt.indexOf('async function restoreBackup('), nt.indexOf('function buildBackupGroup('));
  const v = body.indexOf('B.validate(');
  const firstWrite = Math.min(...['S.put(', 'chrome.storage.local.set(', 'SS.save('].map((w) => body.indexOf(w)).filter((i) => i >= 0));
  assert.ok(v >= 0 && v < firstWrite, 'validate before the first write');
  assert.ok(body.indexOf('B.validateData(') < firstWrite, 'decrypted data validated before writing');
  assert.match(body, /B\.mergeRecords\(/);
  assert.doesNotMatch(body, /\.remove\(|\.clear\(/);
  assert.match(body, /send\('backup-restored'\)/);
});

test('the summary offers what the backup had on — nothing switches on by itself (Review Focus 5)', () => {
  const body = nt.slice(nt.indexOf('async function restoreBackup('), nt.indexOf('function offerEnabled('));
  assert.doesNotMatch(body, /send\('auto-enable'\)/);
  assert.match(nt, /function offerEnabled\(/);
});

test('I1: the board ignores its own restore write — the summary and offers stay on screen', () => {
  const at = nt.indexOf("if (area !== 'local' || !changes.boardConfig");
  assert.match(nt.slice(at, at + 200), /restoringBackup/);
  const body = nt.slice(nt.indexOf('async function restoreBackup('), nt.indexOf('function offerEnabled('));
  assert.match(body, /restoringBackup = true;/);
  assert.match(body, /finally \{[\s\S]*restoringBackup = false;/);
  // the board re-reads the restored layout BEFORE the flag clears, so a late storage event matches and is ignored
  const fin = body.slice(body.indexOf('finally {'));
  assert.ok(fin.indexOf('await loadAndRender()') >= 0 && fin.indexOf('await loadAndRender()') < fin.indexOf('restoringBackup = false;'));
});

test('I2/I3/I4: restore validates settings, writes the archive in one transaction, merges settings, and always tells the SW', () => {
  const body = nt.slice(nt.indexOf('async function restoreBackup('), nt.indexOf('function offerEnabled('));
  assert.match(body, /B\.validateData\(data, LEGACY\.LEGACY_THEME_KEY\)/);
  assert.match(body, /S\.putMany\(merged\.put\)/);
  assert.doesNotMatch(body, /S\.put\(r\)/);
  assert.match(body, /B\.mergeSettings\(/);
  assert.match(body, /finally \{[\s\S]*send\('backup-restored'\)/);
});

test('I6: an encrypted backup asks for the password twice', () => {
  assert.match(nt, /Confirm password/);
  assert.match(nt, /The passwords don’t match\./);
});

test('offers only mark ✓ when granted, and skip what this copy already has on; the summary counts honestly', () => {
  const offer = nt.slice(nt.indexOf('function offerEnabled('), nt.indexOf('function buildBackupGroup('));
  assert.match(offer, /run\(\(ok\) => \{ if \(!ok\) return;/);
  assert.match(offer, /already/);
  const body = nt.slice(nt.indexOf('async function restoreBackup('), nt.indexOf('function offerEnabled('));
  assert.match(body, /merged\.put\.filter\(\(r\) => r\.snoozeState === 'snoozed'\)/);
});
