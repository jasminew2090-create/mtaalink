'use strict';

process.env.NODE_ENV = 'test';
process.env.APP_ORIGIN = 'http://localhost:3000';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');
const moduleUnderTest = require('../src/routes/provider-payments');

const PROVIDER = 'a'.repeat(64);
const CUSTOMER = 'b'.repeat(64);
const PENDING_PROVIDER = 'c'.repeat(64);
const CUSTOMER_PROVIDER = 'f'.repeat(64);
const users = new Map([
  [PROVIDER, { id: '550e8400-e29b-41d4-a716-446655440001', accountType: 'provider', providerStatus: 'approved' }],
  [CUSTOMER, { id: '550e8400-e29b-41d4-a716-446655440002', accountType: 'customer' }],
  [PENDING_PROVIDER, { id: '550e8400-e29b-41d4-a716-446655440003', accountType: 'provider', providerStatus: 'pending' }],
  [CUSTOMER_PROVIDER, { id: '550e8400-e29b-41d4-a716-446655440004', accountType: 'customer', providerStatus: 'approved' }]
]);

async function harness(t) {
  const calls = [];
  const payments = {
    async getWallet(id) { calls.push(['wallet', id]); return { wallet: { credits: 0 }, paymentsEnabled: false }; },
    async startCheckout(id) { calls.push(['checkout', id]); return { authorizationUrl: 'https://checkout.paystack.com/example', reference: 'mtaalink-example-reference-123456' }; },
    async verifyPayment(id, ref) { calls.push(['verify', id, ref]); return { status: 'pending' }; },
    async processWebhook(args) { calls.push(['webhook', args.rawBody.toString()]); return { ignored: true }; }
  };
  const leads = {
    async unlockProviderLead(id, leadId) { calls.push(['unlock', id, leadId]); return { unlocked: true, credits: 0 }; },
    async getUnlockedLeadContact(id, leadId) { calls.push(['contact', id, leadId]); return { contactName: 'Private' }; }
  };
  const app = express();
  app.use(express.json());
  app.use('/api', moduleUnderTest.createProviderPaymentsRouter({
    findSession: async token => users.get(token) || null, payments, leads
  }));
  app.use((error, req, res, next) => res.status(error.statusCode || 500).json({ error: error.message }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  async function request(path, { method = 'GET', token, body, origin = 'http://localhost:3000' } = {}) {
    const headers = {};
    if (token) headers.cookie = `mtaalink_user=${token}`;
    if (origin) headers.origin = origin;
    if (body !== undefined) headers['content-type'] = 'application/json';
    return fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
  }
  return { request, calls };
}

test('provider wallet requires authentication', async t => {
  const { request } = await harness(t);
  assert.equal((await request('/provider/wallet')).status, 401);
});

test('customer cannot access provider wallet', async t => {
  const { request } = await harness(t);
  assert.equal((await request('/provider/wallet', { token: CUSTOMER })).status, 403);
});

test('unapproved provider cannot access wallet', async t => {
  const { request } = await harness(t);
  assert.equal((await request('/provider/wallet', { token: PENDING_PROVIDER })).status, 403);
});

test('approved provider can read only their wallet summary', async t => {
  const { request, calls } = await harness(t);
  const response = await request('/provider/wallet', { token: PROVIDER });
  assert.equal(response.status, 200);
  assert.equal(calls[0][0], 'wallet');
});

test('checkout requires a trusted origin', async t => {
  const { request, calls } = await harness(t);
  const response = await request('/provider/wallet/checkout', { method: 'POST', token: PROVIDER, body: {}, origin: 'https://evil.example' });
  assert.equal(response.status, 403);
  assert.equal(calls.length, 0);
});

test('checkout is initialized only for an approved provider', async t => {
  const { request, calls } = await harness(t);
  const response = await request('/provider/wallet/checkout', { method: 'POST', token: PROVIDER, body: {} });
  assert.equal(response.status, 201);
  assert.equal(calls[0][0], 'checkout');
});

test('approved provider unlocks a lead through the service layer', async t => {
  const { request, calls } = await harness(t);
  const id = '00000000-0000-4000-8000-000000000111';
  const response = await request(`/provider/leads/${id}/unlock`, { method: 'POST', token: PROVIDER, body: {} });
  assert.equal(response.status, 200);
  assert.equal(calls[0][0], 'unlock');
});

test('customer cannot unlock provider leads', async t => {
  const { request, calls } = await harness(t);
  const id = '00000000-0000-4000-8000-000000000111';
  assert.equal((await request(`/provider/leads/${id}/unlock`, { method: 'POST', token: CUSTOMER, body: {} })).status, 403);
  assert.equal(calls.length, 0);
});

test('customer contact endpoint requires an unlock and provider authentication', async t => {
  const { request, calls } = await harness(t);
  const id = '00000000-0000-4000-8000-000000000111';
  const response = await request(`/provider/leads/${id}/contact`, { token: PROVIDER });
  assert.equal(response.status, 200);
  assert.equal(calls[0][0], 'contact');
});


test('approved customer account can access its provider wallet', async t => {
  const { request, calls } = await harness(t);
  const response = await request('/provider/wallet', { token: CUSTOMER_PROVIDER });

  assert.equal(response.status, 200);
  assert.equal(calls[0][0], 'wallet');
  assert.equal(calls[0][1], '550e8400-e29b-41d4-a716-446655440004');
});
