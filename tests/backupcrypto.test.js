'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../extension/lib/backupcrypto.js');

const subtle = globalThis.crypto.subtle;
const rand = (a) => globalThis.crypto.getRandomValues(a);
const data = { records: [{ id: 'r', url: 'https://a.example/', timestamp: 1, content: 'secret text' }], signal: {}, settings: {} };

test('round trip with the right password', async () => {
  const env = await C.encrypt(data, 'correct horse', subtle, rand);
  assert.equal(env.kdf.iterations, C.ITERATIONS);
  assert.ok(!JSON.stringify(env).includes('secret text'), 'ciphertext only');
  assert.deepEqual(await C.decrypt(env, 'correct horse', subtle), data);
});

test('a wrong password or tampered data fails clearly (Review Focus 2)', async () => {
  const env = await C.encrypt(data, 'pw', subtle, rand);
  await assert.rejects(C.decrypt(env, 'nope', subtle), /Wrong password, or the backup file is damaged/);
  const bytes = Buffer.from(env.data, 'base64'); bytes[5] ^= 1;
  await assert.rejects(C.decrypt({ ...env, data: bytes.toString('base64') }, 'pw', subtle), /Wrong password, or the backup file is damaged/);
});

test('salt and iv are fresh for every backup', async () => {
  const a = await C.encrypt(data, 'pw', subtle, rand);
  const b = await C.encrypt(data, 'pw', subtle, rand);
  assert.notEqual(a.kdf.salt, b.kdf.salt);
  assert.notEqual(a.cipher.iv, b.cipher.iv);
});

test('base64 helpers round-trip large buffers in chunks (no per-byte string building)', () => {
  const big = new Uint8Array(300000);
  for (let i = 0; i < big.length; i += 65536) globalThis.crypto.getRandomValues(big.subarray(i, Math.min(i + 65536, big.length)));
  const back = C._fromB64(C._toB64(big));
  assert.equal(back.length, big.length);
  assert.deepEqual(Buffer.from(back), Buffer.from(big));
  assert.equal(C._toB64(big), Buffer.from(big).toString('base64'));
});
