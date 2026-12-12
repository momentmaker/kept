/*
 * Kept — board hygiene (v2.0.0 rename).
 *
 * Pure. dropUnknownPanels removes saved panels whose type no longer exists, so a
 * retired panel (the crypto panel) disappears instead of rendering a permanent
 * "Loading…" placeholder. staleCacheKeys picks the chrome.storage.local cache
 * entries a retired panel left behind, for the service worker to delete.
 */
(function (root) {
  'use strict';

  const STALE_CACHE_PREFIXES = ['panel:crypto:'];

  function dropUnknownPanels(panels, knownTypes) {
    const known = new Set(knownTypes);
    const list = Array.isArray(panels) ? panels : [];
    const survivors = list.filter((p) => p && known.has(p.type));
    return { panels: survivors, changed: survivors.length !== list.length };
  }

  function staleCacheKeys(keys) {
    return (Array.isArray(keys) ? keys : [])
      .filter((k) => typeof k === 'string' && STALE_CACHE_PREFIXES.some((pre) => k.startsWith(pre)));
  }

  const api = { dropUnknownPanels, staleCacheKeys, STALE_CACHE_PREFIXES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.kept = Object.assign(root.kept || {}, { boardclean: api });
})(typeof self !== 'undefined' ? self : globalThis);
