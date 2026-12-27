'use strict';

process.env.NODE_ENV = 'test';
process.env.APP_ORIGIN = 'http://localhost:3000';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');

const { SESSION_COOKIE } = require('../src/security/http');
const adminRouterModule = require('../src/routes/admin');

const APP_ID = '00000000-0000-4000-8000-000000000000';
const OTHER_APP_ID = '00000000-0000-4000-8000-000000000002';
const EVIDENCE_ID = '00000000-0000-4000-8000-000000000001';
const ADMIN_ID = '550e8400-e29b-41d4-a716-446655440000';
const TOKEN = 'a'.repeat(64);
const ORIGIN = 'http://localhost:3000';

function makeDatabase({
  applicationStatus = 'approved',
  verificationStatus = 'unverified',
  evidence = [],
  failAudit = false
} = {}) {
  let state = {
    application: {
      id: APP_ID,
      business_name: 'Test Business',
      contact_name: 'Test Contact',
      email: 'contact@example.test',
      phone: '+254700000000',
      country: 'Kenya',
      city: 'Nairobi',
      category: 'home-services',
      website: 'https://example.test',
      status: applicationStatus,
      verification_status: verificationStatus,
      created_at: new Date('2026-12-01T10:00:00Z')
    },
    evidence: structuredClone(evidence),
    history: [],
    audit: []
  };

  const result = rows => ({ rows, rowCount: rows.length });

  function filteredApplications(sql, params) {
    let rows = state.application.status === 'approved'
      ? [state.application]
      : [];

    if (sql.includes('verification_status = $1')) {
      rows = rows.filter(
        app => app.verification_status === params[0]
      );
    }

    if (sql.includes('ILIKE')) {
      const pattern = params.find(
        value => typeof value === 'string' && value.startsWith('%')
      );
      const term = pattern ? pattern.slice(1, -1).toLowerCase() : '';

      rows = rows.filter(app =>
        [
          app.business_name,
          app.contact_name,
          app.email,
          app.city,
          app.country
        ].some(value => String(value).toLowerCase().includes(term))
      );
    }

    return rows;
  }

  const pool = {
    async query(sql, params = []) {
      const normalized = sql.replace(/\s+/g, ' ').trim();

      if (normalized.includes('SELECT verification_status AS status')) {
        const counts = {};

        if (state.application.status === 'approved') {
          const status = state.application.verification_status;
          counts[status] = 1;
        }

        return result(
          Object.entries(counts).map(([status, total]) => ({
            status,
            total
          }))
        );
      }

      if (normalized.includes('SELECT COUNT(*)::int AS total')) {
        return result([{
          total: filteredApplications(normalized, params).length
        }]);
      }

      if (
        normalized.includes('WHERE id = $1 AND status = \'approved\'')
      ) {
        const app = state.application;

        return result(
          app.id === params[0] && app.status === 'approved' ? [app] : []
        );
      }

      if (
        normalized.includes('FROM provider_applications') &&
        normalized.includes('ORDER BY created_at DESC')
      ) {
        const rows = filteredApplications(normalized, params);
        const limit = params[params.length - 2];
        const offset = params[params.length - 1];

        return result(rows.slice(offset, offset + limit));
      }

      if (normalized.includes('FROM provider_verification_evidence')) {
        return result(
          state.evidence
            .filter(item => item.application_id === params[0])
            .sort((a, b) => b.created_at - a.created_at)
        );
      }

      if (normalized.includes('FROM provider_verification_history')) {
        return result(
          state.history
            .filter(item => item.application_id === params[0])
            .slice(-100)
            .reverse()
            .map(item => ({
              ...item,
              administrator_email: 'admin@example.test'
            }))
        );
      }

      throw new Error(`Unexpected pool query in test: ${normalized}`);
    },

    async connect() {
      let working = null;

      return {
        async query(sql, params = []) {
          const normalized = sql.replace(/\s+/g, ' ').trim();
          const lower = normalized.toLowerCase();

          if (lower === 'begin') {
            working = structuredClone(state);
            return { rows: [], rowCount: 0 };
          }

          if (lower === 'commit') {
            state = working;
            working = null;
            return { rows: [], rowCount: 0 };
          }

          if (lower === 'rollback') {
            working = null;
            return { rows: [], rowCount: 0 };
          }

          if (!working) {
            throw new Error('Test query executed outside a transaction.');
          }

          if (
            lower.includes('from provider_applications') &&
            lower.includes('for update')
          ) {
            const app = working.application;

            return result(
              app.id === params[0]
                ? [{
                    status: app.status,
                    verification_status: app.verification_status
                  }]
                : []
            );
          }

          if (
            lower.includes('from provider_verification_evidence') &&
            lower.includes('for update')
          ) {
            return result(
              working.evidence
                .filter(item =>
                  item.id === params[0] &&
                  item.application_id === params[1]
                )
                .map(item => ({
                  id: item.id,
                  title: item.title,
                  status: item.status
                }))
            );
          }

          if (lower.includes('count(*) filter')) {
            const records = working.evidence.filter(
              item => item.application_id === params[0]
            );

            return result([{
              accepted: records.filter(item => item.status === 'accepted').length,
              pending: records.filter(item => item.status === 'pending').length
            }]);
          }

          if (lower.startsWith('insert into provider_verification_evidence')) {
            const [
              id,
              applicationId,
              evidenceType,
              title,
              description,
              source,
              recordedBy
            ] = params;

            working.evidence.push({
              id,
              application_id: applicationId,
              evidence_type: evidenceType,
              title,
              description,
              source,
              status: 'pending',
              recorded_by: recordedBy,
              reviewed_by: null,
              review_note: null,
              created_at: new Date()
            });

            return { rows: [], rowCount: 1 };
          }

          if (lower.startsWith('update provider_verification_evidence')) {
            const [decision, reviewedBy, note, evidenceId, applicationId] = params;

            const item = working.evidence.find(record =>
              record.id === evidenceId &&
              record.application_id === applicationId
            );

            if (item) {
              item.status = decision;
              item.reviewed_by = reviewedBy;
              item.review_note = note;
              item.reviewed_at = new Date();
            }

            return { rows: [], rowCount: item ? 1 : 0 };
          }

          if (lower.startsWith('update provider_applications')) {
            if (lower.includes("set verification_status = 'in_review'")) {
              working.application.verification_status = 'in_review';
            } else {
              working.application.verification_status = params[0];
            }

            return { rows: [], rowCount: 1 };
          }

          if (lower.startsWith('insert into provider_verification_history')) {
            const [
              id,
              applicationId,
              evidenceId,
              adminUserId,
              eventType,
              fromStatus,
              toStatus,
              note
            ] = params;

            working.history.push({
              id,
              application_id: applicationId,
              evidence_id: evidenceId,
              admin_user_id: adminUserId,
              event_type: eventType,
              from_status: fromStatus,
              to_status: toStatus,
              note,
              created_at: new Date()
            });

            return { rows: [], rowCount: 1 };
          }

          if (lower.startsWith('insert into admin_audit_log')) {
            if (failAudit) {
              throw new Error('Simulated audit-log database failure.');
            }

            working.audit.push({
              id: params[0],
              admin_user_id: params[1],
              action: params[2],
              application_id: params[3],
              metadata: JSON.parse(params[4])
            });

            return { rows: [], rowCount: 1 };
          }

          throw new Error(`Unexpected transaction query in test: ${normalized}`);
        },

        release() {}
      };
    }
  };

  return {
    pool,
    snapshot: () => structuredClone(state)
  };
}

