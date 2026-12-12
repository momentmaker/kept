/*
 * Kept — the living-mark one-shot "moments": the transient particle for the arrival
 * (a snoozed tab comes home) and the let-go (the auto-sweep clears a tab).
 *
 * Pure. Each function maps progress (0→1) to one particle's position + opacity in the
 * same BOX-32 space as lib/markscene.js. The host runs an rAF over a fixed duration and
 * overlays the particle on the resting mark. Out-of-range progress clamps.
 *
 * arrival: drops from above into the front tab, fading IN.
 * letGo:   slides up-right from the dot into the back tab and settles there, dimmed —
 *          things land, they don't disappear.
 */
(function (root) {
  'use strict';

  const BOX = 32;
  const clamp01 = (p) => (Number.isFinite(p) ? Math.max(0, Math.min(1, p)) : 0);
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeOut = (t) => 1 - (1 - t) * (1 - t);

  function arrival(progress) {
    const e = easeOut(clamp01(progress));
    return {
      x: 13.2,
      y: lerp(1, 18.4, e),
      r: 1.4,
      opacity: clamp01(0.05 + 0.8 * e),
    };
  }

  function letGo(progress) {
    const e = easeOut(clamp01(progress));
    return {
      x: lerp(13.2, 23.4, e),
      y: lerp(20.6, 8, e),
      r: lerp(1.6, 1.2, e),
      opacity: lerp(0.75, 0.3, e),
    };
  }

  const api = { arrival, letGo, BOX };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.kept = Object.assign(root.kept || {}, { markmoment: api });
})(typeof self !== 'undefined' ? self : globalThis);
