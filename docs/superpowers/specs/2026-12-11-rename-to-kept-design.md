# Rename ypuf → Kept (and drop the crypto panel) — design

**Date:** 2026-12-11 · **Status:** approved in brainstorming, awaiting spec review
**Ships as:** v2.0.0 (one public release, built as four PRs)

## 1. Intent

The owner is pivoting the product away from the "ypuf" brand to a name people
understand without decoding an acronym, hosted as a subdomain of the umbrella
domain **orchurate.com** (each of the owner's open-source projects gets a
subdomain). Scope of this spec is **only** the rename, the new mark, and the crypto
removal. New features are a separate brainstorm after this ships.

**Success looks like:**

- Users see "Kept" everywhere: store listing, toolbar, popup, new tab, overlay,
  website, repo.
- No user loses any data, setting, panel, or downloaded model in the update.
- The crypto panel is gone for everyone, with no dead placeholder left behind.
- `ypuf` survives in exactly two allowlisted places, enforced by a test.

**Decided (with the owner):**

| Topic | Decision |
|---|---|
| Name | **Kept** — `kept.orchurate.com` |
| Store title | manifest `name`: "Kept — a calm new tab that tidies itself"; `short_name`: "Kept" |
| Tagline caution | Never "Close everything, it's kept" — a near-copy of the neighbouring Keeptab's headline |
| Contact | `kept@orchurate.com` |
| ypuf.com | Retired (not redirected), *after* the store listing points elsewhere |
| Mark | **C3 · Stack** — a faint back tab behind a front tab holding the amber dot |
| Persisted names | **Kept as-is** behind named legacy constants; no data migration |
| Crypto | Removed entirely |
| Rollout | Four PRs → dogfood in Brave → single v2.0.0 release |
| Local folder | Stays `~/GitHub/momentmaker/ypuf` (see §6) |

**Kept / still in scope after the pivot:** auto-let-go + recall, snooze, RSS, top sites.

## 2. Persisted names (no migration)

An update keeps the extension ID, so the `chrome-extension://<id>` origin and all
its storage survive. Renaming any persisted name would require copying data. We
don't — these stay, centralised as constants in one new file,
`extension/lib/legacynames.js`, with a single header comment: *storage names from
before the rename; changing one requires a data migration.*

| Constant | Value | Used by |
|---|---|---|
| `LEGACY_DB_NAME` | `'ypuf'` | `lib/store.js` (IndexedDB, v3: `entries`, `vectors`, `signal`) |
| `LEGACY_THEME_KEY` | `'ypuf-theme'` | `chrome.storage.local` + the `localStorage` pre-paint mirror (popup, newtab, overlay, snooze-overlay, `lib/theme-preinit.js`) |
| `LEGACY_RECALL_PANEL_TYPE` | `'ypuf'` | board panel type (`registerPanelType`, `DEFAULT_BOARD`, `.panel[data-type=…]` CSS) |
| `LEGACY_RECALL_PANEL_ID` | `'ypuf-1'` | `DEFAULT_BOARD` |
| `LEGACY_MODEL_CACHE` | `'ypuf-semantic-v1'` | `lib/modelasset.js` (Cache Storage) |
| `LEGACY_MODEL_CACHE_KEYS` | the two v1 `…/momentmaker/ypuf/releases/download/semantic-model-v1/…` URLs | `lib/modelasset.js` (entry keys inside the bucket) |

