'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const K = require('../extension/lib/backup.js');

const keyOf = (u) => { try { const x = new URL(u); return x.origin + x.pathname; } catch { return u; } };

test('build makes a version-1 plain envelope; validate accepts it', () => {
  const env = K.build({ records: [{ id: 'r', url: 'https://a.example/', timestamp: 1 }], signal: { dwell: {}, revisits: {}, lastActiveAt: {} }, settings: { boardConfig: { panels: [] } }, enabled: { auto: true }, now: 42 });
  assert.equal(env.format, 'kept-backup');
  assert.equal(env.version, 1);
  assert.equal(env.createdAt, 42);
  assert.equal(env.encrypted, false);
  assert.deepEqual(K.validate(env), { ok: true, error: '' });
});

test('validate refuses anything that is not a backup, a newer version, or a damaged shape (Review Focus 1)', () => {
  assert.equal(K.validate(null).ok, false);
  assert.equal(K.validate({ format: 'other' }).ok, false);
  assert.match(K.validate({ format: 'kept-backup', version: 2, encrypted: false, data: {} }).error, /newer Kept/);
  assert.equal(K.validate({ format: 'kept-backup', version: 1, encrypted: false, data: { records: 'x' } }).ok, false);
  assert.equal(K.validate({ format: 'kept-backup', version: 1, encrypted: true, data: 'abc' }).ok, false);   // no kdf/cipher
  assert.equal(K.validate({ format: 'kept-backup', version: 1, encrypted: false, data: { records: [{ id: 'x' }], signal: {}, settings: {} } }).ok, false);   // record without url/timestamp
});

test('validate accepts a well-formed encrypted envelope', () => {
  const env = { format: 'kept-backup', version: 1, createdAt: 1, encrypted: true, kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: 310000, salt: 'c2FsdA==' }, cipher: { name: 'AES-GCM', iv: 'aXY=' }, data: 'Y2lwaGVy' };
  assert.equal(K.validate(env).ok, true);
});

test('mergeRecords: new pages are added; a newer backup page updates and keeps the receiving id; an older one is skipped (Review Focus 3)', () => {
  const existing = [
    { id: 'e1', url: 'https://a.example/x', timestamp: 100, title: 'old A' },
    { id: 'e2', url: 'https://b.example/y', timestamp: 900, title: 'newer here' },
  ];
  const incoming = [
    { id: 'i1', url: 'https://a.example/x?q=1', timestamp: 200, title: 'new A', snoozeState: 'snoozed', returnAt: 5 },
    { id: 'i2', url: 'https://b.example/y', timestamp: 300, title: 'older there' },
    { id: 'i3', url: 'https://c.example/z', timestamp: 50, title: 'brand new' },
  ];
  const r = K.mergeRecords(existing, incoming, keyOf);
  assert.equal(r.added, 1);
  assert.equal(r.updated, 1);
  assert.deepEqual(r.put.map((p) => [p.id, p.title]), [['e1', 'new A'], ['i3', 'brand new']]);
  assert.equal(r.put[0].snoozeState, 'snoozed');
  assert.equal(r.put[0].returnAt, 5);
});

test('mergeSignal keeps the larger counts and the latest view per address', () => {
  const a = { dwell: { u: 10 }, revisits: { u: 2, v: 1 }, lastActiveAt: { u: 100 } };
  const b = { dwell: { u: 5, w: 7 }, revisits: { u: 4 }, lastActiveAt: { u: 50, w: 9 } };
  assert.deepEqual(K.mergeSignal(a, b), { dwell: { u: 10, w: 7 }, revisits: { u: 4, v: 1 }, lastActiveAt: { u: 100, w: 9 } });
});

test('pickSettings carries only the allowlist — never autoEnabled or semanticEnabled (Review Focus 5)', () => {
  const all = { boardConfig: { panels: [] }, 'theme-x': 'star', autoEagerness: 'bold', protection: {}, userBlocklist: ['a.com'], weather: { city: 'X' }, scratchpad: { text: 'hi' },
    autoEnabled: true, semanticEnabled: true, tabstate: {}, searchSnapshot: 'big' };
  const out = K.pickSettings(all, 'theme-x');
  assert.deepEqual(Object.keys(out).sort(), ['autoEagerness', 'boardConfig', 'protection', 'scratchpad', 'theme-x', 'userBlocklist', 'weather']);
  assert.deepEqual(K.SETTINGS_KEYS('theme-x').includes('autoEnabled'), false);
});

