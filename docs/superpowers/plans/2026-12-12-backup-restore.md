# Backup & Restore Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Settings → Backup: save everything Kept knows to one (optionally encrypted) file, and merge it into any other copy of Kept.

**Architecture:** Pure `lib/backup.js` (build / validate / merge) and `lib/backupcrypto.js` (Web Crypto AES-GCM + PBKDF2) do the thinking, tested in Node with the real `crypto.subtle`. The board page runs export/import directly against Kept's IndexedDB (same origin as the SW) and chrome.storage; the SW only rebuilds its search index and re-arms snooze alarms afterwards.

**Tech Stack:** vanilla-JS MV3, Web Crypto, `npm test`.

**Spec:** `docs/superpowers/specs/2026-12-12-backup-restore-design.md`

## Global Constraints

- Restore **merges**; it never deletes a record or signal row. Settings in the allowlist come from the backup.
- Settings allowlist: `boardConfig`, `LEGACY_THEME_KEY` (`legacyNames`), `autoEagerness`, `protection`, `userBlocklist`, `weather`, `scratchpad`.
- Never carried: `autoEnabled`, `semanticEnabled`, vectors, caches, per-tab clocks, permissions. Nothing is switched on silently.
- Format `{ format: 'kept-backup', version: 1, createdAt, encrypted, data | (kdf, cipher, data) }`; refuse `version > 1` and any malformed file **before writing anything**.
- Crypto: PBKDF2-SHA-256, 310 000 iterations, 16-byte salt, AES-GCM 256, 12-byte IV, fresh salt+IV per backup.
- No new permissions (download via Blob URL + `<a download>`).
- Never write the old product name in new files; storage names come from `legacyNames`.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; check `npm test` by exit code.

## Review Focus

1. A malformed, truncated or newer-version file — must be refused with a clear message and **zero writes**. Pinned by `validate` tests (Task 1) + the restore wiring test (Task 4).
2. Wrong password or tampered encrypted file — clear error, zero writes. Pinned by `backupcrypto` tests (Task 2).
3. Restoring onto a copy that has newer versions of the same pages — the receiving copy's newer pages survive. Pinned by `mergeRecords` (Task 1).
4. Snoozed pages restored — their alarms are re-armed without waking "when I'm back" snoozes early. Pinned by the SW wiring test (Task 3).
5. Restoring a backup made with auto-let-go on into a copy without page access — auto-let-go stays off; the summary offers it. Pinned by the `SETTINGS_KEYS` test (Task 1) + summary wiring (Task 4).

---

### Task 1: lib/backup.js

**Files:** Create `extension/lib/backup.js`; Test `tests/backup.test.js`.

**Interfaces — Produces:** `VERSION = 1`, `SETTINGS_KEYS(themeKey) -> string[]`, `build({ records, signal, settings, enabled, now }) -> envelope`, `validate(obj) -> { ok, error }`, `mergeRecords(existing, incoming, keyOf) -> { put, added, updated }`, `mergeSignal(a, b) -> map`, `pickSettings(all, themeKey) -> settings`.

- [ ] **Step 1: Write the failing tests** — create `tests/backup.test.js`:

```js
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
```

- [ ] **Step 2: Run** `node --test tests/backup.test.js` — Expected: FAIL, module not found.

- [ ] **Step 3: Implement** — create `extension/lib/backup.js`:

```js
/*
 * Kept — backup & restore (spec 2026-12-12-backup-restore).
 * Pure: builds the backup envelope, validates a file before anything is written, and
 * merges a backup into this copy — never deleting: pages match by canonical address
 * and the newer one wins (keeping this copy's id), visit signals keep the larger
 * counts and latest view, and only an allowlist of settings is carried.
 */
(function (root) {
  'use strict';

  const VERSION = 1;
  const FORMAT = 'kept-backup';
  const SETTINGS_KEYS = (themeKey) => ['boardConfig', themeKey, 'autoEagerness', 'protection', 'userBlocklist', 'weather', 'scratchpad'];

  function build({ records, signal, settings, enabled, now }) {
    return { format: FORMAT, version: VERSION, createdAt: now, encrypted: false,
      data: { records: records || [], signal: signal || { dwell: {}, revisits: {}, lastActiveAt: {} }, settings: settings || {}, enabled: enabled || {} } };
  }

  const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);

  function validate(obj) {
    const bad = (error) => ({ ok: false, error });
    if (!isObj(obj) || obj.format !== FORMAT) return bad('This isn’t a Kept backup file.');
    if (!Number.isInteger(obj.version) || obj.version < 1) return bad('This backup file is damaged.');
    if (obj.version > VERSION) return bad('This backup was made by a newer Kept — update Kept, then restore.');
    if (obj.encrypted) {
      const k = obj.kdf, c = obj.cipher;
      if (!isObj(k) || k.name !== 'PBKDF2' || !k.salt || !Number.isInteger(k.iterations) || !isObj(c) || c.name !== 'AES-GCM' || !c.iv || typeof obj.data !== 'string') {
        return bad('This backup file is damaged.');
      }
      return { ok: true, error: '' };
    }
    return validateData(obj.data);
  }

  function validateData(d) {
    const bad = { ok: false, error: 'This backup file is damaged.' };
    if (!isObj(d) || !Array.isArray(d.records) || !isObj(d.signal) || !isObj(d.settings)) return bad;
    for (const r of d.records) if (!isObj(r) || typeof r.url !== 'string' || !Number.isFinite(r.timestamp)) return bad;
    return { ok: true, error: '' };
  }

  function mergeRecords(existing, incoming, keyOf) {
    const byKey = new Map();
    for (const e of existing || []) {
      const k = keyOf(e.url);
      const cur = byKey.get(k);
      if (!cur || (e.timestamp || 0) > (cur.timestamp || 0)) byKey.set(k, e);
    }
    const put = [];
    let added = 0, updated = 0;
    for (const r of incoming || []) {
      const ex = byKey.get(keyOf(r.url));
      if (!ex) { put.push(r); added += 1; byKey.set(keyOf(r.url), r); continue; }
      if ((r.timestamp || 0) > (ex.timestamp || 0)) {
        const merged = Object.assign({}, r, { id: ex.id });
        put.push(merged); updated += 1; byKey.set(keyOf(r.url), merged);
      }
    }
    return { put, added, updated };
  }

  function mergeSignal(a, b) {
    const out = { dwell: {}, revisits: {}, lastActiveAt: {} };
    for (const field of Object.keys(out)) {
      for (const src of [a, b]) {
        const m = (src && src[field]) || {};
        for (const [url, v] of Object.entries(m)) if (Number.isFinite(v)) out[field][url] = Math.max(out[field][url] || 0, v);
      }
    }
    return out;
  }

  function pickSettings(all, themeKey) {
    const out = {};
    for (const k of SETTINGS_KEYS(themeKey)) if (all && all[k] !== undefined) out[k] = all[k];
    return out;
  }

  const api = { VERSION, FORMAT, SETTINGS_KEYS, build, validate, validateData, mergeRecords, mergeSignal, pickSettings };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.kept = Object.assign(root.kept || {}, { backup: api });
})(typeof self !== 'undefined' ? self : globalThis);
```

- [ ] **Step 4: Run** `node --test tests/backup.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(backup): pure build, validate and never-deleting merge`.

### Task 2: lib/backupcrypto.js

**Files:** Create `extension/lib/backupcrypto.js`; Test `tests/backupcrypto.test.js`.

**Interfaces — Produces:** `encrypt(dataObj, password, subtle, getRandomValues) -> Promise<{ kdf, cipher, data }>`, `decrypt(envelope, password, subtle) -> Promise<dataObj>` (rejects with `Error('Wrong password, or the backup file is damaged.')`), `ITERATIONS = 310000`.

- [ ] **Step 1: Write the failing tests** — `tests/backupcrypto.test.js`:

```js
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
```

- [ ] **Step 2: Run** `node --test tests/backupcrypto.test.js` — Expected: FAIL, module not found.

- [ ] **Step 3: Implement** — `extension/lib/backupcrypto.js`:

