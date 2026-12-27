/*
 * Kept — service worker (classic worker; no `type: module`).
 *
 * Loading model: deps are pulled in via importScripts() and attach to the
 * single `self.kept` namespace. Listeners that must wake a terminated worker
 * are registered SYNCHRONOUSLY at top level, in the first turn of evaluation
 * (the #1 MV3 footgun is registering them inside an await/.then).
 *
 * This is the SW-as-broker (Message-passing trust): all index reads, all
 * chrome.tabs mutations, and the gate run here. Injected page scripts are
 * render/keystroke-only and never read the index or mutate tabs directly.
 */
'use strict';

importScripts(
  'vendor/minisearch.min.js',
  'lib/attribution.js',
  'lib/legacynames.js',
  'lib/boardclean.js',
  'lib/exclusion.js',
  'lib/store.js',
  'lib/vectorstore.js',
  'lib/embed.js',
  'lib/modelasset.js',
  'lib/search.js',
  'lib/capture.js',
  'lib/cluster.js',
  'lib/rank.js',
  'lib/recallmerge.js',
  'lib/recallrank.js',
  'lib/recallquery.js',
  'lib/proactive.js',
  'lib/recallpage.js',
  'lib/rationale.js',
  'lib/signal.js',
  'lib/signalstore.js',
  'lib/tabstate.js',
  'lib/threads.js',
  'lib/bookmarks.js',
  'lib/eligibility.js',
  'lib/protection.js',
  'lib/eagerness.js',
  'lib/digest.js',
  'lib/snooze.js',
  'lib/blocklist.js',
  'lib/opentarget.js',
);

const { legacyNames, boardclean, store, vectorstore, embed, modelasset, search, capture, cluster, exclusion, signal, signalstore, tabstate, threads, bookmarks, eligibility, protection, eagerness, digest, snooze, privacy, titles, recallrank, recallmerge, recallquery, proactive, recallpage, rationale, opentarget } = self.kept;

const logErr = (e) => console.error('[kept]', e);

const SNAPSHOT_KEY = 'searchSnapshot';
const BLOCKLIST_KEY = 'userBlocklist';
const inFlight = new Set();

// --- storage helpers -----------------------------------------------------

const session = {
  get: (k) => chrome.storage.session.get(k).then((o) => o[k]),
  set: (k, v) => chrome.storage.session.set({ [k]: v }),
};
const local = {
  get: (k) => chrome.storage.local.get(k).then((o) => o[k]),
  set: (k, v) => chrome.storage.local.set({ [k]: v }),
};

async function getUserBlocklist() {
  return (await local.get(BLOCKLIST_KEY)) || [];
}

async function persistSnapshot() {
  await local.set(SNAPSHOT_KEY, search.snapshot());
}

// Load the index snapshot; rebuild from the store on any failure; then
// reconcile against the store so an async-snapshot gap can't hide a record.
let _initPromise = null;
function initIndex() {
  if (_initPromise) return _initPromise;
  const p = (async () => {
    const snap = await local.get(SNAPSHOT_KEY);
    if (!search.load(snap)) {
      search.buildFrom(await store.getAll());
    }
    const reconciled = search.reconcile(await store.getAll());
    if (reconciled) await persistSnapshot();
    await capture.expirePending(session, Date.now());
    await sweepPendingForget(Date.now());
    // One-time v1->v2 index back-fill: records written before the canonicalKey
    // index existed are invisible to it until re-put — heal them so key->record
    // (and the backfill's existence check) covers the whole store. Idempotent.
    try { await store.backfillCanonicalKeys(); } catch (e) { logErr(e); }
    try { await pruneStaleSignal(Date.now()); } catch (e) { logErr(e); } // bound signal growth; never block the index load

    // The overdue sweep must not be load-bearing for the index load — degrade it,
    // don't abort initIndex (which would clear the memo and retry forever).
    try { await autoReopenDue(Date.now()); } catch (e) { logErr(e); }
  })();
  // Don't memoize a rejection — clear so the next caller retries instead of
  // permanently failing every flow for this SW lifetime.
  p.catch(() => { if (_initPromise === p) _initPromise = null; });
  _initPromise = p;
  return p;
}

// Drop forgotten-page undo bundles past their grace window so explicitly-
// forgotten page content does not linger in session storage.
async function sweepPendingForget(now) {
  const pending = (await session.get('pendingForget')) || [];
  const live = pending.filter((p) => p.expiry > now);
  if (live.length === pending.length) return;
  // Past the undo window a forget is final — only now scrub the forgotten URL(s)
  // from every other record's working set (slice 4 / R12). Deferring the scrub
  // until here keeps an in-window undo a clean reversal. Called from the
  // sibling-consuming surfaces (recall/shelf/restore) as well as initIndex, so a
  // warm-session forget is scrubbed before any reopen — not only on a cold start.
  const urls = pending.filter((p) => p.expiry <= now && p.url).map((p) => p.url);
  if (urls.length) { try { await store.scrubSiblings(urls); } catch (e) { logErr(e); } }
  await session.set('pendingForget', live);
}

// --- in-page extractor (runs in the page's isolated world) ----------------

function extractInPage() {
  try {
    // Readability/isProbablyReaderable are injected as files before this func.
    const gate = (typeof isProbablyReaderable === 'function')
      ? isProbablyReaderable(document) : true;
    const tryParse = (threshold) => {
      try { return new Readability(document.cloneNode(true), { charThreshold: threshold }).parse(); }
      catch { return null; }
    };
    let article = gate ? tryParse(500) : null;
    if (!article || !article.textContent || article.textContent.trim().length < 100) {
      article = tryParse(100);
    }
    if (article && article.textContent && article.textContent.trim()) {
      return { title: article.title, textContent: article.textContent.trim().slice(0, 200000), excerpt: (article.excerpt || '').slice(0, 400) };
    }
    const sel = document.querySelector('article, main, [role="main"], .post, .article-body, .entry-content');
    const text = sel ? (sel.innerText || '').trim() : '';
    if (text.length > 100) return { title: document.title, textContent: text.slice(0, 200000), excerpt: '' };
    return null;
  } catch {
    return null;
  }
}

async function injectExtract(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['vendor/Readability.js', 'vendor/Readability-readerable.js'],
  });
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: extractInPage });
  return res && res.result;
}

// --- deps assembly + the let-go flow -------------------------------------

async function buildDeps() {
  return {
    classify: exclusion.classify,
    userBlocklist: await getUserBlocklist(),
    inject: injectExtract,
    closeTab: (id) => chrome.tabs.remove(id).catch(() => {}), // tab may already be gone

    openTab: (url) => chrome.tabs.create({ url }),
    session,
    now: () => Date.now(),
    makeId: () => crypto.randomUUID(),
    inFlight,
    // The capture put MUST drop the vectors of any record a quota-pressure
    // eviction sheds at write time — without onEvict, a QuotaExceededError
    // retry evicts records but orphans their paired vectors (§7: no scrubbed
    // content stays searchable; the cold-start maybePrune never re-sees an
    // already-evicted record, so the orphan would be permanent).
    store: storeWithEvict,
    search,
    canonicalKey: cluster.originPathKey,
  };
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

// --- working-set clustering (slice 4 / flow F1) --------------------------
// At let-go, snapshot the tab's working set from the LIVE open tabs. The anchor
// and candidates come from the raw chrome.tabs.query result (which carries
// openerTabId/windowId natively); lastActivatedAt comes from the tabstate map.
// Best-effort: any failure yields no set and never blocks the close.

const CLUSTER_MAX = 8;
const CLUSTER_CO_WINDOW_MS = 5 * 60 * 1000;
const CLUSTER_BURST_WINDOW_MS = 90 * 1000;

function clusterSet(anchor, openTabs, tstate, blocklist) {
  try {
    return cluster.computeSet(anchor, openTabs, {
      classify: exclusion.classify, userBlocklist: blocklist, tabstate: tstate,
      maxSize: CLUSTER_MAX,
      coWindowMs: CLUSTER_CO_WINDOW_MS, burstWindowMs: CLUSTER_BURST_WINDOW_MS,
    });
  } catch (e) { logErr(e); return []; }
}

async function computeSiblings(anchor, openTabs) {
  return clusterSet(anchor, openTabs, await loadTabstate(), await getUserBlocklist());
}

async function handleLetGo() {
  await initIndex();
  const tab = await getActiveTab();
  if (!tab) return;
  const openTabs = await chrome.tabs.query({});
  const anchor = openTabs.find((t) => t.id === tab.id) || tab;
  const siblings = await computeSiblings(anchor, openTabs);
  const res = await capture.letGo(
    { id: tab.id, url: tab.url, title: tab.title, incognito: tab.incognito, discarded: tab.discarded, frozen: tab.frozen },
    await buildDeps(),
    siblings.length ? { siblings } : undefined,
  );
  if (res && res.record) {
    await persistSnapshot();
    await embedOnCapture(res.record); // semantic: incremental vector at let-go (no-op when off)
    showUndoNotification(res.record);
    maybePrune();
  }
}

// --- snooze (U2 / flow F1) ------------------------------------------------
// The voluntary twin of let-go: capture the active tab via the same pipeline,
// stamping the snooze schedule into the single pre-close store.put, then arm a
// per-item alarm for the return (clock schedules only — "when I'm back" is an
// untilStartup flag caught by the startup path).

// `tab` is the in-page snooze overlay's OWN tab (Chrome-set sender.tab — unforgeable,
// can't drift if the active tab changes while the picker is open). The popup path has
// no sender.tab, so it falls back to the tab behind the popup.
async function handleSnooze(preset, custom, tab) {
  await initIndex();
  if (!tab) tab = await getActiveTab();
  if (!tab) return;
  const schedule = snooze.resolve(preset, Date.now(), custom);
  const openTabs = await chrome.tabs.query({});
  const anchor = openTabs.find((t) => t.id === tab.id) || tab;
  const siblings = await computeSiblings(anchor, openTabs);
  const res = await capture.letGo(
    { id: tab.id, url: tab.url, title: tab.title, incognito: tab.incognito, discarded: tab.discarded, frozen: tab.frozen },
    await buildDeps(),
    Object.assign({ snoozeState: 'snoozed' }, schedule, siblings.length ? { siblings } : null),
  );
  if (res && res.record) {
    await persistSnapshot();
    await embedOnCapture(res.record); // semantic: snooze captures via the same pipeline
    if (typeof res.record.returnAt === 'number') createSnoozeAlarm(res.record.id, res.record.returnAt);
    maybePrune();
  }
}

// The snooze command opens the popup straight to the picker (the user always
// picks a time — never a silent default). The popup reads SNOOZE_INTENT_KEY.
const SNOOZE_INTENT_KEY = 'snoozeIntent';
async function openSnoozePicker() {
  const tab = await getActiveTab();
  // Prefer the in-page overlay (mirrors recall); fall back to the popup picker on
  // pages we can't inject into (chrome://, the board, the Web Store).
  if (tab && tab.url && exclusion.isInjectable(tab.url)) {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['lib/legacynames.js', 'overlay/snooze-overlay.js'] });
      return;
    } catch { /* fall through to popup fallback */ }
  }
  await session.set(SNOOZE_INTENT_KEY, true);
  // Clear the intent if the popup can't open, so it doesn't auto-show the picker
  // on a later unrelated popup open.
  try { await chrome.action.openPopup(); }
  catch { chrome.storage.session.remove(SNOOZE_INTENT_KEY).catch(() => {}); }
}

// --- snooze return lifecycle (U3 / flow F2, R9) --------------------------
// The guarantee that a snooze returns is the overdue sweep on every SW wake /
// startup; per-item alarms are best-effort timeliness only. A due timed snooze
// auto-reopens its tab (autoReopenDue); an untilStartup record, or a back-now
// click, still flips via flipBackNow. One serialized chain owns every state
// write, so a coincident alarm and sweep targeting the same record act once
// (idempotent — a record already cleared or back-now is skipped).

const SNOOZE_ALARM_PREFIX = 'snooze:';
const createSnoozeAlarm = (id, when) => Promise.resolve(chrome.alarms.create(SNOOZE_ALARM_PREFIX + id, { when })).catch(logErr);
const clearSnoozeAlarm = (id) => chrome.alarms.clear(SNOOZE_ALARM_PREFIX + id).catch(() => {});

// Every write to a record's snooze state (flip, re-snooze, reopen-clear) runs
// through this one chain, so a flip can't clobber a record the user just
// reopened or re-snoozed, and a coincident alarm + sweep flip exactly once.
let _snoozeChain = Promise.resolve();
function mutateSnooze(fn) {
  _snoozeChain = _snoozeChain.then(fn).catch(logErr);
  return _snoozeChain;
}

