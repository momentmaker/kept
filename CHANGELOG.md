# Changelog

All notable changes to Kept are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); Kept adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). The `version` field in
`extension/manifest.json` is the source of truth, and each release is tagged `vX.Y.Z`.

## [Unreleased]

## [2.3.1] — 2026-12-27

### Fixed
- **A page you reopen now stays out of the Recall list.** It used to come back as soon
  as you followed a link on it or closed its tab, often at the top. Now it returns only
  when it's let go again. This also covers threads, sets brought back with ⊕, the toolbar
  popup and Pick up where you left off. Search still finds every page.

## [2.3.0] — 2026-12-16

### Changed
- **Pages open in the new tab you're on.** Opening a page from the new tab (Recall,
  Snooze, Pick up where you left off, Bookmarks, RSS headlines) now replaces the
  board in that tab, like top sites already did; Back brings the board back. A page
  that's already open is switched to instead, and an empty new tab you switched away
  from closes. Cmd/Ctrl+click opens a page in a new tab behind the board, so you can
  open several and stay. The toolbar popup and the Ctrl+Shift+K overlay still open
  new tabs, since they sit on a page you're using.

### Added
- **`O` and `F` open in a new tab.** On the new tab, `o`/Enter and `f` hints open here;
  `O` and `F` do the same into a new tab behind the board, as in Vimium.

## [2.2.0] — 2026-12-14

### Added
- **Ctrl+J / Ctrl+K in Recall search.** You can now move through search results with
  the vim-style Ctrl+J (down) and Ctrl+K (up), as well as the arrow keys. This works in
  the new tab's Recall search and in the recall overlay.

### Changed
- **A quick glance no longer counts as a visit.** A tab now counts as visited only
  after about 3 seconds in front. Flicking past tabs with Ctrl+Tab, clicking through
  them to check what's open, or landing on one when you close its neighbor no longer
  resets its auto-let-go clock or moves it up in Recall.

### Fixed
- **Auto-let-go now works on tabs that were already open when Kept started.** After
  Kept was installed, updated or reloaded, tabs that were already loaded were treated
  as possibly holding unsaved typing and never let go, until you reloaded them. Kept
  now checks them as soon as it starts, and again when you switch auto-let-go on.

## [2.1.0] — 2026-12-13

### Changed
- **Auto-let-go now clears the tabs you read, too.** A tab you read or came back to
  used to be kept forever; now it just gets twice your window (6 days on Balanced)
  before it's let go. Restored and never-viewed tabs are no longer exempt, tabs keep
  their age across browser restarts, and a sweep lets go of at most 5 at a time.

### Added
- **Research threads settle together.** When a whole thread of tabs you opened from
  each other goes quiet (a day on Balanced), it's let go as one set: one undo, one row
  in recall, and one click brings the whole thread back.
- **Bookmarks in recall (optional).** Find bookmarks alongside everything else, ranked by
  how recently you've used them; a Bookmarks panel shows the ones you use and gently offers to
  let go of the ones untouched for a year (moved to a "Let go (Kept)" folder — never deleted).
- **Pick up where you left off.** A board panel with the research threads Kept let go of
  in the last 3 days — one click brings a whole thread back.
- **Scratchpad.** One quick note on the board, saved on your device as you type.
- **A "today" line.** Under the date: the weather for a city you choose and what's
  coming back today — each only when there's something to say.
- **Backup & restore.** Save everything Kept knows to one file (optionally
  password-protected) and restore it into any other copy of Kept — a new computer, the
  store version, or after moving the folder. Restoring merges; it never deletes.

### Fixed
- **Your board layout can no longer be reset by a hiccup.** If the new tab couldn't read
  your saved board for a moment, a one-time upgrade could save the default layout over
  yours. It now retries, and never saves a board it didn't actually load.

## [2.0.0] — 2026-12-11

### Changed
- ypuf is now Kept: new name, new stacked-tab mark, and a new home at https://kept.orchurate.com. Your archive, settings and board carry over untouched.

