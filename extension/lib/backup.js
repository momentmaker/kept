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