function flipBackNow(ids) {
  return mutateSnooze(async () => {
    let flipped = 0;
    for (const id of ids) {
      const rec = await store.get(id);
      if (rec && rec.snoozeState === 'snoozed') { await store.put(snooze.mark(rec, 'back-now'), { onEvict: dropEvictedVectors }); flipped += 1; }
    }
    if (flipped) { await persistSnapshot(); await bumpBadge(flipped); }
  });
}

// Timed snoozes auto-reopen at their return time (U3, refined 2026-06-18 after
// dogfood — a user-scheduled "this evening" should bring the tab back, not just
// surface it). Due web records reopen in the BACKGROUND (deduped, so no focus
// yank and no duplicate); the cap overflow + any non-web records fall back to a
// surfaced "back now" so a week-away gap can't dump every tab and nothing is lost.
// untilStartup ("when I'm back") still resolves to back-now via snoozeStartup.
const SNOOZE_AUTO_REOPEN_CAP = 8; // bounds a cold-start burst; the overflow waits in "back now"
const _reopening = new Set();     // record ids mid-reopen this SW life — dedups a coincident sweep

async function autoReopenDue(now) {
  const { reopen, backNow } = snooze.splitDue(await store.getAll(), now, SNOOZE_AUTO_REOPEN_CAP, exclusion.isWebUrl);
  // Claim with an in-memory flag rather than by clearing the record: the snooze
  // stays 'snoozed' until the open actually SUCCEEDS, so a failed open or an SW
  // kill mid-loop never silently drops the return — the next sweep retries (and
  // reopenUrl dedups against open tabs, so a retry focuses the already-open tab
  // instead of duplicating it). The flag stops a coincident alarm + init sweep
  // from opening the same tab twice within this SW life; it resets on SW restart.
  const claim = reopen.filter((r) => !_reopening.has(r.id));
  claim.forEach((r) => _reopening.add(r.id));
  if (claim.length) {
    const openTabs = await chrome.tabs.query({}).catch(() => []);
    for (const rec of claim) {
      try {
        await reopenUrl(rec.url, openTabs, { background: true });
        // Confirmed open → the snooze is consumed (it's a normal tab now). One get,
        // one put: clear the snooze and stamp lastAccessed (inline touch).
        await mutateSnooze(async () => {
          const fresh = await store.get(rec.id);
          if (fresh && fresh.snoozeState === 'snoozed') {
            const updated = snooze.mark(fresh, null);
            updated.lastAccessed = now;
            await store.put(updated, { onEvict: dropEvictedVectors });
            await persistSnapshot();
          }
        });
        notifyBoard('arrival');
      } catch (e) {
        logErr(e);
        await flipBackNow([rec.id]); // open failed → surface as "back now", don't lose it or retry-churn
      } finally {
        await clearSnoozeAlarm(rec.id);
        _reopening.delete(rec.id);
      }
    }
  }
  if (backNow.length) await flipBackNow(backNow.map((r) => r.id));
}

async function snoozeStartup() {
  try { await initIndex(); } catch (e) { logErr(e); } // re-arm + resolve must not hinge on a clean index load
  const all = await store.getAll().catch(() => []);
  for (const r of snooze.pendingClock(all)) createSnoozeAlarm(r.id, r.returnAt); // re-arm (persistAcrossSessions unreliable)
  await flipBackNow(snooze.pendingStartup(all).map((r) => r.id)); // resolve "when I'm back"
}

// After a restore (written by the board page straight into IndexedDB): rebuild the
// search index from the merged archive and re-arm clock snoozes. "When I'm back"
// snoozes wait for the next startup as always — a restore is not a restart.
async function afterRestore() {
  const all = await store.getAll();
  search.buildFrom(all);
  await persistSnapshot();
  for (const r of snooze.pendingClock(all)) createSnoozeAlarm(r.id, r.returnAt);
  return { ok: true, pages: all.length };
}

// --- semantic recall: per-page vector lifecycle (U3) ---------------------
// One model-version-tagged vector per canonical page, embedded at let-go and via
// a resumable backfill on opt-in, dropped at every record-deletion + eviction
// chokepoint, purged on opt-out. The EMBEDDING model itself (and the verified
// asset-hash that tags each vector) is loaded by U4 — until then `_semantic`
// stays null and every vector op no-ops, so off-by-default users pay nothing.

const SEMANTIC_KEY = 'semanticEnabled';
const VECTOR_CURSOR_KEY = 'vectorBackfillCursor';
const VECTOR_BACKFILL_BATCH = 25;
const SEMANTIC_TOPK = 30;        // cosine candidates per query (bounded ~20-50, U5)
const RECALL_RESULT_CAP = 30;    // final list cap AFTER the semantic union+blend

// Set by U4 once the verified model is loaded: { embed(text)->Float32Array,
// cosine(a,b)->number, modelVersion }. modelVersion is the VERIFIED ASSET HASH of
// the loaded bytes (passed in by U4 — never an invented source constant), so a
// vector can never be tagged a version it wasn't embedded with. `cosine` is the
// pure embed.js vector-distance fn (used by the U5 query-time top-K scan; pairs
// with `embed`). Stays null while semantic is off or the model hasn't loaded; the
// holder is in-memory and re-populated by U4 on each SW wake (the enable flag is
// persistent, the loaded model is not).
let _semantic = null;
function setSemanticModel(model) { _semantic = model || null; }

// The `_semantic` seam U5 consumes: bind the parsed model (matrix/dim/tokenizer)
// into the embed-lib closures the rest of the SW calls by name. `embed(text)`
// curries the loaded matrix so callers (query-time top-K, embed-on-capture,
// backfill) never thread the matrix; `cosine` is the pure vector-distance fn;
// `modelVersion` is the VERIFIED ASSET HASH that tags every vector (U3/U4).
function semanticSeam(model) {
  return {
    embed: (text) => embed.embed(text, { matrix: model.matrix, dim: model.dim, tokenizer: model.tokenizer }),
    cosine: embed.cosine,
    modelVersion: model.modelVersion,
  };
}

// Load the verified model FROM Cache Storage into the in-memory seam. The page
// owns the DOWNLOAD (document-lifetime + progress); the SW owns the in-memory
// PARSED matrix for its own use (query-embed, embed-on-capture, backfill), so it
// re-reads + re-verifies the cached bytes here on each SW wake (the enable flag is
// persistent, the parsed model is not). A cache miss (evicted / never downloaded)
// returns false and leaves _semantic null — the caller surfaces the evicted state
// and recall stays keyword-only. Idempotent: a no-op if already loaded this life.
async function loadSemanticModel() {
  if (_semantic) return true;
  let model;
  try { model = await modelasset.loadFromCache(); }
  catch (e) { logErr(e); return false; }
  if (!model) return false; // evicted / not yet downloaded — keyword fallback
  setSemanticModel(semanticSeam(model));
  return true;
}

const isSemanticEnabled = async () => (await local.get(SEMANTIC_KEY)) === true;
// Ready = the user opted in AND the model is loaded this SW life. Vector WRITES
// gate on ready; vector DROPS (forget/blocklist/evict) do NOT — a page's vector
// must be droppable even with the model unloaded, so dropVectorDeps omits embed.
async function isSemanticReady() {
  return _semantic != null && (await isSemanticEnabled());
}

// The injected accessors lib/vectorstore.js + lib/blocklist.js receive. The
// embed fn + modelVersion are present only when the model is loaded (writes);
// the IDB accessors + canonicalKeyOf are always present (drops never need embed).
function vectorDeps(withEmbed) {
  const deps = {
    withVectorStore: store.withVectorStore,
    reqToPromise: store.reqToPromise,
    canonicalKeyOf: cluster.originPathKey,
  };
  if (withEmbed && _semantic) {
    deps.embed = _semantic.embed;
    // listKeys/recordExists/loadCursor/saveCursor power the resumable backfill.
    deps.listKeys = async () => (await store.getAll())
      .filter((r) => r.url && !r.contentLess && r.content)
      .map((r) => ({ key: cluster.originPathKey(r.url), url: r.url, text: r.content }));
    deps.recordExists = async (key) => (await store.getByCanonicalKey(key)) != null;
    deps.loadCursor = async () => (await local.get(VECTOR_CURSOR_KEY)) || 0;
    deps.saveCursor = (c) => local.set(VECTOR_CURSOR_KEY, c);
  }
  return deps;
}
const dropVectorDeps = () => vectorDeps(false);

// Embed-on-capture: after a record is stored on letGo, embed its readable text
// and store the vector (overwriting any prior vector for the same canonical key
// — a re-let-go newest-wins). A content-less / floor record has nothing to embed
// AND must not keep a stale vector from a prior content-ful capture of the same
// page (e.g. the page is now blocklisted/discarded) — so DROP any existing vector
// in that case (§7: no scrubbed-content vector stays searchable). Best-effort: a
// vector miss degrades that page to keyword (backfill recovers it), never an error.
async function embedOnCapture(record) {
  if (!record || !record.url) return;
  if (!(await isSemanticReady())) return;
  try {
    const key = cluster.originPathKey(record.url);
    if (record.contentLess || !record.content) {
      if (key) await vectorstore.deleteKey(dropVectorDeps(), key);
      return;
    }
    // capture.letGo ran its blocklist check at let-go START; a host blocklisted
    // (or this page forgotten) DURING the capture would otherwise get a fresh
    // searchable vector here, AFTER retroactivePurge/forget already ran (§7). So
    // re-check the CURRENT blocklist and that the record still exists right now:
    // if the host is now blocklisted or the record is gone, drop any vector and
    // skip embedding rather than re-creating searchable content.
    const cls = exclusion.classify({ url: record.url, incognito: false }, await getUserBlocklist());
    const stillIndexed = cls.kind === 'extractable' && (key ? (await store.getByCanonicalKey(key)) != null : false);
    if (!stillIndexed) {
      if (key) await vectorstore.deleteKey(dropVectorDeps(), key);
      return;
    }
    await vectorstore.embedAndPut(vectorDeps(true), record.url, record.content, _semantic.modelVersion);
  } catch (e) { logErr(e); }
}

// The onEvict(records) callback store.prune/quotaPrune fire with the FULL evicted
// records — resolve each record's url->canonical key and drop its vector, so an
// LRU/byte-budget eviction (cold-start sweep OR the in-put() quota path) leaves
// no orphan vector. Drops never need the model loaded.
async function dropEvictedVectors(records) {
  const deps = dropVectorDeps();
  for (const r of records || []) {
    try {
      if (r && r.url) {
        const key = cluster.originPathKey(r.url);
        if (key) await vectorstore.deleteKey(deps, key);
      }
    } catch (e) { logErr(e); }
  }
}

// The record-bearing store wrapper every let-go / snooze-state put goes through:
// its put carries onEvict so a quota-pressure eviction during the write drops the
// evicted pages' vectors too (no orphan vector survives the in-put() quota path).
// Delegates every other store method untouched.
const storeWithEvict = Object.assign(Object.create(store), {
  put: (record) => store.put(record, { onEvict: dropEvictedVectors }),
});

// Resumable, idempotent backfill (opt-in): embed every indexed page lacking a
// current-version vector, advancing a persisted cursor so an SW kill resumes
// rather than restarts. Serialized behind one chain so a coincident re-trigger
// (cold start + a settings re-enable) can't run two passes over the same cursor.
// Loops batch-by-batch to completion; each batch re-checks record existence at
// embed time (a concurrently-forgotten page gets no re-created vector).
//
// A generation token, bumped by semanticPurge, fences a concurrent opt-out: the
// in-flight pass snapshots the token (and the modelVersion) BEFORE the loop and
// re-checks at the TOP of each batch — a purge mid-pass breaks the loop so no
// batch re-writes vectors AFTER clear() (R8 residue) and the next iteration can't
// throw on a now-null _semantic.modelVersion.
let _backfillChain = Promise.resolve();
let _semanticGeneration = 0;
function runVectorBackfill() {
  _backfillChain = _backfillChain.then(async () => {
    if (!(await isSemanticReady())) return;
    const gen = _semanticGeneration;            // snapshot: a purge bumps this
    const modelVersion = _semantic.modelVersion; // snapshot: a purge nulls _semantic
    const deps = vectorDeps(true);
    // Snapshot the page list ONCE per pass (not a getAll() per batch); the cursor
    // design already assumes a stable list across resumes.
    const pages = await deps.listKeys();
    let guard = 0; // bound the loop defensively; one batch advances the cursor each pass
    let res;
    do {
      // A concurrent semanticPurge (opt-out) bumped the generation or cleared the
      // model — stop before this batch re-populates the just-cleared store.
      if (_semanticGeneration !== gen || _semantic == null) break;
      res = await vectorstore.backfill(deps, {
        modelVersion, batchSize: VECTOR_BACKFILL_BATCH, pages,
      });
      guard += 1;
    } while (res && !res.done && guard < 100000);
  }).catch(logErr);
  return _backfillChain;
}

