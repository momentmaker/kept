# Tab Sprawl Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Auto-let-go actually clears the tab bar: engagement extends a tab's window instead of granting immunity, per-tab clocks survive browser restarts, a sweep closes at most 5, and cold research threads settle together as one set.

**Architecture:** All decisions stay in pure, node-tested libs (`lib/tabstate.js`, `lib/eligibility.js`, new `lib/threads.js`, `lib/eagerness.js`); `background.js` only wires chrome.* and storage. Two PRs on one branch: PR 1 = Tasks 1–4 (spec §2), PR 2 = Tasks 5–8 (spec §3 + docs).

**Tech Stack:** vanilla-JS MV3 extension, no build step; tests `node --test tests/*.test.js` (`npm test`).

**Spec:** `docs/superpowers/specs/2026-12-12-tab-sprawl-design.md`

## Global Constraints

- Lib module pattern: IIFE `(function (root) { 'use strict'; …; if (typeof module !== 'undefined' && module.exports) module.exports = api; root.kept = Object.assign(root.kept || {}, { name: api }); })(typeof self !== 'undefined' ? self : globalThis);`
- A new lib must be added to `background.js` `importScripts(...)` and destructured from `self.kept`.
- Never write the old product name in new files: `tests/legacy-name.test.js` fails the suite.
- Never-touch signals unchanged: pinned, audible, dirty (typing in progress), protected site, non-`extractable` → never closed.
- Eagerness windows: Timid 7 d, Balanced 3 d, Bold 1 d; engaged = `2W`. Thread windows: Timid 3 d, Balanced 1 d, Bold 12 h.
- `SWEEP_CLOSE_CAP = 5`; a settled thread counts as one close.
- Engaged = `activations ≥ ACTIVATION_FLOOR (3)` or `revisits[url] > 0` or `dwell[url] ≥ DWELL_FLOOR_MS (60 000)`.
- Thread minimum size 3; one window; opener edges + `'bulk'` burst.
- No new settings, no in-product announcement (CONTEXT §9).
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Always check `npm test` by exit code (`npm test > log 2>&1; echo $?`), never by piping into grep.

## Review Focus

1. A restored tab whose address was last viewed long ago but which was **not** open before the restart (new tab, same URL as an old visit) — must start fresh, not inherit an ancient `lastActivatedAt` and close on the next sweep. Pinned by the `restoreFrom` "no firstSeen entry → unchanged" test (Task 3).
2. A discarded tab whose last-known dirty state is `true` (typed, then Chrome discarded it) — must stay `keep`; only never-reported (`'unknown'`) unloaded tabs count clean. Pinned in Task 2.
3. A brand-new tab opened while an older same-URL tab is still open — `firstSeen` must not age the new tab: inheritance happens only for `'restore'` tabs and adopted unrecorded tabs, never in normal `onCreated`. Pinned by the wiring test in Task 3.
4. A thread where one member is pinned/dirty/protected — the rest close, that member stays, undo restores only what closed. Pinned in Task 6.
5. Board paging after collapse — a collapsed thread must not leave its hidden members appearing on later pages. Pinned by the `collapse` test "members never reappear" (Task 7).

---

## PR 1 — Engagement buys time (spec §2)

### Task 1: tabstate — burst kinds, opener, first-seen, restore

**Files:**
- Modify: `extension/lib/tabstate.js`
- Test: `tests/tabstate.test.js`

**Interfaces:**
- Produces:
  - `recordCreated(state, tabId, now, opts)` — sets `burst: 'restore' | 'bulk' | false`, stores `openerTabId` (number|null).
  - `recordActivated(...)` — also sets `burst = false`.
  - `isBurst(t)` unchanged signature (truthy for either kind).
  - `refTime(t) -> number|null` — `lastActivatedAt ?? createdAt`.
  - `restoreFrom(rec, url, { firstSeen, lastActiveAt, keyOf }) -> rec` (mutates + returns).
  - `noteFirstSeen(firstSeen, url, now, keyOf) -> boolean` (true if added).
  - `pruneFirstSeen(firstSeen, openUrls, keyOf) -> boolean` (true if anything removed).
  - `adopt(state, openTabs, now, { firstSeen, lastActiveAt, keyOf }) -> number` (records created).

- [ ] **Step 1: Update the two burst tests to the new kinds and add the new tests**

In `tests/tabstate.test.js`, replace the body assertions of the two existing burst tests and append the new tests:

```js
test('AE3: tabs created inside the post-startup grace window are flagged burst', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 1_000, { startupAt: 0, startupGraceMs: 5_000 });
  assert.equal(s[1].burst, 'restore');
  assert.equal(tabstate.isBurst(s[1]), true);
  tabstate.recordCreated(s, 2, 9_000, { startupAt: 0, startupGraceMs: 5_000 });
  assert.equal(s[2].burst, false);
});

test('AE3: a dense burst of opener-less tabs is flagged burst (open-all-bookmarks)', () => {
  const s = tabstate.emptyState();
  const opts = { burstWindowMs: 1_000, burstMinCluster: 3 };
  tabstate.recordCreated(s, 1, 100, opts);
  tabstate.recordCreated(s, 2, 200, opts);
  tabstate.recordCreated(s, 3, 300, opts);
  assert.deepEqual([s[1].burst, s[2].burst, s[3].burst], ['bulk', 'bulk', 'bulk']);
});

test('the first activation clears a burst flag', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 1_000, { startupAt: 0, startupGraceMs: 5_000 });
  tabstate.recordActivated(s, 1, 2_000, 'https://a.com/');
  assert.equal(s[1].burst, false);
});

test('recordCreated keeps the opener tab id', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 2, 0, { openerTabId: 7 });
  tabstate.recordCreated(s, 3, 0, {});
  assert.equal(s[2].openerTabId, 7);
  assert.equal(s[3].openerTabId, null);
});

test('refTime is the last activation, else the creation time', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 100, {});
  assert.equal(tabstate.refTime(s[1]), 100);
  tabstate.recordActivated(s, 1, 500);
  assert.equal(tabstate.refTime(s[1]), 500);
  assert.equal(tabstate.refTime(undefined), null);
});

const keyOf = (u) => { try { const x = new URL(u); return x.origin + x.pathname; } catch { return ''; } };

test('restoreFrom: a URL seen open before the restart keeps its age and last view', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 9_000, {});
  const firstSeen = { 'https://a.com/x': 1_000 };
  const lastActiveAt = { 'https://a.com/x?q=1': 4_000 };
  tabstate.restoreFrom(s[1], 'https://a.com/x?q=1', { firstSeen, lastActiveAt, keyOf });
  assert.equal(s[1].createdAt, 1_000);
  assert.equal(s[1].lastActivatedAt, 4_000);
  assert.equal(s[1].activations, 0);
});

test('restoreFrom: no first-seen entry leaves the record fresh (an old visit is not an open tab)', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 9_000, {});
  tabstate.restoreFrom(s[1], 'https://a.com/x', { firstSeen: {}, lastActiveAt: { 'https://a.com/x': 10 }, keyOf });
  assert.equal(s[1].createdAt, 9_000);
  assert.equal(s[1].lastActivatedAt, null);
});

test('restoreFrom: a last view older than first-seen is ignored', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 9_000, {});
  tabstate.restoreFrom(s[1], 'https://a.com/x', { firstSeen: { 'https://a.com/x': 5_000 }, lastActiveAt: { 'https://a.com/x': 10 }, keyOf });
  assert.equal(s[1].createdAt, 5_000);
  assert.equal(s[1].lastActivatedAt, null);
});

test('noteFirstSeen adds once per address; duplicates share the oldest', () => {
  const fs = {};
  assert.equal(tabstate.noteFirstSeen(fs, 'https://a.com/x?1', 100, keyOf), true);
  assert.equal(tabstate.noteFirstSeen(fs, 'https://a.com/x?2', 900, keyOf), false);
  assert.deepEqual(fs, { 'https://a.com/x': 100 });
  assert.equal(tabstate.noteFirstSeen(fs, 'chrome://newtab/', 100, () => ''), false);
});

test('pruneFirstSeen keeps only addresses that are still open', () => {
  const fs = { 'https://a.com/x': 1, 'https://b.com/y': 2 };
  assert.equal(tabstate.pruneFirstSeen(fs, ['https://a.com/x?z'], keyOf), true);
  assert.deepEqual(fs, { 'https://a.com/x': 1 });
  assert.equal(tabstate.pruneFirstSeen(fs, ['https://a.com/x'], keyOf), false);
});

test('adopt records unrecorded open tabs, restoring what it can', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 50, {});
  const tabs = [{ id: 1, url: 'https://a.com/' }, { id: 2, url: 'https://b.com/p' }, { id: 3, url: 'https://c.com/' }];
  const n = tabstate.adopt(s, tabs, 9_000, { firstSeen: { 'https://b.com/p': 2_000 }, lastActiveAt: {}, keyOf });
  assert.equal(n, 2);
  assert.equal(s[1].createdAt, 50);              // existing record untouched
  assert.equal(s[2].createdAt, 2_000);           // restored age
  assert.equal(s[3].createdAt, 9_000);           // unknown → fresh
  assert.equal(s[2].host, 'b.com');
});
```

