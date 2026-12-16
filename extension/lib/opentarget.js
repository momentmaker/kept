/*
 * Kept — where a page opened from Kept lands.
 *
 * The new-tab board is a launcher, so a page opened from it takes the board's own tab
 * ('here'); Cmd/Ctrl+click, O and F ask for a new tab behind the board ('background')
 * so several can be opened without leaving it. A request with no `where` (the popup,
 * the overlay — both sit over a page you're using) keeps the original behavior: a new
 * focused tab. Pure: background.js applies the decision with chrome.tabs.
 */
(function (root) {
  'use strict';

  const WHERE = ['here', 'background'];

  function whereOf(value) {
    return WHERE.includes(value) ? value : undefined;
  }

  // `existing` is an open tab already showing the page ({ id, windowId }) or null.
  // `fresh`: the board tab has nothing to go Back to, so switching away can close it —
  // what the browser's own "Switch to this tab" does from an empty new tab.
  function place({ where, hereTabId, existing, fresh }) {
    if (existing) {
      if (where === 'background') return { action: 'none' };
      const closeBoard = where === 'here' && fresh === true && hereTabId != null && hereTabId !== existing.id;
      return { action: 'focus', tabId: existing.id, windowId: existing.windowId, closeTabId: closeBoard ? hereTabId : null };
    }
    if (where === 'here' && hereTabId != null) return { action: 'navigate', tabId: hereTabId };
    return { action: 'create', active: where !== 'background' };
  }

  // Several pages at once (a set, a thread): the first takes the requested place, the
  // rest open behind it so the first stays in front.
  function groupWhere(where, index) {
    if (where === undefined) return undefined;
    return index === 0 ? where : 'background';
  }

  const api = { whereOf, place, groupWhere };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.kept = Object.assign(root.kept || {}, { opentarget: api });
})(typeof self !== 'undefined' ? self : globalThis);