// The meaning-match rows for a query (U5). Returns [] — the silent keyword-only
// fallback — whenever semantic is off, the model isn't loaded this SW life, or
// ANY step throws (a bad query embed, a store read error): recall must never
// error or degrade because semantic is on (R3). When ready: embed the raw query
// IN THE SW (local; the string crossed the page↔SW IPC boundary, never a network
// channel), cosine top-K over the per-page vectors, resolve each candidate's
// canonical key back to its store record via the O(1) canonical-key index, and
// build a finished meaning-match row. A candidate whose record was evicted
// (getByCanonicalKey -> null) is dropped without error.
async function semanticCandidates(queryText) {
  try {
    if (!queryText) return [];
    // Lazy-load on a bare SW wake: a recall query can wake the worker without
    // onStartup firing, so the seam may be empty even though the user opted in and
    // the asset is cached. Load it here so the FIRST query after a wake is already
    // semantic (not keyword-only until something else triggers the load). Cheap +
    // idempotent — a no-op once loaded; a cache miss leaves it keyword-only.
    if (!_semantic && (await isSemanticEnabled())) { await loadSemanticModel(); runVectorBackfill(); }
    if (!(await isSemanticReady())) return [];
    if (typeof _semantic.embed !== 'function' || typeof _semantic.cosine !== 'function') return [];
    const queryVec = _semantic.embed(queryText);
    if (!queryVec) return [];
    const deps = {
      withVectorStore: store.withVectorStore,
      reqToPromise: store.reqToPromise,
      cosine: _semantic.cosine,
    };
    const hits = await vectorstore.topK(deps, queryVec, SEMANTIC_TOPK, _semantic.modelVersion);
    // Resolve every hit's key->record in PARALLEL (independent readonly txns) —
    // 30 serial IDB gets per keystroke was the per-query cost; Promise.all collapses
    // it to one round of concurrent reads. A candidate whose record was evicted
    // between embed and resolve resolves to null and is dropped silently.
    const recs = await Promise.all(hits.map((h) => store.getByCanonicalKey(h.key)));
    const rows = [];
    for (let i = 0; i < hits.length; i++) {
      const rec = recs[i];
      if (!rec) continue;
      rows.push(recallrank.semanticRow(rec, hits[i].score));
    }
    return rows;
  } catch (e) {
    logErr(e);
    return [];
  }
}

// Opt-out (U6 confirms the destructive intent first): clear the persisted enable
// flag, drop EVERY vector + the backfill cursor, and forget the loaded model. The
// cached model asset itself is U4's to remove. Leaves no semantic residue (R8).
//
// Fences a concurrent backfill: bump the generation token FIRST (so an in-flight
// pass breaks at its next batch boundary instead of re-writing vectors), then
// drain the backfill chain before clear() so no batch can re-populate the store
// AFTER it's been cleared.
async function semanticPurge() {
  _semanticGeneration += 1;                 // signal any in-flight backfill to stop
  setSemanticModel(null);                   // its top-of-batch gate also sees this
  try { await _backfillChain; } catch { /* a failed pass still drained */ }
  try { await vectorstore.clear(dropVectorDeps()); } catch (e) { logErr(e); }
  await local.set(VECTOR_CURSOR_KEY, 0);
}

// The page polls this to drive its settings state machine (U6):
//   enabled — the persistent opt-in flag
//   ready   — model loaded into the seam this SW life (semantic actually live)
//   cached  — the verified asset is present in Cache Storage (re-loadable on wake)
// The EVICTED state is `enabled && !cached`: the user opted in but the browser
// dropped the bucket, so the page offers a re-download. `enabled && cached && !ready`
// is the cold-wake window — and a bare NTP open (no recall query) never triggers
// the lazy load semanticCandidates does, so without help this read would report
// "preparing" forever and the page's poll would spin. Opportunistically load the
// cached model here (idempotent) so the poll converges to ready on its own.
async function semanticState() {
  let cached = false;
  try { cached = await modelasset.isCached(); } catch (e) { logErr(e); }
  const enabled = await isSemanticEnabled();
  if (enabled && cached && _semantic == null) {
    if (await loadSemanticModel() && await isSemanticReady()) runVectorBackfill();
  }
  return { enabled, ready: await isSemanticReady(), cached };
}

// Persist opt-in intent. The model DOWNLOAD runs in the new-tab PAGE (U4); the
// page then sends `semantic-loaded`, which loads the cached bytes into the SW seam
// and kicks the backfill. If a model is ALREADY loaded this SW life (a re-enable),
// load + backfill immediately so the page doesn't have to re-download.
async function semanticEnable() {
  await local.set(SEMANTIC_KEY, true);
  if (await loadSemanticModel() && await isSemanticReady()) runVectorBackfill();
  return semanticState();
}

// The page reports the model is downloaded + cached (U6, after modelasset.ensureModel
// resolves). Persist intent, load the verified bytes into the seam from Cache Storage,
// and start the resumable backfill — the one continuous "preparing…" the page shows
// spans download→verify→this backfill. Returns state so the page can settle its UI.
async function semanticLoaded() {
  await local.set(SEMANTIC_KEY, true);
  const loaded = await loadSemanticModel();
  if (loaded && await isSemanticReady()) runVectorBackfill();
  return semanticState();
}

async function semanticDisable() {
  await local.set(SEMANTIC_KEY, false);
  await semanticPurge();
  return semanticState();
}

// Cold-start: if the user opted in AND the asset survived in Cache Storage, re-load
// it into the seam (the parsed model doesn't persist across SW kills) and resume the
// backfill (a prior pass may have been interrupted; it's idempotent + cursor-resumable).
// If the asset was evicted, _semantic stays null and recall is keyword-only until the
// page's settings surface offers a re-download (the evicted state). Best-effort — a
// failure here must never block the index load or the auto-sweep.
async function semanticStartup() {
  try {
    if (!(await isSemanticEnabled())) return;
    if (await loadSemanticModel() && await isSemanticReady()) runVectorBackfill();
  } catch (e) { logErr(e); }
}

// Retention (R21): age + LRU + byte-budget, triggered when storage crosses
// ~75% of quota. After eviction the index is rebuilt from the (smaller) store.
const RETENTION_MAX_AGE_MS = 180 * 86400000; // 180 days
async function maybePrune() {
  try {
    await pruneStaleSignal(Date.now()); // bound signal growth on the let-go cadence too, not only cold start
    if (!(await store.shouldPrune({ threshold: 0.75 }))) return;
    const { quota = 0 } = (await navigator.storage.estimate()) || {};
    const maxBytes = quota ? Math.floor(quota * 0.6) : undefined;
    // onEvict drops each evicted page's vector — no orphan vectors survive a prune.
    const removed = await store.prune({ maxAgeMs: RETENTION_MAX_AGE_MS, maxBytes, onEvict: dropEvictedVectors });
    if (removed) { search.buildFrom(await store.getAll()); await persistSnapshot(); }
  } catch { /* best-effort; never blocks a let-go */ }
}

function showUndoNotification(record) {
  const title = titles.cleanTitle(record.title || record.url || 'page', record.host || '');
  chrome.notifications.create('kept-undo:' + record.id, {
    type: 'basic',
    iconUrl: 'icons/icon48.png',
    title: 'Let go',
    message: title || record.url || 'page',
    buttons: [{ title: 'Undo' }],
    requireInteraction: false,
    silent: true,
  }, () => void chrome.runtime.lastError);
}

async function handleUndo(recordId) {
  await initIndex();
  const pending = await capture.readPending(session);
  const entry = pending.find((p) => p.recordId === recordId);
  if (!entry || entry.expiry <= Date.now()) return; // grace window elapsed -> archive is final
  await capture.undo(recordId, await buildDeps());
  await persistSnapshot();
}

// --- passive dwell/revisit signal (U9) -----------------------------------
// Consumed by nothing in slice 1; banks data for slice 2. Gate-before-write.

// Revisits that mark a load-bearing, often-returned page — the strong intent signal (§4):
// frequency, not duration. Surfaced as the "often revisited" marker in recall.
const FREQUENT_REVISITS = 3;

// The signal lives one row per URL in IndexedDB (lib/signalstore.js). It used to be
// ONE chrome.storage.local blob, rewritten whole — and broadcast to every open board
// via storage.onChanged — on every tab switch; that blob is imported once, then removed.
const LEGACY_SIGNAL_KEY = 'signal';
const signalDeps = { withSignalStore: store.withSignalStore, reqToPromise: store.reqToPromise };

let _signalReady = null;
function signalReady() {
  if (_signalReady) return _signalReady;
  const p = signalstore.migrateLegacy(signalDeps, {
    getLegacy: () => local.get(LEGACY_SIGNAL_KEY),
    removeLegacy: () => chrome.storage.local.remove(LEGACY_SIGNAL_KEY),
  });
  // Don't memoize a rejection — the legacy blob is kept, so the next caller retries.
  p.catch(() => { if (_signalReady === p) _signalReady = null; });
  _signalReady = p;
  return p;
}

// Serialize every signal read-modify-write (tab switches, forget/undo/purge, prune):
// focus and activation events fire together, and an interleaved save would drop
// one of them — or resurrect a row another path just deleted.
let _signalChain = Promise.resolve();
function withSignal(fn) {
  const run = _signalChain.then(signalReady).then(fn);
  _signalChain = run.catch(() => {});
  return run;
}

// The whole map, for recall, sweeps and forget/undo/purge. saveAll writes only the diff.
const loadDurable = async () => { await signalReady(); return signalstore.loadAll(signalDeps); };
// Only the rows for these addresses — a restore of many tabs must not scan the whole store per tab.
const loadDurableFor = async (urls) => { await signalReady(); return signalstore.load(signalDeps, (urls || []).filter(Boolean)); };
const saveDurable = (durable) => signalstore.saveAll(signalDeps, durable);

// Load → mutate → save the whole map on the signal chain (forget/undo/purge).
function withDurable(mutate) {
  return withSignal(async () => {
    const durable = await loadDurable();
    const result = await mutate(durable);
    await saveDurable(durable);
    return result;
  });
}

// Bound signal growth (U8): age out URLs not foregrounded within the window —
// forget alone never fires for visited-but-kept URLs, so the rows would grow forever.
// Runs on cold start (initIndex) and at storage pressure (maybePrune); both recur.
const SIGNAL_RETENTION_MAX_AGE_MS = RETENTION_MAX_AGE_MS; // same 180-day window as the store
function pruneStaleSignal(now) {
  return withSignal(() => signalstore.pruneStale(signalDeps, now, SIGNAL_RETENTION_MAX_AGE_MS));
}

// The hot path touches only the rows this event can change: the page losing focus
// (its dwell is flushed) and the page gaining it. An untrackable page (incognito,
// blocklisted, restricted) is never even looked up — gate before any read or write.
async function applyForeground(tab) {
  if (!tab) return;
  await withSignal(async () => {
    const active = await session.get('signalActive');
    const userBlocklist = await getUserBlocklist();
    const tracked = signal.trackable(tab, exclusion.classify, userBlocklist);
    const urls = [active && active.url, tracked ? tab.url : null];
    const durable = await signalstore.load(signalDeps, urls);
    const next = signal.activate(
      { url: tab.url, incognito: tab.incognito }, Date.now(),
      { classify: exclusion.classify, userBlocklist, active, durable },
    );
    await signalstore.save(signalDeps, next.durable, urls);
    await session.set('signalActive', next.active);
  });
}

async function applyBlur() {
  await withSignal(async () => {
    const active = await session.get('signalActive');
    const urls = [active && active.url];
    const durable = await signalstore.load(signalDeps, urls);
    const next = signal.blur(Date.now(), { active, durable });
    await signalstore.save(signalDeps, next.durable, urls);
    await session.set('signalActive', next.active);
  });
}

// --- per-tab state (U1) --------------------------------------------------
// Open-tab timing/engagement, in chrome.storage.session: it survives SW
// termination but clears on browser restart — restored tabs get their age back
// from tabFirstSeen (local) and their last view from the durable signal (§2.2).

const TABSTATE_KEY = 'tabstate';
const STARTUP_KEY = 'startupAt';
const STARTUP_GRACE_MS = 30000;   // tabs created within 30s of startup ≈ restored
const BURST_WINDOW_MS = 1500;     // dense opener-less creations ≈ open-all-bookmarks
const BURST_MIN_CLUSTER = 5;

const loadTabstate = async () => (await session.get(TABSTATE_KEY)) || tabstate.emptyState();
const saveTabstate = (s) => session.set(TABSTATE_KEY, s);

