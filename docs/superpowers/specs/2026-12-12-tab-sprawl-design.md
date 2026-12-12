# Tab sprawl: engagement buys time, threads settle — design

**Date:** 2026-12-12 · **Status:** approved in brainstorming, awaiting spec review
**Ships as:** v2.1.0 (one release, built as two PRs: §2 then §3)

## 1. Intent

First of three feature threads from the post-rename brainstorm (the others, a richer
new tab and bookmarks as a recall source, get their own specs later). The owner's
weighting for new work is 70% "make my own day better", 20% "deepen the moat", 10%
"win users".

The owner's daily pain: **the tab bar still sprawls.** Two shapes, both confirmed:

- **Same-day bursts.** A research spree opens 20–40 tabs in an hour.
- **Tabs I still kind of use.** Glanced at every day or two, so they never go idle,
  yet together they're clutter.

Root cause, found in the code, not tuned by feel: the auto-let-go gate treats any
engagement as **permanent immunity**, and three more paths make a tab permanently
ineligible. A tab is never let go if:

1. it arrived in the 30 s after browser startup (flagged `burst`, never cleared —
   every Brave restart makes the whole tab bar immortal, and Brave restarts often on
   the owner's machine);
2. it was never activated (background-opened links stay "unobserved" forever);
3. it had > 60 s of total dwell, any revisit, or ≥ 3 activations;
4. **and** per-tab state lives in `chrome.storage.session`, wiped on every browser
   restart, so every clock resets to "just opened, never engaged".

So auto-let-go only ever closes tabs that were barely touched *and* survived a
restart-free stretch of the whole window. The 3-day window almost never binds.

**Success:** on the owner's daily Brave, research bursts and idle reference tabs leave
the bar on their own within the windows below, with no wrong-close complaints (undo
and recall stay one key away), and no mass close on the first sweep after update.

**Product line held:** CONTEXT §5a "start timid, earn the right to be bolder" — this is
the "bolder" step, with every live never-touch signal unchanged. No tab budget / count
cap (rejected in brainstorming: mechanical, bites mid-burst). No new settings — the
existing Timid / Balanced / Bold eagerness scales everything.

## 2. Engagement buys time, not immunity (PR 1)

### 2.1 New eligibility rules (`lib/eligibility.js`, `lib/tabstate.js`)

Let `W` = the eagerness window (`lib/eagerness.js`: Timid 7 d, Balanced 3 d, Bold 1 d).

| Today | New |
|---|---|
| `burst` → keep, forever | `burst` no longer gates eligibility. Recorded as `burst: 'restore' \| 'bulk' \| false` (§3 uses `'bulk'`); cleared to `false` on first activation. |
| never activated → keep, forever (`gracePassed`) | A tab **with a record** that was never activated is judged from `createdAt` (as `isStale` already does). A tab with **no record** still fails safe (keep). |
| engaged (≥ 3 activations) → keep | engaged → stale window `2W` |
| any revisit, or dwell ≥ 60 s → keep | same signals → stale window `2W` |
| neither → stale window `W` | unchanged |
| dirty `'unknown'` → keep | unchanged, **except** a tab that never loaded since restore (`tab.discarded` or `tab.status === 'unloaded'`) counts as clean — no page script ran, so it can't hold unsaved input |

"Engaged" for the `2W` rule = `activations ≥ 3` **or** `revisits[url] > 0` **or**
`dwell[url] ≥ 60 000 ms` (the existing `ACTIVATION_FLOOR` / `DWELL_FLOOR_MS`).

Windows that result: Balanced 3 d (6 d engaged), Bold 1 d (2 d), Timid 7 d (14 d).

**Unchanged never-touch signals** (still `keep`, still re-checked immediately before
close): pinned, audible, dirty (typing in progress), protected site, and anything not
`extractable` (incognito, sensitive / blocklisted, restricted schemes). The undo
notification and learned protection-on-reopen are unchanged.

A never-loaded tab can't be read, so it is captured as the existing title+URL floor
record (`capture.buildFloorRecord`, shown as "title only" in recall).

### 2.2 Clocks survive restarts

- **Viewed tabs.** When a tab is recorded after startup (the `'restore'` window), it
  inherits `lastActivatedAt` from the durable per-URL signal
  (`signal.lastActiveAt[url]`, IndexedDB via `lib/signalstore.js`). Activations start
  at 0 — no need to carry them: revisits and dwell are per-URL and durable already, so
  a restored tab you'd engaged with still earns `2W` through them.
- **Never-viewed tabs.** A new durable map `tabFirstSeen` (`chrome.storage.local`,
  `{ [canonicalUrl]: firstSeenMs }`) is written when a tab's record is created and its
  URL settles. A restored tab takes `createdAt = tabFirstSeen[url]` when present.
- **Bounded.** On `onStartup` (after the restore window) and on every sweep, the map
  is pruned to the canonical URLs of currently open tabs. It never outlives the tabs.
- **Duplicates.** Several open tabs with the same URL share one entry; that is the
  correct age (the address has been open since then).
- **Privacy.** Local-only; holds addresses of tabs currently open, which Kept already
  handles. Query strings stripped via the existing canonical key
  (`store.canonicalKeyOf`).

The matching is a pure function (`tabstate.restoreFrom(rec, url, { firstSeen, signal })`),
unit-tested.

### 2.3 Gentle backlog: at most 5 closes per sweep

`runAutoSweep` stops after **5** successful closes (`SWEEP_CLOSE_CAP = 5`; a settled
thread in §3 counts as one). Sweeps run every 5 min, so the first sweep after update
drains a backlog over roughly an hour instead of closing 40 tabs at once.
Candidates are taken **stalest first** (oldest effective reference time).

## 3. Threads settle (PR 2)

### 3.1 What a thread is (`lib/threads.js`, new, pure)

`group(openTabs, tabstate) → [{ id, memberIds, leadId }]`

- Members are open tabs in **one window** connected by Chrome's opener links
  (`Tab.openerTabId`): parent/child edges, transitively (a search page, the links
  opened from it, the links opened from those). Tabs whose opener has closed stay
  connected through any surviving shared ancestor or sibling edge.
- Tabs flagged `burst: 'bulk'` (dense opener-less creation, e.g. "open all
  bookmarks") that were created together form one thread. `'restore'` tabs never
  form a thread by their burst flag (a restored session is not a research thread).
- **Minimum 3 members.** Pairs are not threads.
- **Lead** = the root of the opener tree (often the search page); fallback = the
  earliest-created member.
- Opener links exist only within a browser session. After a restart, threads aren't
  reconstructed; §2 handles the leftovers.

`tabstate` records `openerTabId` at creation (today it stores only `noOpener`).

### 3.2 When a thread settles

`isCold(thread, tabstate, now, windowMs)` — true when **no member** has been
activated (or, for never-activated members, created) within the **thread window**:

| Eagerness | Single-tab window `W` | Thread window |
|---|---|---|
| Timid | 7 d | 3 d |
| Balanced | 3 d | 1 d |
| Bold | 1 d | 12 h |

Shorter than `W` on purpose: a whole thread going quiet is a stronger "done" signal
than one tab. Touching any member keeps the whole thread. Added to
`lib/eagerness.js` as `toThreadWindowMs(key)`.

### 3.3 How it goes

- The sweep evaluates **threads first, then single tabs**.
- A cold thread closes every member that passes the **never-touch** gates (pinned,
  audible, dirty, protected, non-extractable stay open). Thread members skip the
  staleness/engagement gates — the thread's coldness replaces them.
- Each member is captured through the normal pipeline (`capture.letGo`), so every page
  stays searchable by its own text. Records share `threadId` and list each other in
  `siblings` (the existing "bring back the set" field), plus `autoClosed: true`.
- **One** sound and **one** notification: "Let go of a thread · N tabs · Undo". Undo
  restores every member that closed (thread-level undo built on the existing
  per-record `capture.undo`).
- A member whose capture fails stays open (existing capture-before-close fail-safe);
  the rest of the thread still goes.
- Counts as **one** close against `SWEEP_CLOSE_CAP`.

### 3.4 How it looks

- **Popup list and the board's Recall panel:** records sharing a `threadId` collapse
  into **one row**: title = the lead page's title, meta = "N pages · let go for you ·
  <time>". Activating the row restores the whole thread (the existing `restore-set`
  message). The collapse is pure (in `lib/shelf-render.js` or a sibling), unit-tested.
- **Recall search results:** unchanged — individual pages match by content and carry
  the existing "+N — bring back the set?" chip.
- **What's indexed:** unchanged (one row per page; forget works per page and removes
  the page from its thread's set, as today).

## 4. Rollout

- v2.1.0, CHANGELOG entry in plain language: "Auto-let-go now lets go of tabs you
  read, too — after twice your window — and lets whole research threads settle
  together."
- No in-product announcement (no interrupt surfaces — CONTEXT §9). The weekly relief
  line and the undo prompt carry it.
- `docs/CONTEXT.md` §5a gets the new rules; MANUAL-DOGFOOD gets a v2.1.0 section
  (restart Brave → tabs keep their age; open a burst → it settles next day as one row;
  first sweep after update closes ≤ 5).
- Store listing: the existing "conservatively archives tabs you've left open for days
  and stopped using" stays true; no listing change required.

## 5. Testing

- `tests/eligibility.test.js` — RED→GREEN per rule in §2.1: burst no longer immune;
  burst cleared on activation; never-activated judged from `createdAt`; no-record still
  keeps; engaged at `2W` (each of the three engagement signals); never-loaded counts
  clean; every never-touch signal still keeps.
- `tests/tabstate.test.js` — `restoreFrom`: inherits `lastActivatedAt` from signal;
  `createdAt` from `tabFirstSeen`; no entry → fresh; duplicates share; `openerTabId`
  recorded; `burst` kinds.
- `tests/threads.test.js` (new) — opener tree incl. grandchildren and closed opener;
  per-window separation; bulk burst thread; restore burst not a thread; < 3 not a
  thread; lead = root / earliest; `isCold` with one fresh member → not cold;
  never-activated members by `createdAt`.
- `tests/eagerness.test.js` — `toThreadWindowMs` per level.
- Shelf collapse — thread rows group, single rows untouched, order by most recent.
- Wiring tests (source-level, as the repo does today): `runAutoSweep` caps at 5,
  threads before tabs, stalest first; `tabFirstSeen` pruned on startup and sweep.
- Full suite green; manual dogfood in Brave per §4.

## 6. Out of scope

- A tab budget / count cap (rejected).
- Changing what "Bold / Balanced / Timid" are called or adding a raw-days setting.
- Reconstructing threads after a restart.
- The richer new tab and bookmarks-in-recall threads (separate specs).
