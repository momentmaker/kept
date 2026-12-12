'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const T = require('../extension/lib/today.js');

test('compose joins only the parts that have something to say', () => {
  assert.equal(T.compose({ weather: '4° light rain', comingBack: 2, letGoThisWeek: 14 }), '4° light rain · 2 coming back today · 14 let go this week');
  assert.equal(T.compose({ weather: '', comingBack: 1, letGoThisWeek: 0 }), '1 coming back today');
  assert.equal(T.compose({ weather: null, comingBack: 0, letGoThisWeek: 3 }), '3 let go this week');
  assert.equal(T.compose({}), '');
});
