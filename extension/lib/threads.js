/*
 * Kept — research threads (tab sprawl / spec §3).
 * Pure: groups open tabs into threads — tabs in one window connected by Chrome's
 * opener links (transitively, and through a closed opener's surviving children) or
 * opened together in a 'bulk' burst — and decides when a whole thread has gone cold.
 * A cold thread settles as one set (background.js). Restored sessions are never a
 * thread by their burst flag; a tab with no record never joins one (fail safe).
 *   group(openTabs, state, { burstWindowMs }) -> [{ id, memberIds, leadId }]
 *   isCold(thread, state, now, windowMs) -> boolean
 *   collapse(items) -> items   (one row per settled thread, with threadSize)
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
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.kept = Object.assign(root.kept || {}, { threads: api });
})(typeof self !== 'undefined' ? self : globalThis);
