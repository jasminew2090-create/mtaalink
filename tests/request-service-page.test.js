'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const source = fs.readFileSync(
  path.join(__dirname, '..', 'public', 'assets', 'js', 'request-service.js'),
  'utf8'
);

test('customer service request page permits provider account types', () => {
  assert.doesNotMatch(
    source,
    /data\.user\.accountType\s*!==\s*['\"]customer['\"]/,
    'The browser must not block provider accounts from customer service requests.'
  );
  assert.match(source, /\/api\/service-requests/);
});