- [ ] **Step 2: Run to verify the new tests fail**

Run: `node --test tests/tabstate.test.js`
Expected: FAIL — `s[1].burst` is `true` not `'restore'`; `tabstate.refTime is not a function`; etc.

- [ ] **Step 3: Implement in `extension/lib/tabstate.js`**

Replace `blank`, `recordCreated`, `recordActivated` and add the new functions:

```js
  function blank(now, opts) {
    return {
      createdAt: now,
      lastActivatedAt: null,
      activations: 0,
      burst: false,                // 'restore' | 'bulk' | false — waits, never immunity (spec §2.1)
      dirty: 'unknown',
      host: (opts && opts.host) ? hostOf(opts.host) : '',
      noOpener: !opts || opts.openerTabId == null,
      openerTabId: (opts && opts.openerTabId != null) ? opts.openerTabId : null,
    };
  }

  // A tab was created. 'restore' when it arrives in the post-startup grace window
  // (session restore); 'bulk' when it is part of a dense cluster of opener-less
  // creations (open-all-bookmarks). Threads (lib/threads.js) group 'bulk' tabs.
  function recordCreated(state, tabId, now, opts = {}) {
    const t = blank(now, opts);
    const { startupAt = null, startupGraceMs = 0, burstWindowMs = 0, burstMinCluster = Infinity } = opts;
    if (startupAt != null && (now - startupAt) <= startupGraceMs) t.burst = 'restore';
    state[tabId] = t;
    if (!t.burst && t.noOpener && burstWindowMs > 0) {
      const cluster = Object.values(state).filter((o) => o.noOpener && o.burst !== 'restore' && Math.abs(now - o.createdAt) <= burstWindowMs);
      if (cluster.length >= burstMinCluster) for (const o of cluster) o.burst = 'bulk';
    }
    return state;
  }

  function recordActivated(state, tabId, now, host) {
    const t = state[tabId] || (state[tabId] = blank(now, {}));
    t.lastActivatedAt = now;
    t.activations += 1;
    t.burst = false;   // looked at → judged like any tab from here on
    if (host) t.host = hostOf(host) || t.host;
    return state;
  }

  function refTime(t) {
    if (!t) return null;
    return t.lastActivatedAt != null ? t.lastActivatedAt : (t.createdAt != null ? t.createdAt : null);
  }

  // Clocks survive restarts (spec §2.2). Only an address recorded as OPEN before the
  // restart (firstSeen) carries its age; an old visit to the same URL is not an open tab.
  function restoreFrom(rec, url, { firstSeen = {}, lastActiveAt = {}, keyOf }) {
    if (!rec || !url || typeof keyOf !== 'function') return rec;
    const seen = firstSeen[keyOf(url)];
    if (seen == null) return rec;
    rec.createdAt = Math.min(rec.createdAt, seen);
    const last = lastActiveAt[url];
    if (last != null && last >= seen) rec.lastActivatedAt = last;
    return rec;
  }

  function noteFirstSeen(firstSeen, url, now, keyOf) {
    const k = url ? keyOf(url) : '';
    if (!k || firstSeen[k] != null) return false;
    firstSeen[k] = now;
    return true;
  }

  function pruneFirstSeen(firstSeen, openUrls, keyOf) {
    const open = new Set((openUrls || []).map((u) => (u ? keyOf(u) : '')).filter(Boolean));
    let removed = false;
    for (const k of Object.keys(firstSeen)) if (!open.has(k)) { delete firstSeen[k]; removed = true; }
    return removed;
  }

  // Open tabs the worker never saw created (asleep through a restore) get a record now,
  // restored from firstSeen when possible, else fresh (age 0) — never instantly stale.
  function adopt(state, openTabs, now, ctx) {
    let n = 0;
    for (const tab of openTabs || []) {
      if (tab.id == null || state[tab.id]) continue;
      const rec = blank(now, { host: tab.url });
      rec.burst = 'restore';
      state[tab.id] = restoreFrom(rec, tab.url, ctx);
      n += 1;
    }
    return n;
  }
```

Update the `api` object:

```js
  const api = {
    emptyState, hostOf,
    recordCreated, recordActivated, setHost, setDirty, deleteByTabId, deleteByDomain,
    isStale, gracePassed, isEngaged, isBurst, dirtyOf,
    refTime, restoreFrom, noteFirstSeen, pruneFirstSeen, adopt,
  };
```

Update the file header comment's burst sentence to: "whether it arrived in a session-restore (`'restore'`) or open-all-bookmarks (`'bulk'`) burst — a reason to wait, not immunity".

- [ ] **Step 4: Run to verify**

Run: `node --test tests/tabstate.test.js`
Expected: PASS (all).

- [ ] **Step 5: Commit**

```bash
git add extension/lib/tabstate.js tests/tabstate.test.js
git commit -m "feat(tabstate): burst kinds, opener id, and restart-surviving clocks

Bursts become 'restore' | 'bulk' and clear on first activation, the opener tab
id is kept for thread grouping, and restoreFrom / firstSeen / adopt let a tab
keep its age across a browser restart. Pure; wired in a later task.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 2: eligibility — engagement buys time

**Files:**
- Modify: `extension/lib/eligibility.js`, `extension/lib/tabstate.js` (`dirtyOf`)
- Modify: `extension/background.js` (`projectTab` adds `status`)
- Modify: `extension/lib/capture.js` (`canExtract` excludes `status === 'unloaded'`)
- Test: `tests/eligibility.test.js`, `tests/tabstate.test.js`, `tests/capture.test.js`

**Interfaces:**
- Consumes: Task 1 `burst` kinds.
- Produces:
  - `eligibility.neverTouch(tab, deps) -> 'excluded' | 'keep' | null` (null = no never-touch signal).
  - `eligibility.windowFor(tab, deps) -> number` (`W` or `2W`).
  - `eligibility.classify(tab, deps)` — same signature, new rules.
  - `tabstate.dirtyOf(t, tab)` — unloaded/discarded with `'unknown'` → `false`.

- [ ] **Step 1: Rewrite the tests that encoded immunity, and add new ones**

In `tests/eligibility.test.js`:

Replace the test `'P0 URL-drift: an engaged tab is kept even with zero per-URL signal'` with:

```js
test('P0 URL-drift: an engaged tab gets twice the window even with zero per-URL signal', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 0, {});
  tabstate.recordActivated(s, 1, 0, 'https://app.com/a');
  tabstate.recordActivated(s, 1, 1, 'https://app.com/b');
  tabstate.recordActivated(s, 1, 2, 'https://app.com/c');
  tabstate.setDirty(s, 1, false);
  const tab = { ...TAB, url: 'https://app.com/c' };
  assert.equal(eligibility.classify(tab, D({ rec: s[1], now: 1_500 })), 'keep');    // past W, inside 2W
  assert.equal(eligibility.classify(tab, D({ rec: s[1], now: 2_500 })), 'zombie');  // past 2W
});
```

Replace `'corroborating per-URL signal keeps a tab (revisited or above dwell floor)'` with:

```js
test('a revisit or dwell above the floor doubles the window instead of keeping forever', () => {
  const revisited = D({ signal: { dwell: {}, revisits: { 'https://news.com/a': 1 } } });
  const dwelled = D({ signal: { dwell: { 'https://news.com/a': 6_000 }, revisits: {} } });
  for (const d of [revisited, dwelled]) {
    assert.equal(eligibility.classify(TAB, { ...d, now: 1_500 }), 'keep');
    assert.equal(eligibility.classify(TAB, { ...d, now: 2_500 }), 'zombie');
  }
});
```

Replace `'AE3: burst, in-grace, and never-observed tabs are kept'` with:

```js
test('AE3: a burst flag is no longer immunity; a missing record still keeps', () => {
  assert.equal(eligibility.classify(TAB, D({ rec: zombieRec({ burst: 'restore' }) })), 'zombie');
  assert.equal(eligibility.classify(TAB, D({ rec: zombieRec({ burst: 'bulk' }) })), 'zombie');
  assert.equal(eligibility.classify(TAB, D({ rec: undefined })), 'keep');
  assert.equal(eligibility.classify(TAB, D({ now: 500 })), 'keep');   // not yet stale
});
```

Replace `'AE3: a created-but-never-activated tab is not graced → keep'` with:

```js
test('a never-activated tab is judged from when it opened', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 0, {});
  tabstate.setDirty(s, 1, false);
  assert.equal(eligibility.classify(TAB, D({ rec: s[1], now: 500 })), 'keep');
  assert.equal(eligibility.classify(TAB, D({ rec: s[1], now: 1_500 })), 'zombie');
});
```

Append:

```js
test('a never-loaded restored tab with no dirty report counts as clean', () => {
  const rec = zombieRec({ dirty: 'unknown' });
  assert.equal(eligibility.classify({ ...TAB, status: 'unloaded' }, D({ rec })), 'zombie');
  assert.equal(eligibility.classify({ ...TAB, discarded: true }, D({ rec })), 'zombie');
});

