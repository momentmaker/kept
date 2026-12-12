/*
 * Kept — the board header's "today" line (spec 2026-12-12 §3.3).
 * Pure: joins weather and "N coming back today" — each only when it has something to
 * say. Nothing to say → '' (the line hides). The week's let-go count lives in the
 * Recall panel's digest, so it isn't repeated here.
 */
(function (root) {
  'use strict';

  function compose({ weather, comingBack } = {}) {
    const parts = [];
    if (weather) parts.push(weather);
    if (comingBack > 0) parts.push(`${comingBack} coming back today`);
    return parts.join(' · ');
  }

  const api = { compose };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.kept = Object.assign(root.kept || {}, { today: api });
})(typeof self !== 'undefined' ? self : globalThis);
