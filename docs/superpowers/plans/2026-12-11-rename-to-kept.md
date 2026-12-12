# Rename ypuf → Kept Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebrand the shipped ypuf extension as **Kept** (`kept.orchurate.com`), replace the puff mark with the C3 stacked-tab mark, and remove the crypto panel — without touching any user's saved data.

**Architecture:** Persisted storage names stay exactly as they are, centralised as constants in a new `extension/lib/legacynames.js`; every non-persisted identifier (namespace, message tag, DOM ids, logs, prose) is renamed. Crypto removal leans on a new pure `lib/boardclean.js` (drop unregistered panel types, select stale cache keys). The living favicon keeps its pure-core/host-painter split, with new geometry in `lib/markscene.js` / `lib/markmoment.js`.

**Tech Stack:** Vanilla-JS Chrome MV3 extension, no build step. Tests: `node --test` (`npm test`), `fake-indexeddb` dev-only. Icons: `rsvg-convert`, `magick` (both at `/opt/homebrew/bin`).

**Spec:** `docs/superpowers/specs/2026-12-11-rename-to-kept-design.md` — read it first; this plan argues from it.

## Global Constraints

- Product name **Kept**; site **`https://kept.orchurate.com`**; contact **`kept@orchurate.com`**; repo **`momentmaker/kept`**.
- manifest `name`: `Kept — a calm new tab that tidies itself`; `short_name`: `Kept`.
- manifest `description`: `Tabs you stop using tidy themselves away. Find any page again by what was on it. Snooze and feeds, calm and 100% local.`
- Never use the tagline "Close everything, it's kept" (near-copy of a competitor).
- Persisted values that MUST NOT change: IndexedDB `'ypuf'`, storage/localStorage key `'ypuf-theme'`, panel type `'ypuf'`, panel id `'ypuf-1'`, Cache Storage `'ypuf-semantic-v1'`.
- Keyboard shortcuts unchanged (⌘⇧Y, ⌘⇧K).
- Do not revoke any optional permission grant; never touch `<all_urls>` (its removal disables auto-let-go).
- Do not rename the local folder `~/GitHub/momentmaker/ypuf` (unpacked extension ID is path-derived).
- `extension/vendor/**` is third-party — never edit it.
- Every commit: `npm test` green. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Never `innerHTML` for page-influenced text (existing convention; build SVG with `createElementNS`).

## Review Focus

1. **Existing user's saved board has `{id:'ypuf-1', type:'ypuf'}`** → after update the Recall panel must still render (the unknown-panel filter must treat `'ypuf'` as known). Pinned in Task 4 (`dropUnknownPanels` keeps the legacy type) and Task 2 (`registerPanelType` uses the constant).
2. **Theme set in v1 (`localStorage['ypuf-theme']='dark'`)** → v2's first paint is still dark, no flash. Pinned in Task 2 (preinit literal equals `LEGACY_THEME_KEY`; pages read the constant).
3. **Overlay injected into a page without `legacynames.js`** → the recall/snooze overlay would throw before rendering. Pinned in Task 2 (static test: every `executeScript` list containing `overlay/` starts with `lib/legacynames.js`).
4. **Service worker `importScripts` order** → if `legacynames.js` loads after `store.js`, the SW crashes at boot and nothing works. Pinned in Task 2 (static order test).
5. **User opted into "Recall by meaning" in v1** → model must load from the existing cache with no re-download, even though the download URL changed. Pinned in Task 2 (`modelasset.CACHE_NAME === LEGACY_MODEL_CACHE`) and Task 1 (URL test only asserts the *download* URL).

---

## File Structure

| File | Responsibility | Task |
|---|---|---|
| `extension/lib/legacynames.js` (new) | The five frozen pre-rename storage names | 2 |
| `extension/lib/boardclean.js` (new) | Pure: drop unregistered panel types; select stale cache keys | 4 |
| `extension/lib/markscene.js` (new, replaces `puffscene.js`) | Pure: barometer + breath → favicon primitives (C3 geometry) | 6 |
| `extension/lib/markmoment.js` (new, replaces `puffmoment.js`) | Pure: progress → one-shot particle (arrival / let-go) | 7 |
| `extension/icons/kept-mark.svg`, `kept-mark-small.svg` (new, replace `ypuf-mark.svg`) | Mark sources (regular / heavier ≤16px) | 9 |
| `tests/legacynames.test.js`, `tests/boardclean.test.js`, `tests/markscene.test.js`, `tests/markmoment.test.js`, `tests/legacy-name.test.js` (new) | Tests | 2,4,6,7,12 |
| `extension/background.js`, `newtab/newtab.js`, `popup/popup.js`, `overlay/*.js`, `lib/store.js`, `lib/modelasset.js` | Consumers rewired | 1–8 |
| `site/**`, docs, `CLAUDE.md`, `.github/workflows/*` | Rebrand | 1, 10–11 |

PR boundaries: **PR 1** = Tasks 1–3 (branch `rename/internals`), **PR 2** = Tasks 4–5 (`rename/drop-crypto`), **PR 3** = Tasks 6–9 (`rename/visible`), **PR 4** = Tasks 10–12 (`rename/site-docs-guard`). Each branch is cut from `main` after the previous PR merges.

---

## PR 1 — Internals

### Task 1: Rename non-persisted identifiers and the release URL

**Files:**
- Modify: every tracked `extension/**/*.js` except `extension/vendor/**`; every `tests/*.test.js`
- Modify: `extension/manifest.json:7` (optional host permission)
- Modify: `package.json`, `scripts/pack.sh`, `scripts/release.sh`, `.github/workflows/release.yml`

**Interfaces:**
- Produces: global namespace `self.kept` / `window.kept` (was `ypuf`); panel message envelopes `{ kept: 'panel', v: 1, ... }`; release URL base `https://github.com/momentmaker/kept/releases/download/semantic-model-v1`; zip `dist/kept-<ver>.zip`.

- [ ] **Step 1: Branch**

```bash
git switch main && git pull --ff-only && git switch -c rename/internals
```

- [ ] **Step 2: Update the tests that pin the old identifiers (they must fail first)**

In `tests/modelasset.test.js`, change the URL/permission assertions to the new repo:

```js
test('the asset URLs point at the pinned Kept release', () => {
  assert.match(modelasset.SAFETENSORS_URL, /^https:\/\/github\.com\/momentmaker\/kept\/releases\/download\/.+\/model\.safetensors$/);
  assert.match(modelasset.TOKENIZER_URL, /^https:\/\/github\.com\/momentmaker\/kept\/releases\/download\/.+\/tokenizer\.json$/);
});

test('the narrow host permission covers the release host AND the redirect target, never <all_urls>', () => {
  const origins = modelasset.HOST_PERMISSION.origins;
  assert.ok(origins.includes('https://github.com/momentmaker/kept/releases/*'));
  assert.ok(origins.includes('https://objects.githubusercontent.com/*'));
  assert.ok(!origins.includes('<all_urls>'));
```