const good = () => ({ records: [{ id: 'r', url: 'https://a.example/', timestamp: 1 }], signal: {}, settings: {} });

test('validateData refuses records the archive can\'t safely store (Review Focus 1)', () => {
  const bad = (rec) => { const d = good(); d.records = [rec]; return K.validateData(d).ok; };
  assert.equal(bad({ url: 'https://a.example/', timestamp: 1 }), false);                       // no id
  assert.equal(bad({ id: { x: 1 }, url: 'https://a.example/', timestamp: 1 }), false);         // non-key id
  assert.equal(bad({ id: 'r', url: 'https://a.example/', timestamp: 1, returnAt: 'soon' }), false);
  assert.equal(bad({ id: 'r', url: 'https://a.example/', timestamp: 1, snoozeState: 7 }), false);
  assert.equal(bad({ id: 'r', url: 'https://a.example/', timestamp: 1, siblings: 'x' }), false);
  assert.equal(bad({ id: 'r', url: 'https://a.example/', timestamp: 1, snoozeState: null, siblings: [], returnAt: 9 }), true);
});

test('validateData refuses settings with a broken shape (a damaged file is refused before any write)', () => {
  const withSettings = (s) => { const d = good(); d.settings = s; return K.validateData(d, 'theme-x').ok; };
  assert.equal(withSettings({ boardConfig: { panels: 'x' } }), false);
  assert.equal(withSettings({ userBlocklist: { a: 1 } }), false);
  assert.equal(withSettings({ userBlocklist: ['a.com', 3] }), false);
  assert.equal(withSettings({ protection: ['a.com'] }), false);
  assert.equal(withSettings({ autoEagerness: 3 }), false);
  assert.equal(withSettings({ 'theme-x': {} }), false);
  assert.equal(withSettings({ weather: { city: 'X', lat: 'n', lon: 1 } }), false);
  assert.equal(withSettings({ scratchpad: { text: 5 } }), false);
  assert.equal(withSettings({ boardConfig: { panels: [] }, userBlocklist: ['a.com'], protection: { 'a.com': true }, autoEagerness: 'bold', 'theme-x': 'star', weather: { city: 'X', lat: 1, lon: 2, unit: 'celsius' }, scratchpad: { text: 'hi', savedAt: 1 } }), true);
});

test('mergeSettings: layout/theme/eagerness/weather from the backup; never-touch + protection unite; the newer note wins', () => {
  const here = { boardConfig: { panels: ['here'] }, userBlocklist: ['mine.com', 'both.com'], protection: { 'p1.com': true }, scratchpad: { text: 'newer here', savedAt: 200 }, autoEagerness: 'timid' };
  const back = { boardConfig: { panels: ['back'] }, userBlocklist: ['both.com', 'theirs.com'], protection: { 'p2.com': true }, scratchpad: { text: 'older backup', savedAt: 100 }, autoEagerness: 'bold', weather: { city: 'X', lat: 1, lon: 2 } };
  const m = K.mergeSettings(here, back, 'theme-x');
  assert.deepEqual(m.boardConfig, { panels: ['back'] });
  assert.equal(m.autoEagerness, 'bold');
  assert.deepEqual(m.weather, { city: 'X', lat: 1, lon: 2 });
  assert.deepEqual(m.userBlocklist.slice().sort(), ['both.com', 'mine.com', 'theirs.com']);
  assert.deepEqual(m.protection, { 'p1.com': true, 'p2.com': true });
  assert.equal(m.scratchpad.text, 'newer here');
  assert.equal(K.mergeSettings({ scratchpad: { text: 'a', savedAt: 1 } }, { scratchpad: { text: 'b', savedAt: 2 } }, 't').scratchpad.text, 'b');
  assert.equal('theme-x' in K.mergeSettings(here, back, 'theme-x'), false);   // absent in the backup → untouched here
});
