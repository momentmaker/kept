/*
 * Kept — backup encryption (spec 2026-12-12-backup-restore §3).
 * Web Crypto only: PBKDF2-SHA-256 (310k iterations, fresh 16-byte salt) derives an
 * AES-GCM-256 key; a fresh 12-byte IV per backup. `subtle` / `getRandomValues` are
 * injected so the same code runs in the board page and in Node tests.
 */
(function (root) {
  'use strict';

  const ITERATIONS = 310000;
  const FAIL = 'Wrong password, or the backup file is damaged.';
  // Chunked: building the binary string one character at a time costs ~40 bytes per
  // input byte (gigabytes for a large archive); 32 KB chunks keep it near linear.
  const CHUNK = 0x8000;
  const toB64 = (u8) => {
    const parts = [];
    for (let i = 0; i < u8.length; i += CHUNK) parts.push(String.fromCharCode.apply(null, u8.subarray(i, i + CHUNK)));
    return btoa(parts.join(''));
  };
  const fromB64 = (b64) => {
    const s = atob(b64);
    const u8 = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
    return u8;
  };

  async function keyFrom(password, salt, iterations, subtle) {
    const base = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  async function encrypt(dataObj, password, subtle, getRandomValues) {
    const salt = getRandomValues(new Uint8Array(16));
    const iv = getRandomValues(new Uint8Array(12));
    const key = await keyFrom(password, salt, ITERATIONS, subtle);
    const plain = new TextEncoder().encode(JSON.stringify(dataObj));
    const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
    return { kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: ITERATIONS, salt: toB64(salt) }, cipher: { name: 'AES-GCM', iv: toB64(iv) }, data: toB64(ct) };
  }

  async function decrypt(envelope, password, subtle) {
    try {
      const key = await keyFrom(password, fromB64(envelope.kdf.salt), envelope.kdf.iterations, subtle);
      const plain = await subtle.decrypt({ name: 'AES-GCM', iv: fromB64(envelope.cipher.iv) }, key, fromB64(envelope.data));
      return JSON.parse(new TextDecoder().decode(plain));
    } catch (e) {
      throw new Error(FAIL);
    }
  }

  const api = { encrypt, decrypt, ITERATIONS, _toB64: toB64, _fromB64: fromB64 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.kept = Object.assign(root.kept || {}, { backupCrypto: api });
})(typeof self !== 'undefined' ? self : globalThis);