(keep the rest of that second test's body as-is). In `tests/broker-channel.test.js` replace every `env.ypuf` / `ypuf:` envelope key with `kept` (e.g. `assert.equal(env.kept, 'panel');`, `{ kept: 'panel', v: 1, kind: 'intent', ... }`).

- [ ] **Step 3: Run them to verify they fail**

Run: `node --test tests/modelasset.test.js tests/broker-channel.test.js`
Expected: FAIL — URL regex mismatch; `env.kept` is `undefined`.

- [ ] **Step 4: Apply the identifier rename (pass A — lowercase code identifiers only)**

```bash
files=$(git ls-files 'extension/*.js' 'extension/**/*.js' 'tests/*.js' | grep -v '^extension/vendor/' | sort -u)
perl -pi -e '
  s#momentmaker/ypuf#momentmaker/kept#g;
  s#momentmaker\\/ypuf#momentmaker\\/kept#g;
  s/\b(root|self|window)\.ypuf\b/$1.kept/g;
  s/\.ypuf\b/.kept/g;
  s/\bypuf(\s*):(?!\/)/kept$1:/g;
  s/__ypuf/__kept/g;
  s/\[ypuf\]/[kept]/g;
  s/\bypuf-(overlay-host|snooze-host|bar-in|fade-in|undo)\b/kept-$1/g;
' $files
```

Then in `extension/manifest.json` line 7 replace `https://github.com/momentmaker/ypuf/releases/*` with `https://github.com/momentmaker/kept/releases/*`.

- [ ] **Step 5: Confirm the persisted literals were NOT touched**

Run: `git grep -n -E "'ypuf(-theme|-1|-semantic-v1)?'" -- extension tests ':!extension/vendor'`
Expected: still lists `store.js` `DB_NAME = 'ypuf'`, `modelasset.js` `CACHE_NAME = 'ypuf-semantic-v1'`, `theme-preinit.js`, the `'ypuf-theme'` reads in `newtab.js`/`popup.js`/`overlay.js`/`snooze-overlay.js`, `DEFAULT_BOARD` in `background.js`, `registerPanelType('ypuf'`, `tests/store.test.js:167`. If any is missing, `git checkout -p` that hunk back.

- [ ] **Step 6: Rename packaging**

- `package.json`: `"name": "kept"`, `"description": "Kept — a calm new tab that tidies itself. Local-only Chrome MV3 extension."`
- `scripts/pack.sh`: every `ypuf-` → `kept-` in the zip path and usage comment; the comment "ypuf is shipped as-is" → "Kept is shipped as-is".
- `scripts/release.sh:45` and `:56`: `momentmaker/ypuf` → `momentmaker/kept`.
- `.github/workflows/release.yml:93,94,140,143,151`: `ypuf-${{` → `kept-${{`, release name `ypuf ${{` → `Kept ${{`.

- [ ] **Step 7: Run the full suite**

Run: `npm test`
Expected: PASS (all files). If a test fails on a string like `'[ypuf]'`, it is a pass-A miss — fix the source, not the test.

- [ ] **Step 8: Commit**

```bash
git add -A extension tests package.json scripts .github
git commit -m "refactor: rename the ypuf namespace, message tag and release URL to kept

Non-persisted identifiers only; saved storage names are untouched so no user
data moves. The model URL follows the upcoming repo rename.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 2: Centralise the persisted names in `legacynames.js`

**Files:**
- Create: `extension/lib/legacynames.js`, `tests/legacynames.test.js`
- Modify: `extension/lib/store.js:32`, `extension/lib/modelasset.js:59`, `extension/lib/theme-preinit.js` (header comment only), `extension/background.js` (importScripts, destructure at line 44, `DEFAULT_BOARD`, both overlay `executeScript` file lists at ~267 and ~1488), `extension/newtab/newtab.js:49` and `registerPanelType('ypuf'`, `extension/newtab/newtab.html` (script tag), `extension/popup/popup.js:21`, `extension/popup/popup.html` (script tag), `extension/overlay/overlay.js:154-156`, `extension/overlay/snooze-overlay.js:103-105`, `tests/store.test.js:167`

**Interfaces:**
- Consumes: namespace `self.kept` from Task 1.
- Produces: `kept.legacyNames` = frozen `{ LEGACY_DB_NAME, LEGACY_THEME_KEY, LEGACY_RECALL_PANEL_TYPE, LEGACY_RECALL_PANEL_ID, LEGACY_MODEL_CACHE }`; `store.DB_NAME` exported.

- [ ] **Step 1: Write the failing test** — `tests/legacynames.test.js`

```js
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const LN = require('../extension/lib/legacynames.js');

test('legacy names keep the exact pre-rename storage values', () => {
  assert.deepEqual({ ...LN }, {
    LEGACY_DB_NAME: 'ypuf',
    LEGACY_THEME_KEY: 'ypuf-theme',
    LEGACY_RECALL_PANEL_TYPE: 'ypuf',
    LEGACY_RECALL_PANEL_ID: 'ypuf-1',
    LEGACY_MODEL_CACHE: 'ypuf-semantic-v1',
  });
});

test('legacy names are frozen', () => {
  assert.ok(Object.isFrozen(LN));
});

test('the archive database and model cache are opened under the legacy names', () => {
  const store = require('../extension/lib/store.js');
  const modelasset = require('../extension/lib/modelasset.js');
  assert.equal(store.DB_NAME, LN.LEGACY_DB_NAME);
  assert.equal(modelasset.CACHE_NAME, LN.LEGACY_MODEL_CACHE);
});

test('theme-preinit reads the same localStorage key (it runs before the namespace exists)', () => {
  const src = read('extension/lib/theme-preinit.js');
  assert.ok(src.includes(`localStorage.getItem('${LN.LEGACY_THEME_KEY}')`));
});

test('the service worker loads legacynames before any lib that reads it', () => {
  const src = read('extension/background.js');
  const list = src.match(/importScripts\(([\s\S]*?)\);/)[1];
  const at = (f) => list.indexOf(`'${f}'`);
  assert.ok(at('lib/legacynames.js') >= 0, 'legacynames is imported');
  assert.ok(at('lib/legacynames.js') < at('lib/store.js'));
  assert.ok(at('lib/legacynames.js') < at('lib/modelasset.js'));
});

test('every overlay injection ships legacynames first', () => {
  const src = read('extension/background.js');
  const lists = [...src.matchAll(/files:\s*\[([^\]]*)\]/g)].map((m) => m[1]).filter((l) => l.includes('overlay/'));
  assert.equal(lists.length, 2, 'recall overlay + snooze overlay');
  for (const l of lists) assert.match(l.trim(), /^'lib\/legacynames\.js'/);
});

test('pages load legacynames before their main script', () => {
  for (const [page, main] of [['extension/newtab/newtab.html', 'newtab.js'], ['extension/popup/popup.html', 'popup.js']]) {
    const html = read(page);
    const ln = html.indexOf('../lib/legacynames.js');
    assert.ok(ln >= 0, `${page} loads legacynames`);
    assert.ok(ln < html.indexOf(`src="${main}"`), `${page} loads it before ${main}`);
  }
});

test('the default board and Recall panel registration use the legacy type, not a literal', () => {
  assert.match(read('extension/background.js'), /DEFAULT_BOARD = \{ panels: \[\{ id: legacyNames\.LEGACY_RECALL_PANEL_ID, type: legacyNames\.LEGACY_RECALL_PANEL_TYPE \}/);
  assert.match(read('extension/newtab/newtab.js'), /registerPanelType\(LEGACY\.LEGACY_RECALL_PANEL_TYPE,/);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --test tests/legacynames.test.js`
Expected: FAIL — `Cannot find module '../extension/lib/legacynames.js'`.

- [ ] **Step 3: Create `extension/lib/legacynames.js`**

```js
/*
 * Kept — storage names from before the rename (ypuf → Kept, v2.0.0).
 *
 * These name data already on users' machines: the IndexedDB archive, the theme
 * setting, the Recall panel inside the saved board, and the downloaded model cache.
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
  });

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.kept = Object.assign(root.kept || {}, { legacyNames: api });
})(typeof self !== 'undefined' ? self : globalThis);
```

- [ ] **Step 4: Wire `store.js` and `modelasset.js`**

In both files, near the top of the IIFE (modelasset: next to the existing `embed` resolution), add:

```js
  const legacyNames = (root.kept && root.kept.legacyNames)
    || (typeof require !== 'undefined' ? require('./legacynames.js') : null);
```

Then `store.js:32` → `const DB_NAME = legacyNames.LEGACY_DB_NAME;` and add `DB_NAME` to the exported `api` object (next to `STORE, VECTOR_STORE, SIGNAL_STORE, VERSION`). `modelasset.js:59` → `const CACHE_NAME = legacyNames.LEGACY_MODEL_CACHE;` (already exported). In `tests/store.test.js:167` replace `indexedDB.open('ypuf', 2)` with `indexedDB.open(store.DB_NAME, 2)`.

- [ ] **Step 5: Wire the service worker**

In `extension/background.js`:
- `importScripts(`: insert `'lib/legacynames.js',` immediately after `'lib/attribution.js',`.
- line 44 destructure: add `legacyNames` to the list pulled from `self.kept`.
- `DEFAULT_BOARD` → `const DEFAULT_BOARD = { panels: [{ id: legacyNames.LEGACY_RECALL_PANEL_ID, type: legacyNames.LEGACY_RECALL_PANEL_TYPE }, { id: 'snooze-1', type: 'snooze', col: 1 }], minimalMode: false };`
- snooze overlay injection (~267): `files: ['lib/legacynames.js', 'overlay/snooze-overlay.js']`
- recall overlay injection (~1488): `files: ['lib/legacynames.js', 'lib/highlight.js', 'overlay/overlay.js']`

- [ ] **Step 6: Wire the pages and overlays**

- `newtab.html`: add `<script src="../lib/legacynames.js"></script>` as the first script before `../lib/attribution.js`. Same in `popup.html` before `../lib/attribution.js`.
- `newtab.js`: next to the other `window.kept.*` lookups at the top add `const LEGACY = window.kept.legacyNames;`; line 49 → `const THEME_KEY = LEGACY.LEGACY_THEME_KEY;`; `registerPanelType('ypuf', {` → `registerPanelType(LEGACY.LEGACY_RECALL_PANEL_TYPE, {`.
- `popup.js:21` → `const THEME_KEY = window.kept.legacyNames.LEGACY_THEME_KEY;`
- `overlay.js` and `snooze-overlay.js`: replace the `chrome.storage.local.get('ypuf-theme', (o) => {` / `o['ypuf-theme']` pair with:

```js
    const THEME_KEY = window.kept.legacyNames.LEGACY_THEME_KEY;
    chrome.storage.local.get(THEME_KEY, (o) => {
      const t = o && o[THEME_KEY];
```

- `theme-preinit.js`: change only the header's first line to `* Kept — pre-paint theme bootstrap (theming / U5+U6, R2/R9).` and add a line to the header: `* The localStorage key is the LEGACY_THEME_KEY literal (lib/legacynames.js) — it can't import.` Leave the `'ypuf-theme'` literal.

- [ ] **Step 7: Run tests**

Run: `npm test`
Expected: PASS, including all 8 `legacynames` tests.

- [ ] **Step 8: Commit**

```bash
git add extension tests
git commit -m "refactor: keep the saved storage names behind legacy constants

The archive DB, theme key, Recall panel type and model cache keep their
pre-rename values so the update moves no user data; one file explains why.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 3: Rename the remaining prose and visible JS strings

**Files:**
- Modify: same file set as Task 1 Step 4, now excluding `extension/lib/legacynames.js` and `extension/lib/theme-preinit.js`

**Interfaces:**
- Consumes: Task 2's constants (so no persisted literal remains in these files).
- Produces: JS UI strings say "Kept" (`'Kept · welcome back'`, `` `Kept · ${m.line}` ``, `'Kept needs access to load this feed.'`, overlay `aria-label 'Kept recall'`, brand `'Kept'`, `semanticui.DISCLOSURE_COPY` "from Kept's GitHub").

- [ ] **Step 1: Update the copy test first**

In `tests/semanticui.test.js` (~line 110) change the expected disclosure substring from `ypuf's GitHub` to `Kept's GitHub`.

Run: `node --test tests/semanticui.test.js`
Expected: FAIL.

- [ ] **Step 2: Pass B**

```bash
files=$(git ls-files 'extension/*.js' 'extension/**/*.js' 'tests/*.js' | grep -v -e '^extension/vendor/' -e 'lib/legacynames.js' -e 'lib/theme-preinit.js' -e 'tests/legacynames.test.js' | sort -u)
perl -pi -e 's/\bypuf\b/Kept/g' $files
```

- [ ] **Step 3: Verify nothing is left in JS**

Run: `git grep -n -i ypuf -- 'extension/*.js' 'extension/**/*.js' 'tests/*.js' ':!extension/vendor'`
Expected: only `extension/lib/legacynames.js`, the literal + comment in `extension/lib/theme-preinit.js`, and `tests/legacynames.test.js`.

- [ ] **Step 4: Read the diff for awkward prose**

Run: `git diff --stat && git diff -U0 | grep '^+' | grep -n 'Kept' | head -80`
Fix any sentence that now reads wrong (e.g. "the Kept panel" in a comment about the Recall panel → "the Recall panel"). Do not change behaviour.

- [ ] **Step 5: Run tests and commit**

Run: `npm test` → PASS.

```bash
git add extension tests
git commit -m "refactor: say Kept in comments and in-code UI strings

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 6: Dogfood check, then open PR 1**

Reload the unpacked extension in Brave (`brave://extensions` → reload). Confirm: the board shows Recall with your archive; theme unchanged with no flash; ⌘⇧K overlay opens and is themed; the snooze picker opens. Then:

```bash
git push -u origin rename/internals
gh pr create --title "Rename internals to kept (saved names untouched)" --body "$(cat <<'EOF'
PR 1 of 4 for the ypuf → Kept rename (spec: docs/superpowers/specs/2026-12-11-rename-to-kept-design.md).

- Namespace, panel message tag, DOM ids, logs and prose renamed to kept/Kept.
- Saved storage names stay, behind `lib/legacynames.js`; no user data moves.
- Model download URL points at momentmaker/kept (repo rename happens before release).

Tests: `npm test`; dogfooded by reloading over a real profile.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
EOF
)"
```

---

## PR 2 — Drop crypto

### Task 4: `boardclean.js` — pure helpers

**Files:**
- Create: `extension/lib/boardclean.js`, `tests/boardclean.test.js`

**Interfaces:**
- Produces: `kept.boardclean.dropUnknownPanels(panels: object[], knownTypes: string[]) → { panels: object[], changed: boolean }` (never mutates input); `kept.boardclean.staleCacheKeys(keys: string[]) → string[]`; `STALE_CACHE_PREFIXES = ['panel:crypto:']`.

- [ ] **Step 1: Branch**

```bash
git switch main && git pull --ff-only && git switch -c rename/drop-crypto
```

- [ ] **Step 2: Write the failing test** — `tests/boardclean.test.js`

```js
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { dropUnknownPanels, staleCacheKeys } = require('../extension/lib/boardclean.js');
const LN = require('../extension/lib/legacynames.js');

const KNOWN = [LN.LEGACY_RECALL_PANEL_TYPE, 'rss', 'topsites', 'snooze'];

test('an unregistered panel type is dropped and the board reports a change', () => {
  const panels = [{ id: 'ypuf-1', type: 'ypuf', col: 0 }, { id: 'crypto-1', type: 'crypto', col: 2, config: { tokens: ['bitcoin'] } }];
  const out = dropUnknownPanels(panels, KNOWN);
  assert.deepEqual(out.panels.map((p) => p.id), ['ypuf-1']);
  assert.equal(out.changed, true);
});

test('the legacy Recall panel from a v1 board survives (it is a known type)', () => {
  const out = dropUnknownPanels([{ id: LN.LEGACY_RECALL_PANEL_ID, type: LN.LEGACY_RECALL_PANEL_TYPE }], KNOWN);
  assert.equal(out.panels.length, 1);
  assert.equal(out.changed, false);
});

test('known panels keep their order, columns and config untouched', () => {
  const panels = [
    { id: 'snooze-1', type: 'snooze', col: 1 },
    { id: 'crypto-9', type: 'crypto', col: 0 },
    { id: 'rss-1', type: 'rss', col: 2, config: { url: 'https://e.test/feed' } },
  ];
  const out = dropUnknownPanels(panels, KNOWN);
  assert.deepEqual(out.panels, [panels[0], panels[2]]);
});

test('a board with nothing unknown is unchanged (so it is not re-saved)', () => {
  const panels = [{ id: 'rss-1', type: 'rss', col: 0 }];
  assert.equal(dropUnknownPanels(panels, KNOWN).changed, false);
});

test('the input array is not mutated', () => {
  const panels = [{ id: 'c', type: 'crypto' }];
  dropUnknownPanels(panels, KNOWN);
  assert.equal(panels.length, 1);
});

test('null entries and a non-array input are tolerated', () => {
  assert.deepEqual(dropUnknownPanels([null, { id: 'r', type: 'rss' }], KNOWN).panels, [{ id: 'r', type: 'rss' }]);
  assert.deepEqual(dropUnknownPanels(undefined, KNOWN), { panels: [], changed: false });
});

test('staleCacheKeys selects every crypto cache key (current and CoinGecko-era) and nothing else', () => {
  const keys = [
    'panel:crypto:DefiLlama:bitcoin,ethereum',
    'panel:crypto:bitcoin',
    'panel:rss:https://e.test/feed',
    'panel:oneline:gh',
    'boardConfig',
    'ypuf-theme',
  ];
  assert.deepEqual(staleCacheKeys(keys), ['panel:crypto:DefiLlama:bitcoin,ethereum', 'panel:crypto:bitcoin']);
});

test('staleCacheKeys ignores non-strings and empty input', () => {
  assert.deepEqual(staleCacheKeys([1, null, 'panel:crypto:x']), ['panel:crypto:x']);
  assert.deepEqual(staleCacheKeys(undefined), []);
});
```

- [ ] **Step 3: Run it to verify it fails**

Run: `node --test tests/boardclean.test.js`
Expected: FAIL — `Cannot find module '../extension/lib/boardclean.js'`.

- [ ] **Step 4: Create `extension/lib/boardclean.js`**

```js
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
```

- [ ] **Step 5: Run tests**

Run: `node --test tests/boardclean.test.js` → PASS (8). Then `npm test` → PASS.

- [ ] **Step 6: Commit**

```bash
git add extension/lib/boardclean.js tests/boardclean.test.js
git commit -m "feat: board hygiene helpers for retired panel types

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 5: Remove the crypto panel and wire the cleanup

**Files:**
- Delete: `extension/lib/cryptoProvider.js`, `tests/cryptoProvider.test.js`
- Modify: `extension/newtab/newtab.html:47` (crypto script out, boardclean script in), `extension/newtab/newtab.js` (crypto block, `loadAndRender`, `storage.onChanged`, cheatsheet note ~1921, comments at 12/1110/1141/1451/1461/1810/2010), `extension/newtab/newtab.css:291,368` (+ comments 294, 484), `extension/background.js` (importScripts, startup cleanup), `extension/lib/backoff.js:5`, `extension/lib/sourceurl.js:43` (comments), `README.md:61`, `PRIVACY.md:70`, `site/privacy.html:91`, `site/index.html:191`, `docs/store/listing.md:57`, `CHANGELOG.md` (Unreleased)
- Test: `tests/boardclean.test.js` (already covers logic); manual dogfood

**Interfaces:**
- Consumes: `kept.boardclean.dropUnknownPanels`, `kept.boardclean.staleCacheKeys` (Task 4).

- [ ] **Step 1: Delete the crypto code**

```bash
git rm extension/lib/cryptoProvider.js tests/cryptoProvider.test.js
perl -0pi -e 's{  // --- Crypto price panel \(U6\).*?(?=  // --- Top sites panel)}{}s' extension/newtab/newtab.js
grep -n "crypto\|Crypto\|DefiLlama\|llama" extension/newtab/newtab.js
```

Expected after the perl: the `grep` shows only comments/notes listed in **Files** — edit each to drop the crypto mention (e.g. cheatsheet: `'f-hints label host-rendered links only — not inside the RSS panels.'`; the board-surface comment near the `registerPanelType` export: "U5 (rss) registers its type def here, before boot."). Re-run the grep until it prints nothing.

In `newtab.html` replace `<script src="../lib/cryptoProvider.js"></script>` with `<script src="../lib/boardclean.js"></script>`. In `newtab.css` delete the two `[data-type="crypto"]` rules and reword the comments at 294/484 ("Feed panels render in a sandboxed iframe…"). Reword the comments in `lib/backoff.js:5` and `lib/sourceurl.js:43` to drop crypto/CoinGecko.

- [ ] **Step 2: Filter unknown panels on load and on cross-tab sync** (`newtab.js`)

Add `const boardclean = window.kept.boardclean;` next to the other `window.kept.*` lookups at the top. In `loadAndRender`, directly after `let needsSave = false;`:

```js
    // Retired panel types (the crypto panel in v2.0.0) drop out instead of rendering a
    // permanent "Loading…" placeholder. Saved with the other one-time fixes below.
    const cleaned = boardclean.dropUnknownPanels(config.panels, Object.keys(PANEL_TYPES));
    if (cleaned.changed) { config.panels = cleaned.panels; needsSave = true; }
```

In the `chrome.storage.onChanged` listener replace `config = next;` with:

```js
    config = { ...next, panels: boardclean.dropUnknownPanels(next.panels, Object.keys(PANEL_TYPES)).panels };
```

Verify every panel type is registered before boot: `grep -n "registerPanelType('\|registerPanelType(LEGACY\|^  loadAndRender();" extension/newtab/newtab.js` — the `loadAndRender();` line number must be greater than every registration line.

- [ ] **Step 3: Delete stale crypto caches at service-worker startup** (`background.js`)

Add `'lib/boardclean.js',` to `importScripts` (after `'lib/legacynames.js',`) and `boardclean` to the `self.kept` destructure. Above the `onInstalled` listener add:

```js
// v2.0.0 retired the crypto panel; its price caches would otherwise sit in storage forever.
async function clearStaleCaches() {
  const keys = chrome.storage.local.getKeys
    ? await chrome.storage.local.getKeys()
    : Object.keys(await chrome.storage.local.get(null));
  const stale = boardclean.staleCacheKeys(keys);
  if (stale.length) await chrome.storage.local.remove(stale);
}
```

Call it in both listeners: append `clearStaleCaches().catch(logErr);` inside the `onInstalled` arrow body and inside the `onStartup` body.

- [ ] **Step 4: Docs mentions**

Remove the crypto/price lines from `README.md:61`, `PRIVACY.md:70`, `site/privacy.html:91`, `site/index.html:191`, `docs/store/listing.md:57`. Under `## [Unreleased]` in `CHANGELOG.md` add:

```markdown
### Removed
- The crypto price panel. Existing crypto panels disappear from the board and their cached prices are deleted.
```

- [ ] **Step 5: Run tests**

Run: `npm test` → PASS. Run `git grep -n -i "crypto\|coingecko\|defillama" -- extension tests README.md PRIVACY.md site docs/store` → expected: nothing (old `docs/plans`/`docs/brainstorms` history may still mention it; that is fine).

- [ ] **Step 6: Dogfood, commit, PR**

Before reloading, add a crypto panel to your Brave board if you no longer have one (on `main`'s build). Reload the extension: the crypto panel is gone with no placeholder; in DevTools on the new tab, `chrome.storage.local.getKeys().then(k => k.filter(x => x.startsWith('panel:crypto:')))` returns `[]`; RSS panels still show cached items.

```bash
git add -A extension tests README.md PRIVACY.md site docs/store CHANGELOG.md
git commit -m "feat: remove the crypto price panel

Retired panel types now drop off the board instead of showing a dead
placeholder, and their caches are cleared at startup.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
git push -u origin rename/drop-crypto
gh pr create --title "Remove the crypto panel" --body "$(cat <<'EOF'
PR 2 of 4 for the ypuf → Kept rename (spec §4).

- Crypto provider, panel, CSS, tests and doc mentions removed.
- `lib/boardclean.js`: unregistered panel types drop off the board (no dead placeholder); `panel:crypto:*` caches are deleted at SW startup.
- Old permission grants are left alone on purpose (spec §4).

Tests: `npm test`; dogfooded on a board that had a crypto panel.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
EOF
)"
```

---

## PR 3 — Visible rebrand

Geometry reference (BOX-32 space = the 16-grid small mark × 2):
`BACK = { x: 8.4, y: 2.8, w: 21.6, h: 19.6, r: 4.4 }` · `FRONT = { x: 2, y: 10, w: 23.6, h: 20, r: 4.8 }` · dot `{ x: 13.8, y: 21.2, r: 5.6 }`.

### Task 6: `markscene.js` — the resting favicon scene

**Files:**
- Create: `extension/lib/markscene.js`, `tests/markscene.test.js`
- Delete: `extension/lib/puffscene.js`, `tests/puffscene.test.js`

**Interfaces:**
- Consumes: `barometer.compute({ back, snoozed }) → { state: 'clear'|'scheduled'|'back-now', particles: 0..4, dot: boolean }` (unchanged).
- Produces: `kept.markscene.scene(barometer, breath) → Primitive[]`, drawn in array order. `Primitive` is either `{ role: 'tab', layer: 'back'|'front', x, y, w, h, r, sw, opacity }` (open-bottom outline; `sw` = stroke width in BOX units) or `{ role: 'core'|'particle'|'dot', x, y, r, opacity }` (filled circle). Also exports `BOX = 32`, `BACK`, `FRONT`, `DOT` (frozen geometry).

- [ ] **Step 1: Branch**

```bash
git switch main && git pull --ff-only && git switch -c rename/visible
```

- [ ] **Step 2: Write the failing test** — `tests/markscene.test.js`

```js
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { scene, BOX, BACK, FRONT, DOT } = require('../extension/lib/markscene.js');
const { compute } = require('../extension/lib/barometer.js');

const ROLES = new Set(['tab', 'core', 'particle', 'dot']);
const only = (prims, role) => prims.filter((p) => p.role === role);
const inside = (pt, box) => pt.x > box.x && pt.x < box.x + box.w && pt.y > box.y && pt.y < box.y + box.h;
const CLEAR = compute({ back: 0, snoozed: 0 });
const SCHEDULED = compute({ back: 0, snoozed: 2 });
const SCHEDULED_MAX = compute({ back: 0, snoozed: 99 });
const BACKNOW = compute({ back: 3, snoozed: 0 });
const BACKNOW_MAX = compute({ back: 99, snoozed: 0 });

test('every primitive is well-formed and inside the box', () => {
  for (const b of [CLEAR, SCHEDULED_MAX, BACKNOW_MAX]) {
    for (const p of scene(b, 0.5)) {
      assert.ok(ROLES.has(p.role), `role ${p.role} known`);
      const keys = p.role === 'tab' ? ['x', 'y', 'w', 'h', 'r', 'sw', 'opacity'] : ['x', 'y', 'r', 'opacity'];
      for (const k of keys) assert.ok(Number.isFinite(p[k]), `${p.role}.${k} finite`);
      assert.ok(p.opacity >= 0 && p.opacity <= 1, 'opacity in [0,1]');
      if (p.role === 'tab') assert.ok(p.x >= 0 && p.y >= 0 && p.x + p.w <= BOX && p.y + p.h <= BOX, 'tab inside the box');
      else assert.ok(p.x - p.r >= 0 && p.x + p.r <= BOX && p.y - p.r >= 0 && p.y + p.r <= BOX, `${p.role} circle inside the box`);
    }
  }
});

test('the mark is a back tab, then a front tab, then the dot — drawn in that order', () => {
  const prims = scene(CLEAR, 0.5);
  assert.deepEqual(prims.map((p) => p.layer || p.role), ['back', 'front', 'core']);
});

test('the back tab is fainter and thinner than the front tab', () => {
  const [back, front] = scene(CLEAR, 0.5);
  assert.ok(back.opacity < front.opacity);
  assert.ok(back.sw < front.sw);
});

test('the dot sits inside the front tab', () => {
  assert.ok(inside(only(scene(CLEAR, 0.5), 'core')[0], FRONT));
});

test('scheduled → particles inside the back tab, above the front tab (heading out, kept behind)', () => {
  const particles = only(scene(SCHEDULED_MAX, 0.5), 'particle');
  assert.equal(particles.length, SCHEDULED_MAX.particles);
  for (const p of particles) {
    assert.ok(inside(p, BACK), 'in the back tab');
    assert.ok(p.y < FRONT.y, 'above the front tab');
  }
});

test('back-now → particles settled low inside the front tab + exactly one dot', () => {
  const prims = scene(BACKNOW_MAX, 0.5);
  const particles = only(prims, 'particle');
  assert.equal(particles.length, BACKNOW_MAX.particles);
  for (const p of particles) {
    assert.ok(inside(p, FRONT), 'in the front tab');
    assert.ok(p.y > BOX / 2, 'settled low');
  }
  assert.equal(only(prims, 'dot').length, 1);
  assert.equal(prims[prims.length - 1].role, 'dot', 'the amber signal draws last so nothing occludes it');
});

test('the dot appears only in back-now', () => {
  assert.equal(only(scene(CLEAR, 0.5), 'dot').length, 0);
  assert.equal(only(scene(SCHEDULED, 0.5), 'dot').length, 0);
  assert.equal(only(scene(BACKNOW, 0.5), 'dot').length, 1);
});

test('breath modulates the core and the particles', () => {
  assert.notEqual(only(scene(SCHEDULED, 0), 'core')[0].r, only(scene(SCHEDULED, 1), 'core')[0].r);
  assert.notEqual(only(scene(SCHEDULED, 0), 'particle')[0].y, only(scene(SCHEDULED, 1), 'particle')[0].y);
  assert.notEqual(only(scene(BACKNOW, 0), 'particle')[0].y, only(scene(BACKNOW, 1), 'particle')[0].y);
});

test('reduced-motion still frame keeps scheduled distinct from clear', () => {
  assert.equal(only(scene(CLEAR, 0.5), 'particle').length, 0);
  assert.equal(only(scene(SCHEDULED, 0.5), 'particle').length, SCHEDULED.particles);
});

test('breath clamps to [0,1]; NaN / missing breath is the still frame', () => {
  assert.deepEqual(scene(SCHEDULED, -1), scene(SCHEDULED, 0));
  assert.deepEqual(scene(SCHEDULED, 2), scene(SCHEDULED, 1));
  assert.deepEqual(scene(SCHEDULED, NaN), scene(SCHEDULED, 0.5));
});

test('deterministic', () => {
  assert.deepEqual(scene(BACKNOW, 0.37), scene(BACKNOW, 0.37));
});

test('a null barometer → the bare mark, no particles, no dot, no throw', () => {
  const prims = scene(null, 0.5);
  assert.equal(only(prims, 'particle').length, 0);
  assert.equal(only(prims, 'dot').length, 0);
  assert.equal(only(prims, 'tab').length, 2);
});

test('exported geometry is frozen and matches the dot', () => {
  assert.ok(Object.isFrozen(BACK) && Object.isFrozen(FRONT) && Object.isFrozen(DOT));
  assert.ok(inside(DOT, FRONT));
});
```

- [ ] **Step 3: Run it to verify it fails**

Run: `node --test tests/markscene.test.js`
Expected: FAIL — `Cannot find module '../extension/lib/markscene.js'`.

- [ ] **Step 4: Create `extension/lib/markscene.js`**

```js
/*
 * Kept — the living-mark favicon scene: a barometer state + a breath phase →
 * a flat list of drawable primitives the host paints to a canvas.
 *
 * Pure. No canvas, no color: each primitive carries a `role` and the host maps it to
 * a palette fill and draws in array order (back→front: back tab, front tab, core dot,
 * particles, signal dot). Coordinates are in a BOX-unit square (the 16px mark × 2).
 * `breath ∈ [0,1]` modulates the core dot's scale/opacity and the particle drift; a
 * fixed breath gives the reduced-motion still frame, which still carries the state by
 * configuration (particles present + dot), not motion.
 *
 * tab primitive:    { role:'tab', layer:'back'|'front', x, y, w, h, r, sw, opacity }
 *                   an open-bottom outline; the back tab shows only its top + right edge.
 * circle primitive: { role:'core'|'particle'|'dot', x, y, r, opacity }
 */
(function (root) {
  'use strict';

  const BOX = 32;
  const BACK = Object.freeze({ x: 8.4, y: 2.8, w: 21.6, h: 19.6, r: 4.4, sw: 3.2, op: 0.3 });
  const FRONT = Object.freeze({ x: 2, y: 10, w: 23.6, h: 20, r: 4.8, sw: 4.0, op: 0.6 });
  const DOT = Object.freeze({ x: 13.8, y: 21.2, r: 5.6 });

  const BREATH_SCALE = 0.08; // ±4% core scale across the breath
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function tab(layer, g, alpha) {
    return { role: 'tab', layer, x: g.x, y: g.y, w: g.w, h: g.h, r: g.r, sw: g.sw, opacity: g.op * alpha };
  }

  function mark(breath) {
    const alpha = 0.9 + 0.1 * breath;
    const scale = 1 + BREATH_SCALE * (breath - 0.5);
    return [
      tab('back', BACK, alpha),
      tab('front', FRONT, alpha),
      { role: 'core', x: DOT.x, y: DOT.y, r: DOT.r * scale, opacity: alpha },
    ];
  }

  // Scheduled: a faint row waiting in the back tab, above the front tab — "kept behind,
  // coming back later" — bobbing up with the breath.
  function waiting(n, breath) {
    const out = [];
    for (let i = 0; i < n; i++) {
      out.push({
        x: clamp(19 + i * 2.6, BACK.x + 2, BACK.x + BACK.w - 2),
        y: clamp(7 + (i % 2) * 1.2 - breath * 1.5, BACK.y + 2, FRONT.y - 1.5),
        r: 1.3,
        opacity: clamp(0.5 - i * 0.06, 0.15, 1),
        role: 'particle',
      });
    }
    return out;
  }

  // Back-now: particles settled at the front tab's base — "they've come home".
  function settled(n, breath) {
    const out = [];
    for (let i = 0; i < n; i++) {
      out.push({
        x: clamp(6 + i * 3, FRONT.x + 2, FRONT.x + FRONT.w - 2),
        y: clamp(27 + (i % 2) * 0.8 + breath * 0.6, FRONT.y + 2, FRONT.y + FRONT.h - 1.6),
        r: 1.4,
        opacity: 0.55,
        role: 'particle',
      });
    }
    return out;
  }

  function scene(barometer, breath) {
    const b = (typeof breath === 'number' && Number.isFinite(breath)) ? clamp(breath, 0, 1) : 0.5;
    const state = barometer && barometer.state;
    const n = (barometer && barometer.particles) || 0;
    const prims = mark(b);
    if (state === 'scheduled') prims.push(...waiting(n, b));
    else if (state === 'back-now') prims.push(...settled(n, b));
    // The amber dot draws LAST so a particle can never occlude the load-bearing signal.
    if (barometer && barometer.dot) prims.push({ x: 26.5, y: 26.5, r: 4.4, opacity: 1, role: 'dot' });
    return prims;
  }

  const api = { scene, BOX, BACK, FRONT, DOT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.kept = Object.assign(root.kept || {}, { markscene: api });
})(typeof self !== 'undefined' ? self : globalThis);
```

- [ ] **Step 5: Run the test, delete the old module**

Run: `node --test tests/markscene.test.js` → PASS (13).

```bash
git rm extension/lib/puffscene.js tests/puffscene.test.js
```

(`tests/puffmoment.test.js` still requires `puffscene.js`; it is replaced in Task 7 — run only `node --test tests/markscene.test.js` until then.)

- [ ] **Step 6: Commit**

```bash
git add extension/lib/markscene.js tests/markscene.test.js
git commit -m "feat: stacked-tab favicon scene replaces the puff

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 7: `markmoment.js` — arrival and let-go

**Files:**
- Create: `extension/lib/markmoment.js`, `tests/markmoment.test.js`
- Delete: `extension/lib/puffmoment.js`, `tests/puffmoment.test.js`

**Interfaces:**
- Consumes: `markscene.BOX`, `markscene.BACK`, `markscene.FRONT` (tests only; the module keeps its own copy of BOX so it stays dependency-free).
- Produces: `kept.markmoment.arrival(progress) → { x, y, r, opacity }`, `kept.markmoment.letGo(progress) → { x, y, r, opacity }`, `BOX = 32`. Progress clamps to [0,1]; NaN/undefined → 0.

- [ ] **Step 1: Write the failing test** — `tests/markmoment.test.js`

```js
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { arrival, letGo, BOX } = require('../extension/lib/markmoment.js');
const markscene = require('../extension/lib/markscene.js');

const inside = (pt, box) => pt.x > box.x && pt.x < box.x + box.w && pt.y > box.y && pt.y < box.y + box.h;
const samples = (fn) => Array.from({ length: 11 }, (_, i) => fn(i / 10));

test('arrival starts above the mark, faint, and lands inside the front tab, bright', () => {
  const a = arrival(0), b = arrival(1);
  assert.ok(a.y < markscene.BACK.y, 'starts above the whole mark');
  assert.ok(a.opacity < 0.2, 'starts faint');
  assert.ok(inside(b, markscene.FRONT), 'lands in the front tab');
  assert.ok(b.opacity > 0.7, 'present once it lands');
});

test('arrival descends and fades in monotonically', () => {
  const s = samples(arrival);
  for (let i = 1; i < s.length; i++) {
    assert.ok(s[i].y >= s[i - 1].y - 1e-9, 'never rises');
    assert.ok(s[i].opacity >= s[i - 1].opacity - 1e-9, 'never fades back');
  }
});

test('let-go starts at the dot and settles inside the back tab — archived, not gone', () => {
  const a = letGo(0), b = letGo(1);
  assert.ok(Math.hypot(a.x - markscene.DOT.x, a.y - markscene.DOT.y) < 1, 'starts at the dot');
  assert.ok(inside(b, markscene.BACK), 'ends in the back tab');
  assert.ok(!inside(b, markscene.FRONT), 'visibly out of the front tab');
  assert.ok(b.opacity >= 0.2, 'still visible at rest — it is kept, not vanished');
  assert.ok(Math.hypot(b.x - a.x, b.y - a.y) > 12, 'travels a readable distance');
});

test('let-go moves up-right and dims monotonically', () => {
  const s = samples(letGo);
  for (let i = 1; i < s.length; i++) {
    assert.ok(s[i].y <= s[i - 1].y + 1e-9, 'never drops');
    assert.ok(s[i].x >= s[i - 1].x - 1e-9, 'never moves left');
    assert.ok(s[i].opacity <= s[i - 1].opacity + 1e-9, 'never brightens');
  }
});

test('progress clamps — out of range / NaN / undefined match an endpoint', () => {
  assert.deepEqual(arrival(-1), arrival(0));
  assert.deepEqual(arrival(2), arrival(1));
  assert.deepEqual(letGo(5), letGo(1));
  assert.deepEqual(arrival(NaN), arrival(0));
  assert.deepEqual(letGo(undefined), letGo(0));
});

test('shares markscene\'s BOX space', () => {
  assert.equal(BOX, markscene.BOX);
});

test('every sample is finite, in-box, opacity in [0,1]', () => {
  for (const fn of [arrival, letGo]) {
    for (const s of samples(fn)) {
      for (const k of ['x', 'y', 'r', 'opacity']) assert.ok(Number.isFinite(s[k]), `${k} finite`);
      assert.ok(s.x >= 0 && s.x <= BOX && s.y >= 0 && s.y <= BOX);
      assert.ok(s.opacity >= 0 && s.opacity <= 1);
    }
  }
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --test tests/markmoment.test.js`
Expected: FAIL — `Cannot find module '../extension/lib/markmoment.js'`.

- [ ] **Step 3: Create `extension/lib/markmoment.js`**

```js
/*
 * Kept — the living-mark one-shot "moments": the transient particle for the arrival
 * (a snoozed tab comes home) and the let-go (the auto-sweep clears a tab).
 *
 * Pure. Each function maps progress (0→1) to one particle's position + opacity in the
 * same BOX-32 space as lib/markscene.js. The host runs an rAF over a fixed duration and
 * overlays the particle on the resting mark. Out-of-range progress clamps.
 *
 * arrival: drops from above into the front tab, fading IN.
 * letGo:   slides up-right from the dot into the back tab and settles there, dimmed —
 *          things land, they don't disappear.
 */
(function (root) {
  'use strict';

  const BOX = 32;
  const clamp01 = (p) => (Number.isFinite(p) ? Math.max(0, Math.min(1, p)) : 0);
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeOut = (t) => 1 - (1 - t) * (1 - t);

  function arrival(progress) {
    const e = easeOut(clamp01(progress));
    return {
      x: 13.8,
      y: lerp(1, 18, e),
      r: 1.4,
      opacity: clamp01(0.05 + 0.8 * e),
    };
  }

  function letGo(progress) {
    const e = easeOut(clamp01(progress));
    return {
      x: lerp(13.8, 24, e),
      y: lerp(21.2, 6.4, e),
      r: lerp(1.6, 1.2, e),
      opacity: lerp(0.75, 0.3, e),
    };
  }

  const api = { arrival, letGo, BOX };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.kept = Object.assign(root.kept || {}, { markmoment: api });
})(typeof self !== 'undefined' ? self : globalThis);
```

- [ ] **Step 4: Delete the old module, run everything**

```bash
git rm extension/lib/puffmoment.js tests/puffmoment.test.js
```

Run: `node --test tests/markmoment.test.js tests/markscene.test.js` → PASS. (`npm test` still passes; the page wiring is Task 8.)

- [ ] **Step 5: Commit**

```bash
git add extension/lib/markmoment.js tests/markmoment.test.js
git commit -m "feat: let-go settles into the back tab instead of drifting away

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 8: Paint the new favicon on the board

**Files:**
- Modify: `extension/newtab/newtab.html:57-58` (script tags), `extension/newtab/newtab.js` (lookups ~29-30, `readFavLook`, `favDraw`, `playMoment`, comments in the favicon section)

**Interfaces:**
- Consumes: `kept.markscene.scene / BOX` (Task 6), `kept.markmoment.arrival / letGo` (Task 7).

- [ ] **Step 1: Swap the script tags and lookups**

`newtab.html`: `../lib/puffscene.js` → `../lib/markscene.js`, `../lib/puffmoment.js` → `../lib/markmoment.js`. In `newtab.js`:

```js
  const markscene = window.kept.markscene;        // pure living-mark scene geometry (tested in lib/markscene.js)
  const markmoment = window.kept.markmoment;      // pure one-shot moment particle paths (tested in lib/markmoment.js)
```

Replace remaining `puffscene` → `markscene`, `puffmoment` → `markmoment` in `newtab.js` (`favDraw`, `playMoment`). In `readFavLook` rename `puffScale` → `markScale` (and its use in `favDraw`).

- [ ] **Step 2: Teach `favDraw` to stroke tab primitives**

In `favDraw`, after `const drawInk = …`, add:

```js
    // Tab outline: open at the bottom. The back tab shows only its top and right edge
    // (the rest sits behind the front tab), matching icons/kept-mark-small.svg.
    const drawTab = (p) => {
      const at = (v) => (cb + (v - cb) * sc) * k;
      const X0 = at(p.x), Y0 = at(p.y), X1 = at(p.x + p.w), Y1 = at(p.y + p.h), R = p.r * k * sc;
      x.strokeStyle = L.ink; x.lineWidth = p.sw * k * sc; x.lineCap = 'round'; x.lineJoin = 'round';
      x.beginPath();
      if (p.layer === 'back') x.moveTo(X0, Y0 + R); else x.moveTo(X0, Y1);
      x.arcTo(X0, Y0, X0 + R, Y0, R);
      x.arcTo(X1, Y0, X1, Y0 + R, R);
      x.lineTo(X1, Y1);
      x.stroke();
    };
```

and change the loop body to:

```js
    for (const p of markscene.scene(favState, breath)) {
      x.globalAlpha = p.opacity;
      if (p.role === 'tab') drawTab(p);
      else if (p.role === 'dot') drawDot(p);
      else drawInk(p);
    }
```

Update the section comment ("living-puff favicon") to "living-mark favicon" and the `playMoment` comment to "arrival drops into the front tab / let-go settles into the back tab".

- [ ] **Step 3: Static check + tests**

Run: `grep -n "puff" extension/newtab/newtab.js | grep -v -i "puffArmed\|\.puff\b\|'puff'\|mass-puff\|the puff"`
Expected: no favicon-related hits (the row "puff" animation for newly let-go rows is a separate feature and keeps its name).

Run: `npm test` → PASS.

- [ ] **Step 4: Manual check in Brave**

Reload the extension, open a new tab. The favicon shows the two stacked tabs + dot, breathing. With a snoozed tab due: amber dot bottom-right, particles low in the front tab. Trigger a let-go (⌘⇧L or wait for auto-sweep) with the board open: the particle slides into the back tab. Toggle light/dark/star: the tile re-tints. With OS "reduce motion" on: still frame, state still readable.

- [ ] **Step 5: Commit**

```bash
git add extension/newtab
git commit -m "feat: paint the stacked-tab favicon and its moments

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 9: The C3 mark, icons, and visible text

**Files:**
- Create: `extension/icons/kept-mark.svg`, `extension/icons/kept-mark-small.svg`
- Delete: `extension/icons/ypuf-mark.svg`
- Regenerate: `extension/icons/icon16.png`, `icon48.png`, `icon128.png`, `docs/store/assets/store-icon-128.png`
- Modify: `extension/icons/README.md`, `extension/newtab/newtab.html` (favicon link line 7, title line 10, wordmark/inline SVG lines 18-19), `extension/popup/popup.html` (lines 8, 14-15, 64, 73-74), `extension/panels/sandbox.html:5`, `extension/offscreen/offscreen.html:3`, `extension/style.css:177-201`, `extension/newtab/newtab.css:52,592-604`, `extension/newtab/newtab.js` (`recallPuffSvg` ~486-503 and its call ~2388), `extension/manifest.json:3-4,17,25`

**Interfaces:**
- Produces: CSS classes `.kept-mark` (with children `.mark-back`, `.mark-front`, `.mark-dot`) and `.recall-mark`; `newtab.js` `recallMarkSvg()`.

- [ ] **Step 1: Write the mark sources**

`extension/icons/kept-mark.svg`:

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16" role="img" aria-label="Kept">
  <path d="M4.2 3.4 Q4.2 1.4 6.4 1.4 H12.6 Q15 1.4 15 3.8 V11.2" fill="none" stroke="#c8713a" stroke-width="1.2" stroke-linecap="round" opacity="0.28"/>
  <path d="M1 15 V7.4 Q1 5 3.4 5 H10.4 Q12.8 5 12.8 7.4 V15" fill="none" stroke="#c8713a" stroke-width="1.4" stroke-linecap="round" opacity="0.55"/>
  <circle cx="6.9" cy="10.6" r="2.4" fill="#c8713a"/>
</svg>
```

`extension/icons/kept-mark-small.svg` (≤16px; heavier so the back tab survives):

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16" role="img" aria-label="Kept">
  <path d="M4.2 3.4 Q4.2 1.4 6.4 1.4 H12.6 Q15 1.4 15 3.8 V11.2" fill="none" stroke="#c8713a" stroke-width="1.6" stroke-linecap="round" opacity="0.30"/>
  <path d="M1 15 V7.4 Q1 5 3.4 5 H10.4 Q12.8 5 12.8 7.4 V15" fill="none" stroke="#c8713a" stroke-width="2" stroke-linecap="round" opacity="0.60"/>
  <circle cx="6.9" cy="10.6" r="2.8" fill="#c8713a"/>
</svg>
```

- [ ] **Step 2: Render the PNGs**

```bash
cd extension/icons
git rm -q ypuf-mark.svg
rsvg-convert -w 16 -h 16 kept-mark-small.svg -o icon16.png
rsvg-convert -w 48 -h 48 kept-mark.svg -o icon48.png
rsvg-convert -w 128 -h 128 kept-mark.svg -o icon128.png
cd ../..
magick -background none extension/icons/kept-mark.svg -resize 96x96 -gravity center -extent 128x128 docs/store/assets/store-icon-128.png
file extension/icons/icon*.png docs/store/assets/store-icon-128.png
```

Expected: four PNGs at 16×16, 48×48, 128×128, 128×128. Open `icon16.png` and `icon128.png` (Read tool) and confirm both tabs and the dot are visible.

Rewrite `extension/icons/README.md` to describe the C3 stack mark (two sources: `kept-mark.svg` regular, `kept-mark-small.svg` for 16px + favicon) and the regenerate commands above.

- [ ] **Step 3: Inline marks in the pages**

Replace each `<svg class="puff-mark" …>…</svg>` in `newtab.html:18` and `popup.html:14` with:

```html
<svg class="kept-mark" viewBox="0 0 16 16" aria-hidden="true"><path class="mark-back" d="M4.2 3.4 Q4.2 1.4 6.4 1.4 H12.6 Q15 1.4 15 3.8 V11.2" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" opacity="0.28"/><path class="mark-front" d="M1 15 V7.4 Q1 5 3.4 5 H10.4 Q12.8 5 12.8 7.4 V15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" opacity="0.55"/><circle class="mark-dot" cx="6.9" cy="10.6" r="2.4" fill="currentColor"/></svg>
```

`newtab.html:7` favicon link → `../icons/kept-mark-small.svg`. Wordmark text `ypuf` → `Kept`; `<title>` values → `Kept` (newtab, popup, sandbox "Kept panel", offscreen "Kept offscreen"). In `popup.html:64,73-74` change remaining visible "ypuf" copy to "Kept".

- [ ] **Step 4: CSS for the mark** (`extension/style.css:177-201`)

Replace the puff block with:

```css
/* The Kept mark (stacked tabs, the dot held in front) beside the wordmark — inline themed
   SVG (currentColor → the amber accent in light/dark, lavender in star). */
.board-title { display: inline-flex; align-items: center; gap: 8px; }
.kept-mark { width: 18px; height: 18px; flex: none; display: block; color: var(--accent-amber); }
.kept-mark .mark-dot { transform-box: fill-box; transform-origin: center; }

@media (prefers-reduced-motion: no-preference) {
  /* On each new-tab open the dot drops into the front tab and settles — things land, they
     don't disappear. One-shot via body.intro; the popup mark stays still. */
  body.intro .kept-mark .mark-dot { animation: mark-drop 620ms cubic-bezier(0.25, 1.4, 0.5, 1) both; }
  @keyframes mark-drop {
    0%   { opacity: 0; transform: translateY(-4px); }
    60%  { opacity: 1; }
    100% { opacity: 1; transform: translateY(0); }
  }
  /* In star mode the back tab picks up a faint twinkle, joining the starfield behind it. */
  [data-theme="star"] .kept-mark .mark-back { animation: mark-twinkle 5.4s ease-in-out infinite; }
  @keyframes mark-twinkle {
    0%, 100% { opacity: 0.22; }
    50%      { opacity: 0.5; }
  }
}
```

`newtab.css:52` → `.board-head .kept-mark { width: 22px; height: 22px; }`. Replace the Recall empty-state block (`newtab.css:592-604`) with:

```css
/* Recall empty state: the dot lifts into the back tab (a tab let go, kept), rests, then
   drops back into the front tab (recalled). */
.panel-empty .recall-mark { width: 30px; height: 30px; color: var(--accent-amber); display: block; }
.panel-empty .recall-mark .mark-dot { transform-box: fill-box; transform-origin: center; }
@media (prefers-reduced-motion: no-preference) {
  .panel-empty .recall-mark .mark-dot { animation: mark-recall 4.8s ease-in-out infinite; }
  @keyframes mark-recall {
    0%, 12%   { transform: translate(0, 0) scale(1); opacity: 1; }
    34%, 56%  { transform: translate(4.5px, -6.5px) scale(0.5); opacity: 0.45; }  /* settled in the back tab */
    80%       { transform: translate(0, 0.6px) scale(1.04); opacity: 1; }         /* drops home, soft overshoot */
    90%, 100% { transform: translate(0, 0) scale(1); opacity: 1; }
  }
}
```

- [ ] **Step 5: The empty-state SVG builder** (`newtab.js`)

Replace `recallPuffSvg()` with:

```js
  // The Kept mark as inline SVG (currentColor → --accent-amber), for the Recall empty state's
  // lift-and-return animation. Built via createElementNS (the never-innerHTML convention).
  function recallMarkSvg() {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16'); svg.setAttribute('class', 'recall-mark'); svg.setAttribute('aria-hidden', 'true');
    for (const [cls, d, sw, op] of [
      ['mark-back', 'M4.2 3.4 Q4.2 1.4 6.4 1.4 H12.6 Q15 1.4 15 3.8 V11.2', 1.2, 0.28],
      ['mark-front', 'M1 15 V7.4 Q1 5 3.4 5 H10.4 Q12.8 5 12.8 7.4 V15', 1.4, 0.55],
    ]) {
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('class', cls); p.setAttribute('d', d); p.setAttribute('fill', 'none');
      p.setAttribute('stroke', 'currentColor'); p.setAttribute('stroke-width', sw);
      p.setAttribute('stroke-linecap', 'round'); p.setAttribute('opacity', op);
      svg.appendChild(p);
    }
    const dot = document.createElementNS(NS, 'circle');
    dot.setAttribute('class', 'mark-dot'); dot.setAttribute('cx', 6.9); dot.setAttribute('cy', 10.6); dot.setAttribute('r', 2.4);
    dot.setAttribute('fill', 'currentColor');
    svg.appendChild(dot);
    return svg;
  }
```

and update its call site (`panelEmpty(recallPuffSvg(), …)` → `panelEmpty(recallMarkSvg(), …)`).

- [ ] **Step 6: Manifest text**

```json
  "name": "Kept — a calm new tab that tidies itself",
  "short_name": "Kept",
  "version": "1.3.1",
  "description": "Tabs you stop using tidy themselves away. Find any page again by what was on it. Snooze and feeds, calm and 100% local.",
```

(insert `short_name` after `name`; keep `version` — `release.sh` bumps it). `action.default_title` → `"Kept"`; `_execute_action` description → `"Open the Kept shelf"`. Check the description length:

Run: `node -e "const m=require('./extension/manifest.json');console.log(m.description.length, m.name.length)"`
Expected: `119 40` (description ≤ 132, name ≤ 75).

- [ ] **Step 7: Verify and commit**

Run: `git grep -n -i "ypuf\|puff-mark\|recall-puff\|puff-in\|puff-twinkle\|puff-recall" -- extension ':!extension/vendor'`
Expected: only `extension/lib/legacynames.js`, `extension/lib/theme-preinit.js` (literal), `extension/newtab/newtab.css` (`.panel[data-type="ypuf"]` selector — add the comment `/* 'ypuf' = LEGACY_RECALL_PANEL_TYPE (lib/legacynames.js) */` on the line above it).

Run: `npm test` → PASS.

Manual (Brave, reload): toolbar icon is the stack at 16px in light and dark browser themes; `brave://extensions` card shows "Kept — a calm new tab that tidies itself" with the 128px mark; popup and board mastheads show the mark + "Kept"; on a fresh new tab the dot drops in; star mode twinkles the back tab; the Recall empty state (search a nonsense term or use a fresh profile) loops lift-and-return.

```bash
git add -A extension docs/store/assets/store-icon-128.png
git commit -m "feat: the Kept mark, icons and visible name

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
git push -u origin rename/visible
gh pr create --title "Visible rebrand: Kept name, stacked-tab mark, new moments" --body "$(cat <<'EOF'
PR 3 of 4 for the ypuf → Kept rename (spec §5).

- C3 stacked-tab mark: icons, inline marks, favicon (lib/markscene.js + lib/markmoment.js replace the puff modules).
- Let-go now settles into the back tab instead of drifting away; arrival drops into the front tab.
- Manifest name/short_name/description and every page title say Kept.

Tests: new markscene/markmoment suites + `npm test`; checked at 16/48/128 in light, dark and star.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
EOF
)"
```

---

## PR 4 — Site, docs, guard

### Task 10: Website on `kept.orchurate.com`

**Files:**
- Modify: `site/CNAME`, `site/index.html`, `site/privacy.html`, `site/starfield.js:49`, `site/theme.js` (`:4`, `:30`), `site/theme-preinit.js:4`, `site/sitemap.xml`, `site/robots.txt`, `.github/workflows/pages.yml:1,5`
- Replace: `site/img/ypuf-mark.svg` → `site/img/kept-mark.svg`; regenerate `site/favicon.ico`, `site/apple-touch-icon.png`, `site/img/favicon-32.png`, `site/img/og.png`

- [ ] **Step 1: Branch and rename**

```bash
git switch main && git pull --ff-only && git switch -c rename/site-docs-guard
echo kept.orchurate.com > site/CNAME
git mv site/img/ypuf-mark.svg site/img/kept-mark.svg
cp extension/icons/kept-mark.svg site/img/kept-mark.svg
perl -pi -e 's#https://ypuf\.com#https://kept.orchurate.com#g; s#privacy\@ypuf\.com#kept\@orchurate.com#g; s#ypuf-mark\.svg#kept-mark.svg#g; s/ypufStarfield/keptStarfield/g; s/\bypuf-theme\b/kept-theme/g; s#momentmaker/ypuf#momentmaker/kept#g; s/\bypuf\b/Kept/g' site/*.html site/*.js site/sitemap.xml site/robots.txt
perl -pi -e 's/Deploy ypuf\.com/Deploy kept.orchurate.com/; s/Custom domain ypuf\.com/Custom domain kept.orchurate.com/' .github/workflows/pages.yml
```

(The site is a different origin from the extension — its theme key can change freely.)

- [ ] **Step 2: Regenerate site images**

```bash
rsvg-convert -w 32 -h 32 extension/icons/kept-mark-small.svg -o site/img/favicon-32.png
magick -background none extension/icons/kept-mark-small.svg -define icon:auto-resize=16,32,48 site/favicon.ico
magick -background '#f8f5f0' extension/icons/kept-mark.svg -resize 140x140 -gravity center -extent 180x180 site/apple-touch-icon.png
ls site/fonts
```

For `site/img/og.png` (1200×630): paper `#f8f5f0` background, the mark at ~180px on the left, "Kept" in Cormorant Garamond (use the `.woff2`-matching TTF if present in `site/fonts`; if only woff2 exists, convert with `magick` font fallback `Georgia`) and the line "A calm new tab that tidies itself" beneath in Lato. Example:

```bash
magick -size 1200x630 xc:'#f8f5f0' \
  \( -background none extension/icons/kept-mark.svg -resize 200x200 \) -gravity west -geometry +140+0 -composite \
  -font Georgia -fill '#1a1613' -pointsize 120 -gravity west -annotate +400-40 'Kept' \
  -font Helvetica -fill '#5a524a' -pointsize 40 -annotate +404+70 'A calm new tab that tidies itself' \
  site/img/og.png
```

Read `site/img/og.png` to confirm it looks right.

- [ ] **Step 3: Read through the rendered copy**

Run: `git diff -U0 site | grep '^+' | head -80` and fix any sentence the blanket `ypuf`→`Kept` made awkward, plus any leftover acronym explanation ("Your Pages, Unburdened & Findable") — delete it. Confirm the JSON-LD `@id`/`url`/`logo` now point at `https://kept.orchurate.com/…`.

Run: `git grep -n -i ypuf -- site .github` → expected: nothing.

- [ ] **Step 4: Commit**

```bash
git add -A site .github/workflows/pages.yml
git commit -m "feat(site): move the landing page to kept.orchurate.com

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 11: Docs, project memory files, and the dogfood checklist

**Files:**
- Modify: `README.md`, `PRIVACY.md`, `NOTICE.md`, `CLAUDE.md`, `CHANGELOG.md`, `docs/CONTEXT.md`, `docs/store/*.md`, `docs/solutions/**`, `docs/plans/**`, `docs/brainstorms/**`, `tests/MANUAL-DOGFOOD.md`
- Rename: every tracked file whose path contains `ypuf`

- [ ] **Step 1: Rename files with ypuf in the path**

```bash
git ls-files | grep -i ypuf | grep -v -e '^extension/vendor/' | while read -r f; do git mv "$f" "$(echo "$f" | sed 's/ypuf/kept/g')"; done
git ls-files | grep -i ypuf
```

Expected: the second command prints nothing.

- [ ] **Step 2: Hand-edit the docs that state current facts**

- `CLAUDE.md`: title `# Kept — project memory`; "Fast facts" → **Name:** Kept (`kept.orchurate.com`; orchurate.com hosts each open-source project as a subdomain). Drop the backronym and "puff"/"Ebb" bullet; add: *Saved storage names still say `ypuf` on purpose — see `extension/lib/legacynames.js`.* Keep the rest.
- `docs/CONTEXT.md` §2 "Name & brand": rewrite to — **Kept**; site `kept.orchurate.com`; the mark is two stacked tabs with an amber dot held in the front one; the signature motion is the dot landing (arrival drops into the front tab, let-go settles into the back tab); plain verbs "kept / put away" replace "Ebb". Add one line: renamed from ypuf on 2026-12-11; storage names unchanged (`lib/legacynames.js`). Replace other "ypuf" mentions in the doc with "Kept". Remove the crypto panel from any current-feature list (mark it under §9 parked: "Crypto price panel — removed in v2.0.0; off-brand for a calm new tab").
- `PRIVACY.md`: contact `kept@orchurate.com`; repo link `https://github.com/momentmaker/kept`.
- `NOTICE.md`: "ypuf" → "Kept" (attribution text otherwise unchanged).
- `README.md`: name, description (manifest description verbatim), site link, repo links.
- `docs/store/listing.md`, `permissions-and-data.md`, `SUBMISSION.md`: title "Kept — a calm new tab that tidies itself", summary = manifest description, privacy URL `https://kept.orchurate.com/privacy`, homepage `https://kept.orchurate.com`, support `kept@orchurate.com`; `screenshot-6-livingpuff.png` → `screenshot-6-livingmark.png`.
- `CHANGELOG.md`: under `## [Unreleased]` add `### Changed` → `- ypuf is now Kept: new name, new stacked-tab mark, and a new home at https://kept.orchurate.com. Your archive, settings and board carry over untouched.` Then rewrite every other `ypuf` in the file to `Kept` and links to `momentmaker/kept`.

- [ ] **Step 3: Mechanical pass over the history docs**

```bash
files=$(git ls-files 'docs/solutions/*' 'docs/plans/*' 'docs/brainstorms/*' 'docs/solutions/**' 'tests/MANUAL-DOGFOOD.md' | sort -u)
perl -pi -e 's#momentmaker/ypuf#momentmaker/kept#g; s#ypuf\.com#kept.orchurate.com#g; s/\bypuf-semantic-v1\b/__LEGACY_CACHE__/g; s/\bypuf\b/Kept/g; s/__LEGACY_CACHE__/ypuf-semantic-v1/g' $files
```

`tests/MANUAL-DOGFOOD.md` then still names the real cache bucket `ypuf-semantic-v1` (correct — that is what a tester sees in DevTools). Append a `## v2.0.0 — Kept rename` section with the checks from spec §7's manual list (reload over a real profile → archive, theme, board, snoozes, RSS, cached model intact; crypto panel gone, no placeholder; icons 16/48/128 in light/dark/star; arrival + let-go moments; overlay + popup branding).

- [ ] **Step 4: Verify**

Run: `git grep -n -i ypuf -- . ':!extension/vendor' | cut -d: -f1 | sort | uniq -c`
Expected only: `extension/lib/legacynames.js`, `extension/lib/theme-preinit.js`, `extension/newtab/newtab.css`, `tests/legacynames.test.js`, `tests/MANUAL-DOGFOOD.md` (cache-bucket mentions), `CHANGELOG.md` (1), `CLAUDE.md` (1, the legacynames note), `docs/CONTEXT.md` (1, the rename note), and the spec/plan under `docs/superpowers/`.

Run: `npm test` → PASS.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "docs: Kept everywhere; record why storage names still say ypuf

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 12: Guard against the old name creeping back

**Files:**
- Create: `tests/legacy-name.test.js`

**Interfaces:**
- Consumes: the allowlist from Task 11 Step 4.

- [ ] **Step 1: Write the test**

```js
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

// The old product name may appear only where it names saved data or records the rename.
// Each entry caps how many lines may mention it, so a new stray mention in an allowed
// file still fails.
const ALLOWED = {
  'extension/lib/legacynames.js': 8,
  'extension/lib/theme-preinit.js': 2,
  'extension/newtab/newtab.css': 2,
  'tests/legacynames.test.js': 8,
  'tests/legacy-name.test.js': 3,
  'tests/MANUAL-DOGFOOD.md': 4,
  'CHANGELOG.md': 1,
  'CLAUDE.md': 1,
  'docs/CONTEXT.md': 1,
};
const ALLOWED_DIRS = ['docs/superpowers/'];

function mentions() {
  let out = '';
  try {
    out = execFileSync('git', ['grep', '-n', '-i', '-I', 'ypuf', '--', '.', ':!extension/vendor'], {
      cwd: path.join(__dirname, '..'), encoding: 'utf8',
    });
  } catch (e) {
    if (e.status === 1) return {};   // git grep exits 1 when nothing matches
    throw e;
  }
  const counts = {};
  for (const line of out.split('\n').filter(Boolean)) {
    const file = line.split(':')[0];
    counts[file] = (counts[file] || 0) + 1;
  }
  return counts;
}

test('the old name appears only in allowlisted files', () => {
  const stray = Object.keys(mentions()).filter((f) => !(f in ALLOWED) && !ALLOWED_DIRS.some((d) => f.startsWith(d)));
  assert.deepEqual(stray, [], `remove "ypuf" from: ${stray.join(', ')}`);
});

test('allowlisted files do not grow new mentions', () => {
  const counts = mentions();
  for (const [file, max] of Object.entries(ALLOWED)) {
    assert.ok((counts[file] || 0) <= max, `${file} has ${counts[file]} mentions (max ${max})`);
  }
});
```

- [ ] **Step 2: Run it and tune the caps to reality**

Run: `node --test tests/legacy-name.test.js`
Expected: PASS. If the cap test fails, run `git grep -c -i ypuf -- <file>` for that file: if every mention is legitimate, set the cap to that exact count; if not, remove the stray mention. Caps must equal current counts, not exceed them.

- [ ] **Step 3: Prove it catches a regression**

```bash
echo "// ypuf" >> extension/lib/lanes.js && node --test tests/legacy-name.test.js; git checkout extension/lib/lanes.js
```

Expected: FAIL naming `extension/lib/lanes.js`, then the checkout restores the file.

- [ ] **Step 4: Full suite, commit, PR**

Run: `npm test` → PASS.

```bash
git add tests/legacy-name.test.js
git commit -m "test: fail if the old name reappears outside its allowlist

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
git push -u origin rename/site-docs-guard
gh pr create --title "Site, docs and a guard for the Kept rename" --body "$(cat <<'EOF'
PR 4 of 4 for the ypuf → Kept rename (spec §6).

- Landing page moves to kept.orchurate.com (CNAME, URLs, images, privacy contact kept@orchurate.com).
- All docs say Kept; files with ypuf in the name renamed; CLAUDE.md and CONTEXT.md record why storage names still say ypuf.
- `tests/legacy-name.test.js` fails on any new "ypuf" outside the allowlist.

Don't merge until the kept.orchurate.com DNS record exists (otherwise Pages loses its custom domain).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
EOF
)"
```

---

## Release runbook

Not code tasks — follow in order (spec §6). Steps marked **owner** need you. Revised after
the PR 4 review: a workflow-built Pages site ignores `site/CNAME`, so the domain is set by
API, and ypuf.com must keep serving the privacy page until the store listing moves.

- [ ] **R1 (owner):** dogfood a few days in Brave — `git -C ~/GitHub/momentmaker/ypuf fetch origin && git -C ~/GitHub/momentmaker/ypuf switch --detach origin/rename/site-docs-guard` (detached: the branch is already checked out in the build worktree), reload the extension, walk the `## v2.0.0` section of `tests/MANUAL-DOGFOOD.md`. (Model re-downloads 404 until R3; a cached model keeps working.) Switch back to `main` afterwards.
- [ ] **R2 (owner):** DNS — CNAME `kept` → `momentmaker.github.io` on orchurate.com; create the `kept@orchurate.com` inbox. Check `dig +short kept.orchurate.com`.
- [ ] **R3 (owner merges, then Claude immediately, with OK):** merge #42 → #43 → #44 → PR 4 in order. Then, back to back:
  1. `gh repo rename kept --repo momentmaker/ypuf --yes`; `gh repo edit momentmaker/kept --homepage https://kept.orchurate.com`; `git remote set-url origin git@github.com:momentmaker/kept.git`.
  2. `gh api -X PUT repos/momentmaker/kept/pages -f cname=kept.orchurate.com`; wait for the certificate, then `gh api -X PUT repos/momentmaker/kept/pages -F https_enforced=true`.
  3. **Same moment as step 2:** a Cloudflare redirect rule on ypuf.com: `ypuf.com/*` → `https://kept.orchurate.com/$1` (301), so the live listing's `https://ypuf.com/privacy` keeps resolving. (Pages serves one domain and does not redirect the old one.)
  4. Verify: `curl -sI https://ypuf.com/privacy` → 301 to kept.orchurate.com; `curl -sI https://kept.orchurate.com/privacy` → 200; `curl -sI https://github.com/momentmaker/kept/releases/download/semantic-model-v1/model.safetensors` → 302.
- [ ] **R4 (Claude):** `scripts/release.sh 2.0.0 --push`; watch with `gh run watch` and **confirm it is green** (v1.2.0's run failed — never assume).
- [ ] **R5 (owner, Claude prepares):** re-shoot the six screenshots (`docs/store/assets/screenshot-1-recall.png` … `screenshot-6-livingmark.png`, 1280×800) and both promo tiles; in the Web Store dashboard update description, screenshots, tiles, privacy URL `https://kept.orchurate.com/privacy`, homepage, support email; submit.
- [ ] **R6 (owner):** after v2.0.0 is live with the new privacy URL: remove the ypuf.com redirect and retire the domain.
- [ ] **R7 (Claude):** update project memory (`rename-to-kept.md`, store pipeline note) and delete `IMPLEMENTATION_PLAN.md`.
