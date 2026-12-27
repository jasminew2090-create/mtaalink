'use strict';

const crypto = require('crypto');

function createAdminAccountService({
  query = (...args) => require('../db/pool').query(...args)
} = {}) {
  async function bootstrapAdmin() {
    const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const passwordHash = process.env.ADMIN_PASSWORD_HASH?.trim();

    if (!email || !passwordHash) {
      throw new Error('ADMIN_EMAIL and ADMIN_PASSWORD_HASH are required.');
    }

    if (
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      throw new Error('ADMIN_EMAIL is not a valid email address.');
    }

    if (
      !/^scrypt\$16384\$8\$1\$[a-f0-9]{32}\$[a-f0-9]{128}$/.test(passwordHash)
    ) {
      throw new Error('ADMIN_PASSWORD_HASH has an invalid format.');
    }

    const result = await query(
      `INSERT INTO admin_users (id, email, password_hash, role)
       VALUES ($1, $2, $3, 'super_admin')
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [crypto.randomUUID(), email, passwordHash]
    );

    return {
      created: result.rowCount === 1
    };
  }

  return { bootstrapAdmin };
}

const defaultService = createAdminAccountService();

module.exports = {
  createAdminAccountService,
  bootstrapAdmin: defaultService.bootstrapAdmin
};