// Clocks survive restarts (spec §2.2): address → first time it was seen OPEN. Local
// (survives restart), pruned every sweep to the addresses still open — never grows.
const FIRST_SEEN_KEY = 'tabFirstSeen';
// A dirty (unsaved-input) report per address, kept across restart and update: tabstate
// lives in session storage, so without this an unloaded restored tab would look clean
// while the browser is about to restore its draft. Pruned with tabFirstSeen.
const DIRTY_MARKS_KEY = 'tabDirtyMarks';
const loadLocalMap = async (key) => (await local.get(key)) || {};
const loadFirstSeen = () => loadLocalMap(FIRST_SEEN_KEY);
const loadDirtyMarks = () => loadLocalMap(DIRTY_MARKS_KEY);
let _localMapChain = Promise.resolve();
function mutateLocalMap(key, mutator) {
  _localMapChain = _localMapChain.then(async () => {
    const m = await loadLocalMap(key);
    if (await mutator(m)) await local.set(key, m);
  }).catch(logErr);
  return _localMapChain;
}

// Gate before write (like the signal store): only with auto-let-go on, only for a page
// Kept could ever capture — never a blocklisted / sensitive / restricted address.
async function noteSeen(url) {
  if (!url || !(await isAutoEnabled())) return;
  if (exclusion.classify({ url, incognito: false }, await getUserBlocklist()).kind !== 'extractable') return;
  await mutateLocalMap(FIRST_SEEN_KEY, (fs) => tabstate.noteFirstSeen(fs, url, Date.now(), cluster.originPathKey));
}

// Serialize per-tab store mutations. Many listeners (onCreated/onActivated/
// onUpdated/onRemoved + dirty reports) read-modify-write one shared session
// object; without serialization a stale save could revert dirty:true→false or
// drop an activation, wrongly auto-closing a tab the user still cares about.
let _tabstateChain = Promise.resolve();
function mutateTabstate(mutator) {
  _tabstateChain = _tabstateChain.then(async () => {
    const s = await loadTabstate();
    await mutator(s);
    await saveTabstate(s);
  }).catch(logErr);
  return _tabstateChain;
}

async function stampCreated(tab) {
  if (!tab || tab.id == null) return;
  const startupAt = await session.get(STARTUP_KEY);
  // The restore context is only needed while a session restore is happening — don't
  // scan the durable signal on every ordinary new tab.
  const restoring = startupAt != null && (Date.now() - startupAt) <= STARTUP_GRACE_MS;
  const restoreCtx = restoring
    ? { firstSeen: await loadFirstSeen(), lastActiveAt: (await loadDurableFor([tab.url])).lastActiveAt || {}, keyOf: cluster.originPathKey }
    : null;
  await mutateTabstate((s) => {
    tabstate.recordCreated(s, tab.id, Date.now(), {
      openerTabId: tab.openerTabId, host: tab.url, startupAt,
      startupGraceMs: STARTUP_GRACE_MS, burstWindowMs: BURST_WINDOW_MS, burstMinCluster: BURST_MIN_CLUSTER,
    });
    // Only a restored tab inherits its pre-restart clock — a brand-new tab never does,
    // even if an older tab with the same address is open (Review Focus 3).
    if (restoreCtx && s[tab.id].burst === 'restore' && tab.url) tabstate.restoreFrom(s[tab.id], tab.url, restoreCtx);
  });
  if (tab.url) await noteSeen(tab.url);
}

// The tab in front ({ tabId, since }), or null while the browser is unfocused. A tab's
// clock is stamped when it LEAVES the front, and only if it stayed signal.VISIT_MS —
// so a glance never resets it (the front tab itself is never let go meanwhile).
const FRONT_KEY = 'frontTab';
async function setFront(tab) {
  await mutateTabstate(async (s) => {
    const now = Date.now();
    tabstate.leaveFront(s, await session.get(FRONT_KEY), now, signal.VISIT_MS);
    await session.set(FRONT_KEY, (tab && tab.id != null) ? { tabId: tab.id, since: now } : null);
  });
}

const stampHost = (tabId, url) => mutateTabstate((s) => tabstate.setHost(s, tabId, url)).then(() => noteSeen(url));

async function writeDirty(tabId, dirty) {
  await mutateTabstate((s) => tabstate.setDirty(s, tabId, dirty));
  let url = '';
  try { url = (await chrome.tabs.get(tabId)).url || ''; } catch { return; }
  const k = url ? cluster.originPathKey(url) : '';
  if (!k) return;
  await mutateLocalMap(DIRTY_MARKS_KEY, (m) => {
    if (dirty === true) { if (m[k]) return false; m[k] = true; return true; }
    if (!m[k]) return false;
    delete m[k];
    return true;
  });
}

async function purgeTab(tabId) {
  await mutateTabstate(async (s) => {
    tabstate.deleteByTabId(s, tabId);
    const front = await session.get(FRONT_KEY);
    if (front && front.tabId === tabId) await session.set(FRONT_KEY, null);
  });
  await releaseClose(tabId); // a closed tab's auto-close claim is done
}

// Inject the dirty-tracker (U3) while the tab is alive so we know its unsaved-
// input state even after it's discarded. Gate-before-injection (R11): the
// content script never lands on an incognito/blocklisted/restricted page. Only
// runs when auto-let-go is enabled (host access granted).
async function maybeInjectDirty(tab) {
  if (!tab || tab.id == null || !tab.url) return;
  if (!(await isAutoEnabled())) return;
  const cls = exclusion.classify({ url: tab.url, incognito: tab.incognito }, await getUserBlocklist());
  if (cls.kind !== 'extractable') return;
  const target = { tabId: tab.id };
  try {
    const load = await trackerLoadId();
    await chrome.scripting.executeScript({ target, func: (id) => { window.__keptTrackerLoad = id; }, args: [load] });
    await chrome.scripting.executeScript({ target, files: ['content/dirty-tracker.js'] });
  } catch { /* host not granted / page refused — leave the tab 'unknown' (fail safe) */ }
}

// Session storage clears on every reload/update, so this id names one extension load and
// outlives the worker's idle restarts within it.
// Memoized so the parallel injections below agree on one id.
const TRACKER_LOAD_KEY = 'trackerLoadId';
let _trackerLoad = null;
function trackerLoadId() {
  _trackerLoad = _trackerLoad || (async () => {
    const have = await session.get(TRACKER_LOAD_KEY);
    if (have) return have;
    const id = crypto.randomUUID();
    await session.set(TRACKER_LOAD_KEY, id);
    return id;
  })();
  _trackerLoad.catch(() => { _trackerLoad = null; });
  return _trackerLoad;
}

// The tracker is normally injected when a page finishes loading. Tabs already loaded
// when Kept starts (install, update, reload) or when auto-let-go is switched on never
// fire that event, so without this they stay 'unknown' — and are never let go.
// In parallel and skipping frozen tabs: an injection into a frozen page waits until it
// thaws, and must not hold up the rest.
async function trackOpenTabs() {
  const tabs = await chrome.tabs.query({ status: 'complete', discarded: false });
  await Promise.all(tabs.filter((t) => !t.frozen).map((t) => maybeInjectDirty(t)));
}

// --- auto-let-go enablement (U2) -----------------------------------------
// Auto-let-go is OFF until the user grants broad host access via an in-context
// gesture (the popup calls chrome.permissions.request — see U8). The blocklist
// gate still runs in code regardless of the grant. The persisted enabled flag
// is cleared if the host permission is ever revoked, so the ambient surface
// never claims "on" while the sweep is actually dead.

const AUTO_KEY = 'autoEnabled';
const EAGERNESS_KEY = 'autoEagerness';   // 'timid' | 'balanced' | 'bold' (U3); default balanced = 3 days
const ALARM_NAME = 'auto-sweep';
const SWEEP_PERIOD_MIN = 5;
const SWEEP_CLOSE_CAP = 5;   // a backlog drains over ~an hour, never 40 tabs at once (spec §2.3)
const HOST_ACCESS = { origins: ['<all_urls>'] };

const isAutoEnabled = async () => (await local.get(AUTO_KEY)) === true;
const getEagerness = async () => {
  try { const v = await local.get(EAGERNESS_KEY); return (typeof v === 'string') ? v : eagerness.DEFAULT; }
  catch { return eagerness.DEFAULT; }   // a storage read failure must not abort the sweep
};
const hasHostAccess = () => chrome.permissions.contains(HOST_ACCESS).catch(() => false);

function ensureAutoAlarm() {
  Promise.resolve(chrome.alarms.create(ALARM_NAME, { periodInMinutes: SWEEP_PERIOD_MIN })).catch(logErr);
}
const clearAutoAlarm = () => chrome.alarms.clear(ALARM_NAME).catch(() => {});

async function autoState() {
  return { enabled: await isAutoEnabled(), granted: await hasHostAccess(), eagerness: await getEagerness() };
}

// Persist the eagerness label (validated against the lib's known levels); a bolder
// or timider setting just changes the staleness window the next sweep reads.
async function setAutoEagerness(level) {
  if (!eagerness.LEVELS.some((l) => l.key === level)) return { ok: false, ...(await autoState()) };
  try { await local.set(EAGERNESS_KEY, level); }
  catch { return { ok: false, ...(await autoState()) }; }   // report the real state, not a silent snap-back
  return { ok: true, ...(await autoState()) };
}

// The popup obtained the grant in its own click handler; here we persist intent
// and arm the sweep. Refuse to enable without the grant (defensive).
async function autoEnable() {
  if (!(await hasHostAccess())) return { ok: false, ...(await autoState()) };
  await local.set(AUTO_KEY, true);
  ensureAutoAlarm();
  trackOpenTabs().catch(logErr);
  return { ok: true, ...(await autoState()) };
}

async function autoDisable() {
  await local.set(AUTO_KEY, false);
  await clearAutoAlarm();
  // Nothing is judged while off, so keep no address log: first-seen + dirty marks go.
  await mutateLocalMap(FIRST_SEEN_KEY, (m) => { const had = Object.keys(m).length > 0; for (const k of Object.keys(m)) delete m[k]; return had; });
  await mutateLocalMap(DIRTY_MARKS_KEY, (m) => { const had = Object.keys(m).length > 0; for (const k of Object.keys(m)) delete m[k]; return had; });
  return { ok: true, ...(await autoState()) };
}

// --- auto-let-go sweep (U5) ----------------------------------------------
// Thresholds are deferred to dogfooding (CONTEXT §5a); these are conservative
// defaults. The sweep is the only place tabs auto-close, and it is gated three
// ways: the host grant, the user's enable flag, and a minimum-observation bar
// so we never calibrate against an empty signal store.

const DWELL_FLOOR_MS = 60000;           // < 60s total foreground = low investment
const ACTIVATION_FLOOR = 3;             // returned to ≥ 3 times = engaged (URL-stable)
const MIN_OBSERVED_URLS = 20;           // signal must have banked this many URLs first
const AUTOCLOSING_KEY = 'autoClosing';
const BADGE_KEY = 'autoBadge';
const PROTECTION_KEY = 'protection';
const autoInFlight = new Set();

const loadProtection = async () => (await local.get(PROTECTION_KEY)) || protection.emptyState();
const saveProtection = (s) => local.set(PROTECTION_KEY, s);

async function meetsObservationBar() {
  await signalReady();
  return (await signalstore.count(signalDeps)) >= MIN_OBSERVED_URLS;
}

function projectTab(t) {
  return {
    id: t.id, url: t.url, title: t.title, incognito: t.incognito,
    discarded: t.discarded, frozen: t.frozen, audible: t.audible, pinned: t.pinned, status: t.status, active: t.active,
  };
}

// `staleWindowMs` is pre-read by the sweep from the eagerness setting (U3) and
// threaded in; defaults to the eagerness DEFAULT (3 days), the single source of
// truth, so any other caller stays safe and can't drift from the lib.
function eligDeps(signalMap, blocklist, protState, staleWindowMs = eagerness.toWindowMs(eagerness.DEFAULT), dirtyMarks = {}) {
  return {
    dirtyMarked: (url) => !!(url && dirtyMarks[cluster.originPathKey(url)]),
    tabstate,
    signal: signalMap,
    isProtected: (host) => protection.isProtected(protState, host),
    classify: exclusion.classify,
    userBlocklist: blocklist,
    now: Date.now(),
    staleWindowMs,
    dwellFloorMs: DWELL_FLOOR_MS,
    activationFloor: ACTIVATION_FLOOR,
  };
}

// Persisted close-claim: the in-memory autoInFlight Set dies with the SW, so a
// sweep interrupted mid-close could re-evaluate the same surviving tab on the
// next alarm and double-write. The session claim survives termination.
async function claimClose(id, url) {
  const m = (await session.get(AUTOCLOSING_KEY)) || {};
  if (m[id] != null) return false;
  m[id] = url; await session.set(AUTOCLOSING_KEY, m);
  return true;
}
async function releaseClose(id) {
  const m = (await session.get(AUTOCLOSING_KEY)) || {};
  if (m[id] != null) { delete m[id]; await session.set(AUTOCLOSING_KEY, m); }
}

