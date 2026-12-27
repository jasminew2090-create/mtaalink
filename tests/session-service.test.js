'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  createSessionService,
  hashToken
} = require('../src/security/sessions');

const adminId = '550e8400-e29b-41d4-a716-446655440000';

test('session tokens are random and only their hashes are stored', async () => {
  const calls = [];

  const service = createSessionService({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{ expires_at: new Date('2026-12-27T14:00:00Z') }] };
    }
  });

  const first = await service.createSession(adminId);
  const second = await service.createSession(adminId);

  assert.match(first.token, /^[a-f0-9]{64}$/);
  assert.notEqual(first.token, second.token);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].params[0], hashToken(first.token));
  assert.notEqual(calls[0].params[0], first.token);
  assert.equal(calls[0].params[1], adminId);
  assert.equal(calls[0].params[2], 8);
});

test('invalid administrator IDs cannot create sessions', async () => {
  let queryCalled = false;

  const service = createSessionService({
    query: async () => {
      queryCalled = true;
      return { rows: [] };
    }
  });

  await assert.rejects(
    () => service.createSession('not-a-valid-id'),
    /valid administrator ID/
  );

  assert.equal(queryCalled, false);
});

test('valid sessions are checked and activity is updated', async () => {
  const calls = [];
  const token = 'a'.repeat(64);

  const service = createSessionService({
    query: async (sql, params) => {
      calls.push({ sql, params });

      if (sql.includes('SELECT')) {
        return {
          rowCount: 1,
          rows: [{
            admin_user_id: adminId,
            email: 'admin@mtaalink.com',
            role: 'super_admin'
          }]
        };
      }

      return { rowCount: 1, rows: [] };
    }
  });

  const result = await service.findSession(token);

  assert.equal(result.admin_user_id, adminId);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].params[0], hashToken(token));
  assert.match(calls[0].sql, /expires_at > NOW\(\)/);
  assert.match(calls[0].sql, /revoked_at IS NULL/);
  assert.match(calls[0].sql, /is_active = TRUE/);
  assert.match(calls[1].sql, /last_seen_at = NOW\(\)/);
});

test('invalid or unknown session tokens are rejected', async () => {
  let queryCount = 0;

  const service = createSessionService({
    query: async () => {
      queryCount++;
      return { rowCount: 0, rows: [] };
    }
  });

  assert.equal(await service.findSession('invalid'), null);
  assert.equal(await service.findSession('a'.repeat(64)), null);
  assert.equal(queryCount, 1);
});

test('session revocation stores the token hash, not the token', async () => {
  let call;

  const service = createSessionService({
    query: async (sql, params) => {
      call = { sql, params };
      return { rowCount: 1, rows: [] };
    }
  });

  const token = 'b'.repeat(64);

  assert.equal(await service.revokeSession(token), true);
  assert.equal(call.params[0], hashToken(token));
  assert.notEqual(call.params[0], token);
  assert.match(call.sql, /revoked_at = NOW\(\)/);
});

test('invalid tokens cannot be revoked', async () => {
  let queryCalled = false;

  const service = createSessionService({
    query: async () => {
      queryCalled = true;
      return { rowCount: 0, rows: [] };
    }
  });

  assert.equal(await service.revokeSession('invalid'), false);
  assert.equal(queryCalled, false);
});