test('a discarded tab that last reported typing stays (Review Focus 2)', () => {
  assert.equal(eligibility.classify({ ...TAB, discarded: true }, D({ rec: zombieRec({ dirty: true }) })), 'keep');
});

test('neverTouch reports only the hard signals', () => {
  assert.equal(eligibility.neverTouch(TAB, D()), null);
  assert.equal(eligibility.neverTouch({ ...TAB, pinned: true }, D()), 'keep');
  assert.equal(eligibility.neverTouch({ ...TAB, incognito: true }, D()), 'excluded');
  assert.equal(eligibility.neverTouch(TAB, D({ isProtected: () => true })), 'keep');
  assert.equal(eligibility.neverTouch(TAB, D({ rec: zombieRec({ dirty: true }) })), 'keep');
});

test('windowFor doubles for any engagement signal', () => {
  assert.equal(eligibility.windowFor(TAB, D()), 1_000);
  assert.equal(eligibility.windowFor(TAB, D({ rec: zombieRec({ activations: 3 }) })), 2_000);
  assert.equal(eligibility.windowFor(TAB, D({ signal: { dwell: {}, revisits: { 'https://news.com/a': 2 } } })), 2_000);
});
```

In `tests/tabstate.test.js` append:

```js
test('dirtyOf: an unloaded or discarded tab with no report is clean; a report wins', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 0, {});
  assert.equal(tabstate.dirtyOf(s[1], { status: 'unloaded' }), false);
  assert.equal(tabstate.dirtyOf(s[1], { discarded: true }), false);
  tabstate.setDirty(s, 1, true);
  assert.equal(tabstate.dirtyOf(s[1], { discarded: true }), true);
  assert.equal(tabstate.dirtyOf(s[1], { frozen: true }), 'unknown');
});
```

In `tests/capture.test.js` append (uses the file's existing `makeDeps`, which returns `{ deps, ctx }` and counts `ctx.injectCalls`):

```js
test('an unloaded (never-loaded) tab is captured as the title+URL floor, never injected', async () => {
  const { deps, ctx } = makeDeps();
  const res = await capture.letGo({ id: 5, url: 'https://example.com/unloaded', title: 'A', incognito: false, status: 'unloaded' }, deps);
  assert.equal(ctx.injectCalls, 0);
  assert.equal(res.record.contentLess, true);
});
```

- [ ] **Step 2: Run to verify failures**

Run: `node --test tests/eligibility.test.js tests/tabstate.test.js tests/capture.test.js`
Expected: FAIL — burst tabs still `keep`, `neverTouch is not a function`, unloaded tab injected.

- [ ] **Step 3: Implement**

`extension/lib/tabstate.js` — replace `dirtyOf`:

```js
  // Trust a last-known dirty value only for a tab whose script could have reported it.
  // A `frozen` tab can't run handlers → unknown. A never-loaded / discarded tab with NO
  // report never ran a page script since restore, so it cannot hold unsaved input → clean.
  function dirtyOf(t, tab) {
    if (tab && tab.frozen) return 'unknown';
    const unloaded = !!(tab && (tab.discarded || tab.status === 'unloaded'));
    if (!t || t.dirty == null || t.dirty === 'unknown') return unloaded ? false : 'unknown';
    return t.dirty;
  }
```

Replace `extension/lib/eligibility.js` body (keep the header comment, update its "Order matters" sentence to describe the new order):

```js
(function (root) {
  'use strict';

  // The hard never-touch gate, shared with thread settling (lib/threads.js callers):
  // non-capturable → 'excluded'; live never-touch signals → 'keep'; otherwise null.
  function neverTouch(tab, deps) {
    const cls = deps.classify({ url: tab.url, incognito: tab.incognito }, deps.userBlocklist);
    if (cls.kind !== 'extractable') return 'excluded';
    if (tab.audible || tab.pinned) return 'keep';
    if (deps.tabstate.dirtyOf(deps.rec, tab) !== false) return 'keep';
    const isProtected = deps.isProtected || (() => false);
    if (isProtected(cls.host)) return 'keep';
    return null;
  }

  // Engagement buys time, not immunity (spec §2.1): any engagement signal doubles W.
  function windowFor(tab, deps) {
    const sig = deps.signal || {};
    const revisits = (sig.revisits && sig.revisits[tab.url]) || 0;
    const dwell = (sig.dwell && sig.dwell[tab.url]) || 0;
    const engaged = deps.tabstate.isEngaged(deps.rec, deps.activationFloor) || revisits > 0 || dwell >= deps.dwellFloorMs;
    return engaged ? 2 * deps.staleWindowMs : deps.staleWindowMs;
  }

  function classify(tab, deps) {
    const hard = neverTouch(tab, deps);
    if (hard) return hard;
    if (!deps.rec) return 'keep';   // never observed at all → fail safe
    if (!deps.tabstate.isStale(deps.rec, deps.now, windowFor(tab, deps))) return 'keep';
    return 'zombie';
  }

  const api = { classify, neverTouch, windowFor };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.kept = Object.assign(root.kept || {}, { eligibility: api });
})(typeof self !== 'undefined' ? self : globalThis);
```

`extension/background.js` `projectTab` — add `status: t.status,` after `pinned: t.pinned,`.

`extension/lib/capture.js` — change:

```js
      const canExtract = cls.kind === 'extractable' && !tab.discarded && !tab.frozen;
```
to:
```js
      const canExtract = cls.kind === 'extractable' && !tab.discarded && !tab.frozen && tab.status !== 'unloaded';
```

- [ ] **Step 4: Run to verify**

Run: `npm test > /tmp/kept-t2.log 2>&1; echo "exit $?"; tail -8 /tmp/kept-t2.log`
Expected: `exit 0`. If another test asserted the old immunity, rewrite it to the new contract in the same style as Step 1 (never delete or skip it) and note it in the commit body.

- [ ] **Step 5: Commit**

```bash
git add extension/lib/eligibility.js extension/lib/tabstate.js extension/lib/capture.js extension/background.js tests/
git commit -m "feat(auto-let-go): engagement buys time, not immunity

Reading, revisiting or returning to a tab now doubles its window instead of
keeping it forever; restored and bulk-opened tabs wait instead of being exempt;
never-activated tabs count from when they opened; a never-loaded tab with no
dirty report counts clean and is captured title+URL. Never-touch signals are
unchanged and shared via eligibility.neverTouch.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 3: background — clocks survive restarts

**Files:**
- Modify: `extension/background.js` (per-tab state section ~L794–860, `runAutoSweep` ~L1034)
- Test: `tests/autoletgo-wiring.test.js` (new)

**Interfaces:**
- Consumes: Task 1 `restoreFrom`, `noteFirstSeen`, `pruneFirstSeen`, `adopt`; `cluster.originPathKey`; `loadDurable()` (returns `{ dwell, revisits, lastActiveAt }`).
- Produces: `FIRST_SEEN_KEY = 'tabFirstSeen'` in `chrome.storage.local`; helpers `loadFirstSeen()`, `saveFirstSeen(fs)`; `reconcileClocks(tabs)`.

