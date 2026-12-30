'use strict';

process.env.NODE_ENV = 'test';
process.env.APP_ORIGIN = 'http://localhost:3000';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');
const routeModule = require('../src/routes/providers');

const TOKEN = 'a'.repeat(64);
const USER = {
  id: '550e8400-e29b-41d4-a716-446655440001',
  displayName: 'Existing Customer',
  email: 'customer@example.test',
  accountType: 'customer',
  providerStatus: null
};

const application = {
  businessName: 'Reliable Repairs',
  contactName: 'Spoofed Form Name',
  email: 'different@example.test',
  phone: '+254700000000',
  country: 'Kenya',
  city: 'Nairobi',
  category: 'home-services',
  description: 'We provide reliable household repair and maintenance services.',
  website: ''
};

async function createHarness(t, options = {}) {
  const calls = [];
  const authService = {
    async findSession(token) {
      calls.push({ method: 'findSession', token });
      return options.expired ? null : USER;
    },
    async applyProviderApplication(input) {
      calls.push({ method: 'applyProviderApplication', input });
      if (options.duplicate) {
        const error = new Error('An active application already exists.');
        error.code = 'DUPLICATE_APPLICATION';
        throw error;
      }
      return { id: '00000000-0000-4000-8000-000000000001', status: 'pending' };
    }
  };

  const app = express();
  app.use(express.json());
  app.use('/api', routeModule.createProviderRouter({
    authService,
    saveApplication: async input => {
      calls.push({ method: 'saveApplication', input });
      return { id: 'public-application', status: 'pending' };
    },
    getApprovedProviders: async () => ({ providers: [], total: 0 })
  }));
  app.use((error, req, res, next) => {
    res.status(error.statusCode || 500).json({ error: error.message });
  });

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  }));

  async function request({ token, origin = 'http://localhost:3000', body = application } = {}) {
    const headers = { 'content-type': 'application/json' };
    if (token) headers.cookie = `mtaalink_user=${token}`;
    if (origin) headers.origin = origin;
    return fetch(`http://127.0.0.1:${server.address().port}/api/provider-applications`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body)
    });
  }

  return { request, calls };
}

test('a provider can choose a custom category and service name', async t => {
  const { request, calls } = await createHarness(t);
  const custom = { ...application, category: 'Photography and events', serviceName: 'Portraits, weddings and event coverage' };
  const response = await request({ token: TOKEN, body: custom });
  assert.equal(response.status, 201);
  const submitted = calls.find(call => call.method === 'applyProviderApplication');
  assert.equal(submitted.input.application.category, custom.category);
  assert.equal(submitted.input.application.serviceName, custom.serviceName);
});

test('signed-in customer applies using their existing account identity', async t => {
  const { request, calls } = await createHarness(t);
  const response = await request({ token: TOKEN });
  const body = await response.json();

  assert.equal(response.status, 201);
  assert.equal(body.application.status, 'pending');

  const submitted = calls.find(call => call.method === 'applyProviderApplication');
  assert.ok(submitted);
  assert.equal(submitted.input.user.id, USER.id);
  assert.equal(submitted.input.user.accountType, 'customer');
  assert.equal(submitted.input.application.businessName, application.businessName);
  assert.equal(submitted.input.application.contactName, application.contactName);
  assert.equal(submitted.input.application.email, application.email);
  assert.equal(calls.some(call => call.method === 'saveApplication'), false);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('expired customer session cannot fall back to public application', async t => {
  const { request, calls } = await createHarness(t, { expired: true });
  const response = await request({ token: TOKEN });

  assert.equal(response.status, 401);
  assert.equal(calls.some(call => call.method === 'saveApplication'), false);
  assert.equal(calls.some(call => call.method === 'applyProviderApplication'), false);
});

test('signed-in application rejects an untrusted origin', async t => {
  const { request, calls } = await createHarness(t);
  const response = await request({
    token: TOKEN,
    origin: 'https://attacker.example'
  });

  assert.equal(response.status, 403);
  assert.equal(calls.length, 0);
});

test('signed-in customer cannot submit a second active provider application', async t => {
  const { request } = await createHarness(t, { duplicate: true });
  const response = await request({ token: TOKEN });
  const body = await response.json();

  assert.equal(response.status, 409);
  assert.match(body.error, /active application/i);
});

test('anonymous applicant can still use the public application path', async t => {
  const { request, calls } = await createHarness(t);
  const response = await request();
  const body = await response.json();

  assert.equal(response.status, 201);
  assert.equal(body.application.id, 'public-application');
  assert.ok(calls.some(call => call.method === 'saveApplication'));
  assert.equal(calls.some(call => call.method === 'applyProviderApplication'), false);
});
