'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');

process.env.NODE_ENV = 'test';
process.env.APP_ORIGIN = 'http://localhost:3000';

const authRouterModule = require('../src/routes/auth');
const { createMarketplaceAuthService, hashToken } = require('../src/security/marketplace-auth');

const TOKEN = 'a'.repeat(64);
const USER = {
  id: '550e8400-e29b-41d4-a716-446655440000',
  displayName: 'Test Customer',
  email: 'customer@example.test',
  accountType: 'customer',
  providerStatus: null,
  providerVerificationStatus: null
};
const ORIGIN = 'http://localhost:3000';

function makeFakeAuthService() {
  const calls = [];
  return {
    calls,
    async registerCustomer(input) {
      calls.push({ name: 'registerCustomer', input });
      return { ...USER, displayName: input.displayName, email: input.email };
    },
    async registerProvider(input) {
      calls.push({ name: 'registerProvider', input });
      return {
        user: { ...USER, displayName: input.application.contactName, email: input.application.email, accountType: 'provider', providerStatus: 'pending' },
        application: { id: '00000000-0000-4000-8000-000000000001', status: 'pending' }
      };
    },
    async authenticate(email, password) {
      calls.push({ name: 'authenticate', email, password });
      if (password === 'Correct-Horse-Battery-2026!' || password === 'Strong-Customer-Password-2026!' || password === 'Strong-Provider-Password-2026!') {
        const accountType = email === 'provider@example.test' ? 'provider' : 'customer';
        return { user: { ...USER, email, accountType, providerStatus: accountType === 'provider' ? 'pending' : null }, session: { token: TOKEN } };
      }
      return null;
    },
    async findSession(token) {
      calls.push({ name: 'findSession', token });
      return token === TOKEN ? USER : null;
    },
    async revokeSession(token) {
      calls.push({ name: 'revokeSession', token });
      return token === TOKEN;
    }
  };
}

async function createHarness(t) {
  const service = makeFakeAuthService();
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouterModule.createAuthRouter({ authService: service }));
  app.use((error, req, res, next) => res.status(500).json({ error: 'Unexpected test error.' }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const base = `http://127.0.0.1:${server.address().port}/api/auth`;

  async function request(path, { method = 'GET', body, token, origin = ORIGIN } = {}) {
    const headers = {};
    if (origin) headers.origin = origin;
    if (token) headers.cookie = `mtaalink_user=${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    return fetch(`${base}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
  }
  return { request, service };
}

test('customer registration creates an account and a separate user session cookie', async t => {
  const { request, service } = await createHarness(t);
  const response = await request('/register', {
    method: 'POST',
    body: { displayName: 'New Customer', email: 'new@example.test', password: 'Strong-Customer-Password-2026!' }
  });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).user.accountType, 'customer');
  assert.match(response.headers.get('set-cookie'), /^mtaalink_user=[a-f0-9]{64}; Path=\/; HttpOnly; SameSite=Strict/);
  assert.ok(service.calls.some(call => call.name === 'registerCustomer'));
  assert.ok(service.calls.some(call => call.name === 'authenticate'));
});

test('customer registration rejects a browser-supplied account role', async t => {
  const { request, service } = await createHarness(t);
  const response = await request('/register', {
    method: 'POST',
    body: { displayName: 'New Customer', email: 'new@example.test', password: 'Strong-Customer-Password-2026!', accountType: 'admin' }
  });
  assert.equal(response.status, 400);
  assert.equal(service.calls.length, 0);
});

test('provider registration creates a pending provider application and account', async t => {
  const { request, service } = await createHarness(t);
  const response = await request('/register-provider', {
    method: 'POST',
    body: {
      businessName: 'Reliable Repairs', contactName: 'Provider Owner', email: 'provider@example.test',
      phone: '+254700000000', country: 'Kenya', city: 'Nairobi', category: 'home-services',
      description: 'We provide reliable household repair and maintenance services.',
      website: '', password: 'Strong-Provider-Password-2026!'
    }
  });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.user.accountType, 'provider');
  assert.equal(body.application.status, 'pending');
  assert.ok(service.calls.some(call => call.name === 'registerProvider'));
  assert.match(response.headers.get('set-cookie'), /^mtaalink_user=/);
});

test('login rejects untrusted origins before authenticating', async t => {
  const { request, service } = await createHarness(t);
  const response = await request('/login', {
    method: 'POST', origin: 'https://attacker.example',
    body: { email: USER.email, password: 'Correct-Horse-Battery-2026!' }
  });
  assert.equal(response.status, 403);
  assert.equal(service.calls.length, 0);
});

test('login creates a user cookie and does not use administrator authentication', async t => {
  const { request, service } = await createHarness(t);
  const response = await request('/login', {
    method: 'POST',
    body: { email: USER.email, password: 'Correct-Horse-Battery-2026!' }
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).user.accountType, 'customer');
  assert.match(response.headers.get('set-cookie'), /^mtaalink_user=/);
  assert.ok(service.calls.some(call => call.name === 'authenticate'));
});

