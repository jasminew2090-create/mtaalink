'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');

process.env.APP_ORIGIN = 'http://localhost:3000';

const adminRouter = require('../src/routes/admin');

const app = express();
app.use(express.json());
app.use('/api/admin', adminRouter);
app.use((error, req, res, next) => {
  res.status(500).json({ error: 'Unexpected test server error.' });
});

let server;
let baseUrl;

test.before(async () => {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (server) {
    await new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    });
  }
});

test('admin identity endpoint rejects unauthenticated requests', async () => {
  const response = await fetch(`${baseUrl}/api/admin/me`);

  assert.equal(response.status, 401);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('application queue rejects unauthenticated requests', async () => {
  const response = await fetch(`${baseUrl}/api/admin/applications`);

  assert.equal(response.status, 401);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('application review rejects unauthenticated requests', async () => {
  const response = await fetch(
    `${baseUrl}/api/admin/applications/00000000-0000-4000-8000-000000000000/status`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'approved' })
    }
  );

  assert.equal(response.status, 401);
});

test('application statistics reject unauthenticated requests', async () => {
  const response = await fetch(`${baseUrl}/api/admin/stats`);

  assert.equal(response.status, 401);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});


const testApplicationId = '00000000-0000-4000-8000-000000000000';
const testEvidenceId = '00000000-0000-4000-8000-000000000001';

test('verification statistics reject unauthenticated requests', async () => {
  const response = await fetch(`${baseUrl}/api/admin/verification/stats`);

  assert.equal(response.status, 401);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('verification queue rejects unauthenticated requests', async () => {
  const response = await fetch(`${baseUrl}/api/admin/verification`);

  assert.equal(response.status, 401);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('verification evidence and history reject unauthenticated requests', async () => {
  const response = await fetch(
    `${baseUrl}/api/admin/applications/${testApplicationId}/verification`
  );

  assert.equal(response.status, 401);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('starting verification rejects unauthenticated requests', async () => {
  const response = await fetch(
    `${baseUrl}/api/admin/applications/${testApplicationId}/verification/start`,
    { method: 'POST' }
  );

  assert.equal(response.status, 401);
});

test('recording verification evidence rejects unauthenticated requests', async () => {
  const response = await fetch(
    `${baseUrl}/api/admin/applications/${testApplicationId}/verification/evidence`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        evidenceType: 'business_registration',
        title: 'Business registration certificate',
        description: 'Registration details supplied for review.',
        source: 'provider_submitted'
      })
    }
  );

  assert.equal(response.status, 401);
});

test('evidence decisions reject unauthenticated requests', async () => {
  const response = await fetch(
    `${baseUrl}/api/admin/applications/${testApplicationId}/verification/evidence/${testEvidenceId}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'accepted'
      })
    }
  );

  assert.equal(response.status, 401);
});

test('final business verification decisions reject unauthenticated requests', async () => {
  const response = await fetch(
    `${baseUrl}/api/admin/applications/${testApplicationId}/verification/status`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'verified',
        note: 'Business evidence was reviewed successfully.'
      })
    }
  );

  assert.equal(response.status, 401);
});

test('login rejects an untrusted request origin', async () => {
  const response = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://attacker.example'
    },
    body: JSON.stringify({
      email: 'admin@example.com',
      password: 'ExamplePassword123!'
    })
  });

  assert.equal(response.status, 403);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('logout rejects an untrusted request origin', async () => {
  const response = await fetch(`${baseUrl}/api/admin/logout`, {
    method: 'POST',
    headers: { Origin: 'https://attacker.example' }
  });

  assert.equal(response.status, 403);
});

test('login validates its input before accessing authentication services', async () => {
  const response = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:3000'
    },
    body: JSON.stringify({})
  });

  assert.equal(response.status, 400);
});

test('login rejects unexpected input properties', async () => {
  const response = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:3000'
    },
    body: JSON.stringify({
      email: 'admin@example.com',
      password: 'ExamplePassword123!',
      role: 'super_admin'
    })
  });

  assert.equal(response.status, 400);
});


test('failed webhook queue rejects unauthenticated requests', async () => {
  const response = await fetch(`${baseUrl}/api/admin/payments/webhook-events/failed`);
  assert.equal(response.status, 401);
});

test('failed webhook recovery rejects unauthenticated requests', async () => {
  const response = await fetch(
    `${baseUrl}/api/admin/payments/webhook-events/00000000-0000-4000-8000-000000000007/requeue`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({ reason: 'Retry after checking Paystack availability.' })
    }
  );
  assert.equal(response.status, 401);
});
