# Bookmarks + Fuller New Tab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bookmarks become findable in recall, rankable on a Bookmarks panel, and gently let go of; the new tab gains "Pick up where you left off", a Scratchpad, and a "today" line with opt-in weather.

**Architecture:** Decisions live in pure node-tested libs (`lib/bookmarks.js`, `lib/weather.js`, `lib/today.js`, `threads.recent`). The service worker owns every chrome.bookmarks call and the ranking (it holds the durable signal); the board only renders and sends messages. Weather goes through the board's existing network broker.

**Tech Stack:** vanilla-JS MV3 extension, no build step; `npm test` (`node --test tests/*.test.js`).

**Spec:** `docs/superpowers/specs/2026-12-12-bookmarks-and-board-design.md`

## Global Constraints

- Lib module pattern: IIFE ending `if (typeof module !== 'undefined' && module.exports) module.exports = api; root.kept = Object.assign(root.kept || {}, { name: api });`. A lib the SW uses goes in `background.js` `importScripts(...)` + the `self.kept` destructure; a lib the board uses gets a `<script src="../lib/x.js">` in `newtab/newtab.html` before `newtab.js`.
- `bookmarks` is an **optional** permission only. Never add it to `permissions`.
- Bookmarks are never deleted or edited; "let go" = move into "Let go (Kept)" under Other bookmarks. Never move admin-managed nodes (`unmodifiable`).
- Dead = not opened in 365 days (newer of `dateLastUsed` and Kept's `lastActiveAt[url]`; else `dateAdded`).
- Bookmarks panel shows 8; recall appends ≤ 5 bookmark rows; resume = last 3 days, ≤ 5 rows.
- Scratchpad: local only (`chrome.storage.local` key `scratchpad`), `maxlength` 10 000, autosave 600 ms.
- Weather: only after the user saves a city; host access requested in-gesture for `https://geocoding-api.open-meteo.com/*` and `https://api.open-meteo.com/*`; coordinates rounded to 2 decimals; forecast via the broker, TTL 30 min.
- Never write the old product name in new files (`tests/legacy-name.test.js`).
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Check `npm test` by exit code.

## Review Focus

1. A bookmark row's URL arriving at the SW that is **not** currently bookmarked (a forged/stale message) — must not open. Pinned by the `openBookmark` intersect wiring test (Task 2).
2. Letting go of several bookmarks from the **same folder**, then Undo — each must land back at its original index (reverse-order restore). Pinned by `undoOrder` (Task 1).
3. Bookmark access revoked while the panel is open, or never granted — panel shows the grant affordance, recall silently omits bookmarks, no thrown errors. Pinned by the permission-gate wiring tests (Tasks 2–3).
4. Weather service down or returning garbage — the today line drops the weather part, keeps the rest, and the broker backs off. Pinned by `weather.parse` returning null on bad input and `today.compose` with weather null (Task 6).
5. A thread whose lead page was forgotten — resume shows the newest member instead, never a blank row. Pinned by `threads.recent` (Task 4).

---

### Task 1: lib/bookmarks.js — the pure core

**Files:**
- Create: `extension/lib/bookmarks.js`
- Test: `tests/bookmarks.test.js`

**Interfaces:**
- Produces: `flatten(tree)`, `lastUsed(b, lastActiveAt)`, `rank(list, lastActiveAt)`, `isDead(b, lastActiveAt, now)`, `search(list, q)`, `planLetGo(list, folderId)`, `undoOrder(moves)`, `findOtherFolder(tree)`, constants `YEAR_MS`, `LET_GO_FOLDER = 'Let go (Kept)'`.

- [ ] **Step 1: Write the failing tests**

Create `tests/bookmarks.test.js`:

```js
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const B = require('../extension/lib/bookmarks.js');

const DAY = 86400000;
const tree = [{ id: '0', children: [
  { id: '1', title: 'Bookmarks bar', folderType: 'bookmarks-bar', children: [
    { id: '10', title: 'Recipes', children: [
      { id: '11', title: 'Best lasagna', url: 'https://food.example/lasagna', dateAdded: 1000, dateLastUsed: 5000, parentId: '10', index: 0 },
      { id: '12', title: 'Soup', url: 'https://food.example/soup', dateAdded: 2000, parentId: '10', index: 1 },
    ] },
    { id: '13', title: 'Settings', url: 'chrome://settings', dateAdded: 1, parentId: '1', index: 1 },
    { id: '14', title: 'Corp wiki', url: 'https://wiki.corp/', unmodifiable: 'managed', dateAdded: 1, parentId: '1', index: 2 },
  ] },
  { id: '2', title: 'Other bookmarks', folderType: 'other', children: [
    { id: '21', title: 'Tax forms', url: 'https://tax.example/forms', dateAdded: 100, parentId: '2', index: 0 },
  ] },
] }];

test('flatten keeps web bookmarks with their folder path; skips folders, non-web and managed', () => {
  const out = B.flatten(tree);
  assert.deepEqual(out.map((b) => b.id), ['11', '12', '21']);
  assert.equal(out[0].folderPath, 'Bookmarks bar / Recipes');
  assert.equal(out[2].folderPath, 'Other bookmarks');
  assert.equal(out[1].dateLastUsed, 0);
});

test('lastUsed takes the newer clock, else the date added', () => {
  const [lasagna, soup] = B.flatten(tree);
  assert.equal(B.lastUsed(lasagna, {}), 5000);
  assert.equal(B.lastUsed(lasagna, { 'https://food.example/lasagna': 9000 }), 9000);
  assert.equal(B.lastUsed(soup, {}), 2000);
});

test('rank puts the most recently used first', () => {
  const ranked = B.rank(B.flatten(tree), { 'https://tax.example/forms': 99999 });
  assert.deepEqual(ranked.map((b) => b.id), ['21', '11', '12']);
});

test('isDead at the 365-day edge', () => {
  const [lasagna] = B.flatten(tree);
  assert.equal(B.isDead(lasagna, {}, 5000 + B.YEAR_MS), false);
  assert.equal(B.isDead(lasagna, {}, 5000 + B.YEAR_MS + 1), true);
  assert.equal(B.YEAR_MS, 365 * DAY);
});

test('search needs every token in the title, URL or folder path', () => {
  const list = B.flatten(tree);
  assert.deepEqual(B.search(list, 'recipes').map((b) => b.id), ['11', '12']);
  assert.deepEqual(B.search(list, 'recipes soup').map((b) => b.id), ['12']);
  assert.deepEqual(B.search(list, 'TAX').map((b) => b.id), ['21']);
  assert.deepEqual(B.search(list, '   '), []);
});

test('planLetGo records where each came from; undoOrder restores in reverse (Review Focus 2)', () => {
  const list = B.flatten(tree).filter((b) => b.parentId === '10');
  const moves = B.planLetGo(list, 'F');
  assert.deepEqual(moves, [
    { id: '11', from: { parentId: '10', index: 0 }, to: { parentId: 'F' } },
    { id: '12', from: { parentId: '10', index: 1 }, to: { parentId: 'F' } },
  ]);
  assert.deepEqual(B.undoOrder(moves).map((m) => m.id), ['11', '12']);
});

test('undoOrder sorts by original index ascending within a folder so indexes land exactly', () => {
  const moves = [
    { id: 'b', from: { parentId: 'P', index: 3 }, to: { parentId: 'F' } },
    { id: 'a', from: { parentId: 'P', index: 1 }, to: { parentId: 'F' } },
  ];
  assert.deepEqual(B.undoOrder(moves).map((m) => m.id), ['a', 'b']);
});

test('findOtherFolder uses folderType, else the root\'s second child', () => {
  assert.equal(B.findOtherFolder(tree), '2');
  const legacy = [{ id: '0', children: [{ id: '1', children: [] }, { id: '2', children: [] }] }];
  assert.equal(B.findOtherFolder(legacy), '2');
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test tests/bookmarks.test.js`
Expected: FAIL — `Cannot find module '../extension/lib/bookmarks.js'`.

- [ ] **Step 3: Implement**

Create `extension/lib/bookmarks.js`:

```js
/*
 * Kept — bookmarks as a recall source (spec 2026-12-12 §2).
 * Pure: flattens the browser's bookmark tree, ranks bookmarks by measured use (the
 * newer of Chrome's dateLastUsed and Kept's durable per-URL view time), finds the dead
 * ones (not opened in a year), searches them, and plans reversible "let go" moves into
 * a folder. Kept never deletes or edits a bookmark, and never moves an admin-managed one.
 */
(function (root) {
  'use strict';

  const YEAR_MS = 365 * 86400000;
  const LET_GO_FOLDER = 'Let go (Kept)';
  const isWeb = (u) => /^https?:\/\//i.test(u || '');

  function flatten(tree) {
    const out = [];
    const walk = (node, path) => {
      for (const c of node.children || []) {
        if (c.url) {
          if (!isWeb(c.url) || c.unmodifiable) continue;
          out.push({
            id: c.id, title: (c.title || '').trim(), url: c.url,
            parentId: c.parentId, index: c.index, folderPath: path.join(' / '),
            dateAdded: c.dateAdded || 0, dateLastUsed: c.dateLastUsed || 0,
          });
        } else {
          walk(c, c.title ? path.concat(c.title) : path);
        }
      }
    };
    for (const r of tree || []) walk(r, []);
    return out;
  }

  function lastUsed(b, lastActiveAt) {
    const seen = (lastActiveAt && lastActiveAt[b.url]) || 0;
    const used = Math.max(b.dateLastUsed || 0, seen);
    return used || b.dateAdded || 0;
  }

  function rank(list, lastActiveAt) {
    return (list || []).slice().sort((a, b) => lastUsed(b, lastActiveAt) - lastUsed(a, lastActiveAt));
  }

  function isDead(b, lastActiveAt, now) {
    return (now - lastUsed(b, lastActiveAt)) > YEAR_MS;
  }

  function search(list, q) {
    const tokens = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!tokens.length) return [];
    return (list || []).filter((b) => {
      const hay = (b.title + ' ' + b.url + ' ' + b.folderPath).toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }

  function planLetGo(list, folderId) {
    return (list || []).map((b) => ({ id: b.id, from: { parentId: b.parentId, index: b.index }, to: { parentId: folderId } }));
  }

  // Restore lowest original index first within each folder, so each move back lands
  // at its exact old position as the folder refills.
  function undoOrder(moves) {
    return (moves || []).slice().sort((a, b) =>
      (a.from.parentId < b.from.parentId ? -1 : a.from.parentId > b.from.parentId ? 1 : 0) || (a.from.index - b.from.index));
  }

  function findOtherFolder(tree) {
    const top = (tree && tree[0] && tree[0].children) || [];
    const typed = top.find((n) => n.folderType === 'other');
    if (typed) return typed.id;
    return top[1] ? top[1].id : null;
  }

  const api = { flatten, lastUsed, rank, isDead, search, planLetGo, undoOrder, findOtherFolder, YEAR_MS, LET_GO_FOLDER };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.kept = Object.assign(root.kept || {}, { bookmarks: api });
})(typeof self !== 'undefined' ? self : globalThis);
```

- [ ] **Step 4: Run to verify**

Run: `node --test tests/bookmarks.test.js`
Expected: PASS (8/8).

- [ ] **Step 5: Commit**

```bash
git add extension/lib/bookmarks.js tests/bookmarks.test.js
git commit -m "feat(bookmarks): pure core — flatten, rank by use, dead, search, reversible moves

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 2: service worker — bookmarks in recall, overview, let go, undo

**Files:**
- Modify: `extension/manifest.json`, `extension/background.js`
- Test: `tests/bookmarks-wiring.test.js` (new)

**Interfaces:**
- Consumes: Task 1 API; `loadDurable()`, `reopenUrl(url, openTabs)`, `cluster.originPathKey`.
- Produces SW messages:
  - `{ type: 'bookmarks-overview' }` → `{ granted, top: [{ id, title, url, folderPath }], dead: [{ id, title, url, folderPath, lastUsed }] }`
  - `{ type: 'open-bookmark', url }` → `{ ok }` (intersects with current bookmarks)
  - `{ type: 'bookmarks-let-go', ids }` → `{ ok, moves }`
  - `{ type: 'bookmarks-undo', moves }` → `{ ok }`
  - recall rows of `kind: 'bookmark'` appended (≤ 5) in `getRecallResults` when `opts.oneBox` and access is held.

- [ ] **Step 1: Write the failing wiring test**

Create `tests/bookmarks-wiring.test.js`:

```js
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const bg = read('extension/background.js');
const fnBody = (src, name) => {
  const at = src.indexOf(`async function ${name}(`);
  assert.ok(at >= 0, `${name} exists`);
  const ends = [src.indexOf('\nasync function ', at + 10), src.indexOf('\nfunction ', at + 10)].filter((i) => i > 0);
  return src.slice(at, Math.min(...ends));
};

test('bookmarks is an optional permission only (an update never disables Kept)', () => {
  const m = JSON.parse(read('extension/manifest.json'));
  assert.ok((m.optional_permissions || []).includes('bookmarks'));
  assert.ok(!m.permissions.includes('bookmarks'));
});

test('every bookmarks path checks access first', () => {
  assert.match(fnBody(bg, 'bookmarkList'), /hasBookmarkAccess\(\)/);
  assert.match(bg, /permissions\.contains\(\{ permissions: \['bookmarks'\] \}\)/);
});

test('open-bookmark only opens a URL that is currently bookmarked (Review Focus 1)', () => {
  const body = fnBody(bg, 'openBookmark');
  assert.match(body, /bookmarkList\(\)/);
  assert.match(body, /\.some\(\(b\) => b\.url === url\)/);
  assert.match(bg, /msg\.type === 'open-bookmark'/);
});

test('one-box recall appends bookmark rows; let go and undo are routed', () => {
  assert.match(fnBody(bg, 'getRecallResults'), /bookmarkRows\(/);
  assert.match(bg, /msg\.type === 'bookmarks-overview'/);
  assert.match(bg, /msg\.type === 'bookmarks-let-go'/);
  assert.match(bg, /msg\.type === 'bookmarks-undo'/);
  assert.match(fnBody(bg, 'letGoBookmarks'), /bookmarks\.LET_GO_FOLDER/);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test tests/bookmarks-wiring.test.js`
Expected: FAIL — no `optional_permissions` containing bookmarks.

- [ ] **Step 3: Implement**

`extension/manifest.json` — after the `"permissions"` line add:

```json
  "optional_permissions": ["bookmarks"],
```

`extension/background.js`:
- add `'lib/bookmarks.js',` to `importScripts(...)` after `'lib/threads.js',`, and `bookmarks` to the `self.kept` destructure after `threads,`.
- add this block right before `async function getRecallResults(`:

```js
// --- bookmarks as a recall source (spec 2026-12-12 §2) --------------------
// The optional `bookmarks` permission is the single gate: without it chrome.bookmarks
// is absent and every path below returns empty / { granted:false }.
const hasBookmarkAccess = () => chrome.permissions.contains({ permissions: ['bookmarks'] }).catch(() => false);
let _bmMemo = { at: 0, list: null };
const BM_MEMO_MS = 30000;

async function bookmarkList() {
  if (!(await hasBookmarkAccess()) || !chrome.bookmarks) return [];
  if (_bmMemo.list && (Date.now() - _bmMemo.at) < BM_MEMO_MS) return _bmMemo.list;
  const list = bookmarks.flatten(await chrome.bookmarks.getTree());
  _bmMemo = { at: Date.now(), list };
  return list;
}
const forgetBookmarkMemo = () => { _bmMemo = { at: 0, list: null }; };

async function bookmarkRows(q, existing) {
  const list = await bookmarkList();
  if (!list.length) return [];
  const lastActiveAt = (await loadDurable()).lastActiveAt || {};
  const taken = new Set((existing || []).map((r) => (r.url ? cluster.originPathKey(r.url) : '')).filter(Boolean));
  return bookmarks.rank(bookmarks.search(list, q), lastActiveAt)
    .filter((b) => !taken.has(cluster.originPathKey(b.url)))
    .slice(0, 5)
    .map((b) => ({
      kind: 'bookmark', id: null, url: b.url, title: b.title || b.url, host: tabstate.hostOf(b.url),
      folderPath: b.folderPath, timestamp: bookmarks.lastUsed(b, lastActiveAt),
      siblings: [], snippet: '', frequent: false, autoClosed: false,
    }));
}

async function bookmarksOverview() {
  const granted = await hasBookmarkAccess();
  if (!granted) return { granted: false, top: [], dead: [] };
  const list = await bookmarkList();
  const lastActiveAt = (await loadDurable()).lastActiveAt || {};
  const now = Date.now();
  const ranked = bookmarks.rank(list, lastActiveAt);
  const pick = (b) => ({ id: b.id, title: b.title || b.url, url: b.url, folderPath: b.folderPath, lastUsed: bookmarks.lastUsed(b, lastActiveAt) });
  const dead = ranked.filter((b) => bookmarks.isDead(b, lastActiveAt, now) && b.folderPath.split(' / ').pop() !== bookmarks.LET_GO_FOLDER);
  return { granted: true, top: ranked.slice(0, 8).map(pick), dead: dead.reverse().map(pick) };
}

async function openBookmark(url) {
  const list = await bookmarkList();
  if (!url || !list.some((b) => b.url === url)) return { ok: false };
  await reopenUrl(url, await chrome.tabs.query({}).catch(() => []));
  return { ok: true };
}

async function letGoFolderId() {
  const tree = await chrome.bookmarks.getTree();
  const otherId = bookmarks.findOtherFolder(tree);
  if (!otherId) return null;
  const kids = await chrome.bookmarks.getChildren(otherId);
  const found = kids.find((k) => !k.url && k.title === bookmarks.LET_GO_FOLDER);
  if (found) return found.id;
  return (await chrome.bookmarks.create({ parentId: otherId, title: bookmarks.LET_GO_FOLDER })).id;
}

async function letGoBookmarks(ids) {
  if (!(await hasBookmarkAccess())) return { ok: false, moves: [] };
  const want = new Set(ids || []);
  const chosen = (await bookmarkList()).filter((b) => want.has(b.id));
  const folderId = await letGoFolderId();
  if (!folderId || !chosen.length) return { ok: false, moves: [] };
  const moves = bookmarks.planLetGo(chosen, folderId);
  const done = [];
  for (const m of moves) {
    try { await chrome.bookmarks.move(m.id, { parentId: m.to.parentId }); done.push(m); } catch (e) { logErr(e); }
  }
  forgetBookmarkMemo();
  return { ok: done.length > 0, moves: done };
}

async function undoBookmarks(moves) {
  if (!(await hasBookmarkAccess())) return { ok: false };
  for (const m of bookmarks.undoOrder(moves)) {
    try { await chrome.bookmarks.move(m.id, { parentId: m.from.parentId, index: m.from.index }); } catch (e) { logErr(e); }
  }
  forgetBookmarkMemo();
  return { ok: true };
}
```

In `getRecallResults`, in the `if (parsed.text) {` branch, right after `results = semanticRows.length ? filtered.slice(0, RECALL_RESULT_CAP) : filtered;` add:

```js
    if (opts.oneBox) results = results.concat(await bookmarkRows(parsed.text, results).catch(() => []));
```

Route the messages next to `restore-thread`:

```js
  if (msg.type === 'bookmarks-overview') return respond(bookmarksOverview());
  if (msg.type === 'open-bookmark' && msg.url) return respond(openBookmark(msg.url));
  if (msg.type === 'bookmarks-let-go' && Array.isArray(msg.ids)) return respond(letGoBookmarks(msg.ids));
  if (msg.type === 'bookmarks-undo' && Array.isArray(msg.moves)) return respond(undoBookmarks(msg.moves));
```

- [ ] **Step 4: Run to verify**

Run: `node --check extension/background.js && npm test > /tmp/kb2.log 2>&1; echo "exit $?"; tail -6 /tmp/kb2.log`
Expected: `exit 0`.

- [ ] **Step 5: Commit**

```bash
git add extension/manifest.json extension/background.js tests/bookmarks-wiring.test.js
git commit -m "feat(bookmarks): optional access, recall rows, overview, let go + undo in the SW

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 3: board — bookmark rows, Bookmarks panel, Settings toggle

**Files:**
- Modify: `extension/newtab/newtab.js`, `extension/newtab/newtab.css`
- Test: `tests/bookmarks-wiring.test.js`

**Interfaces:**
- Consumes: Task 2 messages.
- Produces: panel type `bookmarks` (`permission: 'bookmarks'`), picker support for `def.permission` and `def.single`, recall row handler `bookmark`.

- [ ] **Step 1: Write the failing wiring tests**

Append to `tests/bookmarks-wiring.test.js`:

```js
const nt = read('extension/newtab/newtab.js');

test('the board renders bookmark rows and opens them through the SW', () => {
  assert.match(nt, /it\.kind === 'bookmark'/);
  assert.match(nt, /bookmark: \(url\) => send\('open-bookmark', \{ url \}\)/);
});

test('the Bookmarks panel asks for the optional permission in-gesture and shows a grant affordance without it (Review Focus 3)', () => {
  assert.match(nt, /registerPanelType\('bookmarks', \{/);
  assert.match(nt, /permission: 'bookmarks'/);
  assert.match(nt, /function grantPermissionThenAdd\(/);
  assert.match(nt, /chrome\.permissions\.request\(\{ permissions: \[perm\] \}/);
  assert.match(nt, /Kept needs access to show bookmarks/);
});

test('letting go offers an inline undo; Settings toggles recall access', () => {
  assert.match(nt, /send\('bookmarks-let-go'/);
  assert.match(nt, /send\('bookmarks-undo'/);
  assert.match(nt, /function buildBookmarksGroup\(/);
  assert.match(nt, /chrome\.permissions\.remove\(\{ permissions: \['bookmarks'\] \}/);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test tests/bookmarks-wiring.test.js`
Expected: FAIL on the three new tests.

- [ ] **Step 3: Implement in `extension/newtab/newtab.js`**

(a) Picker: allow `single` panels to hide once placed — change

```js
    const addable = Object.entries(PANEL_TYPES).filter(([, d]) => d.addable);
```
to
```js
    const addable = Object.entries(PANEL_TYPES).filter(([t, d]) => d.addable && !(d.single && config.panels.some((p) => p.type === t)));
```

(b) Permission grant — next to `grantThenAdd` add:

```js
  // An API permission (not an origin), requested as the next synchronous statement so
  // the user gesture survives. The panel re-checks access at mount either way.
  function grantPermissionThenAdd(perm, done) {
    try {
      chrome.permissions.request({ permissions: [perm] }, (granted) => done(!chrome.runtime.lastError && !!granted));
    } catch (e) { done(false); }
  }
```

and in `openConfigForm`'s `onSubmit` replace the two lines

```js
        if (def.network) grantThenAdd(def.originOf(cfg), () => addPanel(type, cfg));
        else addPanel(type, cfg);
```
with
```js
        if (def.network) grantThenAdd(def.originOf(cfg), () => addPanel(type, cfg));
        else if (def.permission) grantPermissionThenAdd(def.permission, () => addPanel(type, cfg));
        else addPanel(type, cfg);
```

(c) Recall rows — at the top of the Recall panel's `function row(it, tags, action) {` (after the existing `if (it.threadSize) {…}` block) add:

```js
        if (it.kind === 'bookmark') {   // a bookmark match (spec §2.3): opens via the SW, never by record id
          tags = ['bookmark'].concat(it.folderPath ? [it.folderPath] : []);
          action = { action: 'bookmark', id: it.url };
        }
```

and in that panel's `const handlers = {` add `bookmark: (url) => send('open-bookmark', { url }),` after the `thread:` handler.

(d) The Bookmarks panel — register after the Top sites panel:

```js
  // --- Bookmarks panel (spec §2.4) ------------------------------------------
  // The 8 bookmarks you actually use (measured, never declared), plus a quiet way to
  // let go of the ones untouched for a year — moved to a folder, never deleted.
  registerPanelType('bookmarks', {
    label: 'Bookmarks',
    hint: 'the ones you use',
    addable: true,
    single: true,
    network: false,
    permission: 'bookmarks',
    buildForm(form) {
      const note = document.createElement('p');
      note.className = 'muted add-hint';
      note.textContent = 'Your most-used bookmarks, ranked by what you actually open. Kept asks for bookmark access; nothing leaves your device.';
      form.appendChild(note);
      return () => ({});
    },
    mount(ctx) {
      const body = ctx.body;
      let alive = true;
      let undoTimer = null;
      const link = (text, onClick) => {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'link'; b.textContent = text;
        b.addEventListener('click', onClick); return b;
      };
      const ago = (ms) => {
        const T = (window.kept && window.kept.titles) || {};
        return T.timeAgo ? T.timeAgo(ms) : '';
      };
      const bmRow = (b, extra) => {
        const a = document.createElement('a');
        a.className = 'topsite bm-row';
        a.href = b.url;
        a.addEventListener('click', (e) => { e.preventDefault(); send('open-bookmark', { url: b.url }); });
        const ico = document.createElement('img');
        ico.className = 'topsite-ico'; ico.alt = ''; ico.src = faviconUrl(b.url);
        ico.addEventListener('error', () => ico.remove());
        const name = document.createElement('span');
        name.className = 'topsite-name';
        name.textContent = b.title;
        a.append(ico, name);
        if (extra) a.appendChild(extra);
        return a;
      };
      const showUndo = (moves) => {
        const line = document.createElement('p');
        line.className = 'muted bm-undo';
        line.textContent = `Let go of ${moves.length} · `;
        line.appendChild(link('Undo', () => {
          clearTimeout(undoTimer);
          send('bookmarks-undo', { moves }).then(() => { if (alive) render(); }).catch(() => {});
        }));
        body.prepend(line);
        undoTimer = setTimeout(() => line.remove(), 10000);
      };
      const letGo = (ids) => send('bookmarks-let-go', { ids }).then((r) => {
        if (!alive) return;
        renderTop().then(() => { if (r && r.moves && r.moves.length) showUndo(r.moves); });
      }).catch(() => {});

      function renderDead(dead) {
        body.textContent = '';
        const list = document.createElement('div');
        list.className = 'topsites-list bm-dead';
        for (const b of dead) {
          const meta = document.createElement('span');
          meta.className = 'muted bm-meta';
          meta.textContent = `${b.folderPath ? b.folderPath + ' · ' : ''}last opened ${ago(b.lastUsed)}`;
          const r = bmRow(b, meta);
          const go = link('Let go', (e) => { e.preventDefault(); e.stopPropagation(); letGo([b.id]); });
          go.classList.add('bm-letgo');
          r.appendChild(go);
          list.appendChild(r);
        }
        const actions = document.createElement('div');
        actions.className = 'bm-actions';
        actions.append(link(`Let go of all ${dead.length}`, () => letGo(dead.map((b) => b.id))), link('Back', () => renderTop()));
        body.append(list, actions);
      }

      function renderTop() {
        return send('bookmarks-overview').then((o) => {
          if (!alive) return;
          body.textContent = '';
          if (!o || !o.granted) {
            const p = document.createElement('p'); p.className = 'muted';
            p.textContent = 'Kept needs access to show bookmarks.';
            body.append(p, link('Grant access', () => grantPermissionThenAdd('bookmarks', (ok) => { if (ok && alive) renderTop(); })));
            return;
          }
          if (!o.top.length) {
            const p = document.createElement('p'); p.className = 'muted'; p.textContent = 'No bookmarks yet.';
            body.appendChild(p);
            return;
          }
          const list = document.createElement('div');
          list.className = 'topsites-list';
          for (const b of o.top) list.appendChild(bmRow(b));
          body.appendChild(list);
          if (o.dead.length) {
            const foot = link(`${o.dead.length} haven't been opened in a year`, () => renderDead(o.dead));
            foot.classList.add('bm-foot');
            body.appendChild(foot);
          }
        }).catch(() => { if (alive) body.textContent = 'Bookmarks couldn’t load.'; });
      }
      const render = renderTop;
      render();
      return () => { alive = false; clearTimeout(undoTimer); };
    },
  });
