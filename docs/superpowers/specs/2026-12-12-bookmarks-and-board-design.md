# Bookmarks in recall + a fuller new tab — design

**Date:** 2026-12-12 · **Status:** approved in brainstorming, awaiting spec review
**Ships as:** part of v2.1.0, with the tab-sprawl work already on `main`

## 1. Intent

The second and third threads from the post-rename brainstorm (the first, tab sprawl,
is merged). Owner weighting for new work: 70% "my own day", 20% "the moat", 10% "win
users". Owner chose:

- **Bookmarks:** found in recall, a Bookmarks panel, and a quiet "dead bookmarks" view
  (option C). "Let go" of a bookmark moves it to a folder — never deletes. Dead = not
  opened in 12 months.
- **New tab:** "Pick up where you left off" (A), a scratchpad (C), and "today at a
  glance" (D) with weather from a city the owner types (Open-Meteo, no account).

**Product lines held** (CONTEXT §9): no manual organization system (Kept never asks you
to file bookmarks — it ranks by measured use and only offers to move the dead ones); no
interrupt surfaces (everything is opt-in, quiet, and absent when it has nothing to say);
everything local except the one disclosed weather fetch; no AI.

**Success:** the owner glances at the new tab and finds yesterday's threads, a note, and
today's line useful; any bookmark is one search away; the dead list is honest and
letting go is reversible without Kept.

## 2. Bookmarks

### 2.1 Access

- New **optional** permission `bookmarks` (manifest `optional_permissions`). Optional
  means an update never disables Kept for existing users (a required permission with a
  new warning would).
- Requested in-gesture when the user (a) adds the Bookmarks panel, or (b) turns on
  "Include bookmarks in recall" in Settings. **The permission is the single gate**:
  held → bookmarks appear in recall and the panel works; revoked → recall omits them and
  the panel shows "Kept needs access to show bookmarks" with a Grant button. Turning
  the Settings toggle off removes the permission (`chrome.permissions.remove`).

### 2.2 Pure core — `lib/bookmarks.js`

- `flatten(tree) -> [{ id, title, url, parentId, index, folderPath, dateAdded, dateLastUsed }]`
  — every http(s) bookmark with its folder path (e.g. `"Bookmarks bar / Recipes"`);
  skips folders, non-web schemes, and nodes with `unmodifiable` set (admin-managed).
- `lastUsed(b, lastActiveAt) -> ms` — the newer of Chrome's `dateLastUsed` and Kept's
  durable `signal.lastActiveAt[url]` (any route of opening counts); a bookmark with
  neither is judged by `dateAdded`.
- `rank(list, lastActiveAt) -> list` — most recently used first.
- `isDead(b, lastActiveAt, now) -> boolean` — `now - lastUsed > 365 days`.
- `search(list, q) -> list` — every query token must appear (case-insensitive) in the
  title, URL, or folder path.
- `planLetGo(bookmarks, folderId) -> [{ id, from: { parentId, index }, to: { parentId } }]`
  and `undoOrder(moves) -> moves` (restore in reverse so indexes land back exactly).

### 2.3 In recall

- The board's one-box recall search (the Recall panel) adds up to **5 bookmark rows**
  after its other results: matches of `bookmarks.search`, ranked by `lastUsed`, skipping
  any whose origin+path already appears in the results. Row kind `'bookmark'`, a quiet
  "bookmark" tag, the folder path in the meta line.
- Activating a bookmark row opens it via a new SW message `{ type: 'open-bookmark', url }`;
  the SW opens only a URL that is currently bookmarked (intersect, like `restore-set`),
  and jumps to an already-open tab instead of duplicating it.
- The ⌘⇧K overlay is unchanged in v2.1.0 (its rows open by record id; bookmarks have
  none). Bookmarks reach it in a later release if dogfood asks.
- The SW memoizes the flattened tree for 30 s per worker life (no bookmark listeners —
  the API is absent until granted, and a 30 s memo is cheap).

### 2.4 Bookmarks panel

- Addable board panel `bookmarks`, label "Bookmarks", hint "the ones you use".
- Shows the **8** most recently used bookmarks (favicon + title, one click opens), like
  Top sites.
- Footer: "N haven't been opened in a year" when N > 0, nothing otherwise. Clicking it
  opens the dead list inside the panel: rows of title · folder · "last opened 2 years
  ago" with **Let go**, plus **Let go of all N**, and **Back**.