// All badge mutations go through one chain — auto-close, snooze returns, and the
// popup-open clear are all read-modify-write on the shared BADGE_KEY.
let _badgeChain = Promise.resolve();
function bumpBadge(n) {
  _badgeChain = _badgeChain.then(async () => {
    const total = ((await session.get(BADGE_KEY)) || 0) + n;
    await session.set(BADGE_KEY, total);
    chrome.action.setBadgeBackgroundColor({ color: '#9aa0a6' }).catch(() => {});
    chrome.action.setBadgeText({ text: total ? String(total) : '' }).catch(() => {});
  }).catch(logErr);
  return _badgeChain;
}
function clearBadge() {
  _badgeChain = _badgeChain.then(async () => {
    await session.set(BADGE_KEY, 0);
    chrome.action.setBadgeText({ text: '' }).catch(() => {});
  }).catch(logErr);
  return _badgeChain;
}

// Re-check ONE candidate against LIVE state (R6) and, if still a zombie,
// capture-then-close via the reused letGo. R10: only count it closed if a
// record actually persisted.
// `opts.verdict(projected, deps)` re-checks closeability immediately before the close
// (R6). Singles pass the full classify; thread members pass only the never-touch gate.
async function autoCloseOne(id, deps, opts) {
  const { siblings, staleWindowMs, verdict, extra, onRecord } = opts;
  if (autoInFlight.has(id)) return false;
  let live;
  try { live = await chrome.tabs.get(id); } catch { return false; } // tab already gone
  const tstate = await loadTabstate();
  let rec = tstate[id];
  // Tab-id reuse guard: if our record's host no longer matches the live tab,
  // an onRemoved+onCreated pair was missed (SW asleep) and a new tab inherited
  // the id — treat it as unobserved (drop the record) so a stale zombie verdict
  // can't carry over to a tab the user just opened.
  if (rec && rec.host && live.url && tabstate.hostOf(live.url) !== rec.host) rec = undefined;
  const signalMap = await loadDurable();
  const blocklist = await getUserBlocklist();
  const protState = await loadProtection();
  const d = { rec, ...eligDeps(signalMap, blocklist, protState, staleWindowMs, await loadDirtyMarks()) };
  const ok = verdict ? verdict(projectTab(live), d) : eligibility.classify(projectTab(live), d) === 'zombie';
  if (!ok) return false;
  if (!(await claimClose(id, live.url))) return false;
  autoInFlight.add(id);
  try {
    const base = (siblings && siblings.length) ? { autoClosed: true, siblings } : { autoClosed: true };
    const res = await capture.letGo(projectTab(live), deps, Object.assign(base, extra || {}));
    if (!res || !res.record) { await releaseClose(id); return false; } // nothing persisted → retry later
    await embedOnCapture(res.record); // semantic: auto-closed pages embed too (no-op when off)
    // letGo's closeTab swallows errors (so a capture stays reversible even if the
    // close throws). Confirm the tab is actually gone before counting it: on a
    // real chrome.tabs.remove failure the page is captured but still open, so we
    // keep the claim (no re-capture churn), skip the badge/puff, and leave it open.
    const gone = await chrome.tabs.get(id).then(() => false).catch(() => true);
    if (gone) { await releaseClose(id); if (onRecord) onRecord(res.record); return true; }
    return false;
  } catch (e) {
    await releaseClose(id);
    throw e;
  } finally {
    autoInFlight.delete(id);
  }
}

const THREAD_UNDO_KEY = 'threadUndo';

// Settle one cold thread (spec §3.3): every member that passes the never-touch gate
// is captured and closed; each record lists the others as its set and shares the id.
async function settleThread(thread, ctx) {
  const { tabs, deps, staleWindowMs, threadWindowMs, touchOf, blocklist } = ctx;
  const members = thread.memberIds.map((id) => tabs.find((t) => t.id === id)).filter(Boolean);
  const sib = (t) => ({ url: cluster.originPathKey(t.url), title: t.title || '', host: tabstate.hostOf(t.url) });
  const recordIds = [];
  let leadTitle = '';
  for (let i = 0; i < members.length; i++) {
    const m = members[i];
    // R6 for threads: the members still to go must STILL be cold on fresh state — a
    // member touched mid-settle stops the rest (already-closed members have no record).
    const remaining = { memberIds: members.slice(i).map((x) => x.id) };
    if (!threads.isCold(remaining, await loadTabstate(), Date.now(), threadWindowMs, touchOf)) break;
    // Same rules as a normal working set (R5): only capturable pages, at most CLUSTER_MAX.
    const siblings = members.filter((o) => o.id !== m.id && o.url
      && exclusion.classify({ url: o.url, incognito: !!o.incognito }, blocklist).kind === 'extractable').map(sib).slice(0, CLUSTER_MAX);
    const extra = { threadId: thread.id, threadLead: m.id === thread.leadId };
    await autoCloseOne(m.id, deps, {
      siblings, staleWindowMs, extra,
      verdict: (tab, d) => !!d.rec && eligibility.neverTouch(tab, d) === null,
      onRecord: (r) => { recordIds.push(r.id); if (m.id === thread.leadId) leadTitle = r.title || ''; },
    }).catch((e) => { logErr(e); return false; });
  }
  if (recordIds.length) {
    const all = (await session.get(THREAD_UNDO_KEY)) || {};
    all[thread.id] = { recordIds, expiry: Date.now() + capture.UNDO_MS };
    await session.set(THREAD_UNDO_KEY, all);
    showThreadUndoNotification(thread.id, recordIds.length, leadTitle);
  }
  return recordIds.length;
}

function showThreadUndoNotification(threadId, n, leadTitle) {
  chrome.notifications.create('kept-undo-thread:' + threadId, {
    type: 'basic',
    iconUrl: 'icons/icon48.png',
    title: `Let go of a thread · ${n} tabs`,
    message: leadTitle || 'A research thread settled',
    buttons: [{ title: 'Undo' }],
    requireInteraction: false,
    silent: true,
  }, () => void chrome.runtime.lastError);
}

async function handleThreadUndo(threadId) {
  await initIndex();
  const all = (await session.get(THREAD_UNDO_KEY)) || {};
  const entry = all[threadId];
  if (!entry || entry.expiry <= Date.now()) return; // grace window elapsed -> archive is final
  // Restore from the records themselves, not the short-lived per-page undo entries
  // (those expire in seconds and may be gone if the worker restarted meanwhile).
  for (const id of entry.recordIds) {
    try {
      const rec = await store.get(id);
      if (!rec) continue;
      await store.remove(id);
      search.removeRecord(id);
      if (rec.url && exclusion.isWebUrl(rec.url)) await chrome.tabs.create({ url: rec.url, active: false });
    } catch (e) { logErr(e); }
  }
  delete all[threadId];
  await session.set(THREAD_UNDO_KEY, all);
  await persistSnapshot();
}

// Before judging: give any open tab the worker never saw created a record (restored
// from firstSeen when it can be), note every open address, and prune firstSeen to them.
async function reconcileClocks(tabs, blocklist) {
  const durable = await loadDurableFor(tabs.map((t) => t.url));
  const ctx = { firstSeen: await loadFirstSeen(), lastActiveAt: durable.lastActiveAt || {}, keyOf: cluster.originPathKey };
  const now = Date.now();
  const openUrls = tabs.map((t) => t.url);
  const capturable = tabs.filter((t) => t.url && exclusion.classify({ url: t.url, incognito: !!t.incognito }, blocklist).kind === 'extractable');
  await mutateTabstate((s) => { tabstate.adopt(s, tabs, now, ctx); });
  await mutateLocalMap(FIRST_SEEN_KEY, (fs) => {
    let changed = tabstate.pruneFirstSeen(fs, openUrls, cluster.originPathKey);
    for (const t of capturable) changed = tabstate.noteFirstSeen(fs, t.url, now, cluster.originPathKey) || changed;
    return changed;
  });
  await mutateLocalMap(DIRTY_MARKS_KEY, (m) => tabstate.pruneFirstSeen(m, openUrls, cluster.originPathKey));
}

async function runAutoSweep() {
  if (!(await isAutoEnabled())) return;
  if (!(await hasHostAccess())) { await autoDisable(); return; } // grant revoked
  // Clocks and the address maps are kept tidy on every sweep, before the observation
  // bar — pruning must not wait for the engine to be allowed to close anything.
  const tabs = await chrome.tabs.query({});
  const blocklist = await getUserBlocklist();
  await reconcileClocks(tabs, blocklist);
  if (!(await meetsObservationBar())) return;
  await initIndex();

  const tstate = await loadTabstate();
  const signalMap = await loadDurable();
  const protState = await loadProtection();
  const staleWindowMs = eagerness.toWindowMs(await getEagerness());   // U3: the user's eagerness window
  const base = eligDeps(signalMap, blocklist, protState, staleWindowMs, await loadDirtyMarks());
  // Window focus updates only the durable per-URL view time, not the tab's clock.
  const lastActiveAt = signalMap.lastActiveAt || {};
  const urlById = new Map(tabs.map((t) => [t.id, t.url]));
  const touchOf = (id) => lastActiveAt[urlById.get(id)] || 0;
  const deps = await buildDeps();
  let closed = 0;       // against SWEEP_CLOSE_CAP: a settled thread counts once
  let tabsClosed = 0;   // for the badge: every tab that went

  // Threads first (spec §3.3): a cold thread settles as one set and counts as one close.
  const threadWindowMs = eagerness.toThreadWindowMs(await getEagerness());
  const settledIds = new Set();
  for (const th of threads.group(tabs, tstate)) {
    if (closed >= SWEEP_CLOSE_CAP) break;
    if (threads.anyActive(th, tabs)) continue;   // a member is on screen → the thread isn't done
    if (!threads.isCold(th, tstate, Date.now(), threadWindowMs, touchOf)) continue;
    th.memberIds.forEach((id) => settledIds.add(id));
    const n = await settleThread(th, { tabs, deps, staleWindowMs, threadWindowMs, touchOf, blocklist });
    if (n) { closed += 1; tabsClosed += n; puff(); notifyBoard('let-go'); }
  }

  const candidates = tabstate.stalestFirst(tabs.filter((t) => t.id != null && !settledIds.has(t.id) &&
    eligibility.classify(projectTab(t), { rec: tstate[t.id], ...base }) === 'zombie'), tstate);

  // Snapshot each candidate's working set from the SAME pre-loop `tabs` snapshot,
  // BEFORE the close loop mutates the tab set — so co-closing siblings still
  // appear in each other's sets regardless of close order (slice 4 / R3).
  const sibsById = new Map();
  for (const t of candidates) sibsById.set(t.id, clusterSet(t, tabs, tstate, blocklist));

  for (const t of candidates) {
    if (closed >= SWEEP_CLOSE_CAP) break;
    try {
      if (await autoCloseOne(t.id, deps, { siblings: sibsById.get(t.id), staleWindowMs })) { closed += 1; tabsClosed += 1; puff(); notifyBoard('let-go'); } // puff + board moment per close (U6)
    } catch (e) { logErr(e); }
  }

  if (closed) {
    await persistSnapshot();
    await reconcileIfDiverged();
    await bumpBadge(tabsClosed);
    maybePrune();
  }
}

// Auto-close churns many removes/undos mid-session; search.reconcile runs only
// on cold start, so heal divergence opportunistically after a sweep.
async function reconcileIfDiverged() {
  try {
    if (search.reconcile(await store.getAll())) await persistSnapshot();
  } catch (e) { logErr(e); }
}

// The puff (U6/R12). A service worker has no audio, so a single offscreen
// document plays the close-sound. Creation is serialized behind one promise
// (getContexts detect-before-create has a TOCTOU window under bursting closes),
// and the whole thing is catch-decoupled: an audio failure must never abort a
// sweep or block a close — the sound is cosmetic, the close is not.
let _offscreenReady = null;

async function ensureOffscreen() {
  const existing = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] }).catch(() => []);
  if (existing && existing.length) return;
  if (!_offscreenReady) {
    _offscreenReady = chrome.offscreen.createDocument({
      url: 'offscreen/offscreen.html',
      reasons: ['AUDIO_PLAYBACK'],
      justification: 'Play the brief close-sound when a tab is let go.',
    }).catch(() => {}).finally(() => { _offscreenReady = null; });
  }
  await _offscreenReady;
}

function puff() {
  ensureOffscreen()
    .then(() => chrome.runtime.sendMessage({ target: 'offscreen', play: 'puff' }))
    .catch(() => {});
}

