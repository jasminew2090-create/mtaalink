'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createAuthService } = require('../src/security/auth-service');

const adminRecord = {
  id: '550e8400-e29b-41d4-a716-446655440000',
  email: 'admin@mtaalink.com',
  password_hash: 'stored-hash',
  role: 'super_admin'
};

function makeService(admin = adminRecord, passwordIsCorrect = true) {
  const calls = [];
  let sessionCreated = false;
  let verifiedHash;

  const service = createAuthService({
    query: async (sql, params) => {
      calls.push({ sql, params });

      if (sql.includes('SELECT id, email')) {
        return { rows: admin ? [admin] : [] };
      }

      return { rows: [], rowCount: 1 };
    },
    verify: async (password, hash) => {
      verifiedHash = hash;
      return passwordIsCorrect && hash === 'stored-hash';
    },
    startSession: async id => {
      sessionCreated = true;
      assert.equal(id, adminRecord.id);
      return { token: 'test-session-token' };
    }
  });

  return {
    authenticateAdmin: service.authenticateAdmin,
    calls,
    wasSessionCreated: () => sessionCreated,
    getVerifiedHash: () => verifiedHash
  };
}

test('successful login creates a session and returns safe admin details', async () => {
  const mock = makeService();

  const result = await mock.authenticateAdmin(
    ' ADMIN@MTAALINK.COM ',
    'correct-password'
  );

  assert.equal(result.admin.id, adminRecord.id);
  assert.equal(result.admin.email, adminRecord.email);
  assert.equal(result.admin.role, 'super_admin');
  assert.equal('password_hash' in result.admin, false);
  assert.equal(result.session.token, 'test-session-token');
  assert.equal(mock.wasSessionCreated(), true);
  assert.equal(mock.calls[0].params[0], 'admin@mtaalink.com');
  assert.equal(mock.calls.length, 2);
});

test('incorrect password does not create a session', async () => {
  const mock = makeService(adminRecord, false);

  const result = await mock.authenticateAdmin(
    'admin@mtaalink.com',
    'wrong-password'
  );

  assert.equal(result, null);
  assert.equal(mock.wasSessionCreated(), false);
  assert.equal(mock.calls.length, 1);
});

test('unknown email performs dummy password verification', async () => {
  const mock = makeService(null, false);

  const result = await mock.authenticateAdmin(
    'unknown@mtaalink.com',
    'some-password'
  );

  assert.equal(result, null);
  assert.equal(mock.wasSessionCreated(), false);
  assert.match(mock.getVerifiedHash(), /^scrypt\$16384\$8\$1\$/);
});

test('invalid login input is rejected before database access', async () => {
  const mock = makeService();

  assert.equal(await mock.authenticateAdmin('', 'password'), null);
  assert.equal(await mock.authenticateAdmin('admin@mtaalink.com', ''), null);
  assert.equal(
    await mock.authenticateAdmin('admin@mtaalink.com', 'A'.repeat(129)),
    null
  );
  assert.equal(mock.calls.length, 0);
});