### Removed
- The crypto price panel. Existing crypto panels disappear from the board and their cached prices are deleted.

### Fixed
- Turning on Recall by meaning could fail with "Couldn't download" when Kept doesn't have access to all sites: GitHub now serves the model from a new address, which the download permission now covers.

## [1.3.1] — 2026-09-29

### Changed
- **Crypto prices now come from DefiLlama instead of CoinGecko.** CoinGecko's free
  price API began blocking some connections outright — for hours, even when asked only
  every 15 minutes — leaving the panel dark. DefiLlama is free, needs no account, and
  understands the same coin ids (`bitcoin`, `ethereum`, …), so your existing panels
  keep working as they are. If you haven't given Kept access to all sites, the panel
  asks once for access to DefiLlama. Prices refresh about once a minute, and the
  panel's "as of" time now shows when the price was actually observed, not just when
  Kept last fetched it.

### Fixed
- **The crypto price panel no longer multiplies its requests.** Free price APIs limit
  requests per network address, and every open new tab fetched prices on its own once
  a minute — then kept asking after being refused, which kept it refused. All open
  boards now share a single price check about once a minute.
- **A failing feed or price source now waits before retrying.** Instead of trying
  again on every new tab, Kept backs off — 1, 2, 4, 8, then 15 minutes (longer if the
  source asks) — and shows the last prices or headlines it has in the meantime.
- **Switching tabs is much lighter.** Kept kept how long and how often you visit
  pages in one big record that it rewrote — and sent to every open new tab — each
  time you switched tabs, changed pages, or moved between windows; after a few months
  of browsing that was megabytes per switch. It now keeps one small entry per page
  and updates only the pages involved. Your existing history moves over by itself
  the first time the new version runs, and still never leaves your device.

## [1.3.0] — 2026-07-05

### Added
- **Recall panel paging.** The new-tab Recall panel now walks the whole let-go archive in
  calm pages of 7 — page 1 stays the "reaching for these" peek, later pages walk back
  reverse-chronologically under Today / This week / Earlier headers. Flip with the subtle
  `‹ ›` arrows beside "Search all let-go pages…", or `]` / `[` (or `→` / `←`) in the
  keyboard layer (`g g` / `G` jump to the newest / oldest page). A quiet "N let go" count reassures that
  nothing was lost. Still search-first and local-only; the ⌘⇧K overlay is unchanged.

## [1.2.0] — 2026-06-24

### Added
- **Recall by meaning (opt-in).** A new Settings toggle lets recall find a page by what
  it was *about*, not just the words it used — type "the article about quitting tech to
  farm" and it surfaces a page that never said any of those words. It's **off by default**;
  turning it on downloads a small (~30&nbsp;MB) language model **once** and then runs
  **entirely on your device** — your pages and searches never leave your machine, and
  keyword recall keeps working throughout. Turn it off to delete the model and everything
  it built. *(An experiment — see if you reach for it.)*

### Fixed
- **The recall (`⌘⇧K`) and snooze (`⌘⇧S`) command bars now always sit on top.** On some
  pages a high-stacking element could paint over the overlay; it now claims the top layer
  so nothing covers it.

## [1.1.0] — 2026-06-23

### Added
- **One-box recall.** A single search box now finds any page — open, let go, or
  snoozed — and the primary action adapts to what it finds: jump to a tab you
  already have open, or reopen / restore an archived one. Results are intent-ranked,
  so the pages you keep returning to rise to the top.
- **Search by session and time.** Narrow recall with episodic pivots — `with:github`
  to find what you let go alongside a site, or a phrase like "yesterday" or
  "last week" — shown as dismissible chips you can clear with a click.
- **Proactive recall.** Before you type, the panel offers a small *"Reaching for
  these"* set — the pages you're most likely reaching for right now (recently active
  and often revisited), so the best search is often the one you never run.
- **Matched-term highlighting** in the content excerpt, even on fuzzy hits
  (typing `googl` highlights the matched **google**).
- **A "What the icons mean" legend** in Settings, and a quiet ↻ marker on rows you
  revisit often. Press `,` to open Settings from the board.