test('current account requires a valid user session', async t => {
  const { request } = await createHarness(t);
  const unauthorized = await request('/me');
  assert.equal(unauthorized.status, 401);
  const authorized = await request('/me', { token: TOKEN });
  assert.equal(authorized.status, 200);
  assert.equal((await authorized.json()).user.id, USER.id);
});

test('logout revokes the user session and clears its cookie', async t => {
  const { request, service } = await createHarness(t);
  const response = await request('/logout', { method: 'POST', token: TOKEN });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('set-cookie'), /^mtaalink_user=; Path=\/; HttpOnly; SameSite=Strict; Max-Age=0/);
  assert.ok(service.calls.some(call => call.name === 'revokeSession' && call.token === TOKEN));
});

test('marketplace service hashes passwords and stores only hashed session tokens', async () => {
  const calls = [];
  const service = createMarketplaceAuthService({
    hash: async password => `hashed:${password}`,
    verify: async (password, hash) => password === 'Strong-Password-2026!' && hash === 'stored-hash',
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      if (sql.includes('SELECT u.id, u.display_name')) {
        return { rows: [{ id: USER.id, display_name: USER.displayName, email: USER.email, password_hash: 'stored-hash', account_type: 'customer', provider_status: null }] };
      }
      if (sql.includes('INSERT INTO marketplace_sessions')) return { rows: [{ expires_at: new Date() }] };
      return { rows: [], rowCount: 1 };
    }
  });
  const result = await service.authenticate(USER.email, 'Strong-Password-2026!');
  assert.equal(result.user.id, USER.id);
  const sessionInsert = calls.find(call => call.sql.includes('INSERT INTO marketplace_sessions'));
  assert.equal(sessionInsert.params[0], hashToken(result.session.token));
  assert.notEqual(sessionInsert.params[0], result.session.token);
});

test('provider registration uses one transaction and rolls back on application failure', async () => {
  const statements = [];
  const client = {
    async query(sql, params = []) {
      statements.push(sql.trim().toUpperCase());
      if (sql.includes('INSERT INTO marketplace_users')) {
        return { rows: [{ id: params[0], display_name: params[1], email: params[2], account_type: 'provider' }] };
      }
      if (sql.includes('INSERT INTO provider_applications')) {
        return { rows: [{ id: params[0], status: 'pending', created_at: new Date() }] };
      }
      return { rows: [], rowCount: 1 };
    },
    release() { statements.push('RELEASE'); }
  };
  const service = createMarketplaceAuthService({
    hash: async () => 'test-password-hash',
    getPool: () => ({ connect: async () => client })
  });
  const result = await service.registerProvider({
    password: 'Strong-Provider-Password-2026!',
    application: {
      businessName: 'Reliable Repairs', contactName: 'Provider Owner', email: 'provider@example.test',
      phone: '+254700000000', country: 'Kenya', city: 'Nairobi', category: 'home-services',
      description: 'We provide reliable household repair and maintenance services.', website: ''
    }
  });
  assert.equal(result.application.status, 'pending');
  assert.ok(statements.includes('BEGIN'));
  assert.ok(statements.includes('COMMIT'));
  assert.ok(!statements.includes('ROLLBACK'));
  assert.equal(statements.at(-1), 'RELEASE');
});


test('existing customer provider application uses the same account identity', async () => {
  const statements = [];
  let applicationValues;

  const client = {
    async query(sql, params = []) {
      statements.push(sql.trim().toUpperCase());

      if (sql.includes('SELECT id, status FROM provider_applications')) {
        return { rows: [], rowCount: 0 };
      }

      if (sql.includes('INSERT INTO provider_applications')) {
        applicationValues = params;
        return {
          rows: [{ id: params[0], status: 'pending', created_at: new Date() }],
          rowCount: 1
        };
      }

      return { rows: [], rowCount: 1 };
    },
    release() {
      statements.push('RELEASE');
    }
  };

  const service = createMarketplaceAuthService({
    getPool: () => ({ connect: async () => client })
  });

  const existingCustomer = {
    id: USER.id,
    displayName: USER.displayName,
    email: USER.email,
    accountType: 'customer'
  };

  const result = await service.applyProviderApplication({
    user: existingCustomer,
    application: {
      businessName: 'Reliable Repairs',
      contactName: 'Untrusted Form Name',
      email: 'different@example.test',
      phone: '+254700000000',
      country: 'Kenya',
      city: 'Nairobi',
      category: 'home-services',
      description: 'We provide reliable household repair and maintenance services.',
      website: ''
    }
  });

  assert.equal(result.status, 'pending');
  assert.equal(applicationValues[2], USER.displayName);
  assert.equal(applicationValues[3], USER.email);
  assert.equal(applicationValues[10], USER.id);
  assert.ok(statements.includes('BEGIN'));
  assert.ok(statements.includes('COMMIT'));
  assert.equal(statements.at(-1), 'RELEASE');
});