```js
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
  const toB64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s); };
  const fromB64 = (b64) => { const s = atob(b64); const u8 = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i); return u8; };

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

  const api = { encrypt, decrypt, ITERATIONS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.kept = Object.assign(root.kept || {}, { backupCrypto: api });
})(typeof self !== 'undefined' ? self : globalThis);
```

- [ ] **Step 4: Run** `node --test tests/backupcrypto.test.js` — Expected: PASS (3/3; ~1 s from the deliberate PBKDF2 cost).
- [ ] **Step 5: Commit** `feat(backup): password encryption with Web Crypto`.

### Task 3: SW — rebuild after a restore

**Files:** Modify `extension/background.js`; Test `tests/backup-wiring.test.js` (new).

- [ ] **Step 1: Write the failing test** — `tests/backup-wiring.test.js`:

```js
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
```

- [ ] **Step 2: Run** — Expected: FAIL (`afterRestore exists`).

- [ ] **Step 3: Implement** — in `extension/background.js`, after `snoozeStartup`:

```js
// After a restore (written by the board page straight into IndexedDB): rebuild the
// search index from the merged archive and re-arm clock snoozes. "When I'm back"
// snoozes wait for the next startup as always — a restore is not a restart.
async function afterRestore() {
  const all = await store.getAll();
  search.buildFrom(all);
  await persistSnapshot();
  for (const r of snooze.pendingClock(all)) createSnoozeAlarm(r.id, r.returnAt);
  return { ok: true, pages: all.length };
}
```

and route: `if (msg.type === 'backup-restored') return respond(afterRestore());` next to `resume-list`.

- [ ] **Step 4: Run** `node --check extension/background.js && npm test` — Expected: exit 0.
- [ ] **Step 5: Commit** `feat(backup): SW rebuilds index and re-arms snoozes after a restore`.

### Task 4: Settings → Backup (board page)

**Files:** Modify `extension/newtab/newtab.html`, `extension/newtab/newtab.js`, `extension/newtab/newtab.css`; Test `tests/backup-wiring.test.js`.

**Interfaces — Consumes:** `kept.store` (`getAll`, `put`, `withSignalStore`, `reqToPromise`, `canonicalKeyOf`), `kept.signalstore` (`loadAll`, `save`), `kept.backup`, `kept.backupCrypto`, `LEGACY.LEGACY_THEME_KEY`.

- [ ] **Step 1: Write the failing tests** — append to `tests/backup-wiring.test.js`:

```js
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
  const body = nt.slice(nt.indexOf('async function restoreBackup('), nt.indexOf('function buildBackupGroup('));
  assert.doesNotMatch(body, /send\('auto-enable'\)/);
  assert.match(nt, /function offerEnabled\(/);
});
```

- [ ] **Step 2: Run** — Expected: FAIL on the four new tests.

- [ ] **Step 3: Implement**

`extension/newtab/newtab.html` — immediately before `<script src="newtab.js"></script>` (after the weather/today libs) add:

```html
  <script src="../lib/store.js"></script>
  <script src="../lib/signalstore.js"></script>
  <script src="../lib/backup.js"></script>
  <script src="../lib/backupcrypto.js"></script>
```

`extension/newtab/newtab.js` — before `function buildSettingsGroups(container) {` add:

