/*
 * Kept — per-tab state store (U1 / R1, R3, R4).
 *
 * Slice 1's signal is keyed by URL; auto-let-go also needs per-TAB facts that
 * URL-keyed dwell can't carry: when a tab opened, when it was last the active
 * tab, how many times it was activated, and whether it arrived in a session-
 * restore ('restore') or open-all-bookmarks ('bulk') burst — a reason to wait,
 * not immunity. All of it is timestamp-derived and
 * persisted (the SW dies at ~30s idle, so an in-memory counter would reset).
 *
 * Two safety properties live here:
 *  - `activations` is the URL-DRIFT-ROBUST engagement signal. A tab the user
 *    keeps coming back to is `engaged` no matter how its URL changes (SPA
 *    routing, redirects, login rewrites), so a heavily-used tab that merely
 *    navigated is never mistaken for a zombie.
 *  - A tab with NO record (its onCreated/onActivated were missed — SW asleep
 *    during restore, or it predates install) fails safe: not graced, not
 *    engaged, not stale → never eligible until actually observed.
 *
 * Pure: state is passed in/out so the math is unit-testable; background.js
 * owns the chrome.* listeners and the storage round-trip.
 */
(function (root) {
  'use strict';

  function emptyState() { return {}; }

  function hostOf(url) {
    try { return new URL(url).hostname; } catch { return ''; }
  }

  function blank(now, opts) {
    return {
      createdAt: now,
      lastActivatedAt: null,
      activations: 0,
      burst: false,                // 'restore' | 'bulk' | false — a reason to wait, never immunity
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

  // The tab became the active tab. Creating-on-miss keeps a tab we first see
  // via activation conservative (looks fresh → not stale) rather than dropping it.
  function recordActivated(state, tabId, now, host) {
    const t = state[tabId] || (state[tabId] = blank(now, {}));
    t.lastActivatedAt = now;
    t.activations += 1;
    t.burst = false;   // looked at → judged like any tab from here on
    if (host) t.host = hostOf(host) || t.host;
    return state;
  }

  // The tab in `front` ({ tabId, since }) is leaving the foreground. It counts as an
  // activation, stamped now, only if it stayed visitMs; a glance changes nothing.
  function leaveFront(state, front, now, visitMs) {
    if (!front || front.tabId == null || now - front.since < visitMs) return false;
    recordActivated(state, front.tabId, now);
    return true;
  }

  function refTime(t) {
    if (!t) return null;
    if (t.lastActivatedAt != null) return t.lastActivatedAt;
    return t.createdAt != null ? t.createdAt : null;
  }

  // Clocks survive restarts (spec §2.2). Only an address recorded as OPEN before the
  // restart (firstSeen) carries its age; an old visit to the same URL is not an open tab.
  function restoreFrom(rec, url, { firstSeen = {}, lastActiveAt = {}, keyOf } = {}) {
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

  // Forget spans every store: drop a domain (and its subdomains) from an address-keyed map.
  function deleteKeysByDomain(map, host) {
    let removed = false;
    for (const k of Object.keys(map)) {
      const h = hostOf(k);
      if (h === host || h.endsWith('.' + host)) { delete map[k]; removed = true; }
    }
    return removed;
  }

  // Oldest effective reference time first; a tab with no record sorts last.
  function stalestFirst(tabs, state) {
    const ref = (t) => { const r = refTime(state[t.id]); return r == null ? Infinity : r; };
    return (tabs || []).slice().sort((a, b) => ref(a) - ref(b));
  }

  // Open tabs the worker never saw created (asleep through a restore) get a record now,
  // restored from firstSeen when possible, else fresh — never instantly stale.
  // A record holding only a dirty report (no clock yet) is adopted too, keeping what it has.
  function adopt(state, openTabs, now, ctx) {
    let n = 0;
    for (const tab of openTabs || []) {
      const had = tab.id == null ? null : state[tab.id];
      if (tab.id == null || (had && had.createdAt != null)) continue;
      const rec = blank(now, { host: tab.url });
      rec.burst = 'restore';
      restoreFrom(rec, tab.url, ctx);
      if (had) {
        rec.dirty = had.dirty;
        if (had.lastActivatedAt != null) {
          rec.lastActivatedAt = had.lastActivatedAt;
          rec.activations = had.activations;
          rec.burst = false;
        }
      }
      state[tab.id] = rec;
      n += 1;
    }
    return n;
  }

  function setHost(state, tabId, url) {
    const t = state[tabId];
    if (t) t.host = hostOf(url) || t.host;
    return state;
  }

  // A report can arrive before the tab has a clock; adopt() gives it one later.
  function setDirty(state, tabId, value) {
    const t = state[tabId] || (state[tabId] = blank(null, {}));
    t.dirty = value;
    return state;
  }

  function deleteByTabId(state, tabId) { delete state[tabId]; return state; }

  function deleteByDomain(state, host) {
    const match = (h) => h === host || h.endsWith('.' + host);
    for (const id of Object.keys(state)) if (match(state[id].host || '')) delete state[id];
    return state;
  }

  // --- read-only classifiers (a record `t` may be undefined → fail safe) ----

  function isStale(t, now, windowMs) {
    if (!t) return false;
    const ref = t.lastActivatedAt != null ? t.lastActivatedAt : t.createdAt;
    return ref != null && (now - ref) > windowMs;
  }

  function gracePassed(t) { return !!(t && t.lastActivatedAt != null); }

  function isEngaged(t, floor) { return !!(t && t.activations >= floor); }

  function isBurst(t) { return !!(t && t.burst); }

  // Trust a last-known dirty value only for a tab whose script could have reported it.
  // A `frozen` tab can't run handlers → unknown. A never-loaded / discarded tab with NO
  // report never ran a page script since restore, so it cannot hold unsaved input → clean.
  function dirtyOf(t, tab) {
    if (tab && tab.frozen) return 'unknown';
    const unloaded = !!(tab && (tab.discarded || tab.status === 'unloaded'));
    if (!t || t.dirty == null || t.dirty === 'unknown') return unloaded ? false : 'unknown';
    return t.dirty;
  }

  const api = {
    emptyState, hostOf,
    recordCreated, recordActivated, leaveFront, setHost, setDirty, deleteByTabId, deleteByDomain,
    isStale, gracePassed, isEngaged, isBurst, dirtyOf,
    refTime, stalestFirst, restoreFrom, noteFirstSeen, pruneFirstSeen, adopt, deleteKeysByDomain,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.kept = Object.assign(root.kept || {}, { tabstate: api });
})(typeof self !== 'undefined' ? self : globalThis);
