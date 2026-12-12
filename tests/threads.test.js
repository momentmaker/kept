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

test('I4: neither a bulk burst nor a restored session is a thread', () => {
  const bulk = world([{ id: 1, at: 100, burst: 'bulk' }, { id: 2, at: 200, burst: 'bulk' }, { id: 3, at: 300, burst: 'bulk' }]);
  assert.deepEqual(threads.group(bulk.tabs, bulk.s, { burstWindowMs: 1500 }), []);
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

test('C1: a recent view from window focus keeps a thread warm', () => {
  const { s, tabs } = world([{ id: 1, seen: 0 }, { id: 2, opener: 1 }, { id: 3, opener: 1 }]);
  const [g] = threads.group(tabs, s, {});
  assert.equal(threads.isCold(g, s, 5_000, 1_000), true);
  assert.equal(threads.isCold(g, s, 5_000, 1_000, (id) => (id === 3 ? 4_500 : 0)), false);
});

test('C1: a thread with a tab in front of a window is not settled', () => {
  assert.equal(threads.anyActive({ memberIds: [1, 2, 3] }, [{ id: 2, active: true }, { id: 1 }]), true);
  assert.equal(threads.anyActive({ memberIds: [1, 3] }, [{ id: 2, active: true }, { id: 1 }]), false);
});

test('I5: restoreUrls gives full member addresses, lead first, skipping ones already open', () => {
  const recs = [
    { id: 'b', url: 'https://video.example/watch?v=b', timestamp: 2 },
    { id: 'a', url: 'https://video.example/watch?v=a', threadLead: true, timestamp: 1 },
    { id: 'c', url: 'https://video.example/watch?v=c', timestamp: 3 },
    { id: 'c2', url: 'https://video.example/watch?v=c', timestamp: 4 },
  ];
  assert.deepEqual(threads.restoreUrls(recs, ['https://video.example/watch?v=b']),
    ['https://video.example/watch?v=a', 'https://video.example/watch?v=c']);
});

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
