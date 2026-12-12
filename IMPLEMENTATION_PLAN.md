# Rename to Kept — stages

Detailed tasks: `docs/superpowers/plans/2026-12-11-rename-to-kept.md` · Spec: `docs/superpowers/specs/2026-12-11-rename-to-kept-design.md`

## Stage 1: Internals (PR 1, Tasks 1–3)
**Goal**: Namespace, message tag, ids, logs and prose say kept/Kept; saved storage names sit behind `lib/legacynames.js`.
**Success Criteria**: No user data moves; dogfood reload keeps archive, theme, board.
**Tests**: `tests/legacynames.test.js`, updated `modelasset` / `broker-channel` / `semanticui` tests, `npm test`.
**Status**: Complete — PR #42

## Stage 2: Drop crypto (PR 2, Tasks 4–5)
**Goal**: Crypto panel gone; unregistered panel types drop off the board; crypto caches cleared.
**Success Criteria**: A board that had a crypto panel loads clean with no placeholder.
**Tests**: `tests/boardclean.test.js`, `npm test`, manual dogfood.
**Status**: Complete — PR #43

## Stage 3: Visible rebrand (PR 3, Tasks 6–9)
**Goal**: Kept name in manifest and pages; C3 stacked-tab mark; favicon moments land instead of vanish.
**Success Criteria**: Icons legible at 16/48/128 in light/dark/star; let-go settles into the back tab.
**Tests**: `tests/markscene.test.js`, `tests/markmoment.test.js`, `npm test`, manual check.
**Status**: Complete — PR #44

## Stage 4: Site, docs, guard (PR 4, Tasks 10–12) + release runbook
**Goal**: Site on kept.orchurate.com; all docs say Kept; guard test; v2.0.0 shipped.
**Success Criteria**: Guard passes; publish run green; store listing updated; old domain retired last.
**Tests**: `tests/legacy-name.test.js`, `npm test`.
**Status**: In Progress — PR #45 open; release runbook (plan) pending
