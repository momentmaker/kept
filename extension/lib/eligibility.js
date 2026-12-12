/*
 * Kept — zombie eligibility classifier (U4 / R2, R4, R5, R6, R7, R10, R11).
 *
 * The single, load-bearing safety gate: decides whether an open tab is an
 * auto-close zombie. Pure — every input (the per-tab record, the dwell/revisit
 * signal, the protected-domain check, the exclusion gate, thresholds, now) is
 * injected, so the gate is exhaustively unit-testable. The #1 product risk is
 * one wrong auto-close, so this errs toward `keep`/`excluded` at every fork.
 *
 *   classify(tab, deps) -> 'zombie' | 'keep' | 'excluded'
 *
 * Order matters: capturability (R10) first so an uncapturable tab is never
 * closed; then live never-touch signals (neverTouch, shared with thread
 * settling); then staleness against a window that engagement DOUBLES — reading,
 * revisiting or returning buys time, never immunity (tab sprawl / spec §2.1).
 */
(function (root) {
  'use strict';

  // The hard never-touch gate, shared with thread settling (background.js):
  // non-capturable → 'excluded'; live never-touch signals → 'keep'; otherwise null.
  function neverTouch(tab, deps) {
    const cls = deps.classify({ url: tab.url, incognito: tab.incognito }, deps.userBlocklist);
    // R10: only an extractable web page can be captured-then-closed.
    if (cls.kind !== 'extractable') return 'excluded';
    // Live never-touch signals (R5) — re-read immediately before close (R6).
    if (tab.audible || tab.pinned) return 'keep';
    if (deps.tabstate.dirtyOf(deps.rec, tab) !== false) return 'keep';   // dirty / unknown / frozen → fail safe (R7)
    const isProtected = deps.isProtected || (() => false);
    if (isProtected(cls.host)) return 'keep';                             // learned protection (R14)
    return null;
  }

  // Engagement buys time, not immunity: any engagement signal doubles the window.
  // `activations` is URL-drift-robust (R4); revisits/dwell are the per-URL signal.
  function windowFor(tab, deps) {
    const sig = deps.signal || {};
    const revisits = (sig.revisits && sig.revisits[tab.url]) || 0;
    const dwell = (sig.dwell && sig.dwell[tab.url]) || 0;
    const engaged = deps.tabstate.isEngaged(deps.rec, deps.activationFloor) || revisits > 0 || dwell >= deps.dwellFloorMs;
    return engaged ? 2 * deps.staleWindowMs : deps.staleWindowMs;
  }

  function classify(tab, deps) {
    const hard = neverTouch(tab, deps);
    if (hard) return hard;
    if (!deps.rec) return 'keep';   // never observed at all → fail safe
    if (!deps.tabstate.isStale(deps.rec, deps.now, windowFor(tab, deps))) return 'keep';
    return 'zombie';
  }

  const api = { classify, neverTouch, windowFor };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.kept = Object.assign(root.kept || {}, { eligibility: api });
})(typeof self !== 'undefined' ? self : globalThis);