// A best-effort broadcast to any open board page — the living-puff favicon (slice 2)
// listens for these to play its one-shot delight moments. Mirrors puff()'s offscreen
// broadcast: a transient event, never stored data. No open board → harmless no-op.
function notifyBoard(event) {
  try { chrome.runtime.sendMessage({ target: 'board', event }, () => void chrome.runtime.lastError); }
  catch (e) { /* receiver gone / invalid context — best-effort */ }
}

// --- privacy controls (U8) ----------------------------------------------

// Vector drops are load-bearing for privacy (§7) and must fire even with the
// model unloaded, so always wire the drop-capable vectorstore deps. When the
// model IS ready, also carry embed + modelVersion so restorePage (forget-undo)
// can re-embed the restored page rather than leave it permanently keyword-only.
async function privacyDeps(durable) {
  const ready = await isSemanticReady();
  return {
    store, search, signal, durable,
    vectorstore,
    vectorDeps: ready ? vectorDeps(true) : dropVectorDeps(),
    modelVersion: _semantic ? _semantic.modelVersion : null,
  };
}

async function whatsIndexed() {
  const recs = await store.listRecent(Infinity);
  return { items: recs.map((r) => ({ id: r.id, title: r.title, url: r.url, host: r.host, contentLess: r.contentLess, timestamp: r.timestamp })) };
}

async function forgetPage(recordId) {
  const bundle = await withDurable(async (durable) => privacy.forgetPage(recordId, await privacyDeps(durable)));
  await clearSnoozeAlarm(recordId); // cancel any pending return
  await persistSnapshot();
  if (bundle) {
    const pending = (await session.get('pendingForget')) || [];
    // Carry the forgotten URL so the post-undo-window sweep can scrub it from
    // other records' working sets (slice 4 / R12 — deferred, not immediate).
    pending.push({ recordId, url: bundle.record && bundle.record.url, bundle, expiry: Date.now() + capture.UNDO_MS });
    await session.set('pendingForget', pending);
  }
  return { ok: !!bundle };
}

async function forgetPageUndo(recordId) {
  const pending = (await session.get('pendingForget')) || [];
  const entry = pending.find((p) => p.recordId === recordId);
  if (!entry || entry.expiry <= Date.now()) return { ok: false };
  await withDurable(async (durable) => privacy.restorePage(entry.bundle, await privacyDeps(durable)));
  await persistSnapshot();
  await session.set('pendingForget', pending.filter((p) => p.recordId !== recordId));
  return { ok: true };
}

// Cross-store purge of the slice-2 stores (protection + per-tab state), keeping
// the "forget spans ALL stores" invariant as new stores are added (U7/S-finding).
async function purgeDomainStores(host) {
  const ps = await loadProtection();
  protection.deleteByDomain(ps, host);
  await saveProtection(ps);
  const ts = await loadTabstate();
  tabstate.deleteByDomain(ts, host);
  await saveTabstate(ts);
  await mutateLocalMap(FIRST_SEEN_KEY, (m) => tabstate.deleteKeysByDomain(m, host));
  await mutateLocalMap(DIRTY_MARKS_KEY, (m) => tabstate.deleteKeysByDomain(m, host));
}

async function forgetDomain(host) {
  // Gather ids + urls BEFORE deletion — privacy.forgetDomain removes the records
  // and returns only a count. ids cancel pending snooze returns; urls scrub the
  // forgotten pages from other records' working sets (slice 4 / R12 — domain
  // forget has no undo, so scrub immediately).
  const gone = await store.getByDomain(host);
  const ids = gone.map((r) => r.id);
  const urls = gone.map((r) => r.url);
  const n = await withDurable(async (durable) => privacy.forgetDomain(host, await privacyDeps(durable)));
  await purgeDomainStores(host);
  for (const id of ids) clearSnoozeAlarm(id);
  try { await store.scrubSiblings(urls); } catch (e) { logErr(e); } // one scan for the whole domain
  await persistSnapshot();
  return { count: n };
}

async function blocklistAdd(host) {
  const list = await getUserBlocklist();
  if (!list.includes(host)) { list.push(host); await local.set(BLOCKLIST_KEY, list); }
  const n = await withDurable(async (durable) => privacy.retroactivePurge(host, await privacyDeps(durable)));
  await purgeDomainStores(host);
  await persistSnapshot();
  return { count: n };
}

// --- shelf (U7) ----------------------------------------------------------

async function listRecent(limit) {
  await sweepPendingForget(Date.now()); // keep shelf set-offers free of just-forgotten siblings
  // Cap last: reopened pages drop out and a settled thread collapses to one row.
  const recs = recallpage.stillLetGo((await store.listRecent()).filter((r) => !r.snoozeState)); // snoozed/back-now live in their own groups
  const items = recs.map((r) => ({
    id: r.id, title: r.title, url: r.url, host: r.host,
    timestamp: r.timestamp, contentLess: r.contentLess, autoClosed: !!r.autoClosed,
    siblings: Array.isArray(r.siblings) ? r.siblings : [],
    threadId: r.threadId || null, threadLead: !!r.threadLead,
  }));
  return { items: threads.collapse(items).slice(0, limit) };   // a settled thread is one row (spec §3.4)
}

// The snooze groups (U4): every snoozed / back-now record, regardless of recency
// (a tab snoozed weeks out must still surface). Back-now newest-first; snoozed
// soonest-return first (untilStartup, which has no returnAt, sorts last).
function projectSnooze(r) {
  return {
    id: r.id, title: r.title, url: r.url, host: r.host,
    contentLess: r.contentLess, snoozeState: r.snoozeState,
    returnAt: typeof r.returnAt === 'number' ? r.returnAt : null, untilStartup: !!r.untilStartup,
    siblings: Array.isArray(r.siblings) ? r.siblings : [],   // so the Snooze panel can offer "bring back the set"
  };
}
async function snoozeList() {
  const all = await store.getAll();
  const back = all.filter((r) => r.snoozeState === 'back-now')
    .sort((a, b) => (b.returnAt || 0) - (a.returnAt || 0)).map(projectSnooze);
  const snoozed = all.filter((r) => r.snoozeState === 'snoozed')
    .sort((a, b) => (a.returnAt || Infinity) - (b.returnAt || Infinity)).map(projectSnooze);
  return { back, snoozed };
}

async function snoozeWake(recordId) {
  await clearSnoozeAlarm(recordId);
  await flipBackNow([recordId]); // guarded + serialized: snoozed → back-now (no-op if already back-now)
  return { ok: true };
}

async function snoozeResnooze(recordId, preset, custom) {
  const schedule = snooze.resolve(preset, Date.now(), custom); // may throw on a bad custom — outside the chain
  await clearSnoozeAlarm(recordId);
  await mutateSnooze(async () => {
    const rec = await store.get(recordId);
    if (!rec) return;
    const updated = Object.assign(snooze.mark(rec, null), { snoozeState: 'snoozed' }, schedule);
    await store.put(updated, { onEvict: dropEvictedVectors });
    await persistSnapshot();
    if (typeof updated.returnAt === 'number') createSnoozeAlarm(recordId, updated.returnAt);
  });
  return { ok: true };
}

// --- recall (U6 / flow F2) -----------------------------------------------

const PIVOT_SCAN_LIMIT = 200;   // pure-pivot over-fetch: a with:/time filter may drop most of the window

// Project a stored record into a recall row (shared by the blank-q shelf and the
// pure-pivot path so the two never drift from recallrank's assembled row shape).
function projectStored(r, durable) {
  return {
    kind: r.snoozeState ? 'snoozed' : 'let-go',
    id: r.id, title: r.title, url: r.url, host: r.host, contentLess: r.contentLess,
    timestamp: r.timestamp,
    frequent: ((durable.revisits && durable.revisits[r.url]) || 0) >= FREQUENT_REVISITS,
    siblings: Array.isArray(r.siblings) ? r.siblings : [],
    snoozeState: r.snoozeState || null,
    returnAt: typeof r.returnAt === 'number' ? r.returnAt : null,
    autoClosed: !!r.autoClosed,   // so the board's "puff" can settle newly-let-go rows
    snippet: '',
  };
}

// One-box recall (Recall v2). The query is first parsed for episodic pivots
// (`with: <session>` + a relative time phrase); the remaining free text drives the
// search, and the pivots narrow the result. The new-tab panel passes `oneBox` to
// fold live open tabs in and renders the pivots as dismissible chips; the ⌘⇧K
// overlay does NOT (it only sees index rows it can action). The decidable parts
// live in the pure recallrank.assemble / filterPivots + recallquery.parse seams.
// --- bookmarks as a recall source (spec 2026-12-12 §2) --------------------
// The optional `bookmarks` permission is the single gate: without it chrome.bookmarks
// is absent and every path below returns empty / { granted:false }.
const hasBookmarkAccess = () => chrome.permissions.contains({ permissions: ['bookmarks'] }).catch(() => false);
let _bmMemo = { at: 0, list: null };
const BM_MEMO_MS = 30000;

async function bookmarkList() {
  if (!(await hasBookmarkAccess()) || !chrome.bookmarks) return [];
  if (_bmMemo.list && (Date.now() - _bmMemo.at) < BM_MEMO_MS) return _bmMemo.list;
  const list = bookmarks.flatten(await chrome.bookmarks.getTree());
  _bmMemo = { at: Date.now(), list };
  return list;
}
const forgetBookmarkMemo = () => { _bmMemo = { at: 0, list: null }; };

async function bookmarkRows(q, existing, durable) {
  const list = await bookmarkList();
  if (!list.length) return [];
  const lastActiveAt = (durable && durable.lastActiveAt) || {};
  const taken = new Set((existing || []).map((r) => (r.url ? cluster.originPathKey(r.url) : '')).filter(Boolean));
  return bookmarks.dedupeByUrl(bookmarks.rank(bookmarks.search(list, q), lastActiveAt))
    .filter((b) => !taken.has(cluster.originPathKey(b.url)))
    .slice(0, 5)
    .map((b) => ({
      kind: 'bookmark', id: null, url: b.url, title: b.title || b.url, host: tabstate.hostOf(b.url),
      folderPath: b.folderPath, timestamp: bookmarks.lastUsed(b, lastActiveAt),
      siblings: [], snippet: '', frequent: false, autoClosed: false,
    }));
}

async function bookmarksOverview() {
  const granted = await hasBookmarkAccess();
  if (!granted) return { granted: false, top: [], dead: [] };
  const list = await bookmarkList();
  const lastActiveAt = (await loadDurable()).lastActiveAt || {};
  const pick = (b) => ({ id: b.id, title: b.title || b.url, url: b.url, folderPath: b.folderPath, lastUsed: bookmarks.lastUsed(b, lastActiveAt) });
  const o = bookmarks.overview(list, lastActiveAt, Date.now());
  return { granted: true, top: o.top.map(pick), dead: o.dead.map(pick) };
}

async function openBookmark(url, opts = {}) {
  const list = await bookmarkList();
  if (!url || !list.some((b) => b.url === url)) return { ok: false };
  await reopenUrl(url, await chrome.tabs.query({}).catch(() => []), opts);
  return { ok: true };
}

async function letGoFolderId() {
  const tree = await chrome.bookmarks.getTree();
  const otherId = bookmarks.findOtherFolder(tree);
  if (!otherId) return null;
  const kids = await chrome.bookmarks.getChildren(otherId);
  const found = kids.find((k) => !k.url && k.title === bookmarks.LET_GO_FOLDER);
  if (found) return found.id;
  return (await chrome.bookmarks.create({ parentId: otherId, title: bookmarks.LET_GO_FOLDER })).id;
}

const BOOKMARK_UNDO_KEY = 'bookmarkUndo';

async function letGoBookmarks(ids) {
  if (!(await hasBookmarkAccess())) return { ok: false, moves: [] };
  const want = new Set(ids || []);
  forgetBookmarkMemo();   // positions must be current, or Undo would land in the wrong spot
  const chosen = (await bookmarkList()).filter((b) => want.has(b.id));
  if (!chosen.length) return { ok: false, moves: [] };
  const folderId = await letGoFolderId();
  if (!folderId) return { ok: false, moves: [] };
  const moves = bookmarks.planLetGo(chosen, folderId);
  const done = [];
  for (const m of moves) {
    try { await chrome.bookmarks.move(m.id, { parentId: m.to.parentId }); done.push(m); } catch (e) { logErr(e); }
  }
  forgetBookmarkMemo();
  const prior = (await session.get(BOOKMARK_UNDO_KEY)) || [];
  await session.set(BOOKMARK_UNDO_KEY, prior.concat(done));   // what Undo may reverse
  return { ok: done.length > 0, moves: done };
}

