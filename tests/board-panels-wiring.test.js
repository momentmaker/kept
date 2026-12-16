'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const bg = read('extension/background.js');
const nt = read('extension/newtab/newtab.js');

test('resume: SW lists recent threads; the panel restores a thread; new installs get it by default', () => {
  assert.match(bg, /msg\.type === 'resume-list'/);
  assert.match(bg, /threads\.recent\(/);
  assert.match(nt, /registerPanelType\('resume', \{/);
  assert.match(nt, /send\('restore-thread', \{ recordId: it\.id, \.\.\.openOpts\(ev\) \}\)/);
  assert.match(bg, /\{ id: 'resume-1', type: 'resume', col: 2 \}/);
});

test('scratchpad: one local note, capped, autosaved, never sent', () => {
  assert.match(nt, /registerPanelType\('scratchpad', \{/);
  assert.match(nt, /const SCRATCH_KEY = 'scratchpad';/);
  assert.match(nt, /maxLength = 10000/);
  assert.match(nt, /setTimeout\(save, 600\)/);
  const at = nt.indexOf("registerPanelType('scratchpad'");
  const body = nt.slice(at, nt.indexOf('registerPanelType(', at + 10));
  assert.doesNotMatch(body, /fetch\(|send\(/);
});

test('today line: composed, fed by snooze + summary + cached weather; weather only after a city is saved', () => {
  const html = read('extension/newtab/newtab.html');
  assert.match(html, /id="board-today"/);
  assert.ok(html.indexOf('../lib/weather.js') < html.indexOf('src="newtab.js"'));
  assert.ok(html.indexOf('../lib/today.js') < html.indexOf('src="newtab.js"'));
  assert.match(nt, /function renderToday\(/);
  assert.match(nt, /window\.kept\.today\.compose\(/);
  assert.match(nt, /cacheKey: 'panel:weather'/);
  assert.match(nt, /const WEATHER_KEY = 'weather';/);
  assert.match(nt, /if \(!w \|\| !Number\.isFinite\(w\.lat\)\)/);
});

test('weather setting asks for the two Open-Meteo hosts in-gesture and discloses what it sends', () => {
  assert.match(nt, /function buildWeatherGroup\(/);
  assert.match(nt, /https:\/\/geocoding-api\.open-meteo\.com\/\*/);
  assert.match(nt, /https:\/\/api\.open-meteo\.com\/\*/);
  assert.match(nt, /fetches open-meteo\.com · sees your IP \+ the city’s rough location/);
});

test('I2: weather stops when host access is revoked; clearing the city gives the access back', () => {
  const at = nt.indexOf('function weatherNow(');
  const body = nt.slice(at, nt.indexOf('function renderToday(', at));
  assert.ok(body.indexOf('panelHasAccess(') >= 0 && body.indexOf('panelHasAccess(') < body.indexOf('broker.load('), 'access is checked before any fetch');
  assert.match(nt, /chrome\.permissions\.remove\(\{ origins: WEATHER_ORIGINS \}/);
});

test('I3: the scratchpad never drops a note — flush on close/hide/teardown, follow other tabs when idle', () => {
  const at = nt.indexOf("registerPanelType('scratchpad'");
  const body = nt.slice(at, nt.indexOf('registerPanelType(', at + 10));
  assert.match(body, /const flush = \(\) =>/);
  assert.match(body, /addEventListener\('pagehide', flush\)/);
  assert.match(body, /chrome\.storage\.onChanged\.addListener\(onStore\)/);
  assert.match(body, /chrome\.storage\.onChanged\.removeListener\(onStore\)/);
  assert.match(body, /return \(\) => \{ flush\(\);/);
});

test('the today parts continue the date line ("… · a quiet evening · 4° rain"), never a second line', () => {
  const html = read('extension/newtab/newtab.html');
  assert.match(html, /<span class="board-subline"><span class="board-sub" id="board-sub"><\/span><span class="board-today" id="board-today" hidden><\/span><\/span>/);
  const css = read('extension/newtab/newtab.css');
  assert.match(css, /\.board-today \{ display: inline;/);
  assert.match(css, /\.board-today\[hidden\] \{ display: none; \}/);
  assert.match(nt, /boardToday\.textContent = text \? ` · \$\{text\}` : '';/);
});

test('Settings text fields share the board\'s input style (themed colours, amber focus); lone link buttons sit left', () => {
  const css = read('extension/newtab/newtab.css');
  assert.match(css, /\.settings-group input\[type="text"\],\n\.settings-group input\[type="password"\] \{[^}]*background: var\(--paper\);[^}]*color: var\(--ink\);/);
  assert.match(css, /\.settings-group input\[type="text"\]:focus,\n\.settings-group input\[type="password"\]:focus \{ outline: none; border-color: var\(--accent-amber\); \}/);
  assert.match(css, /\.settings-group input::placeholder \{ color: var\(--muted\); \}/);
  assert.match(css, /\.settings-group > \.link \{ align-self: flex-start; \}/);
});