async function createHarness(t, databaseOptions = {}) {
  const database = makeDatabase(databaseOptions);

  const router = adminRouterModule.createAdminRouter({
    findSession: async token => token === TOKEN
      ? {
          admin_user_id: ADMIN_ID,
          email: 'admin@example.test',
          role: 'super_admin'
        }
      : null,
    getPool: () => database.pool
  });

  const app = express();
  app.use(express.json());
  app.use('/api/admin', router);
  app.use((error, req, res, next) => {
    res.status(500).json({ error: 'Unexpected test server error.' });
  });

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');

  t.after(() => new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  }));

  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  async function request(path, {
    method = 'GET',
    body,
    token = TOKEN,
    origin = ORIGIN
  } = {}) {
    const headers = {};

    if (token) {
      headers.cookie = `${SESSION_COOKIE}=${token}`;
    }

    if (origin) {
      headers.origin = origin;
    }

    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    return fetch(`${baseUrl}/api/admin${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
  }

  return { request, snapshot: database.snapshot };
}

test('authenticated administrator completes the full verification lifecycle', async t => {
  const { request, snapshot } = await createHarness(t);

  let response = await request('/verification/stats');
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).counts, {
    unverified: 1,
    in_review: 0,
    verified: 0,
    rejected: 0
  });

  response = await request('/verification');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).applications.length, 1);

  response = await request(`/applications/${APP_ID}/verification/start`, {
    method: 'POST'
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).verificationStatus, 'in_review');

  response = await request(`/applications/${APP_ID}/verification/evidence`, {
    method: 'POST',
    body: {
      evidenceType: 'business_registration',
      title: 'Business registration certificate',
      description: 'Registration details supplied for administrator review.',
      source: 'provider_submitted'
    }
  });
  assert.equal(response.status, 201);

  const createdEvidence = (await response.json()).evidence;
  assert.equal(createdEvidence.status, 'pending');

  response = await request(
    `/applications/${APP_ID}/verification/evidence/${createdEvidence.id}`,
    {
      method: 'PATCH',
      body: { status: 'accepted' }
    }
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).evidence.status, 'accepted');

  response = await request(`/applications/${APP_ID}/verification/status`, {
    method: 'PATCH',
    body: {
      status: 'verified',
      note: 'All submitted business evidence has been reviewed and accepted.'
    }
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).verificationStatus, 'verified');

  response = await request('/verification/stats');
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).counts, {
    unverified: 0,
    in_review: 0,
    verified: 1,
    rejected: 0
  });

  response = await request(`/applications/${APP_ID}/verification`);
  assert.equal(response.status, 200);

  const details = await response.json();
  assert.equal(details.application.verification_status, 'verified');
  assert.equal(details.evidence.length, 1);
  assert.equal(details.evidence[0].status, 'accepted');
  assert.equal(details.history.length, 4);

  const finalState = snapshot();
  assert.equal(finalState.audit.length, 4);
  assert.deepEqual(
    finalState.history.map(event => event.event_type),
    [
      'verification_started',
      'evidence_added',
      'evidence_accepted',
      'status_changed'
    ]
  );
});

test('verification routes require a valid administrator session', async t => {
  const { request, snapshot } = await createHarness(t);

  const response = await request('/verification/stats', {
    token: 'invalid-token'
  });

  assert.equal(response.status, 401);
  assert.equal(snapshot().audit.length, 0);
});

test('verification writes reject untrusted origins', async t => {
  const { request, snapshot } = await createHarness(t);

  const response = await request(
    `/applications/${APP_ID}/verification/start`,
    {
      method: 'POST',
      origin: 'https://attacker.example'
    }
  );

  assert.equal(response.status, 403);
  assert.equal(snapshot().application.verification_status, 'unverified');
  assert.equal(snapshot().audit.length, 0);
});

test('verified status is blocked while evidence remains pending', async t => {
  const pendingEvidence = {
    id: EVIDENCE_ID,
    application_id: APP_ID,
    evidence_type: 'business_registration',
    title: 'Registration certificate',
    description: 'Registration information awaiting administrator review.',
    source: 'provider_submitted',
    status: 'pending',
    created_at: new Date()
  };

  const { request, snapshot } = await createHarness(t, {
    verificationStatus: 'in_review',
    evidence: [pendingEvidence]
  });

  const response = await request(`/applications/${APP_ID}/verification/status`, {
    method: 'PATCH',
    body: {
      status: 'verified',
      note: 'Attempting to verify while evidence remains pending.'
    }
  });

  assert.equal(response.status, 409);
  assert.equal(snapshot().application.verification_status, 'in_review');
  assert.equal(snapshot().audit.length, 0);
});

test('evidence rejection requires a meaningful reason', async t => {
  const pendingEvidence = {
    id: EVIDENCE_ID,
    application_id: APP_ID,
    evidence_type: 'business_registration',
    title: 'Registration certificate',
    description: 'Registration information awaiting administrator review.',
    source: 'provider_submitted',
    status: 'pending',
    created_at: new Date()
  };

  const { request, snapshot } = await createHarness(t, {
    verificationStatus: 'in_review',
    evidence: [pendingEvidence]
  });

  const response = await request(
    `/applications/${APP_ID}/verification/evidence/${EVIDENCE_ID}`,
    {
      method: 'PATCH',
      body: { status: 'rejected' }
    }
  );

  assert.equal(response.status, 400);
  assert.equal(snapshot().evidence[0].status, 'pending');
  assert.equal(snapshot().audit.length, 0);
});

test('evidence belonging to another application cannot be reviewed', async t => {
  const foreignEvidence = {
    id: EVIDENCE_ID,
    application_id: OTHER_APP_ID,
    evidence_type: 'business_registration',
    title: 'Other business certificate',
    description: 'Evidence belonging to a different business application.',
    source: 'provider_submitted',
    status: 'pending',
    created_at: new Date()
  };

  const { request, snapshot } = await createHarness(t, {
    verificationStatus: 'in_review',
    evidence: [foreignEvidence]
  });

  const response = await request(
    `/applications/${APP_ID}/verification/evidence/${EVIDENCE_ID}`,
    {
      method: 'PATCH',
      body: { status: 'accepted' }
    }
  );

  assert.equal(response.status, 404);
  assert.equal(snapshot().evidence[0].status, 'pending');
  assert.equal(snapshot().audit.length, 0);
});

test('failed audit writes roll back the verification status and history', async t => {
  const { request, snapshot } = await createHarness(t, {
    failAudit: true
  });

  const response = await request(
    `/applications/${APP_ID}/verification/start`,
    { method: 'POST' }
  );

  assert.equal(response.status, 500);

  const finalState = snapshot();
  assert.equal(finalState.application.verification_status, 'unverified');
  assert.equal(finalState.history.length, 0);
  assert.equal(finalState.audit.length, 0);
});