async function undoBookmarks(moves) {
  if (!(await hasBookmarkAccess())) return { ok: false };
  const recorded = (await session.get(BOOKMARK_UNDO_KEY)) || [];
  const allowed = bookmarks.intersectMoves(moves, recorded);   // only what Kept itself let go
  const done = new Set(allowed.map((m) => m.id));
  await session.set(BOOKMARK_UNDO_KEY, recorded.filter((m) => !done.has(m.id)));
  for (const m of bookmarks.undoOrder(allowed)) {
    try { await chrome.bookmarks.move(m.id, { parentId: m.from.parentId, index: m.from.index }); } catch (e) { logErr(e); }
  }
  forgetBookmarkMemo();
  return { ok: true };
}

async function getRecallResults(q, opts = {}) {
  await initIndex();
  await sweepPendingForget(Date.now()); // keep set offers free of just-forgotten siblings
  const total = await store.count();
  const durable = await loadDurable();
  const now = Date.now();
  // Pivots (with: / time) are a panel feature with dismissible chips — the ⌘⇧K overlay
  // (no oneBox) searches the query literally, so it can never silently filter with no UI.
  const parsed = opts.oneBox ? recallquery.parse(q || '', now)
    : { text: (q || '').trim(), withTerm: null, timeRange: null, chips: [] };
  let results = [];
  let pageInfo = null;
  if (parsed.text) {
    const hits = search.search(parsed.text).slice(0, 20);
    const records = await Promise.all(hits.map((h) => store.get(h.id)));
    const openTabs = opts.oneBox ? await chrome.tabs.query({}).catch(() => []) : [];
    // Semantic union (U5): when semantic is on AND the model is loaded this SW
    // life, embed the query locally, cosine top-K over the per-page vectors,
    // resolve each to its record, and hand those as meaning-match rows. assemble
    // unions + dedups them against the keyword rows and runs the two-axis rerank.
    // Any failure (embed throws, no model) degrades silently to keyword-only.
    const semanticRows = await semanticCandidates(parsed.text);
    const rows = recallrank.assemble({ hits, records, openTabs, semanticRows, durable, q: parsed.text, now, oneBox: !!opts.oneBox });
    const filtered = recallrank.filterPivots(rows, parsed);
    // Cap AFTER the union+blend (not the pre-union keyword slice(20)) so a strong
    // semantic-only match isn't dropped before it can be ranked. Applied ONLY when
    // semantic actually contributed candidates — the keyword-only path stays
    // byte-for-byte unchanged (it was never capped here; hits is already <=20).
    results = semanticRows.length ? filtered.slice(0, RECALL_RESULT_CAP) : filtered;
    if (opts.oneBox && !parsed.withTerm && !parsed.timeRange) results = results.concat(await bookmarkRows(parsed.text, results, durable).catch(() => []));
  } else if (parsed.withTerm || parsed.timeRange) {
    // Pure-pivot query (no free text): narrow the recent archive by the pivot alone,
    // newest-first. Both let-go and snoozed records are eligible; live tabs aren't a
    // substring source here, so they're not included. Over-fetch wide before slicing to
    // 20, since a with:/time pivot can filter most of the window out.
    const recs = await store.listRecent(PIVOT_SCAN_LIMIT);
    // merge() collapses same-page records (incl. a snoozed twin of a let-go) the way the
    // search path does, so the pivot archive never shows a page twice.
    const rows = recallmerge.merge(recs.map((r) => projectStored(r, durable)));
    results = recallrank.filterPivots(rows, parsed).slice(0, 20);
  } else {
    // Proactive "reaching for these" (U9) + calm paging past the peek (recall panel paging).
    // Page 0 stays the intent-ranked peek; pages 1+ walk the REST of the let-go archive
    // reverse-chronologically. A content-free meta read builds the deduped archive; only the
    // visible page's records are hydrated. A page you have OPEN now, one you've reopened
    // since it was let go, or a snoozed page is not a pageable let-go — omit all three.
    const pageSize = (opts.pageSize > 0) ? opts.pageSize : proactive.DEFAULT_CAP;
    const page = (opts.page > 0) ? opts.page : 0;
    const openTabs = await chrome.tabs.query({}).catch(() => []);
    const openKeys = new Set(openTabs.map((t) => (t.url ? cluster.originPathKey(t.url) : null)).filter(Boolean));
    const archive = recallmerge.dedupeRecords(threads.collapse(recallpage.stillLetGo(
      (await store.listMetaRecent())
        .filter((m) => m.url && !m.snoozeState && !openKeys.has(cluster.originPathKey(m.url)))
    )));
    const threadSizes = new Map(archive.filter((m) => m.threadSize).map((m) => [m.id, m.threadSize]));
    // Page 0 = the proactive peek, ranked over the recent window (same peek (recency+frequency-dominated);
    // the candidate set is just filtered/deduped before the rank window, and cap is 6→7 when the board asks).
    // proactive.rank scores by url only, so metas rank exactly
    // as full records did. The same ids are excluded from the chronological tail on pages 1+.
    const page0Ids = proactive.rank(archive.slice(0, PIVOT_SCAN_LIMIT), durable, now, { cap: pageSize }).map((m) => m.id);
    const sel = recallpage.pageIds({ archive, page0Ids, page, pageSize });
    const records = (await Promise.all(sel.ids.map((id) => store.get(id)))).filter(Boolean);
    results = records.map((r) => projectStored(r, durable));
    for (const r of results) if (threadSizes.has(r.id)) r.threadSize = threadSizes.get(r.id);
    pageInfo = { page: sel.page, pageSize: sel.pageSize, hasMore: sel.hasMore, archiveTotal: sel.total };
  }
  // "Why this" (U10): a quiet rationale on every row (search, pivot, and proactive),
  // suppressed to '' when there's no signal beyond what the meta line already shows.
  for (const r of results) r.reason = rationale.compose(r);
  return Object.assign({ results, total, pivots: parsed }, pageInfo || {});
}

// Jump to an already-open tab (the one-box kind:'open' action). Resolve the
// caller-supplied tabId against the SW's OWN live enumeration before acting
// (Pattern 15) — never hand a message-body id straight to chrome.tabs.update.
async function focusTab(tabId, opts = {}) {
  const tabs = await chrome.tabs.query({}).catch(() => []);
  const t = tabs.find((x) => x.id === tabId);
  if (!t) return { ok: false };
  await applyPlacement(opentarget.place({ where: opts.where, hereTabId: opts.hereTabId, existing: { id: t.id, windowId: t.windowId }, fresh: opts.fresh }));
  return { ok: true };
}

// Carry out a placement from lib/opentarget.js for `url`.
async function applyPlacement(step, url) {
  if (step.action === 'focus') {
    await chrome.tabs.update(step.tabId, { active: true });
    if (step.windowId != null) await chrome.windows.update(step.windowId, { focused: true }).catch(() => {});
    if (step.closeTabId != null) await chrome.tabs.remove(step.closeTabId).catch(() => {});
    return { focused: true };
  }
  if (step.action === 'navigate') { await chrome.tabs.update(step.tabId, { url }); return { navigated: true }; }
  if (step.action === 'create') { await chrome.tabs.create({ url, active: step.active }); return { created: true }; }
  return { focused: false };
}

// Only the board page may ask to open a page in its own tab. `where` from anywhere else
// (the popup, the overlay on a page you're using) is ignored, so those keep opening new tabs.
const BOARD_URL = chrome.runtime.getURL('newtab/newtab.html');
function openOptsOf(msg, sender) {
  const fromBoard = !!(sender && sender.tab && typeof sender.url === 'string' && sender.url.startsWith(BOARD_URL));
  if (!fromBoard) return {};
  return { where: opentarget.whereOf(msg.where), hereTabId: sender.tab.id, fresh: msg.fresh === true };
}

// Shared reopen+dedup core (slice 4 / R8): focus an already-open tab whose URL
// matches by origin+path (stored URLs are query-stripped, so an exact compare
// would miss and spawn a duplicate), else create it. Web-scheme only. No record
// side effects — callers needing touch/snooze-clear/protect do those separately.
// `opts.where`/`hereTabId`/`fresh` come from openOptsOf (board requests). A background
// reopen (auto-snooze-return) must not yank focus to an already-open match — the
// snooze is simply satisfied.
async function reopenUrl(url, openTabs, opts = {}) {
  if (!exclusion.isWebUrl(url)) return { skipped: true };
  const target = cluster.originPathKey(url);
  const open = openTabs.find((t) => t.url && cluster.originPathKey(t.url) === target);
  const where = opts.background ? 'background' : opts.where;
  const existing = open ? { id: open.id, windowId: open.windowId } : null;
  return applyPlacement(opentarget.place({ where, hereTabId: opts.hereTabId, existing, fresh: opts.fresh }), url);
}

// Restore the working set (slice 4 / F2, R8/R10/R11). User-triggered ONLY — no
// alarm/startup path. cluster.restorePlan opens only URLs the record stored
// (intersect against siblings — a replaying popup can't open arbitrary URLs),
// web-scheme only, deduped; reopenUrl then dedups against currently-open tabs.
async function restoreSet(recordId, urls, opts = {}) {
  // Scrub any just-expired forgets first — the deferred scrub otherwise only runs
  // on a cold initIndex, so a warm-session forget could still be reopened here.
  await sweepPendingForget(Date.now());
  const rec = await store.get(recordId);
  if (!rec) return { ok: false };
  const plan = cluster.restorePlan(rec.siblings, urls, exclusion.isWebUrl);
  const openTabs = await chrome.tabs.query({});
  let opened = 0;
  for (let i = 0; i < plan.length; i++) {
    const res = await reopenUrl(plan[i], openTabs, { ...opts, where: opentarget.groupWhere(opts.where, i) }).catch((e) => { logErr(e); return null; });
    if (res && (res.created || res.navigated)) opened += 1;
    const own = res && await store.getByCanonicalKey(cluster.originPathKey(plan[i]));
    if (own) await store.touch(own.id);
  }
  return { ok: true, opened };
}

// A settled thread's row: bring back the lead page and every page it settled with.
// Restored from the thread's OWN records (full addresses): the stored set is query-
// stripped, and origin+path de-dup would fold watch?v=a/b/c into one tab.
const RESUME_MAX_AGE_MS = 3 * 86400000;
const RESUME_CAP = 5;
async function resumeList() {
  // A thread you've already brought back (reopened, or its lead page is open) isn't waiting for you.
  const openKeys = new Set((await chrome.tabs.query({}).catch(() => [])).map((t) => (t.url ? cluster.originPathKey(t.url) : '')).filter(Boolean));
  const picks = threads.recent(recallpage.stillLetGo(await store.listMetaRecent()), Date.now(), { maxAgeMs: RESUME_MAX_AGE_MS, cap: RESUME_CAP * 3 });
  const items = [];
  for (const p of picks) {
    if (items.length >= RESUME_CAP) break;
    const r = await store.get(p.id);
    if (r && !(r.url && openKeys.has(cluster.originPathKey(r.url)))) items.push({ id: r.id, title: r.title, url: r.url, host: r.host, size: p.size, newest: p.newest });
  }
  return { items };
}

async function restoreThread(recordId, opts = {}) {
  await sweepPendingForget(Date.now());
  const rec = await store.get(recordId);
  if (!rec) return { ok: false };
  if (!rec.threadId) { await reopenRecord(recordId, opts); return { ok: true, opened: 1 }; }
  const ids = (await store.listMetaRecent()).filter((m) => m.threadId === rec.threadId).map((m) => m.id);
  const recs = (await Promise.all(ids.map((id) => store.get(id)))).filter(Boolean);
  const openTabs = await chrome.tabs.query({}).catch(() => []);
  const urls = threads.restoreUrls(recs, openTabs.map((t) => t.url)).filter((u) => exclusion.isWebUrl(u));
  for (let i = 0; i < urls.length; i++) {
    const where = opentarget.groupWhere(opts.where, i);
    if (where === undefined) { await chrome.tabs.create({ url: urls[i], active: i === 0 }); continue; }
    await applyPlacement(opentarget.place({ where, hereTabId: opts.hereTabId, existing: null }), urls[i]);
  }
  for (const r of recs) await store.touch(r.id);
  return { ok: true, opened: urls.length };
}

async function reopenRecord(recordId, opts = {}) {
  const rec = await store.get(recordId);
  if (!rec || !exclusion.isWebUrl(rec.url)) return; // reopen guard: web schemes only
  await reopenUrl(rec.url, await chrome.tabs.query({}), opts);
  await store.touch(recordId);
  // Reopening a snoozed/back-now record ends the snooze — it's a normal tab now.
  if (rec.snoozeState) {
    await clearSnoozeAlarm(recordId);
    await mutateSnooze(async () => {
      const fresh = await store.get(recordId);
      if (fresh) { await store.put(snooze.mark(fresh, null), { onEvict: dropEvictedVectors }); await persistSnapshot(); }
    });
  }
  // The v1 learning (R14/F2): reopening a tab that Kept auto-let-go is the strongest
  // "I wanted that" signal — protect its domain. Only auto-closed records count
  // (a manual let-go the user reopens is not a correction of Kept).
  if (rec.autoClosed && rec.host) {
    const ps = await loadProtection();
    protection.protect(ps, rec.host);
    await saveProtection(ps);
  }
}

