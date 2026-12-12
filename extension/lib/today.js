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
