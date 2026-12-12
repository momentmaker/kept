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