```js
  // --- Backup & restore (spec 2026-12-12-backup-restore) ---------------------
  // Runs here, in the board page: same origin as the SW, so it reads and writes Kept's
  // IndexedDB directly (no 20 MB message). Restore merges and never deletes.
  const dateStamp = () => new Date().toISOString().slice(0, 10);

  async function exportBackup(password) {
    const B = window.kept.backup, S = window.kept.store, SS = window.kept.signalstore;
    const sigDeps = { withSignalStore: S.withSignalStore, reqToPromise: S.reqToPromise };
    const themeKey = LEGACY.LEGACY_THEME_KEY;
    const [records, signal, all, bmGranted] = await Promise.all([
      S.getAll(), SS.loadAll(sigDeps),
      chrome.storage.local.get(B.SETTINGS_KEYS(themeKey).concat(['autoEnabled', 'semanticEnabled'])),
      chrome.permissions.contains({ permissions: ['bookmarks'] }).catch(() => false),
    ]);
    const enabled = { auto: all.autoEnabled === true, semantic: all.semanticEnabled === true, bookmarks: !!bmGranted, weather: !!all.weather };
    let env = B.build({ records, signal, settings: B.pickSettings(all, themeKey), enabled, now: Date.now() });
    if (password) {
      const sealed = await window.kept.backupCrypto.encrypt(env.data, password, crypto.subtle, (a) => crypto.getRandomValues(a));
      env = Object.assign({}, env, { encrypted: true }, sealed);
    }
    const blob = new Blob([JSON.stringify(env)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `kept-backup-${dateStamp()}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return records.length;
  }

  async function restoreBackup(file, askPassword) {
    const B = window.kept.backup, S = window.kept.store, SS = window.kept.signalstore;
    let env;
    try { env = JSON.parse(await file.text()); } catch { throw new Error('This isn’t a Kept backup file.'); }
    const check = B.validate(env);
    if (!check.ok) throw new Error(check.error);
    let data = env.data;
    if (env.encrypted) {
      const pw = await askPassword();
      if (!pw) throw new Error('Restore cancelled.');
      data = await window.kept.backupCrypto.decrypt(env, pw, crypto.subtle);
    }
    const dataCheck = B.validateData(data);
    if (!dataCheck.ok) throw new Error(dataCheck.error);

    // Everything is checked — now merge (never delete).
    const merged = B.mergeRecords(await S.getAll(), data.records, S.canonicalKeyOf);
    for (const r of merged.put) await S.put(r);
    const sigDeps = { withSignalStore: S.withSignalStore, reqToPromise: S.reqToPromise };
    const sig = B.mergeSignal(await SS.loadAll(sigDeps), data.signal);
    const urls = Object.keys(Object.assign({}, sig.dwell, sig.revisits, sig.lastActiveAt));
    if (urls.length) await SS.save(sigDeps, sig, urls);
    const settings = B.pickSettings(data.settings || {}, LEGACY.LEGACY_THEME_KEY);
    if (Object.keys(settings).length) await chrome.storage.local.set(settings);
    if (settings[LEGACY.LEGACY_THEME_KEY]) { try { localStorage.setItem(LEGACY.LEGACY_THEME_KEY, settings[LEGACY.LEGACY_THEME_KEY]); } catch { /* storage off */ } }
    await send('backup-restored');
    const snoozed = data.records.filter((r) => r.snoozeState).length;
    return { added: merged.added, updated: merged.updated, snoozed, enabled: data.enabled || {} };
  }

  // What the backup had on, offered — never switched on silently (each needs this copy's grant).
  function offerEnabled(container, enabled) {
    const offers = [];
    if (enabled.auto) offers.push(['Turn on auto-let-go', (done) => chrome.permissions.request({ origins: ['<all_urls>'] }, (g) => { if (g) send('auto-enable').then(done); })]);
    if (enabled.bookmarks) offers.push(['Allow bookmarks in recall', (done) => grantPermissionThenAdd('bookmarks', done)]);
    if (enabled.weather) offers.push(['Allow weather', (done) => chrome.permissions.request({ origins: WEATHER_ORIGINS }, () => { done(); renderToday(); })]);
    if (!offers.length && !enabled.semantic) return;
    const p = document.createElement('p'); p.className = 'muted backup-offers';
    p.textContent = 'The backup had these on: ';
    for (const [label, run] of offers) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'link'; b.textContent = label;
      b.addEventListener('click', () => run(() => { b.disabled = true; b.textContent = label + ' ✓'; }));
      p.appendChild(b);
    }
    if (enabled.semantic) p.appendChild(document.createTextNode(' · switch on Recall by meaning above to rebuild it.'));
    container.appendChild(p);
  }

  function buildBackupGroup(container) {
    const g = settingsGroup('Backup');
    const row = document.createElement('div'); row.className = 'backup-row';
    const pw = document.createElement('input'); pw.type = 'password'; pw.placeholder = 'Password (optional)'; pw.autocomplete = 'new-password'; pw.setAttribute('aria-label', 'Backup password (optional)');
    const save = document.createElement('button'); save.type = 'button'; save.className = 'link'; save.textContent = 'Back up now';
    row.append(pw, save);
    const note = document.createElement('p'); note.className = 'muted';
    note.textContent = 'Without a password the file is readable; it holds the text of pages you let go.';
    const restore = document.createElement('button'); restore.type = 'button'; restore.className = 'link'; restore.textContent = 'Restore from a backup…';
    const file = document.createElement('input'); file.type = 'file'; file.accept = '.json,application/json'; file.hidden = true;
    const msg = document.createElement('p'); msg.className = 'muted';
    g.append(row, note, restore, file, msg); container.appendChild(g);

    save.addEventListener('click', () => {
      save.disabled = true; msg.textContent = 'Preparing your backup…';
      exportBackup(pw.value).then((n) => { msg.textContent = `Saved a backup of ${n} pages.`; pw.value = ''; })
        .catch(() => { msg.textContent = 'Couldn’t make the backup.'; })
        .then(() => { save.disabled = false; });
    });
    restore.addEventListener('click', () => file.click());
    file.addEventListener('change', () => {
      const f = file.files && file.files[0];
      file.value = '';
      if (!f) return;
      const ask = () => Promise.resolve(window.prompt('This backup is password-protected. Password:') || '');
      msg.textContent = 'Restoring…';
      restoreBackup(f, ask).then((r) => {
        const parts = [`${r.added} new pages`, `${r.updated} updated`];
        if (r.snoozed) parts.push(`${r.snoozed} snoozes`);
        msg.textContent = `Restored ${parts.join(', ')}, your board and settings.`;
        offerEnabled(g, r.enabled);
        loadAndRender(); renderToday();   // re-read the restored board layout
      }).catch((e) => { msg.textContent = e && e.message ? e.message : 'Couldn’t restore that file.'; });
    });
  }
