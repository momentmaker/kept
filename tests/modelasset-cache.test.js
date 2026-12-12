'use strict';

// Cache Storage keys entries by request URL, so the bucket name alone does not keep a
// v1 user's downloaded model findable: the entry keys must stay the v1 URLs even though
// downloads now come from the renamed repo.

const { test } = require('node:test');
const assert = require('node:assert/strict');

const LN = require('../extension/lib/legacynames.js');
const modelasset = require('../extension/lib/modelasset.js');

const V1_BASE = 'https://github.com/momentmaker/ypuf/releases/download/semantic-model-v1';

function fakeCaches(seed) {
  const buckets = new Map();
  for (const [name, keys] of Object.entries(seed)) buckets.set(name, new Map(keys.map((k) => [k, { arrayBuffer: async () => new ArrayBuffer(0) }])));
  return {
    open: async (name) => {
      if (!buckets.has(name)) buckets.set(name, new Map());
      const b = buckets.get(name);
      return { match: async (k) => b.get(k), put: async (k, v) => { b.set(k, v); } };
    },
    delete: async (name) => buckets.delete(name),
  };
}

test('the model cache entry keys are the exact v1 download URLs', () => {
  assert.deepEqual({ ...LN.LEGACY_MODEL_CACHE_KEYS }, {
    safetensors: `${V1_BASE}/model.safetensors`,
    tokenizer: `${V1_BASE}/tokenizer.json`,
  });
});

test('downloads come from the renamed repo while cache keys stay on the v1 URLs', () => {
  assert.match(modelasset.SAFETENSORS_URL, /momentmaker\/kept\//);
  assert.ok(modelasset.CACHE_KEYS && modelasset.CACHE_KEYS.safetensors, "modelasset exposes its cache keys");
  assert.deepEqual(modelasset.CACHE_KEYS, LN.LEGACY_MODEL_CACHE_KEYS);
});

test('a model cached by v1 still counts as cached after the rename', async () => {
  const prev = globalThis.caches;
  globalThis.caches = fakeCaches({ [LN.LEGACY_MODEL_CACHE]: [`${V1_BASE}/model.safetensors`, `${V1_BASE}/tokenizer.json`] });
  try {
    assert.equal(await modelasset.isCached(), true);
  } finally {
    globalThis.caches = prev;
  }
});
