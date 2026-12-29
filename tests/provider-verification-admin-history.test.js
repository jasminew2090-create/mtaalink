'use strict';

process.env.NODE_ENV = 'test';
process.env.APP_ORIGIN = 'http://localhost:3000';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');
const adminRouterModule = require('../src/routes/admin');
const { SESSION_COOKIE } = require('../src/security/http');

const APP_ID = '00000000-0000-4000-8000-000000000001';
const ADMIN_ID = '550e8400-e29b-41d4-a716-446655440001';
const TOKEN = 'b'.repeat(64);

function makePool() {
  const queries = [];
  const application = {
    id: APP_ID,
    business_name: 'Provider-owned Test Business',
    contact_name: 'Test Provider',
    email: 'provider@example.test',
    phone: '+254700000001',
    country: 'Kenya',
    city: 'Nairobi',
    category: 'home-services',
    website: '',
    status: 'approved',
    verification_status: 'in_review'
  };
  const history = [
    {
      id: '00000000-0000-4000-8000-000000000011',
      event_type: 'evidence_submitted',
      from_status: null,
      to_status: 'pending',
      note: 'Provider submitted evidence: Business registration certificate',
      created_at: '2026-12-29T10:00:00.000Z',
      evidence_id: '00000000-0000-4000-8000-000000000021',
      actor_email: 'provider@example.test',
      actor_type: 'provider'
    },
    {
      id: '00000000-0000-4000-8000-000000000012',
      event_type: 'verification_started',
      from_status: 'unverified',
      to_status: 'in_review',
      note: 'Administrator started business verification review.',
      created_at: '2026-12-29T09:00:00.000Z',
      evidence_id: null,
      actor_email: 'admin@example.test',
      actor_type: 'administrator'
    }
  ];

  return {
    queries,
    async query(sql, params = []) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      queries.push({ sql: normalized, params });
      if (normalized.includes('FROM provider_applications') && normalized.includes("status = 'approved'")) {
        return { rows: params[0] === APP_ID ? [application] : [], rowCount: params[0] === APP_ID ? 1 : 0 };
      }
      if (normalized.includes('FROM provider_verification_evidence')) {
        return { rows: [], rowCount: 0 };
      }
      if (normalized.includes('FROM provider_verification_history')) {
        assert.match(normalized, /COALESCE\(a\.email, u\.email\) AS actor_email/i);
        assert.match(normalized, /LEFT JOIN admin_users a ON a\.id = h\.admin_user_id/i);
        assert.match(normalized, /LEFT JOIN marketplace_users u ON u\.id = h\.marketplace_user_id/i);
        return { rows: history, rowCount: history.length };
      }
      throw new Error('Unexpected admin verification query: ' + normalized);
    }
  };
}

async function createHarness(t) {
  const pool = makePool();
  const router = adminRouterModule.createAdminRouter({
    findSession: async token => token === TOKEN
      ? { admin_user_id: ADMIN_ID, email: 'admin@example.test', role: 'super_admin' }
      : null,
    getPool: () => pool
  });
  const app = express();
  app.use('/api/admin', router);
  app.use((error, req, res, next) => res.status(500).json({ error: 'Unexpected test error.' }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  }));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/applications/${APP_ID}/verification`, {
    headers: { cookie: `${SESSION_COOKIE}=${TOKEN}` }
  });
  return { response, pool };
}

test('administrator verification details include provider-submitted history without hiding admin events', async t => {
  const { response, pool } = await createHarness(t);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.history.length, 2);
  const providerEvent = body.history.find(item => item.actor_type === 'provider');
  const adminEvent = body.history.find(item => item.actor_type === 'administrator');
  assert.ok(providerEvent);
  assert.equal(providerEvent.actor_email, 'provider@example.test');
  assert.match(providerEvent.note, /Provider submitted evidence/i);
  assert.ok(adminEvent);
  assert.equal(adminEvent.actor_email, 'admin@example.test');
  assert.ok(pool.queries.some(item => item.sql.includes('LEFT JOIN marketplace_users')));
});
