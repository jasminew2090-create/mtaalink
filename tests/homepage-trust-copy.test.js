'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const homepage = fs.readFileSync(
  path.join(__dirname, '..', 'public', 'index.html'),
  'utf8'
);

test('homepage trust copy does not promise an unavailable customer-review feature', () => {
  assert.doesNotMatch(homepage, /authentic customer feedback/i);
  assert.match(homepage, /available verification information/i);
});

test('homepage describes local services without claiming they are independently reliable', () => {
  assert.doesNotMatch(homepage, /Discover reliable services/i);
  assert.match(homepage, /Discover local services/i);
});
