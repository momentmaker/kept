/*
 * Kept — storage names from before the rename (ypuf → Kept, v2.0.0).
 *
 * These name data already on users' machines: the IndexedDB archive, the theme
 * setting, the Recall panel inside the saved board, and the downloaded model cache (its bucket and entry keys).
 * An update keeps the extension's origin, so that data survives only while these
 * names stay put. Changing one requires a data migration, not an edit here.
 * lib/theme-preinit.js and newtab.css repeat two of these as literals (they can't
 * import); tests/legacynames.test.js pins them equal.
 */
(function (root) {
  'use strict';

  const api = Object.freeze({
    LEGACY_DB_NAME: 'ypuf',
    LEGACY_THEME_KEY: 'ypuf-theme',
    LEGACY_RECALL_PANEL_TYPE: 'ypuf',
    LEGACY_RECALL_PANEL_ID: 'ypuf-1',
    LEGACY_MODEL_CACHE: 'ypuf-semantic-v1',
    // Cache Storage keys entries by request URL: the model was cached under the v1
    // download URLs, so those stay the keys even though downloads moved repos.
    LEGACY_MODEL_CACHE_KEYS: Object.freeze({
      safetensors: 'https://github.com/momentmaker/ypuf/releases/download/semantic-model-v1/model.safetensors',
      tokenizer: 'https://github.com/momentmaker/ypuf/releases/download/semantic-model-v1/tokenizer.json',
    }),
  });

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.kept = Object.assign(root.kept || {}, { legacyNames: api });
})(typeof self !== 'undefined' ? self : globalThis);
