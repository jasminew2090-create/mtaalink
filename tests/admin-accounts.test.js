'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  createAdminAccountService
} = require('../src/security/admin-accounts');

const validHash = 'scrypt$16384$8$1$00112233445566778899aabbccddeeff$' + 'a'.repeat(128);

async function withEnvironment(values, callback) {
  const previous = {
    ADMIN_EMAIL: process.env.ADMIN_EMAIL,
    ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH
  };

  try {
    if (values.email === undefined) delete process.env.ADMIN_EMAIL;
    else process.env.ADMIN_EMAIL = values.email;

    if (values.hash === undefined) delete process.env.ADMIN_PASSWORD_HASH;
    else process.env.ADMIN_PASSWORD_HASH = values.hash;

    await callback();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('bootstrap rejects missing credentials', async () => {
  await withEnvironment({}, async () => {
    const service = createAdminAccountService({
      query: async () => {
        throw new Error('Database must not be queried.');
      }
    });

    await assert.rejects(
      () => service.bootstrapAdmin(),
      /ADMIN_EMAIL and ADMIN_PASSWORD_HASH are required/
    );
  });
});

test('bootstrap rejects invalid administrator email', async () => {
  await withEnvironment({ email: 'not-an-email', hash: validHash }, async () => {
    const service = createAdminAccountService({
      query: async () => {
        throw new Error('Database must not be queried.');
      }
    });

    await assert.rejects(
      () => service.bootstrapAdmin(),
      /ADMIN_EMAIL is not a valid email/
    );
  });
});

test('bootstrap rejects malformed password hashes', async () => {
  await withEnvironment({ email: 'admin@mtaalink.com', hash: 'invalid' }, async () => {
    const service = createAdminAccountService({
      query: async () => {
        throw new Error('Database must not be queried.');
      }
    });

    await assert.rejects(
      () => service.bootstrapAdmin(),
      /ADMIN_PASSWORD_HASH has an invalid format/
    );
  });
});

test('bootstrap normalizes email and creates a super administrator', async () => {
  let captured;

  await withEnvironment({
    email: ' ADMIN@MTAALINK.COM ',
    hash: validHash
  }, async () => {
    const service = createAdminAccountService({
      query: async (sql, params) => {
        captured = { sql, params };
        return { rowCount: 1, rows: [{ id: params[0] }] };
      }
    });

    const result = await service.bootstrapAdmin();

    assert.equal(result.created, true);
  });

  assert.equal(captured.params[1], 'admin@mtaalink.com');
  assert.equal(captured.params[2], validHash);
  assert.match(captured.sql, /'super_admin'/);
  assert.match(captured.sql, /ON CONFLICT DO NOTHING/);
});

test('bootstrap preserves an existing administrator account', async () => {
  await withEnvironment({
    email: 'admin@mtaalink.com',
    hash: validHash
  }, async () => {
    const service = createAdminAccountService({
      query: async () => ({ rowCount: 0, rows: [] })
    });

    assert.deepEqual(
      await service.bootstrapAdmin(),
      { created: false }
    );
  });
});
