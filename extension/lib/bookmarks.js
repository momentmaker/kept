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

  // Anything inside "Let go (Kept)" — the folder itself or a subfolder — is already let go.
  function inLetGo(b) {
    return String(b.folderPath || '').split(' / ').includes(LET_GO_FOLDER);
  }

  // The panel's two lists: the ones you use (never dead, never already let go), and the
  // dead ones (oldest first), never including what's already in the let-go folder.
  function overview(list, lastActiveAt, now, topN = 8) {
    const ranked = rank((list || []).filter((b) => !inLetGo(b)), lastActiveAt);
    const dead = ranked.filter((b) => isDead(b, lastActiveAt, now));
    const top = ranked.filter((b) => !isDead(b, lastActiveAt, now)).slice(0, topN);
    return { top, dead: dead.reverse() };
  }

  // Undo only what Kept recorded: same bookmark AND same origin (folder + position).
  function intersectMoves(requested, recorded) {
    const key = (m) => m && m.from ? `${m.id}|${m.from.parentId}|${m.from.index}` : '';
    const ok = new Set((recorded || []).map(key));
    return (requested || []).filter((m) => ok.has(key(m)));
  }

  function dedupeByUrl(list) {
    const seen = new Set();
    return (list || []).filter((b) => (seen.has(b.url) ? false : (seen.add(b.url), true)));
  }

  function findOtherFolder(tree) {
    const top = (tree && tree[0] && tree[0].children) || [];
    const typed = top.find((n) => n.folderType === 'other');
    if (typed) return typed.id;
    return top[1] ? top[1].id : null;
  }

  const api = { flatten, lastUsed, rank, isDead, search, planLetGo, undoOrder, findOtherFolder, inLetGo, overview, intersectMoves, dedupeByUrl, YEAR_MS, LET_GO_FOLDER };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.kept = Object.assign(root.kept || {}, { bookmarks: api });
})(typeof self !== 'undefined' ? self : globalThis);
