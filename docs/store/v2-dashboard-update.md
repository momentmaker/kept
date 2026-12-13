# Web Store dashboard — v2.0.0 "Kept" listing update

> **Done** — applied and approved (2026-12-13). The v2.1.0 pass is `v2.1-dashboard-update.md`.

Everything to change in the [Developer Dashboard](https://chrome.google.com/webstore/devconsole)
once v2.0.0 clears review (the listing is locked while a review is pending). Do it all in one
pass, then **Submit for review** once. Anything not listed here stays as it is.

## Package tab

Nothing to do. v2.0.0 (`kept-2.0.0.zip`) was uploaded by the release workflow. **Title**
(`Kept — a calm new tab that tidies itself`) and **summary** come from the package and are
already correct.

## Store listing tab

**Description** — replace the whole field with:

```text
A calm new tab that tidies itself.

Kept quietly clears the tabs you've stopped caring about and gives you instant, full-text recall of everything you've ever had open. Tabs are open loops — let go of what's dead, recall what matters the moment you need it. Everything stays on your device.

Auto-let-go. Kept conservatively archives tabs you've left open for days and stopped using. They slip quietly into your archive; the bar gets lighter. There's always an instant undo, it learns from what you reopen, and it never touches pinned tabs, audio, logins, forms, or sites you protect.

Recall by content — the safety net. Every let-go page is indexed by its readable text, not just its title. Press Ctrl/Cmd+Shift+K anywhere and search by what a page said — "that article about the founder who quit Google to farm." Faster than re-googling, with content snippets and an "often revisited" marker so the pages you lean on rise to the top.

Snooze a tab. Send a tab away until later today, this weekend, next week, or when you're back at your desk — with a guaranteed return.

Bring back the set. Restore a page together with the working set of tabs it was open with — resume your whole research session in one click.

A calm new tab. A quiet, glanceable board: your recall shelf plus optional panels (RSS, top sites). A full keyboard layer for power users. Light, dark, and a starlit night mode.

Privacy is the whole point. Nothing Kept records ever leaves your device — no servers, no accounts, no analytics, nothing sold or shared. Page text is extracted locally and never transmitted. Incognito is never indexed; banking, health, and password-manager sites are excluded by default; form inputs are never captured. A visible "what's indexed" view and one-click "forget" put you in control. Open source (MIT).

Close what you're done with. Trust that nothing important is lost.
```

(Source of truth: `listing.md` → "Detailed description". Keep the two in sync.)

| Field | Value |
|---|---|
| Category | Productivity (unchanged) |
| Language | English (unchanged) |
| Store icon | `assets/store-icon-128.png` (128×128, the stacked-tab mark) |
| Small promo tile | `assets/promo-small-440x280.png` |
| Marquee promo tile | `assets/promo-marquee-1400x560.png` |
| Screenshots | the six `assets/screenshot-*.png` — delete the old ones first, upload in order 1→6 |
| Official URL / Homepage | `https://kept.orchurate.com` |
| Support URL | `https://kept.orchurate.com` |

## Privacy tab

| Field | Value |
|---|---|
| **Privacy policy URL** | `https://kept.orchurate.com/privacy` |
| Single purpose | **re-paste** from `permissions-and-data.md` → "Single purpose" — the dashboard field still says the old name |
| Permission justifications | **re-paste every one** (tabs, activeTab, scripting, storage, alarms, notifications, offscreen, topSites, favicon, unlimitedStorage, host) from `permissions-and-data.md` — several still say the old name, and the host text now names `release-assets.githubusercontent.com` (added in v2.0.0) |
| Remote code | **No** (unchanged) |
| Data usage + the three certifications | unchanged (`permissions-and-data.md` → "Data use & privacy practices") |

## Account (left menu — publisher-wide)

- **Contact email** → `kept@orchurate.com`, if it should show on the listing. (Verify the
  address when the dashboard sends a confirmation — it arrives via the Cloudflare forward.)

## Screenshots (1280×800)

Done: the six `assets/screenshot-*.png` are the real v2.0.0 UI (captured from the extension
running on demo data) framed with captions. To regenerate after a UI change, run the harness in
`scripts/store-shots/` (usage at the top of `capture.js`).

| File | Shows | Theme |
|---|---|---|
| `screenshot-1-recall.png` | ⌘⇧K recall bar finding a page by a phrase from its text | dark |
| `screenshot-2-board.png` | new-tab board: Recall, Snooze, an RSS feed | dark |
| `screenshot-3-letgo.png` | toolbar popup with auto-let-go on and "let go for you" markers | dark |
| `screenshot-4-snooze.png` | the snooze picker and its presets | dark |
| `screenshot-5-privacy.png` | popup → "What's indexed" | star |
| `screenshot-6-livingmark.png` | the living tab icon in its back-now state | dark |

## After it's approved

Tell Claude: it deletes the old-domain → kept.orchurate.com redirect rule in Cloudflare, removes
the temporary build checkout and `IMPLEMENTATION_PLAN.md`. Then let the old domain lapse.
