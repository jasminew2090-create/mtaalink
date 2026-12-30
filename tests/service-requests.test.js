'use strict';

process.env.NODE_ENV = 'test';
process.env.APP_ORIGIN = 'http://localhost:3000';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');
const routeModule = require('../src/routes/service-requests');

const CUSTOMER_TOKEN = 'a'.repeat(64);
const PROVIDER_TOKEN = 'b'.repeat(64);
const DUAL_ROLE_TOKEN = 'f'.repeat(64);

function makeService() {
  const calls = [];
  return {
    calls,
    async createRequest(input) {
      calls.push({ method: 'createRequest', input });
      return {
        id: '00000000-0000-4000-8000-000000000111',
        serviceTitle: input.serviceTitle,
        category: input.category,
        city: input.city,
        country: input.country,
        status: 'pending_review'
      };
    },
    async listCustomerRequests(userId) {
      calls.push({ method: 'listCustomerRequests', userId });
      return [];
    }
  };
}

async function createHarness(t) {
  const service = makeService();
  const users = new Map([
    [CUSTOMER_TOKEN, {
      id: '550e8400-e29b-41d4-a716-446655440001',
      displayName: 'Test Customer',
      email: 'customer@example.test',
      accountType: 'customer'
    }],
    [PROVIDER_TOKEN, {
      id: '550e8400-e29b-41d4-a716-446655440002',
      displayName: 'Test Provider',
      email: 'provider@example.test',
      accountType: 'provider'
    }],
    [DUAL_ROLE_TOKEN, {
      id: '550e8400-e29b-41d4-a716-446655440004',
      displayName: 'Customer Provider',
      email: 'dual@example.test',
      accountType: 'customer',
      providerStatus: 'approved'
    }]
  ]);

  const app = express();
  app.use(express.json());
  app.use('/api', routeModule.createServiceRequestRouter({
    findSession: async token => users.get(token) || null,
    service
  }));
  app.use((error, req, res, next) => res.status(500).json({ error: 'Unexpected test error.' }));

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  }));

  const base = `http://127.0.0.1:${server.address().port}/api`;
  async function request(path, { method = 'GET', token, body, origin = 'http://localhost:3000' } = {}) {
    const headers = {};
    if (token) headers.cookie = `mtaalink_user=${token}`;
    if (origin) headers.origin = origin;
    if (body !== undefined) headers['content-type'] = 'application/json';
    return fetch(`${base}${path}`, {
      method, headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
  }
  return { request, service };
}

const validRequest = {
  serviceTitle: 'Deep cleaning for a two-bedroom home',
  category: 'cleaning',
  description: 'I need a full deep clean of a two-bedroom apartment, including the kitchen and bathrooms.',
  city: 'Nairobi',
  country: 'Kenya',
  phone: '+254700000000',
  contactSharingConsent: true
};

test('service request submission requires a signed-in account', async t => {
  const { request, service } = await createHarness(t);
  const response = await request('/service-requests', { method: 'POST', body: validRequest });
  assert.equal(response.status, 401);
  assert.equal(service.calls.length, 0);
});

test('provider accounts can submit customer service requests using the same account', async t => {
  const { request, service } = await createHarness(t);
  const response = await request('/service-requests', {
    method: 'POST', token: PROVIDER_TOKEN, body: validRequest
  });
  const body = await response.json();
  assert.equal(response.status, 201);
  assert.equal(body.request.status, 'pending_review');
  assert.equal(service.calls.length, 1);
  assert.equal(service.calls[0].input.user.accountType, 'provider');
});

test('customer request is created in pending review status', async t => {
  const { request, service } = await createHarness(t);
  const response = await request('/service-requests', {
    method: 'POST', token: CUSTOMER_TOKEN, body: validRequest
  });
  const body = await response.json();
  assert.equal(response.status, 201);
  assert.equal(body.request.status, 'pending_review');
  assert.equal(body.request.serviceTitle, validRequest.serviceTitle);
  assert.equal(service.calls[0].input.user.accountType, 'customer');
  assert.equal(service.calls[0].input.contactSharingConsent, true);
  assert.equal(service.calls[0].input.contactSharingConsentVersion, 'contact-sharing-v2');
  assert.match(service.calls[0].input.contactSharingConsentText, /my name, phone number and email address may be shared with an approved provider/);

});

test('service request rejects missing or false contact-sharing consent', async t => {
  for (const consent of [undefined, false]) {
    const { request, service } = await createHarness(t);
    const body = { ...validRequest };
    if (consent === undefined) delete body.contactSharingConsent;
    else body.contactSharingConsent = consent;

    const response = await request('/service-requests', {
      method: 'POST', token: CUSTOMER_TOKEN, body
    });
    assert.equal(response.status, 400);
    assert.equal(service.calls.length, 0);
  }
});

test('service request rejects invalid contact details even with a custom category', async t => {
  const { request, service } = await createHarness(t);
  const response = await request('/service-requests', {
    method: 'POST', token: CUSTOMER_TOKEN,
    body: { ...validRequest, category: 'Photography and events', phone: 'not-a-phone' }
  });
  assert.equal(response.status, 400);
  assert.equal(service.calls.length, 0);
});

test('customers can request any valid custom service category', async t => {
  const { request, service } = await createHarness(t);
  const custom = { ...validRequest, category: 'Photography and event coverage' };
  const response = await request('/service-requests', { method: 'POST', token: CUSTOMER_TOKEN, body: custom });
  assert.equal(response.status, 201);
  assert.equal(service.calls[0].input.category, custom.category);
});

test('customer can view their own request list', async t => {
  const { request, service } = await createHarness(t);
  const response = await request('/service-requests', { token: CUSTOMER_TOKEN });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).requests, []);
  assert.equal(service.calls[0].userId, '550e8400-e29b-41d4-a716-446655440001');
});

test('provider accounts can view their own customer request list', async t => {
  const { request, service } = await createHarness(t);
  const response = await request('/service-requests', { token: PROVIDER_TOKEN });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).requests, []);
  assert.equal(service.calls[0].userId, '550e8400-e29b-41d4-a716-446655440002');
});


test('approved dual-role account can still submit customer service requests', async t => {
  const { request, service } = await createHarness(t);
  const response = await request('/service-requests', {
    method: 'POST',
    token: DUAL_ROLE_TOKEN,
    body: validRequest
  });

  assert.equal(response.status, 201);
  assert.equal(service.calls.length, 1);
  assert.equal(service.calls[0].input.user.accountType, 'customer');
  assert.equal(service.calls[0].input.user.providerStatus, 'approved');
});
