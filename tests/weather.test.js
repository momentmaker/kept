'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const W = require('../extension/lib/weather.js');

test('parse reads current temperature and code; garbage is null (Review Focus 4)', () => {
  assert.deepEqual(W.parse({ current: { temperature_2m: 4.4, weather_code: 61 } }), { temp: 4, code: 61 });
  assert.equal(W.parse({}), null);
  assert.equal(W.parse(null), null);
  assert.equal(W.parse({ current: { temperature_2m: 'x', weather_code: 1 } }), null);
});

test('describe maps WMO codes to calm words', () => {
  assert.equal(W.describe(0), 'clear');
  assert.equal(W.describe(2), 'partly cloudy');
  assert.equal(W.describe(45), 'fog');
  assert.equal(W.describe(53), 'drizzle');
  assert.equal(W.describe(61), 'light rain');
  assert.equal(W.describe(65), 'rain');
  assert.equal(W.describe(73), 'snow');
  assert.equal(W.describe(81), 'showers');
  assert.equal(W.describe(95), 'thunderstorm');
  assert.equal(W.describe(999), '');
});

test('defaultUnit: US, Liberia, Myanmar use Fahrenheit', () => {
  assert.equal(W.defaultUnit('en-US'), 'fahrenheit');
  assert.equal(W.defaultUnit('en-LR'), 'fahrenheit');
  assert.equal(W.defaultUnit('my-MM'), 'fahrenheit');
  assert.equal(W.defaultUnit('en-GB'), 'celsius');
  assert.equal(W.defaultUnit('ja'), 'celsius');
  assert.equal(W.defaultUnit(''), 'celsius');
});

test('line', () => {
  assert.equal(W.line({ temp: 4, code: 61 }, 'celsius'), '4° light rain');
  assert.equal(W.line({ temp: 40, code: 0 }, 'fahrenheit'), '40° clear');
  assert.equal(W.line(null, 'celsius'), '');
});

test('urls round coordinates and carry the unit; geocode parses the first hit', () => {
  assert.equal(W.forecastUrl({ lat: 30.26721, lon: -97.74306, unit: 'fahrenheit' }),
    'https://api.open-meteo.com/v1/forecast?latitude=30.27&longitude=-97.74&current=temperature_2m,weather_code&temperature_unit=fahrenheit');
  assert.equal(W.geocodeUrl('São Paulo'), 'https://geocoding-api.open-meteo.com/v1/search?name=S%C3%A3o%20Paulo&count=1');
  assert.deepEqual(W.parseGeocode({ results: [{ name: 'Austin', latitude: 30.26721, longitude: -97.74306 }] }), { city: 'Austin', lat: 30.27, lon: -97.74 });
  assert.equal(W.parseGeocode({ results: [] }), null);
  assert.equal(W.parseGeocode(null), null);
});
