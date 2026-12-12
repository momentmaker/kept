# Backup & restore — design

**Date:** 2026-12-12 · **Status:** approved in brainstorming, awaiting spec review
**Ships as:** part of v2.1.0

## 1. Intent

Move everything Kept knows to another copy of Kept without losing anything: renaming the
unpacked folder (Brave gives it a new identity), switching to the store install, a new
computer, or a spare copy. Owner chose: **merge** on restore (never deletes), **manual
only** (no automatic backups, no new permission), **optional password** (encrypted when
set). Local only — the backup is a file the user saves; nothing is sent anywhere.

**Success:** back up on one copy, restore on another, and the archive, snoozes, visit
history, board and settings are all there; a wrong password or bad file changes nothing.

## 2. What the file carries

| Carried | Merge rule |
|---|---|
| Archive records (IndexedDB `entries`, incl. snoozed) | matched by canonical key (origin+path); the **newer `timestamp` wins**; the winner keeps the receiving copy's id when one exists |
| Visit signal (IndexedDB `signal`: dwell / revisits / lastActiveAt per URL) | per URL: max dwell, max revisits, max lastActiveAt |
| Settings: `boardConfig`, the theme key (`LEGACY_THEME_KEY`), `autoEagerness`, `protection`, `userBlocklist`, `weather`, `scratchpad` | taken **from the backup** (the board as you left it) |

**Not carried:** the search snapshot (rebuilt), vectors and the semantic model (rebuilt
on opt-in), panel caches, per-tab clocks (`tabstate`, `tabFirstSeen`, `tabDirtyMarks`),
undo/badge/relief bookkeeping, `autoEnabled` and `semanticEnabled` (they need this copy's
permissions/download). Permissions are never transferred.

After a restore the summary lists what the backup had on (auto-let-go, bookmarks in
recall, weather, recall by meaning) with a button for each; **nothing is switched on
silently**.

## 3. File format

```json
{ "format": "kept-backup", "version": 1, "createdAt": 0,
  "encrypted": false,
  "data": { "records": [], "signal": [], "settings": {}, "enabled": {} } }
```

Encrypted: `"encrypted": true`, `"kdf": { "name": "PBKDF2", "hash": "SHA-256",
"iterations": 310000, "salt": "<b64>" }`, `"cipher": { "name": "AES-GCM", "iv": "<b64>" }`,
and `"data"` is the base64 ciphertext of the JSON `data` object. Web Crypto only
(`crypto.subtle`), available in extension pages and in Node for tests. A file with
`version` > 1 is refused ("made by a newer Kept"); anything not matching the shape is
refused before any write.

## 4. Where it runs

- **Settings → Backup:** "Back up now" with an optional password field and the note
  "Without a password the file is readable; it holds the text of pages you let go.";
  "Restore from a backup…" (file picker; asks for the password when encrypted).
- Runs **in the board page** (same origin as the SW, so it opens Kept's IndexedDB
  directly with `lib/store.js` / `lib/signalstore.js`) — no 20 MB+ message through
  extension messaging. Download via a Blob URL and `<a download>` — no new permission.
- After a restore the page sends `backup-restored`; the SW rebuilds the search index
  (`search.buildFrom` + `persistSnapshot`) and re-arms clock snooze alarms
  (`snooze.pendingClock` → `createSnoozeAlarm`); the board re-renders and shows
  "Restored N pages, M snoozes, your board and settings".

## 5. Pure modules

- `lib/backup.js`: `build({ records, signal, settings, enabled, now })`, `validate(obj)
  -> { ok, error }`, `mergeRecords(existing, incoming, keyOf) -> { put, added, updated }`,
  `mergeSignal(existingRows, incomingRows) -> rows`, `pickSettings(all) -> settings`
  (the allowlist), `SETTINGS_KEYS`, `VERSION`.
- `lib/backupcrypto.js`: `encrypt(dataObj, password, subtle, rand) -> envelope fields`,
  `decrypt(envelope, password, subtle) -> dataObj` (throws a clear "wrong password or
  damaged file" on failure).

## 6. Privacy & docs

Both privacy policies: "Backups are files you create in Settings and save wherever you
choose; Kept never sends them anywhere. Without a password the file is readable." CHANGELOG
(Added), CONTEXT (§7 privacy note), MANUAL-DOGFOOD (round trip across two profiles,
encrypted and plain, wrong password).

## 7. Testing

- `tests/backup.test.js`: build/validate (version, shape, newer-version refusal),
  mergeRecords (newer wins, id kept, added vs updated counts, snoozed fields carried),
  mergeSignal (max rules), pickSettings (allowlist only).
- `tests/backupcrypto.test.js`: round trip with Node's `crypto.subtle`; wrong password
  throws; tampered ciphertext throws; salt/iv are random per call.
- Wiring (source-level): Settings group present; restore validates before writing; the
  SW handler rebuilds the index and re-arms alarms; no `downloads` permission added.

## 8. Out of scope

Automatic/scheduled backups, cloud sync, partial restores, restoring permissions,
restoring semantic vectors.
