/*
 * Kept — research threads (tab sprawl / spec §3).
 * Pure: groups open tabs into threads — tabs in one window connected by Chrome's
 * opener links (transitively, and through a closed opener's surviving children) —
 * and decides when a whole thread has gone cold. A cold thread settles as one set
 * (background.js). Bursts never form a thread: an open-all burst can't be told apart
 * from a crash-bubble restore, and a restored session is not a research thread. A tab
 * with no record never joins one (fail safe).
 *   group(openTabs, state) -> [{ id, memberIds, leadId }]
 *   isCold(thread, state, now, windowMs, touchOf?) -> boolean
 *   anyActive(thread, openTabs) -> boolean
 *   restoreUrls(records, openUrls) -> string[]
 *   collapse(items) -> items   (one row per settled thread, with threadSize)
 */
(function (root) {
  'use strict';

  const MIN_SIZE = 3;

  function group(openTabs, state) {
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

  // `touchOf(id)` adds a view time the tab's own clock missed (window focus updates
  // only the durable per-URL signal); the newer of the two counts.
  function isCold(thread, state, now, windowMs, touchOf) {
    for (const id of thread.memberIds) {
      const t = state[id];
      if (!t) return false;
      const own = t.lastActivatedAt != null ? t.lastActivatedAt : t.createdAt;
      if (own == null) return false;
      const ref = Math.max(own, (touchOf && touchOf(id)) || 0);
      if ((now - ref) <= windowMs) return false;
    }
    return true;
  }

  // A tab in front of any window is on screen: its thread is not done.
  function anyActive(thread, openTabs) {
    const ids = new Set(thread.memberIds);
    return (openTabs || []).some((t) => t && t.active && ids.has(t.id));
  }

  // Bring a settled thread back from its own records (full addresses, not the
  // query-stripped set): lead first, then oldest first; skip exact duplicates and
  // pages already open.
  function restoreUrls(records, openUrls) {
    const open = new Set(openUrls || []);
    const ordered = (records || []).filter((r) => r && r.url).slice()
      .sort((a, b) => (Number(!!b.threadLead) - Number(!!a.threadLead)) || ((a.timestamp || 0) - (b.timestamp || 0)));
    const out = [];
    for (const r of ordered) {
      if (open.has(r.url)) continue;
      open.add(r.url);
      out.push(r.url);
    }
    return out;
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

  const api = { group, isCold, anyActive, restoreUrls, collapse, recent, MIN_SIZE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.kept = Object.assign(root.kept || {}, { threads: api });
})(typeof self !== 'undefined' ? self : globalThis);
