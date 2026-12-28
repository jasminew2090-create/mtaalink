'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const service = require('../src/marketplace/service-requests');

test('provider lead listing is exported for the HTTP API', () => {
  assert.equal(typeof service.listProviderLeads, 'function');
});
