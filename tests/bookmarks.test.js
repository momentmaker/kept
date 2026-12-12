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

test('planLetGo records where each came from; undoOrder restores lowest original index first (Review Focus 2)', () => {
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

test('overview: top skips dead and let-go bookmarks; dead skips anything inside the let-go folder (incl. subfolders)', () => {
  const now = 10 * B.YEAR_MS;
  const list = [
    { id: 'fresh', url: 'https://a.example/', folderPath: 'Bookmarks bar', dateAdded: now - 1000, dateLastUsed: 0, title: 'A' },
    { id: 'old', url: 'https://b.example/', folderPath: 'Other bookmarks', dateAdded: 1, dateLastUsed: 0, title: 'B' },
    { id: 'gone', url: 'https://c.example/', folderPath: 'Other bookmarks / Let go (Kept)', dateAdded: 1, dateLastUsed: 0, title: 'C' },
    { id: 'gone2', url: 'https://d.example/', folderPath: 'Other bookmarks / Let go (Kept) / Sub', dateAdded: now, dateLastUsed: 0, title: 'D' },
  ];
  const o = B.overview(list, {}, now);
  assert.deepEqual(o.top.map((b) => b.id), ['fresh']);
  assert.deepEqual(o.dead.map((b) => b.id), ['old']);
});

// A small model of chrome.bookmarks.move across folders: remove from the source,
// insert at `index` (or append) in the destination.
function simulate(folders, moves) {
  for (const m of moves) {
    for (const k of Object.keys(folders)) { const i = folders[k].indexOf(m.id); if (i >= 0) folders[k].splice(i, 1); }
    const dest = m.index == null ? folders[m.parentId].length : m.index;
    folders[m.parentId].splice(dest, 0, m.id);
  }
}

test('let go then undo puts every folder back exactly as it was', () => {
  const start = { P: ['a', 'b', 'c', 'd', 'e'], Q: ['x', 'y', 'z'], F: [] };
  const folders = JSON.parse(JSON.stringify(start));
  const picked = [
    { id: 'a', parentId: 'P', index: 0 }, { id: 'c', parentId: 'P', index: 2 }, { id: 'd', parentId: 'P', index: 3 },
    { id: 'z', parentId: 'Q', index: 2 }, { id: 'x', parentId: 'Q', index: 0 },
  ];
  const moves = B.planLetGo(picked, 'F');
  simulate(folders, moves.map((m) => ({ id: m.id, parentId: m.to.parentId })));
  assert.deepEqual(folders.P, ['b', 'e']);
  simulate(folders, B.undoOrder(moves).map((m) => ({ id: m.id, parentId: m.from.parentId, index: m.from.index })));
  assert.deepEqual(folders, start);
});

test('intersectMoves keeps only moves Kept recorded (same id and origin)', () => {
  const recorded = [{ id: '1', from: { parentId: 'P', index: 0 }, to: { parentId: 'F' } }];
  const asked = [recorded[0], { id: '2', from: { parentId: 'P', index: 4 }, to: { parentId: 'F' } }, { id: '1', from: { parentId: 'Q', index: 0 }, to: { parentId: 'F' } }];
  assert.deepEqual(B.intersectMoves(asked, recorded).map((m) => m.id + m.from.parentId), ['1P']);
  assert.deepEqual(B.intersectMoves(asked, null), []);
});

test('dedupeByUrl keeps the first of each address', () => {
  const list = [{ id: '1', url: 'https://a.example/' }, { id: '2', url: 'https://a.example/' }, { id: '3', url: 'https://b.example/' }];
  assert.deepEqual(B.dedupeByUrl(list).map((b) => b.id), ['1', '3']);
});