```

and add `buildBackupGroup(container);` in `buildSettingsGroups` after `buildWeatherGroup(container);`.

`extension/newtab/newtab.css` — append:

```css
/* Backup (spec 2026-12-12-backup-restore) */
.backup-row { display: flex; gap: 10px; align-items: center; }
.backup-row input { flex: 1; min-width: 0; }
.backup-offers .link { margin-left: 8px; }
```

- [ ] **Step 4: Run** `node --check extension/newtab/newtab.js && npm test` — Expected: exit 0.
- [ ] **Step 5: Commit** `feat(backup): Settings → Backup — save, restore (merge), optional password`.

### Task 5: docs

**Files:** `PRIVACY.md`, `site/privacy.html`, `CHANGELOG.md`, `docs/CONTEXT.md`, `tests/MANUAL-DOGFOOD.md`.

- [ ] **Step 1:** Both privacy policies, in the "What Kept stores" section, add: "**Backups.** In Settings you can save a backup file of your archive, visit signals and settings, and restore it into another copy of Kept. The file is created on your device and saved wherever you choose; Kept never sends it anywhere. Without a password the file is readable (it holds the text of pages you let go); with a password it is encrypted on your device."
- [ ] **Step 2:** CHANGELOG `## [Unreleased]` → `### Added`: "**Backup & restore.** Save everything Kept knows to one file (optionally password-protected) and restore it into any other copy of Kept — a new computer, the store version, or after moving the folder. Restoring merges; it never deletes."
- [ ] **Step 3:** CONTEXT §7 (privacy) append a bullet: "*(v2.1.0)* Backups are user-created local files (optional AES-GCM password); restore merges, never deletes; permissions are never carried. Spec: `docs/superpowers/specs/2026-12-12-backup-restore-design.md`."
- [ ] **Step 4:** MANUAL-DOGFOOD append a "v2.1.0 — backup & restore" section: back up (plain + with password) in one Brave profile; restore in another profile with the unpacked extension → pages, snoozes, board, theme, scratchpad arrive; offers appear for what was on; wrong password → clear message, nothing changed; a random JSON file → refused.
- [ ] **Step 5:** `npm test` exit 0; commit `docs: backup & restore — privacy, changelog, context, dogfood`.