### Changed
- **Calmer, uniform recall rows.** The "bring back the set" (⊕) chip and the
  frequency marker now sit inline on the meta line, so every row is the same height.
  Snooze items drop the set chip — that timeline is just about when a page returns.

### Fixed
- **No more duplicate recall rows.** A page you let go more than once now appears
  once — fixed both at the source (one stored record per page) and in the proactive
  and pivot lists.

## [1.0.2] — 2026-06-22

### Fixed
- **Keyboard delete now acts on the row you're on.** After letting a recall row go with
  `d`, the cursor advances past it instead of leaving the just-removed row in the count —
  so the next `d` no longer deletes the wrong page. `u` still undoes your most recent let-go.
- **The Recall panel's top heading and footer are no longer dimmed** by the panel's scroll
  fade — "Today" and the "Search all let-go pages…" footer now read fully.

## [1.0.1] — 2026-06-20

### Added
- A calm **empty state for the Recall panel** — when you have no let-go pages yet,
  the puff mark scatters and reforms (let go → recalled) over a teaching line, with a
  soft time-of-day glow. The Snooze empty state gained a matching second line. Both
  collapse to a still mark under reduced motion.

## [1.0.0] — 2026-06-19

First public release — submitted to the Chrome Web Store.

### Added
- **Auto-let-go.** Kept conservatively archives idle tabs you've stopped using;
  they fade with a soft *puff*. Always an instant undo, learns from what you
  reopen, and never touches pinned, audio, login, or form tabs, or protected sites.
- **Recall by content.** Every let-go page is indexed by its readable text,
  on-device. A command bar (`Ctrl/Cmd+Shift+K`) searches by what a page *said*,
  with content snippets and an "often revisited" signal.
- **Snooze.** Send a tab away until later today, this evening, tomorrow morning,
  the weekend, next week, or when you're back — with a guaranteed return
  (`Ctrl/Cmd+Shift+S`).
- **Bring back the set.** Restore a page together with the working set of tabs it
  was open with.
- **The calm new-tab board.** A quiet, glanceable board: the recall shelf plus
  optional panels (RSS, crypto prices, top sites), a full keyboard layer, and
  light / dark / starlit-night themes.
- **The living-puff favicon.** The tab's favicon and title as an ambient barometer
  of the snooze queue — a barely-there breath, time-of-day tint, and one-shot
  arrival / let-go moments. Reduced-motion-gated to a still mark.

### Privacy & security
- **100% local.** Page content is never transmitted — no servers, no accounts, no
  analytics. Incognito is never indexed; sensitive domains are excluded (recorded
  as title + address only); form inputs are never captured.
- The optional `<all_urls>` host permission is requested **only in-gesture** —
  when you turn on content indexing or add a panel source — never by default.
- No remote code; the extension is unminified vanilla JS bundled in the package.

[Unreleased]: https://github.com/momentmaker/kept/compare/v2.3.1...HEAD
[2.3.1]: https://github.com/momentmaker/kept/releases/tag/v2.3.1
[2.3.0]: https://github.com/momentmaker/kept/releases/tag/v2.3.0
[2.2.0]: https://github.com/momentmaker/kept/releases/tag/v2.2.0
[2.1.0]: https://github.com/momentmaker/kept/releases/tag/v2.1.0
[2.0.0]: https://github.com/momentmaker/kept/releases/tag/v2.0.0
[1.3.1]: https://github.com/momentmaker/kept/releases/tag/v1.3.1
[1.3.0]: https://github.com/momentmaker/kept/releases/tag/v1.3.0
[1.2.0]: https://github.com/momentmaker/kept/releases/tag/v1.2.0
[1.1.0]: https://github.com/momentmaker/kept/releases/tag/v1.1.0
[1.0.2]: https://github.com/momentmaker/kept/releases/tag/v1.0.2
[1.0.1]: https://github.com/momentmaker/kept/releases/tag/v1.0.1
[1.0.0]: https://chromewebstore.google.com/detail/fpapcjbmlhcclofloedaklhkeneiajid