`theme-preinit.js` runs before other scripts and can't depend on the namespace:
it inlines the literal with a comment pointing at `legacynames.js`, and a test
asserts the two values match. The CSS selector `.panel[data-type="ypuf"]`
likewise keeps the literal (CSS can't import); it is covered by the allowlist.

**Model download URL** changes regardless of the above, because it follows the
GitHub repo: `RELEASE_BASE` → `https://github.com/momentmaker/kept/releases/…`,
and `optional_host_permissions` swaps the ypuf release pattern for the kept one.
Cache Storage keys entries by request URL, so the cached entries keep their v1 keys
(`LEGACY_MODEL_CACHE_KEYS` in `legacynames.js`) while downloads use the new URL —
users with the model already cached are unaffected. A user mid-opt-in is re-prompted once.

## 3. Everything else renamed (no persistence → no risk)

All changed in the same release, so host and sandbox stay in step:

- `self.ypuf` / `window.ypuf` namespace → `kept` (44 lib files + every consumer:
  `background.js`, `newtab.js`, `popup.js`, `overlay.js`, cross-lib lookups).
- postMessage protocol key `{ ypuf:'panel', … }` → `{ kept:'panel', … }` in
  `lib/channel.js`, `panels/sandbox.js` (duplicates the constants locally),
  `newtab.js`, and `tests/broker-channel.test.js`.
- Overlay IDs `ypuf-overlay-host` / `ypuf-snooze-host`, keyframes `ypuf-bar-in` /
  `ypuf-fade-in`, content-script guard `__ypufDirtyTracker` → `kept-*` /
  `__keptDirtyTracker`. (An orphaned old-version content script in an already-open
  tab is disconnected from the runtime and harmless.)
- Log prefix `[ypuf]` → `[kept]`; notification id prefix `ypuf-undo:` → `kept-undo:`
  (ephemeral).
- File headers / comments (~86 lines), `package.json` name, `scripts/pack.sh`
  (`dist/kept-<ver>.zip`), `scripts/release.sh` CHANGELOG link rewriting.

## 4. Crypto removal

**Delete:** `extension/lib/cryptoProvider.js` and its `<script>` in
`newtab/newtab.html`; the `registerPanelType('crypto', …)` block in `newtab.js`;
the `[data-type="crypto"]` CSS rules; `tests/cryptoProvider.test.js`; crypto
mentions in the cheatsheet text, README, PRIVACY, `site/privacy.html`,
`site/index.html`, `docs/store/listing.md`, `tests/MANUAL-DOGFOOD.md`.

**Add — unknown-panel filter.** A pure function (new `lib/boardclean.js`,
`dropUnknownPanels(panels, knownTypes) → { panels, changed }`) applied in
`newtab.js` `loadAndRender` alongside the existing `migrateCols` / `_snoozeSeeded`
fixes (saved in the same single `saveConfig`), and in the cross-tab
`storage.onChanged` path (filter only; no save from that path). Replaces today's
dead "Loading…" placeholder for any unregistered type — crypto now, any leftover
later.

**Add — cache cleanup.** At service-worker startup (`onInstalled` + `onStartup`),
remove every `chrome.storage.local` key with prefix `panel:crypto:` (covers the
current `panel:crypto:DefiLlama:*` and the orphaned CoinGecko-era
`panel:crypto:<tokens>`). Idempotent; a no-op once clean. Pure key-selection
function in `lib/boardclean.js`, tested.

**Not touched:** previously granted origins (`coins.llama.fi`,
`api.coingecko.com`). Removing them risks interacting with the optional
`<all_urls>` grant whose removal disables auto-let-go
(`permissions.onRemoved`); an unused grant is harmless.

CHANGELOG gets "Removed: crypto price panel."

## 5. Visible rebrand

**Text.** manifest `name` / `short_name` per §1; `description` (≤132):
*"Tabs you stop using tidy themselves away. Find any page again by what was on
it. Snooze and feeds, calm and 100% local."* `action.default_title` "Kept";
command descriptions ("Open the Kept shelf"); popup, `newtab.html` title and
masthead, "Kept · welcome back", overlay brand + `aria-label` "Kept recall",
permission prompts ("Kept needs access to load this feed."), `semanticui.js`
copy, `sandbox.html` / `offscreen.html` titles. Shortcuts unchanged (⌘⇧Y, ⌘⇧K).

**Mark (C3 · Stack).** New `icons/kept-mark.svg` replaces `ypuf-mark.svg`
(viewBox 16):

```svg
<path d="M4.2 3.4 Q4.2 1.4 6.4 1.4 H12.6 Q15 1.4 15 3.8 V11.2"
      fill="none" stroke="#c8713a" stroke-width="1.2" stroke-linecap="round" opacity=".28"/>
<path d="M1 15 V7.4 Q1 5 3.4 5 H10.4 Q12.8 5 12.8 7.4 V15"
      fill="none" stroke="#c8713a" stroke-width="1.4" stroke-linecap="round" opacity=".55"/>
<circle cx="6.9" cy="10.6" r="2.4" fill="#c8713a"/>
```

A small-size variant (back stroke 1.6 @ .30, front 2.0 @ .60, dot r 2.8) is used
for `icon16.png` and the favicon so the back tab survives 16px. Regenerate
`icon16/48/128.png` and `docs/store/assets/store-icon-128.png` with
`rsvg-convert` (update `icons/README.md`). Inline SVG in the newtab masthead and
popup swaps to the new paths, keeping `currentColor` theming (amber light/dark,
lavender star).

**Living favicon + moments.** `lib/puffscene.js` → `lib/markscene.js`,
`lib/puffmoment.js` → `lib/markmoment.js`. Same host contract (BOX-32 space,
`scene(state, breath)` returns role-tagged primitives; moments map progress 0→1
to a particle `{x,y,r,opacity}`), new geometry:

| | Today | Kept |
|---|---|---|
| Resting | puff circles breathe | C3 tabs; the dot breathes gently |
| "Back now" | amber accent dot | unchanged |
| Arrival (snoozed tab returns) | particle descends into the puff | particle descends into the front tab |
| Let-go (auto-sweep clears a tab) | particle drifts up and off, fading out | particle slides up-right **into the back tab**, settling |

The primitive set gains a stroked-path role for the tab outlines; the host
painter in `newtab.js` (`syncFavicon` and the moment rAF) learns to stroke it.
Reduced motion still shows a state-bearing still frame. CSS empty-state
animations named `.recall-puff` are renamed to match.

**Store assets.** Re-shoot all six screenshots and both promo tiles;
`screenshot-6-livingpuff.png` → `screenshot-6-livingmark.png`.

## 6. Website, docs, guard, rollout

**Site.** `site/CNAME` → `kept.orchurate.com`; canonical / OG / JSON-LD URLs,
logo, favicon, apple-touch-icon; `privacy.html` contact `kept@orchurate.com`, crypto
removed; `window.ypufStarfield` → `keptStarfield`; site theme key → `kept-theme`
(different origin, no migration); `.github/workflows/pages.yml` name.

**Docs.** README, PRIVACY (contact `kept@orchurate.com`), NOTICE, CLAUDE.md,
`docs/CONTEXT.md` (§2 "Name & brand" rewritten: Kept, orchurate subdomain, no
backronym; "Ebb" vocabulary retired in favour of plain "kept / put away"),
`docs/store/*`, `docs/solutions/*`, `docs/plans/*`, `docs/brainstorms/*`,
`tests/MANUAL-DOGFOOD.md`, CHANGELOG links → `momentmaker/kept`. Files with
`ypuf` in their name are `git mv`'d (`…-ypuf-…` → `…-kept-…`).

**Guard.** `tests/legacy-name.test.js` runs `git grep -il ypuf` and fails on any
path outside the allowlist: `extension/lib/legacynames.js`,
`extension/lib/theme-preinit.js`, `extension/newtab/newtab.css` (the data-type
selector), `CHANGELOG.md` (one line: "ypuf is now Kept"), and this spec plus its
plan. Within allowlisted files, it also asserts the match count so new stray
mentions still fail.

**Local folder stays `ypuf`.** Brave runs the extension unpacked from this
folder; an unpacked ID derives from the path, so renaming the folder would
change the ID and orphan (possibly delete) the owner's real archive. Reloading
from the same folder is a true in-place update — the dogfood test. Claude's
project memory is also keyed to this path.

**PRs (in order):**

1. **Internals** — `legacynames.js`, namespace / protocol / IDs / logs / headers,
   package + scripts.
2. **Crypto removal** — §4.
3. **Visible rebrand** — §5 (text, mark, favicon + moments, store assets).
4. **Site + docs + guard** — §6 (guard lands last, once everything is clean).

**Outside steps (order is load-bearing; revised after the PR 4 review):**

| # | Step | Owner |
|---|---|---|
| 1 | Dogfood the top of the PR stack in Brave (check it out in this folder, reload) | owner |
| 2 | DNS: `kept` CNAME → `momentmaker.github.io` on orchurate.com; create `kept@orchurate.com` | owner |
| 3 | Merge PRs 1–4 in order, then immediately: rename repo → `kept` (homepage, local remote); set the Pages custom domain **by API** (`site/CNAME` is ignored for workflow-built Pages) + HTTPS; **at the same moment** add a ypuf.com → kept.orchurate.com 301 redirect | owner + Claude |
| 4 | `scripts/release.sh 2.0.0 --push`; **confirm the publish run is green** | Claude |
| 5 | CWS dashboard: description, screenshots, promo tiles, privacy URL `https://kept.orchurate.com/privacy`, homepage, support email; submit | owner (Claude prepares assets + copy) |
| 6 | After v2.0.0 is live with the new privacy URL: remove the redirect, retire ypuf.com | owner |

Step 3's rename must precede 4 (the model URL points at `momentmaker/kept`). The
redirect in step 3 keeps the live listing's `ypuf.com/privacy` resolving until step 5
replaces it — a dead privacy link can get a listing pulled.

## 7. Testing

- `lib/boardclean.js`: unknown type dropped; known panels and their `col`
  preserved; unchanged board reports `changed:false`; crypto-key selector picks
  only `panel:crypto:*` (RSS `panel:rss:*` and `panel:oneline:*` survive).
- `lib/markscene.js` / `lib/markmoment.js`: rewritten tests — primitive roles and
  bounds within BOX, breath clamping, reduced-motion still frame, arrival ends
  inside the front tab, let-go ends inside the back tab, out-of-range progress
  clamps.
- `legacynames.js`: values match the pre-rename literals; `theme-preinit.js`
  literal equals `LEGACY_THEME_KEY`.
- `tests/store.test.js` keeps opening the `'ypuf'` DB (now via the constant) —
  proves no archive move.
- Existing suite (`npm test`) green after each PR; `broker-channel.test.js`
  updated for the `kept` protocol key.
- Guard test (§6).
- Manual dogfood (`tests/MANUAL-DOGFOOD.md` gains a v2.0.0 section): reload in
  Brave over the real profile → archive, theme, board, snoozes, RSS, cached model
  all intact; crypto panel gone with no placeholder; icons at 16/48/128 in
  light/dark/star; arrival + let-go moments; overlay + popup branding.

## 8. Out of scope

New features / new design direction (next brainstorm); renaming persisted
names (future, needs its own migration spec); rewriting git history; renaming the
local folder; revoking old optional-permission grants; changing keyboard
shortcuts.
