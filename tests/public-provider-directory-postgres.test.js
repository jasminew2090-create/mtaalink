'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const storePath = require.resolve('../src/db/postgres-store');
const originalLoad = Module._load;

const queryCalls = [];

const publicRow = {
  id: '00000000-0000-4000-8000-000000000001',
  businessName: 'Nairobi Plumbing',
  city: 'Nairobi',
  country: 'Kenya',
  category: 'home-services',
  serviceName: 'Plumbing installation and repairs',
  description: 'Residential and commercial plumbing services.',
  website: 'https://example.test',
  verificationStatus: 'verified'
};

let matchingRows = [publicRow];

const mockPool = {
  async query(sql, params = []) {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    queryCalls.push({ sql: normalized, params });

    if (normalized.startsWith('SELECT COUNT(*)::int AS total')) {
      return { rows: [{ total: matchingRows.length }] };
    }

    if (normalized.startsWith('SELECT id, business_name AS "businessName"')) {
      return { rows: matchingRows };
    }

    throw new Error(`Unexpected PostgreSQL query: ${normalized}`);
  }
};

let listApprovedProviders;

try {
  Module._load = function (request, parent, isMain) {
    if (request === './pool' && parent?.filename === storePath) {
      return mockPool;
    }

    return originalLoad.apply(this, arguments);
  };

  delete require.cache[storePath];
  listApprovedProviders = require(storePath).listApprovedProviders;
} finally {
  Module._load = originalLoad;
}

test('PostgreSQL directory returns only approved public fields', async () => {
  queryCalls.length = 0;

  const result = await listApprovedProviders({
    query: 'plumber',
    category: 'home-services',
    location: 'Nairobi',
    limit: 12,
    offset: 12
  });

  assert.equal(queryCalls.length, 2);
  assert.equal(result.total, 1);
  assert.deepEqual(result.providers, [publicRow]);

  const allowedFields = [
    'businessName',
    'category',
    'serviceName',
    'city',
    'country',
    'description',
    'id',
    'verificationStatus',
    'website'
  ];

  assert.deepEqual(
    Object.keys(result.providers[0]).sort(),
    allowedFields.sort()
  );

  const [countQuery, listingQuery] = queryCalls;

  for (const call of [countQuery, listingQuery]) {
    assert.match(call.sql, /status = 'approved'/);
    assert.doesNotMatch(
      call.sql,
      /contact_name|email|phone|review_note|reviewed_by|verification_evidence/i
    );
    assert.doesNotMatch(call.sql, /plumber|Nairobi/);
  }

  assert.deepEqual(countQuery.params, [
    '%plumber%',
    'home-services',
    '%Nairobi%'
  ]);

  assert.deepEqual(listingQuery.params, [
    '%plumber%',
    'home-services',
    '%Nairobi%',
    12,
    12
  ]);

  assert.match(listingQuery.sql, /LIMIT \$4 OFFSET \$5/);
});

test('PostgreSQL directory returns an empty result without exposing applicant data', async () => {
  queryCalls.length = 0;

  matchingRows = [];

  const result = await listApprovedProviders({
    limit: 12,
    offset: 0
  });

  matchingRows = [publicRow];

  assert.equal(queryCalls.length, 2);
  assert.deepEqual(result, {
    providers: [],
    total: 0
  });

  assert.match(queryCalls[0].sql, /status = 'approved'/);
  assert.match(queryCalls[1].sql, /ORDER BY CASE WHEN verification_status = 'verified'/);
});
