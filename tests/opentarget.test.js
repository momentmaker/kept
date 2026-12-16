'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const ot = require('../extension/lib/opentarget.js');

const BOARD = 7;
const open = { id: 3, windowId: 1 };

// --- the page isn't open yet ----------------------------------------------

test('here: the board tab navigates to the page', () => {
  assert.deepEqual(ot.place({ where: 'here', hereTabId: BOARD, existing: null }), { action: 'navigate', tabId: BOARD });
});

test('background: a new tab opens behind the board', () => {
  assert.deepEqual(ot.place({ where: 'background', hereTabId: BOARD, existing: null }), { action: 'create', active: false });
});

test('no where (popup, overlay): a new focused tab, as before', () => {
  assert.deepEqual(ot.place({ existing: null }), { action: 'create', active: true });
});

test('here without a known board tab falls back to a new focused tab', () => {
  assert.deepEqual(ot.place({ where: 'here', hereTabId: null, existing: null }), { action: 'create', active: true });
});

// --- the page is already open in another tab ----------------------------------

test('here: switch to the open tab and close a fresh board tab', () => {
  assert.deepEqual(ot.place({ where: 'here', hereTabId: BOARD, existing: open, fresh: true }),
    { action: 'focus', tabId: 3, windowId: 1, closeTabId: BOARD });
});

test('here: a board tab with history to go Back to is kept', () => {
  assert.deepEqual(ot.place({ where: 'here', hereTabId: BOARD, existing: open, fresh: false }),
    { action: 'focus', tabId: 3, windowId: 1, closeTabId: null });
});

test('the board never closes itself when the open tab is the board tab', () => {
  assert.equal(ot.place({ where: 'here', hereTabId: 3, existing: open, fresh: true }).closeTabId, null);
});

test('background: an already-open page is left alone (you stay on the board)', () => {
  assert.deepEqual(ot.place({ where: 'background', hereTabId: BOARD, existing: open, fresh: true }), { action: 'none' });
});

test('no where: switch to the open tab, close nothing', () => {
  assert.deepEqual(ot.place({ existing: open, fresh: true }), { action: 'focus', tabId: 3, windowId: 1, closeTabId: null });
});

// --- parsing a request's where ---------------------------------------------------

test('whereOf accepts only here or background', () => {
  assert.equal(ot.whereOf('here'), 'here');
  assert.equal(ot.whereOf('background'), 'background');
  assert.equal(ot.whereOf('elsewhere'), undefined);
  assert.equal(ot.whereOf(undefined), undefined);
  assert.equal(ot.whereOf({}), undefined);
});

// --- several pages at once (a set, a thread) ----------------------------------------

test('a group opened here: the first page takes the board tab, the rest open behind it', () => {
  assert.deepEqual(ot.groupWhere('here', 0), 'here');
  assert.deepEqual(ot.groupWhere('here', 1), 'background');
});

test('a group opened in the background stays behind the board', () => {
  assert.equal(ot.groupWhere('background', 0), 'background');
  assert.equal(ot.groupWhere('background', 2), 'background');
});

test('a group with no where keeps today\'s behavior', () => {
  assert.equal(ot.groupWhere(undefined, 0), undefined);
  assert.equal(ot.groupWhere(undefined, 3), undefined);
});
