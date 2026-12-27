'use strict';

const { verifyPassword } = require('./passwords');

const DUMMY_HASH = 'scrypt$16384$8$1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';

function createAuthService({
  query = (...args) => require('../db/pool').query(...args),
  verify = verifyPassword,
  startSession = (...args) => require('./sessions').createSession(...args),
  endSession = (...args) => require('./sessions').revokeSession(...args)
} = {}) {
  async function authenticateAdmin(email, password) {
    if (
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      email.trim().length === 0 ||
      email.length > 254 ||
      password.length === 0 ||
      password.length > 128
    ) {
      return null;
    }

    const normalizedEmail = email.trim().toLowerCase();

    const result = await query(
      `SELECT id, email, password_hash, role
       FROM admin_users
       WHERE email = $1
         AND is_active = TRUE
       LIMIT 1`,
      [normalizedEmail]
    );

    const admin = result.rows[0];
    const passwordMatches = await verify(
      password,
      admin ? admin.password_hash : DUMMY_HASH
    );

    if (!admin || !passwordMatches) {
      return null;
    }

    const session = await startSession(admin.id);

    try {
      await query(
        `UPDATE admin_users
         SET last_login_at = NOW(),
             updated_at = NOW()
         WHERE id = $1`,
        [admin.id]
      );
    } catch (error) {
      try {
        await endSession(session.token);
      } catch {
        // Preserve the original database error.
      }

      throw error;
    }

    return {
      admin: {
        id: admin.id,
        email: admin.email,
        role: admin.role
      },
      session
    };
  }

  return { authenticateAdmin };
}

const defaultService = createAuthService();

module.exports = {
  createAuthService,
  authenticateAdmin: defaultService.authenticateAdmin
};
