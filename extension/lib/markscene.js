/*
 * Kept — the living-mark favicon scene: a barometer state + a breath phase →
 * a flat list of drawable primitives the host paints to a canvas.
 *
 * Pure. No canvas, no color: each primitive carries a `role` and the host maps it to
 * a palette fill and draws in array order (back→front: back tab, front tab, core dot,
 * particles, signal dot). Coordinates are in a BOX-unit square (the 16px mark × 2).
 * `breath ∈ [0,1]` modulates the core dot's scale/opacity and the particle drift; a
 * fixed breath gives the reduced-motion still frame, which still carries the state by
 * configuration (particles present + dot), not motion.
 *
 * tab primitive:    { role:'tab', layer:'back'|'front', x, y, w, h, r, sw, opacity }
 *                   an open-bottom outline; the back tab shows only its top + right edge.
 * circle primitive: { role:'core'|'particle'|'dot', x, y, r, opacity }
 */
(function (root) {
  'use strict';

  const BOX = 32;
  const BACK = Object.freeze({ x: 8.4, y: 2.8, w: 21.6, h: 19.6, r: 4.4, sw: 3.2, op: 0.3 });
  const FRONT = Object.freeze({ x: 2, y: 10, w: 23.6, h: 20, r: 4.8, sw: 4.0, op: 0.6 });
  const DOT = Object.freeze({ x: 13.8, y: 21.2, r: 5.6 });

  const BREATH_SCALE = 0.08; // ±4% core scale across the breath
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function tab(layer, g, alpha) {
    return { role: 'tab', layer, x: g.x, y: g.y, w: g.w, h: g.h, r: g.r, sw: g.sw, opacity: g.op * alpha };
  }

  function mark(breath) {
    const alpha = 0.9 + 0.1 * breath;
    const scale = 1 + BREATH_SCALE * (breath - 0.5);
    return [
      tab('back', BACK, alpha),
      tab('front', FRONT, alpha),
      { role: 'core', x: DOT.x, y: DOT.y, r: DOT.r * scale, opacity: alpha },
    ];
  }

  // Scheduled: a faint row waiting in the back tab, above the front tab — "kept behind,
  // coming back later" — bobbing up with the breath.
  function waiting(n, breath) {
    const out = [];
    for (let i = 0; i < n; i++) {
      out.push({
        x: clamp(19 + i * 2.6, BACK.x + 2, BACK.x + BACK.w - 2),
        y: clamp(7 + (i % 2) * 1.2 - breath * 1.5, BACK.y + 2, FRONT.y - 1.5),
        r: 1.3,
        opacity: clamp(0.5 - i * 0.06, 0.15, 1),
        role: 'particle',
      });
    }
    return out;
  }

  // Back-now: particles settled at the front tab's base — "they've come home".
  function settled(n, breath) {
    const out = [];
    for (let i = 0; i < n; i++) {
      out.push({
        x: clamp(6 + i * 3, FRONT.x + 2, FRONT.x + FRONT.w - 2),
        y: clamp(27 + (i % 2) * 0.8 + breath * 0.6, FRONT.y + 2, FRONT.y + FRONT.h - 1.6),
        r: 1.4,
        opacity: 0.55,
        role: 'particle',
      });
    }
    return out;
  }

  function scene(barometer, breath) {
    const b = (typeof breath === 'number' && Number.isFinite(breath)) ? clamp(breath, 0, 1) : 0.5;
    const state = barometer && barometer.state;
    const n = (barometer && barometer.particles) || 0;
    const prims = mark(b);
    if (state === 'scheduled') prims.push(...waiting(n, b));
    else if (state === 'back-now') prims.push(...settled(n, b));
    // The amber dot draws LAST so a particle can never occlude the load-bearing signal.
    if (barometer && barometer.dot) prims.push({ x: 26.5, y: 26.5, r: 4.4, opacity: 1, role: 'dot' });
    return prims;
  }

  const api = { scene, BOX, BACK, FRONT, DOT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.kept = Object.assign(root.kept || {}, { markscene: api });
})(typeof self !== 'undefined' ? self : globalThis);