- [ ] **Step 1: Write the wiring test**

Create `tests/autoletgo-wiring.test.js`:

```js
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const bg = read('extension/background.js');
const fnBody = (name) => {
  const at = bg.indexOf(`async function ${name}(`);
  assert.ok(at >= 0, `${name} exists`);
  const next = bg.indexOf('\nasync function ', at + 10);
  const next2 = bg.indexOf('\nfunction ', at + 10);
  const end = Math.min(...[next, next2].filter((i) => i > 0));
  return bg.slice(at, end);
};

test('first-seen lives in local storage (survives restart), tabstate stays in session', () => {
  assert.match(bg, /const FIRST_SEEN_KEY = 'tabFirstSeen';/);
  assert.match(bg, /local\.get\(FIRST_SEEN_KEY\)/);
});

test('restore inheritance happens only for restore-burst tabs, never for a normal new tab (Review Focus 3)', () => {
  const body = fnBody('stampCreated');
  assert.match(body, /burst === 'restore'/);
  assert.match(body, /tabstate\.restoreFrom\(/);
});

test('the sweep adopts unrecorded tabs and prunes first-seen to open tabs before classifying', () => {
  const body = fnBody('runAutoSweep');
  const rec = body.indexOf('reconcileClocks(');
  const cls = body.indexOf('eligibility.classify(');
  assert.ok(rec >= 0 && cls > rec, 'reconcileClocks runs before classify');
  const r = fnBody('reconcileClocks');
  assert.match(r, /tabstate\.adopt\(/);
  assert.match(r, /tabstate\.pruneFirstSeen\(/);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test tests/autoletgo-wiring.test.js`
Expected: FAIL — `FIRST_SEEN_KEY` not found.

- [ ] **Step 3: Implement in `extension/background.js`**

Update the per-tab state section comment (it says restored tabs "start with NO record and fail safe") to: "…clears on browser restart; restored tabs get their age back from `tabFirstSeen` (local) and their last view from the durable signal (spec §2.2)."

After `const saveTabstate = …` add:

```js
// Clocks survive restarts (spec §2.2): address → first time it was seen OPEN. Local
// (survives restart), pruned every sweep to the addresses still open — never grows.
const FIRST_SEEN_KEY = 'tabFirstSeen';
const loadFirstSeen = async () => (await local.get(FIRST_SEEN_KEY)) || {};
const saveFirstSeen = (fs) => local.set(FIRST_SEEN_KEY, fs);
let _firstSeenChain = Promise.resolve();
function mutateFirstSeen(mutator) {
  _firstSeenChain = _firstSeenChain.then(async () => {
    const fs = await loadFirstSeen();
    if (await mutator(fs)) await saveFirstSeen(fs);
  }).catch(logErr);
  return _firstSeenChain;
}
const noteSeen = (url) => mutateFirstSeen((fs) => tabstate.noteFirstSeen(fs, url, Date.now(), cluster.originPathKey));
```

Replace `stampCreated`:

```js
async function stampCreated(tab) {
  if (!tab || tab.id == null) return;
  const startupAt = await session.get(STARTUP_KEY);
  const restoreCtx = { firstSeen: await loadFirstSeen(), lastActiveAt: (await loadDurable()).lastActiveAt || {}, keyOf: cluster.originPathKey };
  await mutateTabstate((s) => {
    tabstate.recordCreated(s, tab.id, Date.now(), {
      openerTabId: tab.openerTabId, host: tab.url, startupAt,
      startupGraceMs: STARTUP_GRACE_MS, burstWindowMs: BURST_WINDOW_MS, burstMinCluster: BURST_MIN_CLUSTER,
    });
    // Only a restored tab inherits its pre-restart clock — a brand-new tab never does,
    // even if an older tab with the same address is open (Review Focus 3).
    if (s[tab.id].burst === 'restore' && tab.url) tabstate.restoreFrom(s[tab.id], tab.url, restoreCtx);
  });
  if (tab.url) await noteSeen(tab.url);
}
```

Replace `stampHost` so a tab whose URL settles later is noted too:

```js
const stampHost = (tabId, url) => mutateTabstate((s) => tabstate.setHost(s, tabId, url)).then(() => noteSeen(url));
```

Add before `runAutoSweep`:

```js
// Before judging: give any open tab the worker never saw created a record (restored
// from firstSeen when it can be), note every open address, and prune firstSeen to them.
async function reconcileClocks(tabs) {
  const durable = await loadDurable();
  const ctx = { firstSeen: await loadFirstSeen(), lastActiveAt: durable.lastActiveAt || {}, keyOf: cluster.originPathKey };
  const now = Date.now();
  await mutateTabstate((s) => { tabstate.adopt(s, tabs, now, ctx); });
  await mutateFirstSeen((fs) => {
    let changed = tabstate.pruneFirstSeen(fs, tabs.map((t) => t.url), cluster.originPathKey);
    for (const t of tabs) changed = tabstate.noteFirstSeen(fs, t.url, now, cluster.originPathKey) || changed;
    return changed;
  });
}
```

In `runAutoSweep`, change:

```js
  const tabs = await chrome.tabs.query({});
  const tstate = await loadTabstate();
```
to:
```js
  const tabs = await chrome.tabs.query({});
  await reconcileClocks(tabs);
  const tstate = await loadTabstate();
```

Pruning runs on every sweep only, not in `onStartup` (deviation from spec §2.2, recorded as a ruling): at startup the session restore is still creating tabs, so a prune there would delete entries for tabs about to be restored. The sweep runs within 5 minutes and prunes against the full restored set.

Note: the existing `local` helper and `loadDurable` are defined earlier in `background.js`; `cluster` is already destructured from `self.kept`. If `loadDurable` is declared after `stampCreated`, that is fine (function hoisting / call-time lookup).

- [ ] **Step 4: Run to verify**

Run: `npm test > /tmp/kept-t3.log 2>&1; echo "exit $?"; tail -8 /tmp/kept-t3.log`
Expected: `exit 0`.

- [ ] **Step 5: Commit**

```bash
git add extension/background.js tests/autoletgo-wiring.test.js
git commit -m "feat(auto-let-go): tab clocks survive browser restarts

A restored tab takes its age from tabFirstSeen (local, pruned every sweep to
the addresses still open) and its last view from the durable signal; tabs the
worker missed during a restore are adopted before each sweep. A brand-new tab
never inherits an older tab's clock.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 4: sweep — stalest first, at most 5

**Files:**
- Modify: `extension/background.js` (`runAutoSweep`)
- Test: `tests/autoletgo-wiring.test.js`, `tests/tabstate.test.js`

**Interfaces:**
- Consumes: `tabstate.refTime`.
- Produces: `SWEEP_CLOSE_CAP = 5`; `tabstate.stalestFirst(tabs, state) -> tabs` (new pure sort).

- [ ] **Step 1: Write the failing tests**

Append to `tests/tabstate.test.js`:

```js
test('stalestFirst orders by oldest reference time; unknown last', () => {
  const s = tabstate.emptyState();
  tabstate.recordCreated(s, 1, 300, {});
  tabstate.recordCreated(s, 2, 100, {});
  tabstate.recordCreated(s, 3, 200, {}); tabstate.recordActivated(s, 3, 900);
  const out = tabstate.stalestFirst([{ id: 1 }, { id: 9 }, { id: 2 }, { id: 3 }], s).map((t) => t.id);
  assert.deepEqual(out, [2, 1, 3, 9]);
});
```

Append to `tests/autoletgo-wiring.test.js`:

```js
test('the sweep closes stalest first and stops at SWEEP_CLOSE_CAP', () => {
  assert.match(bg, /const SWEEP_CLOSE_CAP = 5;/);
  const body = fnBody('runAutoSweep');
  assert.match(body, /tabstate\.stalestFirst\(/);
  assert.match(body, /closed >= SWEEP_CLOSE_CAP/);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test tests/tabstate.test.js tests/autoletgo-wiring.test.js`
Expected: FAIL — `stalestFirst is not a function`; cap not found.

- [ ] **Step 3: Implement**

`extension/lib/tabstate.js` add (and export `stalestFirst`):

```js
  function stalestFirst(tabs, state) {
    const ref = (t) => { const r = refTime(state[t.id]); return r == null ? Infinity : r; };
    return (tabs || []).slice().sort((a, b) => ref(a) - ref(b));
  }
```

`extension/background.js`: next to `SWEEP_PERIOD_MIN` add:

```js
const SWEEP_CLOSE_CAP = 5;   // a backlog drains over ~an hour, never 40 tabs at once (spec §2.3)
```

In `runAutoSweep` change the candidate line and loop:

```js
  const candidates = tabstate.stalestFirst(tabs.filter((t) => t.id != null &&
    eligibility.classify(projectTab(t), { rec: tstate[t.id], ...base }) === 'zombie'), tstate);
```

and in the close loop add the cap check as the loop's first statement:

```js
  for (const t of candidates) {
    if (closed >= SWEEP_CLOSE_CAP) break;
    try {
```

- [ ] **Step 4: Run to verify**

Run: `npm test > /tmp/kept-t4.log 2>&1; echo "exit $?"; tail -8 /tmp/kept-t4.log`
Expected: `exit 0`.

- [ ] **Step 5: Commit and open PR 1**

```bash
git add extension/lib/tabstate.js extension/background.js tests/
git commit -m "feat(auto-let-go): stalest first, at most 5 closes per sweep

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

PR 1 = branch `feat/tab-sprawl` at this commit. Tasks 5–8 continue on `feat/tab-sprawl-threads`, branched from here (stacked; retarget to `main` once PR 1 merges). Both PRs open after the final whole-branch review; they ship together as v2.1.0.

---

## PR 2 — Threads settle (spec §3)

### Task 5: lib/threads.js — group, isCold, thread windows

**Files:**
- Create: `extension/lib/threads.js`
- Modify: `extension/lib/eagerness.js`, `extension/background.js` (`importScripts` + destructure)
- Test: `tests/threads.test.js` (new), `tests/eagerness.test.js`

**Interfaces:**
- Consumes: Task 1 records (`openerTabId`, `burst`, `createdAt`), `tabstate.refTime`.
- Produces:
  - `threads.group(openTabs, state, { burstWindowMs }) -> [{ id: string, memberIds: number[], leadId: number }]` — `id` = `'t' + leadId + '-' + state[leadId].createdAt`.
  - `threads.isCold(thread, state, now, windowMs) -> boolean`.
  - `threads.MIN_SIZE = 3`.
  - `eagerness.toThreadWindowMs(key) -> number`.

- [ ] **Step 1: Write the failing tests**

Create `tests/threads.test.js`:

```js
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const threads = require('../extension/lib/threads.js');
const tabstate = require('../extension/lib/tabstate.js');

function world(defs) {
  const s = tabstate.emptyState();
  const tabs = [];
  for (const d of defs) {
    tabstate.recordCreated(s, d.id, d.at || 0, { openerTabId: d.opener });
    if (d.burst) s[d.id].burst = d.burst;
    if (d.seen != null) tabstate.recordActivated(s, d.id, d.seen);
    tabs.push({ id: d.id, windowId: d.win || 1, openerTabId: d.opener });
  }
  return { s, tabs };
}
const ids = (gs) => gs.map((g) => g.memberIds.slice().sort((a, b) => a - b));

test('an opener tree is one thread, grandchildren included; lead is the root', () => {
  const { s, tabs } = world([{ id: 1 }, { id: 2, opener: 1 }, { id: 3, opener: 1 }, { id: 4, opener: 3 }, { id: 9 }]);
  const gs = threads.group(tabs, s, { burstWindowMs: 1500 });
  assert.deepEqual(ids(gs), [[1, 2, 3, 4]]);
  assert.equal(gs[0].leadId, 1);
});

test('siblings stay one thread after their opener closed', () => {
  const { s, tabs } = world([{ id: 2, opener: 1 }, { id: 3, opener: 1 }, { id: 4, opener: 1 }]);
  const gs = threads.group(tabs, s, { burstWindowMs: 1500 });
  assert.deepEqual(ids(gs), [[2, 3, 4]]);
  assert.equal(gs[0].leadId, 2);   // earliest created among the roots
});

test('threads never span windows', () => {
  const { s, tabs } = world([{ id: 1 }, { id: 2, opener: 1 }, { id: 3, opener: 1, win: 2 }, { id: 4, opener: 2 }]);
  assert.deepEqual(ids(threads.group(tabs, s, { burstWindowMs: 1500 })), [[1, 2, 4]]);
});

test('fewer than three tabs is not a thread', () => {
  const { s, tabs } = world([{ id: 1 }, { id: 2, opener: 1 }]);
  assert.deepEqual(threads.group(tabs, s, { burstWindowMs: 1500 }), []);
});

test('a bulk burst opened together is a thread; a restored session is not', () => {
  const bulk = world([{ id: 1, at: 100, burst: 'bulk' }, { id: 2, at: 200, burst: 'bulk' }, { id: 3, at: 300, burst: 'bulk' }]);
  assert.deepEqual(ids(threads.group(bulk.tabs, bulk.s, { burstWindowMs: 1500 })), [[1, 2, 3]]);
  const rest = world([{ id: 1, at: 100, burst: 'restore' }, { id: 2, at: 200, burst: 'restore' }, { id: 3, at: 300, burst: 'restore' }]);
  assert.deepEqual(threads.group(rest.tabs, rest.s, { burstWindowMs: 1500 }), []);
});

test('a tab with no record is left out of threads', () => {
  const { s, tabs } = world([{ id: 1 }, { id: 2, opener: 1 }, { id: 3, opener: 1 }]);
  delete s[3];
  assert.deepEqual(threads.group(tabs, s, { burstWindowMs: 1500 }), []);
});

test('isCold: cold only when no member was touched within the window', () => {
  const { s, tabs } = world([{ id: 1, at: 0, seen: 0 }, { id: 2, opener: 1, at: 0 }, { id: 3, opener: 1, at: 0, seen: 50 }]);
  const [g] = threads.group(tabs, s, { burstWindowMs: 1500 });
  assert.equal(threads.isCold(g, s, 1_000, 2_000), false);
  assert.equal(threads.isCold(g, s, 2_100, 2_000), true);
  tabstate.recordActivated(s, 2, 2_050);           // one fresh member keeps the thread
  assert.equal(threads.isCold(g, s, 2_100, 2_000), false);
});

test('isCold fails safe when a member lost its record', () => {
  const { s, tabs } = world([{ id: 1 }, { id: 2, opener: 1 }, { id: 3, opener: 1 }]);
  const [g] = threads.group(tabs, s, { burstWindowMs: 1500 });
  delete s[2];
  assert.equal(threads.isCold(g, s, 1e12, 1), false);
});
```

Append to `tests/eagerness.test.js`:

```js
test('thread windows are shorter than single-tab windows', () => {
  const H = 3600000;
  assert.equal(eagerness.toThreadWindowMs('timid'), 72 * H);
  assert.equal(eagerness.toThreadWindowMs('balanced'), 24 * H);
  assert.equal(eagerness.toThreadWindowMs('bold'), 12 * H);
  assert.equal(eagerness.toThreadWindowMs('nonsense'), 24 * H);
});
```

(If `tests/eagerness.test.js` names its import differently, use that name.)

- [ ] **Step 2: Run to verify failure**

Run: `node --test tests/threads.test.js tests/eagerness.test.js`
Expected: FAIL — `Cannot find module '../extension/lib/threads.js'`; `toThreadWindowMs is not a function`.

- [ ] **Step 3: Implement**

Create `extension/lib/threads.js`:

```js
/*
 * Kept — research threads (tab sprawl / spec §3).
 * Pure: groups open tabs into threads — tabs in one window connected by Chrome's
 * opener links (transitively, and through a closed opener's surviving children) or
 * opened together in a 'bulk' burst — and decides when a whole thread has gone cold.
 * A cold thread settles as one set (background.js). Restored sessions are never a
 * thread by their burst flag; a tab with no record never joins one (fail safe).
 *   group(openTabs, state, { burstWindowMs }) -> [{ id, memberIds, leadId }]
 *   isCold(thread, state, now, windowMs) -> boolean
 */
(function (root) {
  'use strict';

  const MIN_SIZE = 3;

  function group(openTabs, state, { burstWindowMs = 1500 } = {}) {
    const tabs = (openTabs || []).filter((t) => t && t.id != null && state[t.id]);
    const byId = new Map(tabs.map((t) => [t.id, t]));
    const parent = new Map(tabs.map((t) => [t.id, t.id]));
    const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
    const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(rb, ra); };
    const opener = (t) => (t.openerTabId != null ? t.openerTabId : state[t.id].openerTabId);

    // Opener edges within a window; children of the same (possibly closed) opener join.
    const byOpener = new Map();
    for (const t of tabs) {
      const o = opener(t);
      if (o == null) continue;
      const p = byId.get(o);
      if (p && p.windowId === t.windowId) union(p.id, t.id);
      const key = t.windowId + ':' + o;
      if (byOpener.has(key)) union(byOpener.get(key), t.id); else byOpener.set(key, t.id);
    }
    // Bulk bursts: consecutive 'bulk' tabs in a window created within burstWindowMs.
    const bulk = tabs.filter((t) => state[t.id].burst === 'bulk')
      .sort((a, b) => (a.windowId - b.windowId) || (state[a.id].createdAt - state[b.id].createdAt));
    for (let i = 1; i < bulk.length; i++) {
      const a = bulk[i - 1], b = bulk[i];
      if (a.windowId === b.windowId && state[b.id].createdAt - state[a.id].createdAt <= burstWindowMs) union(a.id, b.id);
    }

    const sets = new Map();
    for (const t of tabs) { const r = find(t.id); if (!sets.has(r)) sets.set(r, []); sets.get(r).push(t.id); }
    const out = [];
    for (const memberIds of sets.values()) {
      if (memberIds.length < MIN_SIZE) continue;
      const created = (id) => state[id].createdAt;
      const inSet = new Set(memberIds);
      const roots = memberIds.filter((id) => { const o = opener(byId.get(id)); return o == null || !inSet.has(o); });
      const pool = roots.length ? roots : memberIds;
      const leadId = pool.slice().sort((a, b) => created(a) - created(b))[0];
      out.push({ id: 't' + leadId + '-' + created(leadId), memberIds, leadId });
    }
    return out;
  }

  function isCold(thread, state, now, windowMs) {
    for (const id of thread.memberIds) {
      const t = state[id];
      if (!t) return false;
      const ref = t.lastActivatedAt != null ? t.lastActivatedAt : t.createdAt;
      if (ref == null || (now - ref) <= windowMs) return false;
    }
    return true;
  }

  const api = { group, isCold, MIN_SIZE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.kept = Object.assign(root.kept || {}, { threads: api });
})(typeof self !== 'undefined' ? self : globalThis);
```

`extension/lib/eagerness.js` — add `threadHours` to each level and the function:

```js
  const LEVELS = [
    { key: 'timid', label: 'Timid', days: 7, threadHours: 72 },
    { key: 'balanced', label: 'Balanced', days: 3, threadHours: 24 },
    { key: 'bold', label: 'Bold', days: 1, threadHours: 12 },
  ];
  …
  function toThreadWindowMs(key) {
    const level = LEVELS.find((l) => l.key === key) || LEVELS.find((l) => l.key === DEFAULT);
    return level.threadHours * 3600000;
  }

  const api = { LEVELS, DEFAULT, toWindowMs, toThreadWindowMs };
```

`extension/background.js` — add `'lib/threads.js',` to `importScripts(...)` right after `'lib/tabstate.js',` and add `threads` to the `const { … } = self.kept;` destructure.

- [ ] **Step 4: Run to verify**

Run: `npm test > /tmp/kept-t5.log 2>&1; echo "exit $?"; tail -8 /tmp/kept-t5.log`
Expected: `exit 0`.

- [ ] **Step 5: Commit**

```bash
git add extension/lib/threads.js extension/lib/eagerness.js extension/background.js tests/threads.test.js tests/eagerness.test.js
git commit -m "feat(threads): group open tabs into research threads and detect cold ones

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 6: sweep — settle cold threads first, one undo

**Files:**
- Modify: `extension/background.js` (`autoCloseOne`, `runAutoSweep`, notifications)
- Test: `tests/autoletgo-wiring.test.js`

**Interfaces:**
- Consumes: `threads.group`, `threads.isCold`, `eagerness.toThreadWindowMs`, `eligibility.neverTouch`, `eligibility.classify`, `capture.letGo`, `capture.undo`.
- Produces:
  - `autoCloseOne(id, deps, opts)` with `opts = { siblings, staleWindowMs, verdict: (projectedTab, rec) => boolean, extra }`.
  - `settleThread(thread, ctx) -> number` (members closed).
  - Records of a settled thread carry `{ autoClosed: true, threadId, threadLead: boolean, siblings }`.
  - Notification id `'kept-undo-thread:' + threadId`; session key `THREAD_UNDO_KEY = 'threadUndo'` → `{ [threadId]: { recordIds, expiry } }`.

- [ ] **Step 1: Write the failing wiring tests**

Append to `tests/autoletgo-wiring.test.js`:

```js
test('the sweep settles cold threads before single tabs; a thread counts as one close', () => {
  const body = fnBody('runAutoSweep');
  const t = body.indexOf('threads.group(');
  const single = body.indexOf('eligibility.classify(');
  assert.ok(t >= 0 && single > t, 'threads are evaluated first');
  assert.match(body, /threads\.isCold\(/);
  assert.match(body, /eagerness\.toThreadWindowMs\(/);
  assert.match(body, /settleThread\(/);
});

test('thread members pass only the never-touch gate; members of a settled thread are skipped as singles', () => {
  const body = fnBody('settleThread');
  assert.match(body, /eligibility\.neverTouch\(/);
  assert.match(body, /threadLead:/);
  assert.match(fnBody('runAutoSweep'), /settledIds/);
});

test('a settled thread gets one notification whose Undo restores every member that closed (Review Focus 4)', () => {
  assert.match(bg, /'kept-undo-thread:'/);
  assert.match(bg, /const THREAD_UNDO_KEY = 'threadUndo';/);
  const undo = fnBody('handleThreadUndo');
  assert.match(undo, /capture\.undo\(/);
  assert.match(undo, /recordIds/);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test tests/autoletgo-wiring.test.js`
Expected: FAIL — `settleThread exists` assertion fails.

- [ ] **Step 3: Implement in `extension/background.js`**

Generalize `autoCloseOne` (replace the function; behavior for single tabs unchanged):

```js
// `opts.verdict(projected, rec)` re-checks closeability immediately before the close
// (R6). Singles pass the full classify; thread members pass only the never-touch gate.
async function autoCloseOne(id, deps, opts) {
  const { siblings, staleWindowMs, verdict, extra } = opts;
  if (autoInFlight.has(id)) return false;
  let live;
  try { live = await chrome.tabs.get(id); } catch { return false; } // tab already gone
  const tstate = await loadTabstate();
  let rec = tstate[id];
  // Tab-id reuse guard (see history): a host mismatch means the record is not this tab's.
  if (rec && rec.host && live.url && tabstate.hostOf(live.url) !== rec.host) rec = undefined;
  const signalMap = await loadDurable();
  const blocklist = await getUserBlocklist();
  const protState = await loadProtection();
  const ok = verdict
    ? verdict(projectTab(live), { rec, ...eligDeps(signalMap, blocklist, protState, staleWindowMs) })
    : eligibility.classify(projectTab(live), { rec, ...eligDeps(signalMap, blocklist, protState, staleWindowMs) }) === 'zombie';
  if (!ok) return false;
  if (!(await claimClose(id, live.url))) return false;
  autoInFlight.add(id);
  try {
    const base = (siblings && siblings.length) ? { autoClosed: true, siblings } : { autoClosed: true };
    const res = await capture.letGo(projectTab(live), deps, Object.assign(base, extra || {}));
    if (!res || !res.record) { await releaseClose(id); return false; }
    await embedOnCapture(res.record);
    const gone = await chrome.tabs.get(id).then(() => false).catch(() => true);
    if (gone) { await releaseClose(id); opts.onRecord && opts.onRecord(res.record); return true; }
    return false;
  } catch (e) {
    await releaseClose(id);
    throw e;
  } finally {
    autoInFlight.delete(id);
  }
}
```

Keep the original header comment of `autoCloseOne` above the new one. Update the existing single-tab call in `runAutoSweep` to `autoCloseOne(t.id, deps, { siblings: sibsById.get(t.id), staleWindowMs })`.

Add thread settling + undo (place after `autoCloseOne`):

```js
const THREAD_UNDO_KEY = 'threadUndo';

// Settle one cold thread: every member that passes the never-touch gate is captured
// and closed; each record lists the others as its set and shares the thread id.
async function settleThread(thread, ctx) {
  const { tabs, deps, staleWindowMs } = ctx;
  const members = thread.memberIds.map((id) => tabs.find((t) => t.id === id)).filter(Boolean);
  const sib = (t) => ({ url: cluster.originPathKey(t.url) || t.url, title: t.title || '', host: tabstate.hostOf(t.url) });
  const recordIds = [];
  let leadTitle = '';
  for (const m of members) {
    const siblings = members.filter((o) => o.id !== m.id && o.url).map(sib);
    const extra = { threadId: thread.id, threadLead: m.id === thread.leadId };
    const closedOne = await autoCloseOne(m.id, deps, {
      siblings, staleWindowMs, extra,
      verdict: (tab, d) => eligibility.neverTouch(tab, d) === null && !!d.rec,
      onRecord: (r) => { recordIds.push(r.id); if (m.id === thread.leadId) leadTitle = r.title || ''; },
    }).catch((e) => { logErr(e); return false; });
    if (!closedOne) continue;
  }
  if (recordIds.length) {
    const all = (await session.get(THREAD_UNDO_KEY)) || {};
    all[thread.id] = { recordIds, expiry: Date.now() + capture.UNDO_MS };
    await session.set(THREAD_UNDO_KEY, all);
    showThreadUndoNotification(thread.id, recordIds.length, leadTitle);
  }
  return recordIds.length;
}

function showThreadUndoNotification(threadId, n, leadTitle) {
  chrome.notifications.create('kept-undo-thread:' + threadId, {
    type: 'basic',
    iconUrl: 'icons/icon48.png',
    title: `Let go of a thread · ${n} tabs`,
    message: leadTitle || 'A research thread settled',
    buttons: [{ title: 'Undo' }],
    requireInteraction: false,
    silent: true,
  }, () => void chrome.runtime.lastError);
}

async function handleThreadUndo(threadId) {
  await initIndex();
  const all = (await session.get(THREAD_UNDO_KEY)) || {};
  const entry = all[threadId];
  if (!entry || entry.expiry <= Date.now()) return;
  const deps = await buildDeps();
  for (const id of entry.recordIds) { try { await capture.undo(id, deps); } catch (e) { logErr(e); } }
  delete all[threadId];
  await session.set(THREAD_UNDO_KEY, all);
  await persistSnapshot();
}
```

In the `chrome.notifications.onButtonClicked` listener add a branch:

```js
  if (notifId.startsWith('kept-undo-thread:') && btnIndex === 0) {
    handleThreadUndo(notifId.slice('kept-undo-thread:'.length)).catch(logErr);
    chrome.notifications.clear(notifId);
  }
```

(Place it **before** the existing `kept-undo:` check — `'kept-undo-thread:'` does not start with `'kept-undo:'`, but keep the order explicit.)

In `runAutoSweep`, after `const base = …` and **before** the `candidates` line, insert:

```js
  // Threads first (spec §3.3): a cold thread settles as one set, one close.
  const deps = await buildDeps();
  const threadWindowMs = eagerness.toThreadWindowMs(await getEagerness());
  const settledIds = new Set();
  let closed = 0;
  for (const th of threads.group(tabs, tstate, { burstWindowMs: BURST_WINDOW_MS })) {
    if (closed >= SWEEP_CLOSE_CAP) break;
    if (!threads.isCold(th, tstate, Date.now(), threadWindowMs)) continue;
    const n = await settleThread(th, { tabs, deps, staleWindowMs });
    th.memberIds.forEach((id) => settledIds.add(id));
    if (n) { closed += 1; puff(); notifyBoard('let-go'); }
  }
```

Then make the single-tab candidates skip settled members, and remove the now-duplicate `const deps = await buildDeps();` and `let closed = 0;` lines further down:

```js
  const candidates = tabstate.stalestFirst(tabs.filter((t) => t.id != null && !settledIds.has(t.id) &&
    eligibility.classify(projectTab(t), { rec: tstate[t.id], ...base }) === 'zombie'), tstate);
  if (!candidates.length && !closed) return;
```

Keep the `if (closed) { await persistSnapshot(); … }` tail as it is.

- [ ] **Step 4: Run to verify**

Run: `npm test > /tmp/kept-t6.log 2>&1; echo "exit $?"; tail -8 /tmp/kept-t6.log`
Expected: `exit 0`. Then `node -e "require('./extension/background.js')"` is NOT expected to work (chrome.* globals); instead confirm syntax with `node --check extension/background.js` → no output, exit 0.

- [ ] **Step 5: Commit**

```bash
git add extension/background.js tests/autoletgo-wiring.test.js
git commit -m "feat(auto-let-go): cold research threads settle together, one undo

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 7: one row per thread in the popup and the board

**Files:**
- Modify: `extension/lib/threads.js` (add `collapse`)
- Modify: `extension/lib/store.js` (`listMetaRecent` carries `threadId`, `threadLead`)
- Modify: `extension/background.js` (`listRecent`, browse path of `getRecallResults`, new `restore-thread` message)
- Modify: `extension/popup/popup.js` (`render`), `extension/newtab/newtab.js` (`row`)
- Test: `tests/threads.test.js`, `tests/autoletgo-wiring.test.js`

**Interfaces:**
- Produces:
  - `threads.collapse(items) -> items` — items newest-first; keeps one item per `threadId` (the `threadLead` item, else the first seen), sets `threadSize` (count), drops the rest; non-thread items untouched.
  - Message `{ type: 'restore-thread', recordId }` → `restoreThread(recordId)` opens the lead page and every sibling.
  - List items may carry `threadSize: number`.

- [ ] **Step 1: Write the failing tests**

Append to `tests/threads.test.js`:

```js
test('collapse keeps one row per thread (the lead), counts it, leaves singles alone', () => {
  const items = [
    { id: 'a', threadId: 'T', timestamp: 9 },
    { id: 'x', timestamp: 8 },
    { id: 'b', threadId: 'T', threadLead: true, timestamp: 7 },
    { id: 'c', threadId: 'T', timestamp: 6 },
  ];
  const out = threads.collapse(items);
  assert.deepEqual(out.map((i) => i.id), ['b', 'x']);
  assert.equal(out[0].threadSize, 3);
  assert.equal(out[1].threadSize, undefined);
});

test('collapse: a thread whose lead was forgotten shows its newest member (members never reappear)', () => {
  const out = threads.collapse([{ id: 'a', threadId: 'T', timestamp: 9 }, { id: 'c', threadId: 'T', timestamp: 6 }]);
  assert.deepEqual(out.map((i) => [i.id, i.threadSize]), [['a', 2]]);
});

test('collapse keeps the thread row at its newest member\'s position', () => {
  const out = threads.collapse([
    { id: 'n', threadId: 'T', timestamp: 9 },
    { id: 's', timestamp: 8 },
    { id: 'L', threadId: 'T', threadLead: true, timestamp: 1 },
  ]);
  assert.deepEqual(out.map((i) => i.id), ['L', 's']);
});
```

Append to `tests/autoletgo-wiring.test.js`:

```js
test('popup list and board browse collapse threads; restore-thread is routed', () => {
  assert.match(fnBody('listRecent'), /threads\.collapse\(/);
  assert.match(fnBody('getRecallResults'), /threads\.collapse\(/);
  assert.match(bg, /msg\.type === 'restore-thread'/);
  assert.match(read('extension/lib/store.js'), /threadId: v\.threadId/);
  assert.match(read('extension/popup/popup.js'), /threadSize/);
  assert.match(read('extension/newtab/newtab.js'), /threadSize/);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test tests/threads.test.js tests/autoletgo-wiring.test.js`
Expected: FAIL — `threads.collapse is not a function`.

- [ ] **Step 3: Implement**

`extension/lib/threads.js` — add and export `collapse`:

```js
  // One row per thread in a newest-first list. The row sits where the thread's newest
  // member was; it shows the lead (else the newest member) and carries threadSize.
  function collapse(items) {
    const byThread = new Map();
    for (const it of items || []) {
      if (!it || !it.threadId) continue;
      const g = byThread.get(it.threadId) || { count: 0, lead: null, first: null };
      g.count += 1;
      if (!g.first) g.first = it;
      if (it.threadLead && !g.lead) g.lead = it;
      byThread.set(it.threadId, g);
    }
    const out = [];
    for (const it of items || []) {
      if (!it || !it.threadId) { out.push(it); continue; }
      const g = byThread.get(it.threadId);
      if (g.first !== it) continue;
      out.push(Object.assign({}, g.lead || g.first, { threadSize: g.count }));
    }
    return out;
  }

  const api = { group, isCold, collapse, MIN_SIZE };
```

`extension/lib/store.js` `listMetaRecent` — change the pushed meta to:

```js
        acc.push({ id: v.id, url: v.url, timestamp: v.timestamp, snoozeState: v.snoozeState || null,
          threadId: v.threadId || null, threadLead: !!v.threadLead });
```

`extension/background.js`:

`listRecent` — map records to items carrying `threadId`/`threadLead`, then collapse:

```js
async function listRecent(limit) {
  await sweepPendingForget(Date.now());
  const recs = await store.listRecent(limit);
  const items = recs.filter((r) => !r.snoozeState).map((r) => ({
    id: r.id, title: r.title, url: r.url, host: r.host,
    timestamp: r.timestamp, contentLess: r.contentLess, autoClosed: !!r.autoClosed,
    siblings: Array.isArray(r.siblings) ? r.siblings : [],
    threadId: r.threadId || null, threadLead: !!r.threadLead,
  }));
  return { items: threads.collapse(items) };
}
```

Browse path in `getRecallResults` — collapse the archive and carry sizes onto the hydrated rows:

```js
    const archive = threads.collapse(recallmerge.dedupeRecords(
      (await store.listMetaRecent())
        .filter((m) => m.url && !m.snoozeState && !openKeys.has(cluster.originPathKey(m.url)))
    ));
    const threadSizes = new Map(archive.filter((m) => m.threadSize).map((m) => [m.id, m.threadSize]));
```

and after `results = records.map((r) => projectStored(r, durable));` add:

```js
    for (const r of results) if (threadSizes.has(r.id)) r.threadSize = threadSizes.get(r.id);
```

Add `restoreThread` next to `restoreSet`:

```js
// A settled thread's row: bring back the lead page and every page it settled with.
async function restoreThread(recordId) {
  const rec = await store.get(recordId);
  if (!rec) return { ok: false };
  await reopenRecord(recordId);
  return restoreSet(recordId, (rec.siblings || []).map((s) => s.url));
}
```

and route it next to `restore-set`:

```js
  if (msg.type === 'restore-thread' && msg.recordId) return respond(restoreThread(msg.recordId));
```

`extension/popup/popup.js` `render` — inside `items.forEach`, replace the `itemRow` + click wiring lines with:

```js
      const tags = it.threadSize
        ? [`${it.threadSize} pages`, ago, it.autoClosed ? 'let go for you' : '']
        : [ago, it.autoClosed ? 'let go for you' : ''];
      const li = itemRow(it, tags);
      if (it.threadSize) {
        threadRows.add(it.id);
        li.addEventListener('click', () => restoreThread(it.id));
      } else if (it.siblings && it.siblings.length) { titleOpens(li, it.id); li.appendChild(setControls(it)); }
      else openOnClick(li, it.id);
```

The popup's keyboard paths (cursor Enter at ~L285 and hint keys at ~L292) call `recallOpen(quick[…])`; a thread row must restore the thread there too. Next to `const recallOpen = …` (~L118) add:

```js
  const threadRows = new Set();   // ids of rows that stand for a settled thread
  const restoreThread = (id) => chrome.runtime.sendMessage({ type: 'restore-thread', recordId: id }, () => window.close());
  const activate = (id) => (threadRows.has(id) ? restoreThread(id) : recallOpen(id));
```

In `render`, clear it at the top (`threadRows.clear();` after `quick = []; cursor = -1;`), add `threadRows.add(it.id);` inside the `if (it.threadSize)` branch, use `li.addEventListener('click', () => restoreThread(it.id))` there, and change both keyboard calls `recallOpen(quick[cursor])` / `recallOpen(quick[idx])` to `activate(quick[cursor])` / `activate(quick[idx])`.

`extension/newtab/newtab.js` `row(it, tags, action)` — at the top of `row`, before computing `act`:

```js
        if (it.threadSize) {
          tags = [`${it.threadSize} pages`].concat(tags || []);
          action = { action: 'thread', id: it.id };
        }
```

and register the handler where `handlers` is defined for the Recall panel (search `const handlers` in the Recall panel mount):

```js
          thread: (id) => send('restore-thread', { recordId: id }),
```

Skip the `⊕ N` set chip for thread rows (the row already restores everything): change `if (it.siblings && it.siblings.length) {` in that block to `if (it.siblings && it.siblings.length && !it.threadSize) {`.

- [ ] **Step 4: Run to verify**

Run: `npm test > /tmp/kept-t7.log 2>&1; echo "exit $?"; tail -8 /tmp/kept-t7.log` and `node --check extension/background.js && node --check extension/popup/popup.js && node --check extension/newtab/newtab.js`
Expected: `exit 0`; no syntax output.

- [ ] **Step 5: Commit**

```bash
git add extension/ tests/
git commit -m "feat(threads): one row per settled thread in the popup and board

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 8: docs, changelog, dogfood

**Files:**
- Modify: `CHANGELOG.md`, `docs/CONTEXT.md` (§5a), `tests/MANUAL-DOGFOOD.md`
- Test: `npm test` (docs-integrity + legacy-name guard)

- [ ] **Step 1: CHANGELOG** — under `## [Unreleased]` add:

```markdown
### Changed
- **Auto-let-go now clears the tabs you read, too.** A tab you read or came back to
  used to be kept forever; now it just gets twice your window (6 days on Balanced)
  before it's let go. Restored and never-viewed tabs are no longer exempt, tabs keep
  their age across browser restarts, and a sweep lets go of at most 5 at a time.

### Added
- **Research threads settle together.** When a whole thread of tabs you opened from
  each other goes quiet (a day on Balanced), it's let go as one set: one undo, one row
  in recall, and one click brings the whole thread back.
```

- [ ] **Step 2: CONTEXT §5a** — after the bullet "**Learns from re-opens** (see §4 feedback loop)." insert:

```markdown
- **Engagement buys time, not immunity** *(v2.1.0, 2026-12-12)*: reading, revisiting
  or returning to a tab doubles its window (Balanced 3 d → 6 d) instead of keeping it
  forever. Restored / bulk-opened / never-viewed tabs wait instead of being exempt;
  per-tab clocks survive restarts (`tabFirstSeen` + the durable signal); ≤ 5 closes per
  sweep, stalest first. Cold **research threads** (opener-linked or bulk-opened, ≥ 3
  tabs, one window) settle together after a shorter thread window (Balanced 1 d) — one
  undo, one recall row. Spec: `docs/superpowers/specs/2026-12-12-tab-sprawl-design.md`.
```

and change the never-touch bullet's "frequently-revisited tabs" to "frequently-revisited tabs (now: a longer window, not immunity)".

- [ ] **Step 3: MANUAL-DOGFOOD** — append a section:

```markdown
## v2.1.0 — tab sprawl

- [ ] Reload the unpacked extension; open the board: existing archive, theme, board intact.
- [ ] First sweep after reload (≤ 5 min): at most 5 tabs let go, stalest first.
- [ ] Restart Brave: tabs that were open keep their age (a tab idle 4 days before the
      restart goes on the next sweep on Balanced; it does not start over).
- [ ] Open a search, ⌘-click 4 results, read two, leave them all for a day: they settle
      as one popup row "5 pages · let go for you"; clicking it brings all 5 back.
- [ ] Undo on the thread notification restores every tab that closed.
- [ ] A pinned tab inside a thread stays open when the thread settles.
```

- [ ] **Step 4: Run the suite**

Run: `npm test > /tmp/kept-t8.log 2>&1; echo "exit $?"; tail -8 /tmp/kept-t8.log`
Expected: `exit 0`.

- [ ] **Step 5: Commit**

```bash
git add CHANGELOG.md docs/CONTEXT.md tests/MANUAL-DOGFOOD.md
git commit -m "docs: tab sprawl — changelog, CONTEXT §5a, dogfood checklist

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