- **Let go** moves the bookmark(s) into a folder **"Let go (Kept)"** under Other
  bookmarks (found by `folderType === 'other'`, fallback the root's second child;
  created on first use). An inline "Let go of N · Undo" line stays for 10 s; Undo moves
  each back to its original folder and position (`undoOrder`). Nothing is deleted;
  bookmarks in the folder are still found by recall.

## 3. A fuller new tab

### 3.1 "Pick up where you left off" — panel `resume`

- Threads settled in the last **3 days**, newest first, at most **5** rows: lead page
  title, "N pages · <time ago>", favicon. Activating a row sends `restore-thread`.
- Empty: "Research threads you leave settle here."
- Data: new SW message `resume-list` → `threads.recent(metas, now, { maxAgeMs, cap })`
  over `store.listMetaRecent()` (threadId / threadLead already carried) + hydrated lead
  records.
- Joins the **default board for new installs** (`DEFAULT_BOARD`, lane 2). Existing
  boards are untouched (add it from the picker).

### 3.2 Scratchpad — panel `scratchpad`

- One plain-text note (`<textarea>`, `maxlength` 10 000), autosaved to
  `chrome.storage.local` key `scratchpad` (`{ text, savedAt }`) 600 ms after typing
  stops; a faint "saved" appears briefly. Never synced, sent, or searched.
- One scratchpad per board (the picker hides it once placed).

### 3.3 The "today" line

- A second line under the date in the board header (`#board-today`), composed by pure
  `lib/today.js` `compose({ weather, comingBack, letGoThisWeek }) -> string`:
  parts joined by " · ", each present only when it has something — weather (once a city
  is set and a forecast is cached), "N coming back today" (snoozes whose `returnAt` falls
  before local midnight), "N let go this week" (auto-let-go on and N > 0). Empty →
  the line is hidden.
- **Weather setup** (Settings → "Weather"): a city field. On save, the board requests
  host access to `https://geocoding-api.open-meteo.com/*` and `https://api.open-meteo.com/*`
  in-gesture, looks the city up once
  (`geocoding-api.open-meteo.com/v1/search?name=<city>&count=1`), and stores
  `weather: { city, lat, lon, unit }` locally (coordinates rounded to 2 decimals).
  Clearing the field removes the setting.
- **Forecast:** through the existing network broker (`brokerLoad`, cache key
  `panel:weather`, TTL 30 min, shared back-off), URL
  `api.open-meteo.com/v1/forecast?latitude=…&longitude=…&current=temperature_2m,weather_code&temperature_unit=…`.
  Pure `lib/weather.js`: `parse(json) -> { temp, code }`, `describe(code) -> words`
  (WMO codes → "clear", "partly cloudy", "fog", "drizzle", "rain", "snow", "showers",
  "thunderstorm"), `defaultUnit(locale) -> 'fahrenheit' | 'celsius'` (US, Liberia,
  Myanmar → °F), `line({ temp, code }, unit) -> "4° light rain"`-style text.
- **Disclosure** beside the field: "fetches open-meteo.com · sees your IP + the city's
  rough location". Unit switch (°F/°C) beside it.

## 4. Privacy & store

- `site/privacy.html` and `docs/store/permissions-and-data.md`: the optional
  `bookmarks` permission (read to search/rank; move only when the user lets go; never
  sent anywhere), the optional Open-Meteo hosts (city name once, rounded coordinates
  twice an hour at most, only after the user sets a city), the scratchpad (local only).
  Privacy policy "Effective" date bumped.
- Store listing: one line each for bookmarks in recall and the new panels.

## 5. Testing

- `tests/bookmarks.test.js` — flatten (folders, paths, non-web, managed), lastUsed (both
  clocks, dateAdded fallback), rank, isDead at the 365-day edge, search (multi-token,
  folder match), planLetGo / undoOrder (same-folder index order).
- `tests/weather.test.js`, `tests/today.test.js` — parse/describe/defaultUnit/line;
  compose with every part present/absent.
- `tests/threads.test.js` — `recent` (3-day cut, cap 5, newest first, one row per thread).
- Wiring tests (source-level, as the repo does): optional permission in the manifest;
  open-bookmark intersects with current bookmarks; one-box appends bookmark rows only
  when the permission is held; panels registered; DEFAULT_BOARD carries `resume`;
  weather fetch goes through `brokerLoad`; no fetch without a saved city.
- Full suite green; manual dogfood section for v2.1.0.

## 6. Out of scope

- Bookmarks in the ⌘⇧K overlay; content indexing of bookmarked pages Kept never captured;
  deleting bookmarks; editing or creating bookmarks.
- Multiple scratchpads, formatting, or searching the scratchpad.
- Weather beyond current conditions (no forecast days), browser geolocation.
