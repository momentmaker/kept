'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const bg = read('extension/background.js');
const fnBody = (src, name) => {
  const at = src.indexOf(`async function ${name}(`);
  assert.ok(at >= 0, `${name} exists`);
  const ends = [src.indexOf('\nasync function ', at + 10), src.indexOf('\nfunction ', at + 10)].filter((i) => i > 0);
  return src.slice(at, Math.min(...ends));
};

test('bookmarks is an optional permission only (an update never disables Kept)', () => {
  const m = JSON.parse(read('extension/manifest.json'));
  assert.ok((m.optional_permissions || []).includes('bookmarks'));
  assert.ok(!m.permissions.includes('bookmarks'));
});

test('every bookmarks path checks access first', () => {
  assert.match(fnBody(bg, 'bookmarkList'), /hasBookmarkAccess\(\)/);
  assert.match(bg, /permissions\.contains\(\{ permissions: \['bookmarks'\] \}\)/);
});

test('open-bookmark only opens a URL that is currently bookmarked (Review Focus 1)', () => {
  const body = fnBody(bg, 'openBookmark');
  assert.match(body, /bookmarkList\(\)/);
  assert.match(body, /\.some\(\(b\) => b\.url === url\)/);
  assert.match(bg, /msg\.type === 'open-bookmark'/);
});

test('one-box recall appends bookmark rows; let go and undo are routed', () => {
  assert.match(fnBody(bg, 'getRecallResults'), /bookmarkRows\(/);
  assert.match(bg, /msg\.type === 'bookmarks-overview'/);
  assert.match(bg, /msg\.type === 'bookmarks-let-go'/);
  assert.match(bg, /msg\.type === 'bookmarks-undo'/);
  assert.match(fnBody(bg, 'letGoBookmarks'), /letGoFolderId\(\)/);
  assert.match(fnBody(bg, 'letGoFolderId'), /bookmarks\.LET_GO_FOLDER/);
});

const nt = read('extension/newtab/newtab.js');

test('the board renders bookmark rows and opens them through the SW', () => {
  assert.match(nt, /it\.kind === 'bookmark'/);
  assert.match(nt, /bookmark: \(url, ev\) => send\('open-bookmark', \{ url, \.\.\.openOpts\(ev\) \}\)/);
});

test('the Bookmarks panel asks for the optional permission in-gesture and shows a grant affordance without it (Review Focus 3)', () => {
  assert.match(nt, /registerPanelType\('bookmarks', \{/);
  assert.match(nt, /permission: 'bookmarks'/);
  assert.match(nt, /function grantPermissionThenAdd\(/);
  assert.match(nt, /chrome\.permissions\.request\(\{ permissions: \[perm\] \}/);
  assert.match(nt, /Kept needs access to show bookmarks/);
});

test('letting go offers an inline undo; Settings toggles recall access', () => {
  assert.match(nt, /send\('bookmarks-let-go'/);
  assert.match(nt, /send\('bookmarks-undo'/);
  assert.match(nt, /function buildBookmarksGroup\(/);
  assert.match(nt, /chrome\.permissions\.remove\(\{ permissions: \['bookmarks'\] \}/);
});

test('SW overview uses the pure bookmarks.overview (top excludes dead + let-go)', () => {
  assert.match(fnBody(bg, 'bookmarksOverview'), /bookmarks\.overview\(/);
});

test('I4: letting go keeps you in the dead list, one Undo covers every let-go, double-clicks are ignored', () => {
  const at = nt.indexOf("registerPanelType('bookmarks'");
  const panel = nt.slice(at, nt.indexOf('registerPanelType(', at + 10));
  assert.match(panel, /pendingMoves = pendingMoves\.concat\(/);
  assert.match(panel, /if \(letGoInflight\) return;/);
  assert.match(panel, /renderDead\(o\.dead\)/);
  assert.match(panel, /no sign of use in a year/);
  assert.doesNotMatch(nt, /haven't been opened in a year/);
});

test('I5: the panel follows the permission live (granted or revoked while open)', () => {
  const at = nt.indexOf("registerPanelType('bookmarks'");
  const panel = nt.slice(at, nt.indexOf('registerPanelType(', at + 10));
  assert.match(panel, /chrome\.permissions\.onAdded\.addListener\(onPerm\)/);
  assert.match(panel, /chrome\.permissions\.onRemoved\.addListener\(onPerm\)/);
  assert.match(panel, /chrome\.permissions\.onRemoved\.removeListener\(onPerm\)/);
});

test('the bookmarks setting uses Kept\'s own switch like every other Settings toggle (no raw checkbox)', () => {
  const at = nt.indexOf('function buildBookmarksGroup(');
  const body = nt.slice(at, nt.indexOf('\n  function ', at + 10));
  assert.match(body, /className = 'switch'/);
  assert.match(body, /setAttribute\('role', 'switch'\)/);
  assert.match(body, /className = 'toggle-row'/);
  assert.doesNotMatch(body, /type = 'checkbox'/);
});

test('the bookmarks setting body spaces its switch and note like the other groups', () => {
  const at = nt.indexOf('function buildBookmarksGroup(');
  const body = nt.slice(at, nt.indexOf('\n  function ', at + 10));
  assert.match(body, /body\.className = 'auto-body'/);
});
