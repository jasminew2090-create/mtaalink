'use strict';

process.env.NODE_ENV = 'test';
process.env.APP_ORIGIN = 'http://localhost:3000';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');
const routeModule = require('../src/routes/service-requests');
const { createServiceRequestService } = require('../src/marketplace/service-requests');

const CUSTOMER_TOKEN = 'c'.repeat(64);
const APPROVED_PROVIDER_TOKEN = 'd'.repeat(64);
const PENDING_PROVIDER_TOKEN = 'e'.repeat(64);
const APPROVED_CUSTOMER_PROVIDER_TOKEN = 'f'.repeat(64);
const PENDING_CUSTOMER_PROVIDER_TOKEN = '9'.repeat(64);
const USER_ID = '550e8400-e29b-41d4-a716-446655440002';

function createHarness(t, serviceOverride) {
  const calls = [];
  const service = serviceOverride || {
    async listProviderLeads(providerUserId) {
      calls.push(providerUserId);
      return {
        provider: { businessName: 'Cleaning Nairobi', city: 'Nairobi', country: 'Kenya', category: 'cleaning' },
        leads: [{ id: 'lead-1', serviceTitle: 'House cleaning', category: 'cleaning', description: 'A two-bedroom home needs cleaning.', city: 'Nairobi', country: 'Kenya', createdAt: '2026-12-28T10:00:00.000Z' }]
      };
    }
  };

  const users = new Map([
    [CUSTOMER_TOKEN, { id: '550e8400-e29b-41d4-a716-446655440001', accountType: 'customer', providerStatus: null }],
    [APPROVED_PROVIDER_TOKEN, { id: USER_ID, accountType: 'provider', providerStatus: 'approved' }],
    [PENDING_PROVIDER_TOKEN, { id: '550e8400-e29b-41d4-a716-446655440003', accountType: 'provider', providerStatus: 'pending' }],
    [APPROVED_CUSTOMER_PROVIDER_TOKEN, { id: '550e8400-e29b-41d4-a716-446655440004', accountType: 'customer', providerStatus: 'approved' }],
    [PENDING_CUSTOMER_PROVIDER_TOKEN, { id: '550e8400-e29b-41d4-a716-446655440005', accountType: 'customer', providerStatus: 'pending' }]
  ]);

  const app = express();
  app.use(express.json());
  app.use('/api', routeModule.createServiceRequestRouter({
    findSession: async token => users.get(token) || null,
    service
  }));
  app.use((error, req, res, next) => res.status(500).json({ error: 'Unexpected test error.' }));
  const server = app.listen(0, '127.0.0.1');
  return once(server, 'listening').then(() => {
    t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
    const base = `http://127.0.0.1:${server.address().port}/api`;
    const request = (path, token) => fetch(`${base}${path}`, {
      headers: token ? { cookie: `mtaalink_user=${token}` } : {}
    });
    return { request, service, calls };
  });
}

test('provider lead inbox requires authentication', async t => {
  const { request, calls } = await createHarness(t);
  const response = await request('/provider/leads');
  assert.equal(response.status, 401);
  assert.equal(calls.length, 0);
});

test('customer accounts cannot access the provider lead inbox', async t => {
  const { request, calls } = await createHarness(t);
  const response = await request('/provider/leads', CUSTOMER_TOKEN);
  assert.equal(response.status, 403);
  assert.equal(calls.length, 0);
});

test('provider accounts without an approved application cannot access leads', async t => {
  const { request, calls } = await createHarness(t);
  const response = await request('/provider/leads', PENDING_PROVIDER_TOKEN);
  assert.equal(response.status, 403);
  assert.equal(calls.length, 0);
});

test('approved provider receives matching privacy-safe lead previews', async t => {
  const { request, calls } = await createHarness(t);
  const response = await request('/provider/leads', APPROVED_PROVIDER_TOKEN);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.provider.businessName, 'Cleaning Nairobi');
  assert.equal(body.leads.length, 1);
  assert.equal(body.leads[0].serviceTitle, 'House cleaning');
  assert.deepEqual(calls, [USER_ID]);
  const serialized = JSON.stringify(body);
  assert.doesNotMatch(serialized, /contactName|contactEmail|contactPhone|customer_user_id|customer@example/);
});

test('provider inbox rejects a session whose approved application no longer exists', async t => {
  const service = { async listProviderLeads() { return { provider: null, leads: [] }; } };
  const { request } = await createHarness(t, service);
  const response = await request('/provider/leads', APPROVED_PROVIDER_TOKEN);
  assert.equal(response.status, 403);
});

