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
