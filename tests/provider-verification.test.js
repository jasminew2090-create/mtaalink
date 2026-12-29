'use strict';

process.env.NODE_ENV = 'test';
process.env.APP_ORIGIN = 'http://localhost:3000';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { once } = require('node:events');
const providersModule = require('../src/routes/providers');

const TOKEN = 'a'.repeat(64);
const USER_ID = '550e8400-e29b-41d4-a716-446655440001';
const APP_ID = '00000000-0000-4000-8000-000000000001';
const ORIGIN = 'http://localhost:3000';
const submission = {
  evidenceType: 'business_registration',
  title: 'Business registration certificate',
  description: 'Registration details are available for the MtaaLink administrator to review.'
};

function makeDatabase({ applicationStatus = 'approved', verificationStatus = 'in_review', ownerId = USER_ID, failHistory = false, evidence = [] } = {}) {
  let state = {
    application: { id: APP_ID, account_user_id: ownerId, business_name: 'Test Business', status: applicationStatus, verification_status: verificationStatus },
    evidence: structuredClone(evidence),
    history: []
  };
  const result = rows => ({ rows, rowCount: rows.length });
  const pool = {
    async query(sql, params = []) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      if (normalized.includes('FROM provider_applications') && normalized.includes('account_user_id = $1')) {
        return result(state.application.account_user_id === params[0] ? [{ ...state.application }] : []);
      }
      if (normalized.includes('FROM provider_verification_evidence') && normalized.includes('WHERE application_id = $1')) {
        if (!normalized.includes('AND submitted_by_user_id = $2')) {
          throw new Error('Provider evidence query must filter by the authenticated submitter.');
        }
        return result(state.evidence.filter(item =>
          item.application_id === params[0] && item.submitted_by_user_id === params[1]
        ).map(item => ({
          id: item.id, evidence_type: item.evidence_type, title: item.title,
          description: item.description, source: item.source, status: item.status,
          review_note: item.review_note, created_at: item.created_at, reviewed_at: item.reviewed_at
        })));
      }
      throw new Error('Unexpected pool query: ' + normalized);
    },
    async connect() {
      let working;
      return {
        async query(sql, params = []) {
          const normalized = sql.replace(/\s+/g, ' ').trim();
          const lower = normalized.toLowerCase();
          if (lower === 'begin') { working = structuredClone(state); return { rows: [], rowCount: 0 }; }
          if (lower === 'rollback') { working = null; return { rows: [], rowCount: 0 }; }
          if (lower === 'commit') { state = working; working = null; return { rows: [], rowCount: 0 }; }
          if (lower.includes('from provider_applications') && lower.includes('account_user_id = $1') && lower.includes('for update')) {
            return result(working.application.account_user_id === params[0] ? [{ id: working.application.id, status: working.application.status, verification_status: working.application.verification_status }] : []);
          }
          if (lower.startsWith('insert into provider_verification_evidence')) {
            const [id, applicationId, evidenceType, title, description, submittedBy] = params;
            working.evidence.push({ id, application_id: applicationId, evidence_type: evidenceType, title, description, source: 'provider_submitted', status: 'pending', recorded_by: null, submitted_by_user_id: submittedBy, review_note: null, created_at: new Date() });
            return { rows: [], rowCount: 1 };
          }
          if (lower.startsWith('insert into provider_verification_history')) {
            if (failHistory) throw new Error('Simulated verification-history failure.');
            const [id, applicationId, evidenceId, marketplaceUserId, note] = params;
            working.history.push({ id, application_id: applicationId, evidence_id: evidenceId, admin_user_id: null, marketplace_user_id: marketplaceUserId, event_type: 'evidence_submitted', from_status: null, to_status: 'pending', note });
            return { rows: [], rowCount: 1 };
          }
          throw new Error('Unexpected transaction query: ' + normalized);
        },
        release() {}
      };
    }
  };
  return { pool, snapshot: () => structuredClone(state) };
}