```

(e) Settings — add a group and call it from `buildSettingsGroups` after `buildSemanticGroup(container);`:

```js
  // Bookmarks in recall (spec §2.1): the optional permission IS the switch.
  function buildBookmarksGroup(container) {
    const g = settingsGroup('Bookmarks');
    const row = document.createElement('label'); row.className = 'settings-toggle';
    const cb = document.createElement('input'); cb.type = 'checkbox';
    const text = document.createElement('span'); text.textContent = 'Include bookmarks in recall';
    const note = document.createElement('p'); note.className = 'muted';
    note.textContent = 'Kept reads your bookmarks to find and rank them. Nothing leaves your device.';
    row.append(cb, text); g.append(row, note); container.appendChild(g);
    chrome.permissions.contains({ permissions: ['bookmarks'] }, (has) => { cb.checked = !chrome.runtime.lastError && !!has; });
    cb.addEventListener('change', () => {
      if (cb.checked) grantPermissionThenAdd('bookmarks', (ok) => { cb.checked = ok; });
      else chrome.permissions.remove({ permissions: ['bookmarks'] }, () => void chrome.runtime.lastError);
    });
  }
```

`extension/newtab/newtab.css` — append (reuses Top sites styling):

```css
/* Bookmarks panel (spec §2.4) — reuses .topsite rows; quiet meta, foot and undo. */
.panel[data-type="bookmarks"] .panel-title::before { background: var(--accent-amber); }
.bm-row { display: flex; align-items: center; gap: 8px; }
.bm-meta { font-size: 11px; margin-left: auto; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bm-letgo { font-size: 11px; margin-left: 8px; }
.bm-foot { margin-top: 8px; font-size: 12px; }
.bm-actions { display: flex; gap: 14px; margin-top: 10px; font-size: 12px; }
.bm-undo { font-size: 12px; margin: 0 0 8px; }
```

- [ ] **Step 4: Run to verify**

Run: `node --check extension/newtab/newtab.js && npm test > /tmp/kb3.log 2>&1; echo "exit $?"; tail -6 /tmp/kb3.log`
Expected: `exit 0`.

- [ ] **Step 5: Commit**

```bash
git add extension/newtab/ tests/bookmarks-wiring.test.js
git commit -m "feat(bookmarks): board rows, Bookmarks panel with dead list + undo, Settings toggle

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 4: "Pick up where you left off"

**Files:**
- Modify: `extension/lib/threads.js`, `extension/background.js`, `extension/newtab/newtab.js`, `extension/newtab/newtab.css`
- Test: `tests/threads.test.js`, `tests/board-panels-wiring.test.js` (new)

**Interfaces:**
- Produces: `threads.recent(metas, now, { maxAgeMs, cap }) -> [{ id, threadId, size, newest }]`; SW message `resume-list` → `{ items: [{ id, title, url, host, size, newest }] }`; panel `resume`; `DEFAULT_BOARD` gains `{ id: 'resume-1', type: 'resume', col: 2 }`.

- [ ] **Step 1: Write the failing tests**

Append to `tests/threads.test.js`:

```js
test('recent: threads from the last window, newest first, capped, lead else newest (Review Focus 5)', () => {
  const H = 3600000, now = 100 * H;
  const metas = [
    { id: 'a1', threadId: 'A', threadLead: true, timestamp: 99 * H },
    { id: 'a2', threadId: 'A', timestamp: 98 * H },
    { id: 'b2', threadId: 'B', timestamp: 90 * H },            // lead forgotten
    { id: 'b3', threadId: 'B', timestamp: 91 * H },
    { id: 'old', threadId: 'C', threadLead: true, timestamp: 10 * H },
    { id: 's', timestamp: 99 * H },                            // single, not a thread
  ];
  const out = threads.recent(metas, now, { maxAgeMs: 72 * H, cap: 5 });
  assert.deepEqual(out.map((t) => [t.id, t.threadId, t.size]), [['a1', 'A', 2], ['b3', 'B', 2]]);
  assert.equal(threads.recent(metas, now, { maxAgeMs: 72 * H, cap: 1 }).length, 1);
});
```

Create `tests/board-panels-wiring.test.js`:

```js
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const bg = read('extension/background.js');
const nt = read('extension/newtab/newtab.js');

test('resume: SW lists recent threads; the panel restores a thread; new installs get it by default', () => {
  assert.match(bg, /msg\.type === 'resume-list'/);
  assert.match(bg, /threads\.recent\(/);
  assert.match(nt, /registerPanelType\('resume', \{/);
  assert.match(nt, /send\('restore-thread', \{ recordId: it\.id \}\)/);
  assert.match(bg, /\{ id: 'resume-1', type: 'resume', col: 2 \}/);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test tests/threads.test.js tests/board-panels-wiring.test.js`
Expected: FAIL — `threads.recent is not a function`; wiring missing.

- [ ] **Step 3: Implement**

`extension/lib/threads.js` — add and export `recent`:

```js
  // Settled threads whose newest member is within maxAgeMs, newest first, capped.
  // Each shows its lead record, else its newest member (a forgotten lead never blanks a row).
  function recent(metas, now, { maxAgeMs, cap }) {
    const g = new Map();
    for (const m of metas || []) {
      if (!m || !m.threadId) continue;
      const t = g.get(m.threadId) || { threadId: m.threadId, size: 0, newest: 0, lead: null, newestItem: null };
      t.size += 1;
      if ((m.timestamp || 0) > t.newest) { t.newest = m.timestamp || 0; t.newestItem = m; }
      if (m.threadLead && !t.lead) t.lead = m;
      g.set(m.threadId, t);
    }
    return [...g.values()]
      .filter((t) => (now - t.newest) <= maxAgeMs)
      .sort((a, b) => b.newest - a.newest)
      .slice(0, cap)
      .map((t) => ({ id: (t.lead || t.newestItem).id, threadId: t.threadId, size: t.size, newest: t.newest }));
  }
```
(`const api = { group, isCold, anyActive, restoreUrls, collapse, recent, MIN_SIZE };`)

`extension/background.js`:
- change `DEFAULT_BOARD` to add the resume lane:

```js
const DEFAULT_BOARD = { panels: [{ id: legacyNames.LEGACY_RECALL_PANEL_ID, type: legacyNames.LEGACY_RECALL_PANEL_TYPE }, { id: 'snooze-1', type: 'snooze', col: 1 }, { id: 'resume-1', type: 'resume', col: 2 }], minimalMode: false };
```
- add next to `restoreThread`:

```js
const RESUME_MAX_AGE_MS = 3 * 86400000;
const RESUME_CAP = 5;
async function resumeList() {
  const picks = threads.recent(await store.listMetaRecent(), Date.now(), { maxAgeMs: RESUME_MAX_AGE_MS, cap: RESUME_CAP });
  const items = [];
  for (const p of picks) {
    const r = await store.get(p.id);
    if (r) items.push({ id: r.id, title: r.title, url: r.url, host: r.host, size: p.size, newest: p.newest });
  }
  return { items };
}
```
- route: `if (msg.type === 'resume-list') return respond(resumeList());`

Check: `tests/legacynames.test.js` asserts `DEFAULT_BOARD = { panels: [{ id: legacyNames.LEGACY_RECALL_PANEL_ID, type: legacyNames.LEGACY_RECALL_PANEL_TYPE }` — the prefix is unchanged, so it still matches.

`extension/newtab/newtab.js` — register after the Snooze panel:

```js
  // --- Pick up where you left off (spec §3.1) --------------------------------
  // Research threads that settled in the last 3 days, one row each; a row brings the
  // whole thread back.
  registerPanelType('resume', {
    label: 'Pick up where you left off',
    hint: 'threads you left',
    addable: true,
    single: true,
    network: false,
    buildForm(form) {
      const note = document.createElement('p');
      note.className = 'muted add-hint';
      note.textContent = 'Research threads Kept let go of together in the last 3 days. Local-only.';
      form.appendChild(note);
      return () => ({});
    },
    mount(ctx) {
      const SR = window.kept.shelfRender;
      const T = (window.kept && window.kept.titles) || {};
      const body = ctx.body;
      let alive = true;
      send('resume-list').then((resp) => {
        if (!alive) return;
        body.textContent = '';
        const items = (resp && resp.items) || [];
        if (!items.length) {
          const p = document.createElement('p'); p.className = 'muted';
          p.textContent = 'Research threads you leave settle here.';
          body.appendChild(p);
          return;
        }
        const ul = document.createElement('ul'); ul.className = 'recent';
        for (const it of items) {
          const r = Object.assign({}, it, { faviconUrl: faviconUrl(it.url) });
          const tags = [`${it.size} pages`, T.timeAgo ? T.timeAgo(it.newest) : ''];
          const handlers = { thread: () => send('restore-thread', { recordId: it.id }) };
          ul.appendChild(SR.toDom(SR.itemRow(r, tags, T, { action: 'thread', id: it.id }), document, handlers));
        }
        body.appendChild(ul);
      }).catch(() => { if (alive) body.textContent = 'Couldn’t load threads.'; });
      return () => { alive = false; };
    },
  });
```

`extension/newtab/newtab.css` — append:

```css
.panel[data-type="resume"] .panel-title::before { background: var(--accent-sage, var(--accent-slate)); }
```

- [ ] **Step 4: Run to verify**

Run: `node --check extension/background.js && node --check extension/newtab/newtab.js && npm test > /tmp/kb4.log 2>&1; echo "exit $?"; tail -6 /tmp/kb4.log`
Expected: `exit 0`.

- [ ] **Step 5: Commit**

```bash
git add extension/ tests/threads.test.js tests/board-panels-wiring.test.js
git commit -m "feat(board): 'Pick up where you left off' — recent threads, one row each

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 5: Scratchpad panel

**Files:**
- Modify: `extension/newtab/newtab.js`, `extension/newtab/newtab.css`
- Test: `tests/board-panels-wiring.test.js`

- [ ] **Step 1: Write the failing wiring test**

Append to `tests/board-panels-wiring.test.js`:

```js
test('scratchpad: one local note, capped, autosaved, never sent', () => {
  assert.match(nt, /registerPanelType\('scratchpad', \{/);
  assert.match(nt, /const SCRATCH_KEY = 'scratchpad';/);
  assert.match(nt, /maxLength = 10000/);
  assert.match(nt, /setTimeout\(save, 600\)/);
  const at = nt.indexOf("registerPanelType('scratchpad'");
  const body = nt.slice(at, nt.indexOf('registerPanelType(', at + 10));
  assert.doesNotMatch(body, /fetch\(|send\(/);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test tests/board-panels-wiring.test.js`
Expected: FAIL on the scratchpad test.

- [ ] **Step 3: Implement**

`extension/newtab/newtab.js` — register after the resume panel:

```js
  // --- Scratchpad (spec §3.2) -------------------------------------------------
  // One plain-text note, saved locally as you type. Never synced, sent, or searched.
  const SCRATCH_KEY = 'scratchpad';
  registerPanelType('scratchpad', {
    label: 'Scratchpad',
    hint: 'a quick note',
    addable: true,
    single: true,
    network: false,
    buildForm(form) {
      const note = document.createElement('p');
      note.className = 'muted add-hint';
      note.textContent = 'One plain note, saved on this device as you type. Never sent anywhere.';
      form.appendChild(note);
      return () => ({});
    },
    mount(ctx) {
      const body = ctx.body;
      const ta = document.createElement('textarea');
      ta.className = 'scratchpad';
      ta.maxLength = 10000;
      ta.placeholder = 'A phone number, a half-thought…';
      ta.setAttribute('aria-label', 'Scratchpad');
      const status = document.createElement('span');
      status.className = 'muted scratch-status';
      body.append(ta, status);
      let timer = null, fade = null, alive = true;
      chrome.storage.local.get(SCRATCH_KEY).then((o) => {
        if (alive && o[SCRATCH_KEY] && typeof o[SCRATCH_KEY].text === 'string') ta.value = o[SCRATCH_KEY].text;
      }).catch(() => {});
      const save = () => {
        chrome.storage.local.set({ [SCRATCH_KEY]: { text: ta.value, savedAt: Date.now() } }).then(() => {
          if (!alive) return;
          status.textContent = 'saved';
          clearTimeout(fade); fade = setTimeout(() => { status.textContent = ''; }, 1500);
        }).catch(() => {});
      };
      ta.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(save, 600); });
      return () => { alive = false; clearTimeout(timer); clearTimeout(fade); };
    },
  });
```

`extension/newtab/newtab.css` — append:

```css
/* Scratchpad (spec §3.2) — borderless, the board's own type. */
.panel[data-type="scratchpad"] .panel-title::before { background: var(--muted); }
.scratchpad { width: 100%; min-height: 140px; resize: vertical; border: none; background: transparent; color: var(--ink); font: inherit; line-height: 1.5; outline: none; }
.scratch-status { font-size: 11px; display: block; height: 14px; }
```

- [ ] **Step 4: Run to verify**

Run: `node --check extension/newtab/newtab.js && npm test > /tmp/kb5.log 2>&1; echo "exit $?"; tail -6 /tmp/kb5.log`
Expected: `exit 0`.

- [ ] **Step 5: Commit**

```bash
git add extension/newtab/ tests/board-panels-wiring.test.js
git commit -m "feat(board): Scratchpad panel — one local note, autosaved

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 6: lib/weather.js + lib/today.js

**Files:**
- Create: `extension/lib/weather.js`, `extension/lib/today.js`
- Test: `tests/weather.test.js`, `tests/today.test.js`

**Interfaces:**
- Produces:
  - `weather.parse(json) -> { temp: number, code: number } | null`
  - `weather.describe(code) -> string`
  - `weather.defaultUnit(locale) -> 'fahrenheit' | 'celsius'`
  - `weather.line(w, unit) -> string` (`'4° light rain'`; null w → `''`)
  - `weather.forecastUrl({ lat, lon, unit }) -> string`, `weather.geocodeUrl(city) -> string`, `weather.parseGeocode(json) -> { city, lat, lon } | null`
  - `today.compose({ weather, comingBack, letGoThisWeek }) -> string`

- [ ] **Step 1: Write the failing tests**

Create `tests/weather.test.js`:

```js
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const W = require('../extension/lib/weather.js');

test('parse reads current temperature and code; garbage is null (Review Focus 4)', () => {
  assert.deepEqual(W.parse({ current: { temperature_2m: 4.4, weather_code: 61 } }), { temp: 4, code: 61 });
  assert.equal(W.parse({}), null);
  assert.equal(W.parse(null), null);
  assert.equal(W.parse({ current: { temperature_2m: 'x', weather_code: 1 } }), null);
});

test('describe maps WMO codes to calm words', () => {
  assert.equal(W.describe(0), 'clear');
  assert.equal(W.describe(2), 'partly cloudy');
  assert.equal(W.describe(45), 'fog');
  assert.equal(W.describe(53), 'drizzle');
  assert.equal(W.describe(61), 'light rain');
  assert.equal(W.describe(65), 'rain');
  assert.equal(W.describe(73), 'snow');
  assert.equal(W.describe(81), 'showers');
  assert.equal(W.describe(95), 'thunderstorm');
  assert.equal(W.describe(999), '');
});

test('defaultUnit: US, Liberia, Myanmar use Fahrenheit', () => {
  assert.equal(W.defaultUnit('en-US'), 'fahrenheit');
  assert.equal(W.defaultUnit('en-LR'), 'fahrenheit');
  assert.equal(W.defaultUnit('my-MM'), 'fahrenheit');
  assert.equal(W.defaultUnit('en-GB'), 'celsius');
  assert.equal(W.defaultUnit('ja'), 'celsius');
  assert.equal(W.defaultUnit(''), 'celsius');
});

test('line', () => {
  assert.equal(W.line({ temp: 4, code: 61 }, 'celsius'), '4° light rain');
  assert.equal(W.line({ temp: 40, code: 0 }, 'fahrenheit'), '40° clear');
  assert.equal(W.line(null, 'celsius'), '');
});

test('urls round coordinates and carry the unit; geocode parses the first hit', () => {
  assert.equal(W.forecastUrl({ lat: 30.26721, lon: -97.74306, unit: 'fahrenheit' }),
    'https://api.open-meteo.com/v1/forecast?latitude=30.27&longitude=-97.74&current=temperature_2m,weather_code&temperature_unit=fahrenheit');
  assert.equal(W.geocodeUrl('São Paulo'), 'https://geocoding-api.open-meteo.com/v1/search?name=S%C3%A3o%20Paulo&count=1');
  assert.deepEqual(W.parseGeocode({ results: [{ name: 'Austin', latitude: 30.26721, longitude: -97.74306 }] }), { city: 'Austin', lat: 30.27, lon: -97.74 });
  assert.equal(W.parseGeocode({ results: [] }), null);
  assert.equal(W.parseGeocode(null), null);
});
```

Create `tests/today.test.js`:

```js
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const T = require('../extension/lib/today.js');

test('compose joins only the parts that have something to say', () => {
  assert.equal(T.compose({ weather: '4° light rain', comingBack: 2, letGoThisWeek: 14 }), '4° light rain · 2 coming back today · 14 let go this week');
  assert.equal(T.compose({ weather: '', comingBack: 1, letGoThisWeek: 0 }), '1 coming back today');
  assert.equal(T.compose({ weather: null, comingBack: 0, letGoThisWeek: 3 }), '3 let go this week');
  assert.equal(T.compose({}), '');
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test tests/weather.test.js tests/today.test.js`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement**

Create `extension/lib/weather.js`:

```js
/*
 * Kept — the "today" line's weather (spec 2026-12-12 §3.3).
 * Pure: builds the Open-Meteo URLs (coordinates rounded to ~1 km), parses the current
 * conditions and the city lookup, maps WMO weather codes to calm words, and picks a
 * unit from the browser locale. No network here — the board's broker fetches.
 */
(function (root) {
  'use strict';

  const round2 = (n) => Math.round(n * 100) / 100;
  const FAHRENHEIT_REGIONS = new Set(['US', 'LR', 'MM']);

  function parse(json) {
    const c = json && json.current;
    if (!c || !Number.isFinite(c.temperature_2m) || !Number.isFinite(c.weather_code)) return null;
    return { temp: Math.round(c.temperature_2m), code: c.weather_code };
  }

  function describe(code) {
    if (code === 0) return 'clear';
    if (code >= 1 && code <= 3) return 'partly cloudy';
    if (code === 45 || code === 48) return 'fog';
    if (code >= 51 && code <= 57) return 'drizzle';
    if (code === 61 || code === 66) return 'light rain';
    if ((code >= 62 && code <= 65) || code === 67) return 'rain';
    if (code >= 71 && code <= 77) return 'snow';
    if (code >= 80 && code <= 82) return 'showers';
    if (code === 85 || code === 86) return 'snow';
    if (code >= 95 && code <= 99) return 'thunderstorm';
    return '';
  }

  function defaultUnit(locale) {
    const region = String(locale || '').split(/[-_]/)[1];
    return region && FAHRENHEIT_REGIONS.has(region.toUpperCase()) ? 'fahrenheit' : 'celsius';
  }

  function line(w) {
    if (!w) return '';
    const words = describe(w.code);
    return words ? `${w.temp}° ${words}` : `${w.temp}°`;
  }

  function forecastUrl({ lat, lon, unit }) {
    return `https://api.open-meteo.com/v1/forecast?latitude=${round2(lat)}&longitude=${round2(lon)}&current=temperature_2m,weather_code&temperature_unit=${unit === 'fahrenheit' ? 'fahrenheit' : 'celsius'}`;
  }

  function geocodeUrl(city) {
    return `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(String(city || '').trim())}&count=1`;
  }

  function parseGeocode(json) {
    const r = json && Array.isArray(json.results) && json.results[0];
    if (!r || !Number.isFinite(r.latitude) || !Number.isFinite(r.longitude)) return null;
    return { city: r.name || '', lat: round2(r.latitude), lon: round2(r.longitude) };
  }

  const api = { parse, describe, defaultUnit, line, forecastUrl, geocodeUrl, parseGeocode };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.kept = Object.assign(root.kept || {}, { weather: api });
})(typeof self !== 'undefined' ? self : globalThis);
```

Create `extension/lib/today.js`:

```js
/*
 * Kept — the board header's "today" line (spec 2026-12-12 §3.3).
 * Pure: joins weather, "N coming back today" and "N let go this week" — each only
 * when it has something to say. Nothing to say → '' (the line hides).
 */
(function (root) {
  'use strict';

  function compose({ weather, comingBack, letGoThisWeek } = {}) {
    const parts = [];
    if (weather) parts.push(weather);
    if (comingBack > 0) parts.push(`${comingBack} coming back today`);
    if (letGoThisWeek > 0) parts.push(`${letGoThisWeek} let go this week`);
    return parts.join(' · ');
  }

  const api = { compose };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.kept = Object.assign(root.kept || {}, { today: api });
})(typeof self !== 'undefined' ? self : globalThis);
```

- [ ] **Step 4: Run to verify**

Run: `node --test tests/weather.test.js tests/today.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add extension/lib/weather.js extension/lib/today.js tests/weather.test.js tests/today.test.js
git commit -m "feat(today): pure weather + today-line composition

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 7: the today line + weather setting

**Files:**
- Modify: `extension/newtab/newtab.html`, `extension/newtab/newtab.js`, `extension/newtab/newtab.css`
- Test: `tests/board-panels-wiring.test.js`

**Interfaces:**
- Consumes: Task 6; `broker.load`; SW `snooze-list` (`{ back, snoozed:[{returnAt}] }`), `auto-summary` (`{ enabled, week }`).
- Produces: `#board-today` line; `chrome.storage.local` key `weather` `{ city, lat, lon, unit }`; Settings group "Weather".

- [ ] **Step 1: Write the failing wiring test**

Append to `tests/board-panels-wiring.test.js`:

```js
test('today line: composed, fed by snooze + summary + cached weather; weather only after a city is saved', () => {
  const html = read('extension/newtab/newtab.html');
  assert.match(html, /id="board-today"/);
  assert.ok(html.indexOf('../lib/weather.js') < html.indexOf('src="newtab.js"'));
  assert.ok(html.indexOf('../lib/today.js') < html.indexOf('src="newtab.js"'));
  assert.match(nt, /function renderToday\(/);
  assert.match(nt, /window\.kept\.today\.compose\(/);
  assert.match(nt, /cacheKey: 'panel:weather'/);
  assert.match(nt, /const WEATHER_KEY = 'weather';/);
  assert.match(nt, /if \(!w \|\| !Number\.isFinite\(w\.lat\)\)/);
});

test('weather setting asks for the two Open-Meteo hosts in-gesture and discloses what it sends', () => {
  assert.match(nt, /function buildWeatherGroup\(/);
  assert.match(nt, /https:\/\/geocoding-api\.open-meteo\.com\/\*/);
  assert.match(nt, /https:\/\/api\.open-meteo\.com\/\*/);
  assert.match(nt, /fetches open-meteo\.com · sees your IP \+ the city’s rough location/);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test tests/board-panels-wiring.test.js`
Expected: FAIL on the two new tests.

- [ ] **Step 3: Implement**

`extension/newtab/newtab.html`:
- after `<span class="board-sub" id="board-sub"></span>` add `<span class="board-today" id="board-today" hidden></span>`.
- add `<script src="../lib/weather.js"></script>` and `<script src="../lib/today.js"></script>` immediately before the `newtab.js` script tag.

`extension/newtab/newtab.js`:
- next to `const boardSub = document.getElementById('board-sub');` add `const boardToday = document.getElementById('board-today');`.
- after `renderMasthead` add:

```js
  // The "today" line (spec §3.3): weather (only once a city is saved), what's coming
  // back today, what auto-let-go cleared this week — each part only when it has
  // something to say. Nothing to say → the line hides.
  const WEATHER_KEY = 'weather';
  function weatherNow() {
    return chrome.storage.local.get(WEATHER_KEY).then((o) => {
      const w = o[WEATHER_KEY];
      if (!w || !Number.isFinite(w.lat)) return '';
      const W = window.kept.weather;
      return broker.load({ cacheKey: 'panel:weather', url: W.forecastUrl(w), ttlMs: 30 * 60 * 1000, parse: (txt) => W.parse(JSON.parse(txt)) })
        .then((r) => W.line(r && r.value, w.unit)).catch(() => '');
    }).catch(() => '');
  }
  function renderToday() {
    if (!boardToday) return;
    const midnight = (() => { const d = new Date(); d.setHours(24, 0, 0, 0); return d.getTime(); })();
    Promise.all([
      weatherNow(),
      send('snooze-list').then((r) => ((r && r.snoozed) || []).filter((s) => s.returnAt && s.returnAt < midnight).length).catch(() => 0),
      send('auto-summary').then((r) => (r && r.enabled ? (r.week || 0) : 0)).catch(() => 0),
    ]).then(([weather, comingBack, letGoThisWeek]) => {
      const text = window.kept.today.compose({ weather, comingBack, letGoThisWeek });
      boardToday.textContent = text;
      boardToday.hidden = !text;
    });
  }
```

- call `renderToday();` wherever `renderMasthead()` is first called on load (search `renderMasthead();` and add `renderToday();` on the next line at the initial-load call site only).

Note: the broker's `parse` receives the response text (`res.text()`), hence `JSON.parse(txt)`; a parse exception is a failed refresh and the broker backs off (Review Focus 4).

- Settings group, called from `buildSettingsGroups` after `buildBookmarksGroup(container);`:

```js
  // Weather (spec §3.3): a city you type, looked up once; the two Open-Meteo hosts are
  // requested in-gesture on save. Clearing the field removes the setting.
  function buildWeatherGroup(container) {
    const W = window.kept.weather;
    const g = settingsGroup('Weather');
    const row = document.createElement('div'); row.className = 'weather-row';
    const input = document.createElement('input'); input.type = 'text'; input.placeholder = 'Your city'; input.setAttribute('aria-label', 'City for weather');
    const save = document.createElement('button'); save.type = 'button'; save.className = 'link'; save.textContent = 'Save';
    const unitBtn = document.createElement('button'); unitBtn.type = 'button'; unitBtn.className = 'link';
    const msg = document.createElement('p'); msg.className = 'muted';
    const note = document.createElement('p'); note.className = 'muted';
    note.textContent = 'fetches open-meteo.com · sees your IP + the city’s rough location';
    row.append(input, save, unitBtn); g.append(row, msg, note); container.appendChild(g);

    let current = null;
    const drawUnit = () => { unitBtn.textContent = (current && current.unit === 'fahrenheit') ? '°F' : '°C'; unitBtn.hidden = !current; };
    chrome.storage.local.get(WEATHER_KEY).then((o) => { current = o[WEATHER_KEY] || null; input.value = current ? current.city : ''; drawUnit(); }).catch(() => {});

    unitBtn.addEventListener('click', () => {
      if (!current) return;
      current = Object.assign({}, current, { unit: current.unit === 'fahrenheit' ? 'celsius' : 'fahrenheit' });
      chrome.storage.local.set({ [WEATHER_KEY]: current }).then(() => { chrome.storage.local.remove('panel:weather'); drawUnit(); renderToday(); });
    });

    save.addEventListener('click', () => {
      const city = input.value.trim();
      if (!city) {
        current = null;
        chrome.storage.local.remove([WEATHER_KEY, 'panel:weather']).then(() => { drawUnit(); msg.textContent = 'Weather off.'; renderToday(); });
        return;
      }
      // Request first, synchronously in the click (gesture), then look the city up.
      chrome.permissions.request({ origins: ['https://geocoding-api.open-meteo.com/*', 'https://api.open-meteo.com/*'] }, (granted) => {
        if (chrome.runtime.lastError || !granted) { msg.textContent = 'Kept needs access to open-meteo.com to show weather.'; return; }
        msg.textContent = 'Looking up…';
        fetch(W.geocodeUrl(city), { credentials: 'omit', referrerPolicy: 'no-referrer' })
          .then((r) => (r.ok ? r.json() : null))
          .then((json) => {
            const hit = W.parseGeocode(json);
            if (!hit) { msg.textContent = `Couldn’t find “${city}”.`; return; }
            current = { city: hit.city || city, lat: hit.lat, lon: hit.lon, unit: (current && current.unit) || W.defaultUnit(navigator.language) };
            return chrome.storage.local.set({ [WEATHER_KEY]: current }).then(() => {
              chrome.storage.local.remove('panel:weather');
              input.value = current.city; msg.textContent = `Weather for ${current.city}.`; drawUnit(); renderToday();
            });
          })
          .catch(() => { msg.textContent = 'Couldn’t reach open-meteo.com.'; });
      });
    });
  }
```

`extension/newtab/newtab.css` — append:

```css
/* The "today" line (spec §3.3) — sits under the date, same quiet register. */
.board-today { display: block; font-size: 13px; color: var(--muted); margin-top: 2px; }
.weather-row { display: flex; gap: 10px; align-items: center; }
.weather-row input { flex: 1; min-width: 0; }
```

- [ ] **Step 4: Run to verify**

Run: `node --check extension/newtab/newtab.js && npm test > /tmp/kb7.log 2>&1; echo "exit $?"; tail -6 /tmp/kb7.log`
Expected: `exit 0`.

- [ ] **Step 5: Commit**

```bash
git add extension/newtab/ tests/board-panels-wiring.test.js
git commit -m "feat(board): the 'today' line + opt-in weather from a city

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 8: privacy, store docs, changelog, dogfood

**Files:**
- Modify: `site/privacy.html`, `docs/store/permissions-and-data.md`, `docs/store/listing.md`, `CHANGELOG.md`, `docs/CONTEXT.md`, `tests/MANUAL-DOGFOOD.md`

- [ ] **Step 1: Privacy policy** — in `site/privacy.html`, add a section after the existing permissions/data section (read the file first and match its markup):

```html
<h2>Bookmarks, weather, and the scratchpad (optional)</h2>
<p><strong>Bookmarks.</strong> If you turn on bookmarks in recall or add the Bookmarks panel, Kept asks for permission to read your bookmarks. It uses them only on your device: to find them in recall, rank them by how often you open them, and — only when you choose “Let go” — move a bookmark into a folder named “Let go (Kept)”. Kept never deletes, edits, or sends your bookmarks anywhere.</p>
<p><strong>Weather.</strong> If you type a city in Settings, Kept looks that city up once at open-meteo.com and then asks open-meteo.com for the current weather at most twice an hour, sending only rounded coordinates (about 1 km). open-meteo.com sees your IP address, as any website would. No account, no key, nothing else is sent. Clear the city to stop.</p>
<p><strong>Scratchpad.</strong> The scratchpad note is stored only on your device. It is never synced, sent, or searched.</p>
```

and bump the "Effective" date to `2026-12-12` (format as the file already does).

- [ ] **Step 2: Store docs** — `docs/store/permissions-and-data.md`, under "Per-permission justification" append:

```markdown
- **`bookmarks` (optional)** — Requested only when the user turns on bookmarks in recall or
  adds the Bookmarks panel. Used on-device to find and rank bookmarks by use and, only on
  the user's explicit "Let go", to move a bookmark into a "Let go (Kept)" folder. Never
  deleted, edited, or transmitted.
```

and add to the host-permission justification:

```markdown
> **Weather host** (`api.open-meteo.com`, `geocoding-api.open-meteo.com`, **optional**) —
> requested only when the user types a city for the new tab's weather. Sends the city name
> once and rounded coordinates at most twice an hour; no page content or browsing data.
```

`docs/store/listing.md` "Detailed description": after the "A calm new tab." paragraph add:

```text
Bookmarks you can actually find. Search your bookmarks alongside everything else, see the ones you really use on the board, and quietly let go of the ones untouched for a year — moved to a folder, never deleted.
```

- [ ] **Step 3: CHANGELOG / CONTEXT / dogfood**

`CHANGELOG.md` under `## [Unreleased]` → `### Added` append:

```markdown
- **Bookmarks in recall (optional).** Find bookmarks alongside everything else, ranked by
  how often you open them; a Bookmarks panel shows the ones you use and gently offers to
  let go of the ones untouched for a year (moved to a "Let go (Kept)" folder — never deleted).
- **Pick up where you left off.** A board panel with the research threads Kept let go of
  in the last 3 days — one click brings a whole thread back.
- **Scratchpad.** One quick note on the board, saved on your device as you type.
- **A "today" line.** Under the date: the weather for a city you choose, what's coming
  back today, and what Kept let go of this week — each only when there's something to say.
```

`docs/CONTEXT.md` §5f (new-tab widget board) — append a bullet:

```markdown
- *(v2.1.0, 2026-12-12)* Panels added: **Bookmarks** (optional `bookmarks` permission;
  measured-use ranking; dead = 12 months, let go = move to "Let go (Kept)"), **Pick up
  where you left off** (settled threads, 3 days; in the default board for new installs),
  **Scratchpad** (local note). Header gains a **today** line (weather from a typed city
  via Open-Meteo, disclosed; coming back today; let go this week). Spec:
  `docs/superpowers/specs/2026-12-12-bookmarks-and-board-design.md`.
```

`tests/MANUAL-DOGFOOD.md` — append:

```markdown
## v2.1.0 — bookmarks + fuller new tab

- [ ] Settings → Bookmarks → "Include bookmarks in recall": Brave asks for bookmark access; recall finds a bookmark by a folder name.
- [ ] Add the Bookmarks panel: 8 most-used, favicons; open one (jumps to it if already open).
- [ ] With a year-old bookmark: footer shows the count; Let go moves it into Other bookmarks › "Let go (Kept)"; Undo puts it back in the same spot.
- [ ] Untick the Settings toggle: recall stops showing bookmarks; the panel shows "Kept needs access…".
- [ ] Add "Pick up where you left off": a thread settled yesterday shows as one row; clicking it brings the thread back.
- [ ] Add the Scratchpad: type, close the tab, reopen — the note is there; "saved" flashes.
- [ ] Settings → Weather: type a city → Brave asks for open-meteo.com access → the today line shows "N° words"; clear the city → weather disappears.
- [ ] Today line hides entirely when there's nothing to say.
```

- [ ] **Step 4: Run the suite**

Run: `npm test > /tmp/kb8.log 2>&1; echo "exit $?"; tail -6 /tmp/kb8.log`
Expected: `exit 0` (docs-integrity + legacy-name guard included).

- [ ] **Step 5: Commit**

```bash
git add site/privacy.html docs/ CHANGELOG.md tests/MANUAL-DOGFOOD.md
git commit -m "docs: bookmarks, weather, scratchpad — privacy policy, store, changelog, dogfood

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