// --- discoverability / relief summaries (U8) -----------------------------

const RELIEF_KEY = 'reliefShownDate';

function startOfTodayMs() { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }

async function autoClosedRecords() {
  return (await store.getAll()).filter((r) => r.autoClosed);
}

// "Your week, unburdened" (U7/R8): a calm weekly relief tally. Lives in the SW because
// only the SW can read the record store; the board reaches it via the week-digest
// message. A store read failure degrades to an empty digest, which the board hides
// (an ambient soul line should never surface an error). Local-only.
async function weekDigest() {
  return digest.compute(await store.getAll().catch(() => []), Date.now());
}

// Ambient surface (R16): the rolling-7-day count is derived from record
// timestamps, so it's always correct after a forget/purge — no separate counter.
async function autoSummary() {
  const { enabled, granted } = await autoState();
  const weekAgo = Date.now() - 7 * 86400000;
  const week = (await autoClosedRecords()).filter((r) => (r.timestamp || 0) >= weekAgo).length;
  return { enabled, granted, week };
}

// Relief moment (R15): once per calendar day, and only when there's something
// to relieve. The claim is idempotent within a day (persisted date stamp).
async function reliefClaim() {
  const today = startOfTodayMs();
  const count = (await autoClosedRecords()).filter((r) => (r.timestamp || 0) >= today).length;
  if (count === 0) return { show: false, count: 0 };
  if ((await local.get(RELIEF_KEY)) === today) return { show: false, count };
  await local.set(RELIEF_KEY, today);
  return { show: true, count };
}

// The badge is the between-opens signal; opening the popup is the deliberate
// reading surface, so clear it on open.
async function seenBadge() {
  await clearBadge();
  return { ok: true };
}

async function protectedList() {
  return { items: protection.list(await loadProtection()).sort() };
}

async function protectRemove(host) {
  const ps = await loadProtection();
  protection.unprotect(ps, host);
  await saveProtection(ps);
  return { ok: true };
}

async function protectAdd(host) {
  const ps = await loadProtection();
  protection.protect(ps, host);
  await saveProtection(ps);
  return { ok: true };
}

async function handleRecall() {
  await initIndex();
  const tab = await getActiveTab();
  if (tab && tab.url && exclusion.isInjectable(tab.url)) {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['lib/legacynames.js', 'lib/highlight.js', 'lib/boardkeys.js', 'overlay/overlay.js'] });
      return;
    } catch { /* fall through to popup fallback */ }
  }
  try { await chrome.action.openPopup(); } catch { /* unsupported -> no-op */ }
}

// --- top-level synchronous listener registration -------------------------

// Re-arm the sweep alarm on every wake: persistAcrossSessions is unreliable, so
// re-create it whenever auto-let-go is enabled (U2/U5).
async function rearmAutoAlarm() {
  if (await isAutoEnabled()) ensureAutoAlarm();
}

// v2.0.0 retired the crypto panel; its price caches would otherwise sit in storage forever.
async function clearStaleCaches() {
  const keys = chrome.storage.local.getKeys
    ? await chrome.storage.local.getKeys()
    : Object.keys(await chrome.storage.local.get(null));
  const stale = boardclean.staleCacheKeys(keys);
  if (stale.length) await chrome.storage.local.remove(stale);
}

chrome.runtime.onInstalled.addListener(() => { initIndex(); rearmAutoAlarm().catch(() => {}); trackOpenTabs().catch(logErr); semanticStartup().catch(logErr); clearStaleCaches().catch(logErr); });
chrome.runtime.onStartup.addListener(() => {
  // Stamp startup so tabs created in the next grace window are flagged as a
  // restored-session burst (U1/R3) and excluded from auto-close.
  session.set(STARTUP_KEY, Date.now()).catch(() => {});
  initIndex();
  rearmAutoAlarm().catch(() => {});
  snoozeStartup().catch(logErr); // re-arm clock alarms + resolve "when I'm back" (U3/R9)
  semanticStartup().catch(logErr); // re-load the cached model into the seam + resume backfill (U4/U6)
  clearStaleCaches().catch(logErr);
});

chrome.commands.onCommand.addListener((command) => {
  if (command === 'let-go') handleLetGo().catch(logErr);
  if (command === 'recall') handleRecall().catch(logErr);
  if (command === 'snooze') openSnoozePicker().catch(logErr);
});

// --- new-tab board config (slice 5 / U2) ---------------------------------
// The board host stores its panel arrangement here. The SW is the single writer:
// board pages send the FULL config on save and writes are serialized through one
// chain, so two open board tabs can't interleave or clobber each other (pattern 7).

const BOARD_CONFIG_KEY = 'boardConfig';
const DEFAULT_BOARD = { panels: [{ id: legacyNames.LEGACY_RECALL_PANEL_ID, type: legacyNames.LEGACY_RECALL_PANEL_TYPE }, { id: 'snooze-1', type: 'snooze', col: 1 }, { id: 'resume-1', type: 'resume', col: 2 }], minimalMode: false };

const boardGetConfig = async () => (await local.get(BOARD_CONFIG_KEY)) || DEFAULT_BOARD;

let boardWriteChain = Promise.resolve();
function boardSaveConfig(config) {
  const write = boardWriteChain.then(() => local.set(BOARD_CONFIG_KEY, config));
  boardWriteChain = write.catch(logErr);   // the chain survives a failed write (stays serialized)
  // …but the caller learns the truth, so a failed save isn't reported as ok.
  return write.then(() => ({ ok: true }), (e) => ({ ok: false, error: String(e) }));
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!sender || sender.id !== chrome.runtime.id) return; // SW-as-broker: trust only our own contexts
  if (!msg) return;
  if (msg.type === 'let-go') { handleLetGo().catch(logErr); return; }
  if (msg.type === 'undo' && msg.recordId) { handleUndo(msg.recordId).catch(logErr); return; }
  // Dirty-state report from the U3 content script: trust sender.tab, never a
  // body-supplied id (SW-as-broker). Boolean only — no page content crosses.
  if (msg.type === 'dirty' && sender.tab) { writeDirty(sender.tab.id, !!msg.dirty).catch(logErr); return; }
  // Async branches: always answer the caller — a rejection that never calls
  // sendResponse would hang the overlay/popup until Chrome times out the channel.
  const respond = (p) => { p.then(sendResponse).catch((e) => sendResponse({ error: String(e) })); return true; };
  if (msg.type === 'list-recent') return respond(listRecent(msg.limit || 15));
  if (msg.type === 'recall-search') return respond(getRecallResults(msg.q, { oneBox: !!msg.oneBox, page: msg.page, pageSize: msg.pageSize }));
  if (msg.type === 'recall-open' && msg.recordId) return respond(reopenRecord(msg.recordId, openOptsOf(msg, sender)).then(() => ({ ok: true })));
  if (msg.type === 'focus-tab' && msg.tabId != null) return respond(focusTab(msg.tabId, openOptsOf(msg, sender)));
  if (msg.type === 'restore-set' && msg.recordId) return respond(restoreSet(msg.recordId, msg.urls, openOptsOf(msg, sender)));
  if (msg.type === 'restore-thread' && msg.recordId) return respond(restoreThread(msg.recordId, openOptsOf(msg, sender)));
  if (msg.type === 'resume-list') return respond(resumeList());
  if (msg.type === 'backup-restored') return respond(afterRestore());
  if (msg.type === 'bookmarks-overview') return respond(bookmarksOverview());
  if (msg.type === 'open-bookmark' && msg.url) return respond(openBookmark(msg.url, openOptsOf(msg, sender)));
  if (msg.type === 'bookmarks-let-go' && Array.isArray(msg.ids)) return respond(letGoBookmarks(msg.ids));
  if (msg.type === 'bookmarks-undo' && Array.isArray(msg.moves)) return respond(undoBookmarks(msg.moves));
  if (msg.type === 'whats-indexed') return respond(whatsIndexed());
  if (msg.type === 'forget-page' && msg.recordId) return respond(forgetPage(msg.recordId));
  if (msg.type === 'forget-page-undo' && msg.recordId) return respond(forgetPageUndo(msg.recordId));
  if (msg.type === 'forget-domain' && msg.host) return respond(forgetDomain(msg.host));
  if (msg.type === 'blocklist-add' && msg.host) return respond(blocklistAdd(msg.host));
  if (msg.type === 'auto-state') return respond(autoState());
  if (msg.type === 'auto-enable') return respond(autoEnable());
  if (msg.type === 'auto-disable') return respond(autoDisable());
  if (msg.type === 'set-auto-eagerness' && msg.level) return respond(setAutoEagerness(msg.level));
  if (msg.type === 'protected-list') return respond(protectedList());
  if (msg.type === 'protect-remove' && msg.host) return respond(protectRemove(msg.host));
  if (msg.type === 'protect-add' && msg.host) return respond(protectAdd(msg.host));
  if (msg.type === 'auto-summary') return respond(autoSummary());
  if (msg.type === 'week-digest') return respond(weekDigest());
  if (msg.type === 'relief-claim') return respond(reliefClaim());
  if (msg.type === 'seen-badge') return respond(seenBadge());
  if (msg.type === 'snooze' && msg.preset) return respond(handleSnooze(msg.preset, msg.custom, sender.tab).then(() => ({ ok: true })));
  if (msg.type === 'snooze-list') return respond(snoozeList());
  if (msg.type === 'snooze-wake' && msg.recordId) return respond(snoozeWake(msg.recordId));
  if (msg.type === 'snooze-resnooze' && msg.recordId && msg.preset) return respond(snoozeResnooze(msg.recordId, msg.preset, msg.custom));
  if (msg.type === 'board-get-config') return respond(boardGetConfig());
  if (msg.type === 'board-save-config' && msg.config) return respond(boardSaveConfig(msg.config));
  // Semantic recall (U3 seam; U4/U6 drive the model + UI). enable/disable are the
  // opt-in/opt-out lifecycle; disable purges every vector (R8).
  if (msg.type === 'semantic-state') return respond(semanticState());
  if (msg.type === 'semantic-enable') return respond(semanticEnable());
  if (msg.type === 'semantic-loaded') return respond(semanticLoaded());
  if (msg.type === 'semantic-disable') return respond(semanticDisable());
});

// Auto-let-go grant lifecycle. If the user revokes the broad <all_urls> host
// access from chrome://extensions, disable the sweep and clear the persisted
// "on" flag so the ambient surface tells the truth. Slice 5 adds per-origin feed
// grants whose removal must NOT disable auto-let-go — so gate on <all_urls>
// specifically, not on any origin removal.
chrome.permissions.onRemoved.addListener((perms) => {
  if (perms && perms.origins && perms.origins.includes('<all_urls>')) autoDisable().catch(logErr);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) runAutoSweep().catch(logErr);
  // A snooze alarm is just a precise wake — sweep due records rather than act by
  // id, so an alarm already enqueued before a re-snooze-to-later can't reopen the
  // freshly-rescheduled record early (it's no longer due).
  else if (alarm.name.startsWith(SNOOZE_ALARM_PREFIX)) autoReopenDue(Date.now()).catch(logErr);
});

chrome.notifications.onButtonClicked.addListener((notifId, btnIndex) => {
  if (notifId.startsWith('kept-undo-thread:') && btnIndex === 0) {
    handleThreadUndo(notifId.slice('kept-undo-thread:'.length)).catch(logErr);
    chrome.notifications.clear(notifId);
  }
  if (notifId.startsWith('kept-undo:') && btnIndex === 0) {
    handleUndo(notifId.slice('kept-undo:'.length)).catch(logErr);
    chrome.notifications.clear(notifId);
  }
});

// Dwell/revisit signal (U9) + per-tab state (U1) — listeners MUST be registered
// synchronously here so a terminated worker still wakes for them.
chrome.tabs.onCreated.addListener((tab) => { stampCreated(tab).catch(() => {}); });
chrome.tabs.onActivated.addListener(({ tabId }) => {
  chrome.tabs.get(tabId).then(async (tab) => { await applyForeground(tab); await setFront(tab); }).catch(() => {});
});
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url && tab && tab.active) applyForeground(tab);
  if (changeInfo.status === 'complete' && tab && tab.url) {
    stampHost(tabId, tab.url).catch(() => {});
    maybeInjectDirty(tab).catch(() => {});
  }
});
chrome.tabs.onRemoved.addListener((tabId) => { purgeTab(tabId).catch(() => {}); });
chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) { applyBlur(); setFront(null).catch(() => {}); return; }
  chrome.tabs.query({ active: true, windowId }).then(async ([tab]) => { await applyForeground(tab); await setFront(tab); }).catch(() => {});
});
