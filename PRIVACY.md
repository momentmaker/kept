# Kept — Privacy Policy

**Effective date:** 2026-12-12
**Applies to:** the Kept Chrome extension ("Kept", "the extension").

## The one-sentence version

**Kept is 100% local. Nothing Kept records about your tabs or pages ever leaves
your device — there are no Kept servers, no accounts, no analytics, and nothing
is ever sold or shared.**

Kept is a *local index*, like your browser's own history — not a data processor.

---

## What Kept stores (all on your device)

To let you close tabs and find them again, Kept keeps the following in your
browser's own local storage (`chrome.storage.local` and IndexedDB), on your
computer only:

- **A content index of pages you let go** — the page title, its address (with
  the query string stripped off), and the readable article text, extracted
  on-device with Mozilla's Readability (the same engine as Reader Mode, which
  skips navigation, sidebars, ads, and form fields).
- **Dwell / revisit signals** — how long and how often you keep a tab open, so
  Kept can tell a tab you care about from a forgotten one. Counts and durations,
  keyed by address.
- **Your settings** — the panels on your new-tab board, your theme, your
  protected sites, snooze schedules, which feeds/sources you added, and the city
  you chose for weather (with its rough coordinates), if you set one.
- **Your scratchpad note**, if you use the Scratchpad panel — stored only on your
  device; never synced, sent, or searched.

**Backups (only when you make one).** In Settings you can save a backup file of
your archive, visit signals and settings, and restore it into another copy of
Kept. The file is created on your device and saved wherever you choose; Kept
never sends it anywhere. Without a password the file is readable (it holds the
text of pages you let go); with a password it is encrypted on your device.
Restoring merges into the other copy and never deletes anything.

**Bookmarks (optional).** If you turn on bookmarks in recall or add the Bookmarks
panel, Kept asks for permission to read your bookmarks. It uses them only on your
device: to find them in recall, to rank them by how recently you've used them, and —
only when you choose "Let go" — to move a bookmark into a folder named
"Let go (Kept)". Kept never deletes, edits, or sends your bookmarks anywhere.
Turn the setting off and Kept gives the permission back.

All of this lives on your machine. **Uninstalling Kept deletes it.**

---

## What Kept never does

- **Never transmits** your browsing history, page content, tab data, or any of
  the above off your device.
- **No analytics, no telemetry, no tracking.** Kept has no servers and makes no
  "phone home" requests.
- **No accounts, no sign-in.**
- **Never sells, rents, or shares** your data with anyone. There is no third
  party to share it with.

---

## What Kept deliberately excludes

- **Incognito windows are not indexed at all** (the extension is disabled in
  incognito — `incognito: "not_allowed"`).
- **Sensitive sites are excluded by default** — a built-in blocklist covers
  banking, health, government, and password-manager domains. Pages on those
  sites are closed and recorded as **title + address only** (never their text),
  and you can add your own domains to this list.
- **Form fields and input values are never captured.** Kept reads the article
  text of a page, not what you type into it.

---

## Network requests

The core of Kept — letting tabs go and recalling them — makes **zero network
requests**. Page text is extracted locally; recall search runs locally.

The **only** outbound requests come from **optional features you turn on**:

- An **RSS panel** fetches the feed URL **you** entered, from the site you chose.
- **Weather** (off until you type a city in Settings) looks the city up **once**
  at open-meteo.com, then asks open-meteo.com for the current weather at most
  twice an hour, sending only coordinates rounded to about 1 km. Open-Meteo sees
  your IP address, as any website would; no account, key, page content, or
  browsing data is involved. Clear the city to stop.

These are opt-in, and each is disclosed where you turn it on (the panel
footer for feeds, Settings for weather) (e.g. "fetches example.com · sees your IP + timing"). Kept grants the
host access for these **in the moment you add the panel**, and adds no tracking
of its own — the request is an ordinary web fetch to the source you picked, the
same as if you visited it in a tab. If you add no such panels, Kept makes no
network requests at all.

Kept also uses Chrome's built-in, on-device APIs for site icons (`_favicon`) and
your most-visited sites (`topSites`); these do not leave your device.

---

## Your controls

- **"What's indexed"** — a view in the popup listing everything Kept has stored,
  shown as plain text.
- **Forget** — one click to remove a single page, or every page from a domain,
  from the index (and its dwell/revisit signals with it).
- **Protected sites** — keep any site from ever being auto-closed.
- **Uninstall** — removes Kept and all of its local data.

---

## Why Kept asks for the permissions it does

Each permission serves the single purpose of managing and recalling your tabs,
entirely on-device:

| Permission | Why |
|---|---|
| `tabs`, `activeTab` | See and manage your open tabs (the core of a tab manager). |
| `scripting` | Inject the recall/snooze command bar and read a page's readable text **on-device** when you let it go. |
| `storage` | Save the local index + your settings on your device. |
| `alarms` | Wake snoozed tabs at the time you chose. |
| `notifications` | Show the "undo" prompt after a tab is let go. |
| `offscreen` | Play the brief "puff" sound when a tab is let go. |
| `topSites`, `favicon` | Power the optional Top-Sites board panel and show site icons (Chrome's local APIs). |
| `bookmarks` (**optional**) | Requested **only when you turn on** bookmarks in recall or add the Bookmarks panel — to find and rank your bookmarks on-device, and to move one into "Let go (Kept)" when you choose. Never deleted, edited, or sent. |
| `api.open-meteo.com`, `geocoding-api.open-meteo.com` (**optional**) | Requested **only when you set a weather city** — the city name once, rounded coordinates at most twice an hour. |
| `host_permissions` (`<all_urls>`, **optional**) | Requested **only when you ask** — to index a page's text on let-go, or to fetch a panel source you added. Not granted by default. |

---

## Children

Kept is a general-purpose productivity tool and is not directed at children.

## Changes to this policy

If this policy changes, the updated version will be posted here with a new
effective date. Kept's local-only design is core to the product; any change that
affected it would be announced prominently.

## Contact

Questions about privacy? Open an issue at
<https://github.com/momentmaker/kept> or email **kept@orchurate.com**.