async function createHarness(t, options = {}) {
  const database = makeDatabase(options);
  const user = { id: USER_ID, displayName: 'Existing Customer', email: 'customer@example.test', accountType: 'customer', providerStatus: 'approved' };
  const router = providersModule.createProviderRouter({
    authService: { findSession: async token => token === TOKEN && !options.expired ? user : null, applyProviderApplication: async () => ({}) },
    getPool: () => database.pool,
    saveApplication: async () => ({ id: 'public-app', status: 'pending' }),
    getApprovedProviders: async () => ({ providers: [], total: 0 })
  });
  const app = express();
  app.use(express.json());
  app.use('/api', router);
  app.use((error, req, res, next) => res.status(500).json({ error: error.message }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  async function request(pathname, { method = 'GET', token = TOKEN, origin = ORIGIN, body } = {}) {
    const headers = {};
    if (token) headers.cookie = 'mtaalink_user=' + token;
    if (origin) headers.origin = origin;
    if (body !== undefined) headers['content-type'] = 'application/json';
    return fetch('http://127.0.0.1:' + server.address().port + pathname, {
      method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
  }
  return { request, snapshot: database.snapshot };
}

test('provider verification details require a signed-in marketplace session', async t => {
  const { request } = await createHarness(t);
  const response = await request('/api/provider/verification', { token: null });
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('provider sees only evidence linked to their own account application', async t => {
  const evidence = [
    { id: 'e1', application_id: APP_ID, evidence_type: 'business_registration', title: 'Certificate', description: 'Provider submitted registration details.', source: 'provider_submitted', status: 'pending', submitted_by_user_id: USER_ID, review_note: 'Please clarify the registration number.' },
    { id: 'admin-only', application_id: APP_ID, evidence_type: 'other', title: 'Internal administrator assessment', description: 'Internal-only administrator notes that must never appear in the provider workspace.', source: 'admin_checked', status: 'pending', submitted_by_user_id: null, review_note: 'Confidential internal review context.' },
    { id: 'third-party-only', application_id: APP_ID, evidence_type: 'website_presence', title: 'Third-party reference check', description: 'Internal third-party reference notes.', source: 'third_party_reference', status: 'accepted', submitted_by_user_id: null, review_note: null }
  ];
  const { request } = await createHarness(t, { evidence });
  const response = await request('/api/provider/verification');
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.application.businessName, 'Test Business');
  assert.equal(body.evidence.length, 1);
  assert.equal(body.evidence[0].id, 'e1');
  assert.equal(body.evidence[0].submitted_by_user_id, undefined);
  assert.match(body.evidence[0].review_note, /clarify the registration number/i);
  assert.doesNotMatch(JSON.stringify(body.evidence), /Internal administrator assessment|Confidential internal review context|Third-party reference check|Internal third-party reference notes/i);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('provider evidence submission rejects an untrusted origin', async t => {
  const { request, snapshot } = await createHarness(t);
  const response = await request('/api/provider/verification/evidence', { method: 'POST', origin: 'https://attacker.example', body: submission });
  assert.equal(response.status, 403);
  assert.equal(snapshot().evidence.length, 0);
});

test('expired provider session cannot submit evidence', async t => {
  const { request, snapshot } = await createHarness(t, { expired: true });
  const response = await request('/api/provider/verification/evidence', { method: 'POST', body: submission });
  assert.equal(response.status, 401);
  assert.equal(snapshot().evidence.length, 0);
});

test('only an approved business in administrator-started review may submit evidence', async t => {
  const pending = await createHarness(t, { applicationStatus: 'pending' });
  const pendingResponse = await pending.request('/api/provider/verification/evidence', { method: 'POST', body: submission });
  assert.equal(pendingResponse.status, 409);
  assert.equal(pending.snapshot().evidence.length, 0);

  const notStarted = await createHarness(t, { verificationStatus: 'unverified' });
  const notStartedResponse = await notStarted.request('/api/provider/verification/evidence', { method: 'POST', body: submission });
  assert.equal(notStartedResponse.status, 409);
  assert.equal(notStarted.snapshot().evidence.length, 0);
});

test('dual-role customer account can submit evidence for its own approved business', async t => {
  const { request, snapshot } = await createHarness(t);
  const response = await request('/api/provider/verification/evidence', { method: 'POST', body: submission });
  const body = await response.json();
  assert.equal(response.status, 201);
  assert.equal(body.evidence.status, 'pending');
  const state = snapshot();
  assert.equal(state.evidence.length, 1);
  assert.equal(state.evidence[0].source, 'provider_submitted');
  assert.equal(state.evidence[0].recorded_by, null);
  assert.equal(state.evidence[0].submitted_by_user_id, USER_ID);
  assert.equal(state.history.length, 1);
  assert.equal(state.history[0].event_type, 'evidence_submitted');
  assert.equal(state.history[0].marketplace_user_id, USER_ID);
  assert.equal(state.history[0].admin_user_id, null);
});

test('provider cannot supply an administrator-controlled evidence source or extra fields', async t => {
  const { request, snapshot } = await createHarness(t);
  const response = await request('/api/provider/verification/evidence', { method: 'POST', body: { ...submission, source: 'admin_checked', applicationId: 'another-business' } });
  assert.equal(response.status, 400);
  assert.equal(snapshot().evidence.length, 0);
});

test('provider with no linked application cannot submit evidence', async t => {
  const database = makeDatabase({ ownerId: '550e8400-e29b-41d4-a716-446655440099' });
  const original = providersModule.createProviderRouter;
  const router = original({
    authService: { findSession: async token => token === TOKEN ? { id: USER_ID, displayName: 'Test', email: 'test@example.test', accountType: 'customer' } : null },
    getPool: () => database.pool,
    saveApplication: async () => ({}), getApprovedProviders: async () => ({ providers: [], total: 0 })
  });
  const app = express(); app.use(express.json()); app.use('/api', router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/provider/verification/evidence', {
    method: 'POST', headers: { cookie: 'mtaalink_user=' + TOKEN, origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(submission)
  });
  assert.equal(response.status, 404);
  assert.equal(database.snapshot().evidence.length, 0);
});

test('failed provider history write rolls back evidence submission', async t => {
  const { request, snapshot } = await createHarness(t, { failHistory: true });
  const response = await request('/api/provider/verification/evidence', { method: 'POST', body: submission });
  assert.equal(response.status, 500);
  assert.equal(snapshot().evidence.length, 0);
  assert.equal(snapshot().history.length, 0);
});

test('verification migration preserves exactly one attributable actor and adds provider submission events', () => {
  const migration = fs.readFileSync(path.join(__dirname, '../src/db/migrations/009_provider_verification_submissions.sql'), 'utf8');
  assert.match(migration, /submitted_by_user_id UUID REFERENCES marketplace_users\(id\)/);
  assert.match(migration, /ALTER COLUMN recorded_by DROP NOT NULL/);
  assert.match(migration, /marketplace_user_id UUID REFERENCES marketplace_users\(id\)/);
  assert.match(migration, /'evidence_submitted'/);
  assert.match(migration, /provider_verification_evidence_actor_check/);
  assert.match(migration, /provider_verification_history_actor_check/);
});

test('administrator history distinguishes provider submissions from administrator actions', () => {
  const adminJs = fs.readFileSync(path.join(__dirname, '../public/assets/js/admin.js'), 'utf8');
  assert.ok(adminJs.includes("record.actor_type === 'provider'"));
  assert.ok(adminJs.includes('Provider submission'));
  assert.ok(adminJs.includes('Administrator'));
});

test('provider verification page warns that secure document uploads are not available', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/provider-verification.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '../public/assets/js/provider-verification.js'), 'utf8');
  assert.match(html, /Secure document submission is not available here yet/);
  assert.match(html, /Do not enter passwords, full identity numbers, bank details or private document links/);
  assert.match(js, /textContent/);
  assert.doesNotMatch(js, /innerHTML/);
});