test('provider preview query matches only approved, unexpired requests for the approved provider location and category', async () => {
  const queries = [];
  const fakePool = {
    async query(sql, values) {
      queries.push({ sql, values });
      if (queries.length === 1) {
        return { rowCount: 1, rows: [{ businessName: 'Cleaning Nairobi', city: 'Nairobi', country: 'Kenya', category: 'cleaning' }] };
      }
      return { rowCount: 1, rows: [{ id: 'lead-1', serviceTitle: 'House cleaning', category: 'cleaning', description: 'Need cleaning. Call +254 712 345 678 or email customer@example.test', city: 'Nairobi', country: 'Kenya', createdAt: '2026-12-28T10:00:00.000Z' }] };
    }
  };
  const service = createServiceRequestService({ getPool: () => fakePool });
  const result = await service.listProviderLeads(USER_ID);
  assert.equal(result.provider.businessName, 'Cleaning Nairobi');
  assert.match(queries[1].sql, /sr\.status = 'approved'/);
  assert.match(queries[1].sql, /sr\.expires_at > NOW\(\)/);
  assert.match(queries[1].sql, /sr\.contact_sharing_consent = TRUE/);
  assert.match(queries[0].sql, /ORDER BY created_at DESC, id DESC/);
  assert.match(queries[1].sql, /LOWER\(sr\.category\) = LOWER\(\$2\)/);
  assert.match(queries[1].sql, /LOWER\(sr\.city\) = LOWER\(\$3\)/);
  assert.match(queries[1].sql, /LOWER\(sr\.country\) = LOWER\(\$4\)/);
  assert.doesNotMatch(queries[1].sql, /INNER JOIN provider_applications/);
  assert.doesNotMatch(queries[1].sql, /contact_name|contact_email|contact_phone|customer_user_id/);
  assert.deepEqual(queries[1].values, [USER_ID, 'cleaning', 'Nairobi', 'Kenya']);
  assert.match(result.leads[0].description, /\[phone hidden\]/);
  assert.match(result.leads[0].description, /\[email hidden\]/);
  assert.doesNotMatch(result.leads[0].description, /\+254|customer@example\.test/);
});

test('lead unlocking selects the same deterministic newest approved business profile', async () => {
  const queries = [];
  let released = false;

  const client = {
    async query(sql, values = []) {
      queries.push({ sql, values });

      if (/^BEGIN$/i.test(sql.trim()) || /^ROLLBACK$/i.test(sql.trim())) {
        return { rowCount: null, rows: [] };
      }

      if (/SELECT category, city, country FROM provider_applications/.test(sql)) {
        return {
          rowCount: 1,
          rows: [{ category: 'cleaning', city: 'Nairobi', country: 'Kenya' }]
        };
      }

      if (/SELECT id FROM service_requests/.test(sql)) {
        return { rowCount: 1, rows: [{ id: 'lead-1' }] };
      }

      if (/INSERT INTO provider_wallets/.test(sql)) {
        return { rowCount: 1, rows: [] };
      }

      if (/SELECT credits, status, hold_reason FROM provider_wallets/.test(sql)) {
        return {
          rowCount: 1,
          rows: [{ credits: 0, status: 'active', hold_reason: null }]
        };
      }

      if (/SELECT id FROM provider_lead_unlocks/.test(sql)) {
        return { rowCount: 0, rows: [] };
      }

      throw new Error('Unexpected unlock query: ' + sql);
    },
    release() {
      released = true;
    }
  };

  const pool = {
    async connect() {
      return client;
    }
  };

  const service = createServiceRequestService({ getPool: () => pool });

  await assert.rejects(
    service.unlockProviderLead(USER_ID, 'lead-1'),
    error => error.statusCode === 402 && /credit/i.test(error.message)
  );

  const profileQuery = queries.find(query =>
    /SELECT category, city, country FROM provider_applications/.test(query.sql)
  );
  const requestQuery = queries.find(query =>
    /SELECT id FROM service_requests/.test(query.sql)
  );

  assert.ok(profileQuery);
  assert.match(profileQuery.sql, /ORDER BY created_at DESC, id DESC LIMIT 1/);

  assert.ok(requestQuery);
  assert.deepEqual(
    requestQuery.values,
    ['lead-1', 'cleaning', 'Nairobi', 'Kenya']
  );
  assert.match(requestQuery.sql, /contact_sharing_consent = TRUE/);

  assert.equal(released, true);
  assert.ok(queries.some(query => /^ROLLBACK$/i.test(query.sql.trim())));
});

test('provider with no approved linked business receives no leads', async () => {
  const fakePool = { async query() { return { rowCount: 0, rows: [] }; } };
  const service = createServiceRequestService({ getPool: () => fakePool });
  const result = await service.listProviderLeads(USER_ID);
  assert.deepEqual(result, { provider: null, leads: [] });
});


test('approved customer account can also access the provider lead inbox', async t => {
  const { request, calls } = await createHarness(t);
  const response = await request('/provider/leads', APPROVED_CUSTOMER_PROVIDER_TOKEN);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.provider.businessName, 'Cleaning Nairobi');
  assert.deepEqual(calls, ['550e8400-e29b-41d4-a716-446655440004']);
});

test('customer with a pending provider application cannot access the lead inbox', async t => {
  const { request, calls } = await createHarness(t);
  const response = await request('/provider/leads', PENDING_CUSTOMER_PROVIDER_TOKEN);

  assert.equal(response.status, 403);
  assert.equal(calls.length, 0);
});
