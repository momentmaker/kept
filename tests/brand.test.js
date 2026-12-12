'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const manifest = JSON.parse(read('extension/manifest.json'));

test('the store listing title, short name and description match the approved copy', () => {
  assert.equal(manifest.name, 'Kept — a calm new tab that tidies itself');
  assert.equal(manifest.short_name, 'Kept');
  assert.equal(manifest.description, 'Tabs you stop using tidy themselves away. Find any page again by what was on it. Snooze and feeds, calm and 100% local.');
  assert.ok(manifest.name.length <= 75 && manifest.description.length <= 132, 'within Web Store limits');
});

test('the toolbar tooltip and shelf command say Kept', () => {
  assert.equal(manifest.action.default_title, 'Kept');
  assert.equal(manifest.commands._execute_action.description, 'Open the Kept shelf');
});

test('both mark sources exist and the retired puff mark is gone', () => {
  assert.ok(fs.existsSync(path.join(__dirname, '../extension/icons/kept-mark.svg')));
  assert.ok(fs.existsSync(path.join(__dirname, '../extension/icons/kept-mark-small.svg')));
  assert.ok(!fs.existsSync(path.join(__dirname, '../extension/icons/ypuf-mark.svg')));
});

test('pages show the Kept mark and wordmark, with the small mark as the board favicon', () => {
  const board = read('extension/newtab/newtab.html');
  const popup = read('extension/popup/popup.html');
  for (const html of [board, popup]) {
    assert.ok(html.includes('class="kept-mark"'), 'inline Kept mark');
    assert.ok(!html.includes('puff-mark'), 'no puff mark');
  }
  assert.ok(board.includes('../icons/kept-mark-small.svg'), 'favicon link');
});

test('the Recall empty state builds the Kept mark, not the puff', () => {
  const js = read('extension/newtab/newtab.js');
  assert.ok(js.includes('function recallMarkSvg()') && !js.includes('recallPuffSvg'));
  assert.ok(!/recall-puff|puff-mark/.test(read('extension/newtab/newtab.css') + read('extension/style.css')));
});

test('the in-page recall overlay shows the Kept mark, not the puff', () => {
  const js = read('extension/overlay/overlay.js');
  assert.ok(js.includes('function keptMark()'), 'overlay builds the Kept mark');
  assert.ok(!/puffMark|5\.3, 10\.7/.test(js), 'no puff mark geometry left');
});
