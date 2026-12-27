'use strict';

const crypto = require('crypto');

const SESSION_DURATION_HOURS = 8;

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function createSessionService({
  query = (...args) => require('../db/pool').query(...args)
} = {}) {
  async function createSession(adminUserId) {
    if (
      typeof adminUserId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(adminUserId)
    ) {
      throw new Error('A valid administrator ID is required.');
    }

    const token = crypto.randomBytes(32).toString('hex');

    const result = await query(
      `INSERT INTO admin_sessions
         (token_hash, admin_user_id, expires_at)
       VALUES ($1, $2, NOW() + ($3 * INTERVAL '1 hour'))
       RETURNING expires_at`,
      [hashToken(token), adminUserId, SESSION_DURATION_HOURS]
    );

    return {
      token,
      expiresAt: result.rows[0].expires_at
    };
  }

  async function findSession(token) {
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
      return null;
    }

    const tokenHash = hashToken(token);

    const result = await query(
      `SELECT
         s.admin_user_id,
         u.email,
         u.role
       FROM admin_sessions s
       JOIN admin_users u ON u.id = s.admin_user_id
       WHERE s.token_hash = $1
         AND s.expires_at > NOW()
         AND s.revoked_at IS NULL
         AND u.is_active = TRUE`,
      [tokenHash]
    );

    if (result.rowCount === 0) return null;

    await query(
      `UPDATE admin_sessions
       SET last_seen_at = NOW()
       WHERE token_hash = $1
         AND (
           last_seen_at IS NULL
           OR last_seen_at < NOW() - INTERVAL '5 minutes'
         )`,
      [tokenHash]
    );

    return result.rows[0];
  }

  async function revokeSession(token) {
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
      return false;
    }

    const result = await query(
      `UPDATE admin_sessions
       SET revoked_at = NOW()
       WHERE token_hash = $1
         AND revoked_at IS NULL`,
      [hashToken(token)]
    );

    return result.rowCount > 0;
  }

  return { createSession, findSession, revokeSession };
}

const defaultService = createSessionService();

module.exports = {
  createSessionService,
  hashToken,
  createSession: defaultService.createSession,
  findSession: defaultService.findSession,
  revokeSession: defaultService.revokeSession
};
