'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const T = require('../extension/lib/today.js');

test('compose joins only the parts that have something to say', () => {
  assert.equal(T.compose({ weather: '4° light rain', comingBack: 2 }), '4° light rain · 2 coming back today');
  assert.equal(T.compose({ weather: '', comingBack: 1 }), '1 coming back today');
  assert.equal(T.compose({ weather: null, comingBack: 0 }), '');
  assert.equal(T.compose({}), '');
});

test('the week\'s let-go count is not repeated here (the Recall panel already says it)', () => {
  assert.equal(T.compose({ weather: '', comingBack: 0, letGoThisWeek: 9 }), '');
});
