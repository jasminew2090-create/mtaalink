'use strict';

const crypto = require('crypto');
const { hashPassword, verifyPassword } = require('./passwords');

const SESSION_HOURS = 8;
const DUMMY_HASH = 'scrypt$16384$8$1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    displayName: row.display_name,
    email: row.email,
    accountType: row.account_type,
    providerStatus: row.provider_status || null,
    providerVerificationStatus: row.provider_verification_status || null
  };
}

function duplicateError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function createMarketplaceAuthService({
  query = (...args) => require('../db/pool').query(...args),
  getPool = () => require('../db/pool'),
  hash = hashPassword,
  verify = verifyPassword
} = {}) {
  async function registerCustomer({ displayName, email, password }) {
    const id = crypto.randomUUID();
    const normalizedEmail = email.trim().toLowerCase();
    const passwordHash = await hash(password);

    try {
      const result = await query(
        `INSERT INTO marketplace_users
           (id, display_name, email, password_hash, account_type)
         VALUES ($1, $2, $3, $4, 'customer')
         RETURNING id, display_name, email, account_type`,
        [id, displayName.trim(), normalizedEmail, passwordHash]
      );
      return publicUser(result.rows[0]);
    } catch (error) {
      if (error.code === '23505') {
        throw duplicateError('DUPLICATE_ACCOUNT', 'An account already exists for this email. Please sign in instead.');
      }
      throw error;
    }
  }

  async function registerProvider({ application, password }) {
    const userId = crypto.randomUUID();
    const applicationId = crypto.randomUUID();
    const normalizedEmail = application.email.trim().toLowerCase();
    const passwordHash = await hash(password);
    const client = await getPool().connect();

    try {
      await client.query('BEGIN');

      const userResult = await client.query(
        `INSERT INTO marketplace_users
           (id, display_name, email, password_hash, account_type)
         VALUES ($1, $2, $3, $4, 'provider')
         RETURNING id, display_name, email, account_type`,
        [userId, application.contactName.trim(), normalizedEmail, passwordHash]
      );

      const applicationResult = await client.query(
        `INSERT INTO provider_applications
           (id, business_name, contact_name, email, phone, country,
            city, category, service_name, description, website, account_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING id, status, created_at`,
        [
          applicationId,
          application.businessName,
          application.contactName,
          normalizedEmail,
          application.phone,
          application.country,
          application.city,
          application.category,
          application.serviceName || application.businessName,
          application.description,
          application.website || '',
          userId
        ]
      );

      await client.query('COMMIT');
      const record = applicationResult.rows[0];
      return {
        user: publicUser(userResult.rows[0]),
        application: {
          id: record.id,
          status: record.status,
          createdAt: record.created_at
        }
      };
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Preserve the original database error.
      }

      if (error.code === '23505' && error.constraint === 'provider_applications_active_email_unique') {
        throw duplicateError('DUPLICATE_APPLICATION', 'An active business application already exists for this email. Please contact MtaaLink support to access it.');
      }
      if (error.code === '23505') {
        throw duplicateError('DUPLICATE_ACCOUNT', 'An account already exists for this email. Please sign in instead.');
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async function applyProviderApplication({ user, application }) {
    if (!user || !user.id || !user.email || !user.displayName) {
      throw new Error('A valid signed-in account is required.');
    }

    const applicationId = crypto.randomUUID();
    const normalizedEmail = user.email.trim().toLowerCase();
    const client = await getPool().connect();

    try {
      await client.query('BEGIN');

      const existing = await client.query(
        `SELECT id, status FROM provider_applications
         WHERE account_user_id = $1
           AND status IN ('pending', 'approved')
         ORDER BY created_at DESC, id DESC
         LIMIT 1 FOR UPDATE`,
        [user.id]
      );

      if (existing.rowCount) {
        throw duplicateError(
          'DUPLICATE_APPLICATION',
          'Your account already has an active provider application.'
        );
      }

      const result = await client.query(
        `INSERT INTO provider_applications
           (id, business_name, contact_name, email, phone, country,
            city, category, service_name, description, website, account_user_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         RETURNING id, status, created_at`,
        [
          applicationId,
          application.businessName,
          user.displayName,
          normalizedEmail,
          application.phone,
          application.country,
          application.city,
          application.category,
          application.description,
          application.website || '',
          user.id
        ]
      );

      await client.query('COMMIT');
      const record = result.rows[0];

      return {
        id: record.id,
        status: record.status,
        createdAt: record.created_at
      };
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch {}

      if (error.code === '23505') {
        throw duplicateError(
          'DUPLICATE_APPLICATION',
          'An active provider application already exists for this email or account.'
        );
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async function createSession(userId) {
    const token = crypto.randomBytes(32).toString('hex');
    const result = await query(
      `INSERT INTO marketplace_sessions (token_hash, user_id, expires_at)
       VALUES ($1, $2, NOW() + ($3 * INTERVAL '1 hour'))
       RETURNING expires_at`,
      [hashToken(token), userId, SESSION_HOURS]
    );

    return { token, expiresAt: result.rows[0].expires_at };
  }

  async function authenticate(email, password) {
    if (
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      !email.trim() || email.length > 254 ||
      !password.length || password.length > 128
    ) return null;

    const result = await query(
      `SELECT u.id, u.display_name, u.email, u.password_hash, u.account_type,
              provider_application.status AS provider_status,
              provider_application.verification_status AS provider_verification_status
       FROM marketplace_users u
       LEFT JOIN LATERAL (
         SELECT pa.status, pa.verification_status
         FROM provider_applications pa
         WHERE pa.account_user_id = u.id
         ORDER BY pa.created_at DESC
         LIMIT 1
       ) provider_application ON TRUE
       WHERE LOWER(u.email) = $1 AND u.is_active = TRUE
       LIMIT 1`,
      [email.trim().toLowerCase()]
    );

    const user = result.rows[0];
    const matches = await verify(password, user ? user.password_hash : DUMMY_HASH);
    if (!user || !matches) return null;

    const session = await createSession(user.id);
    try {
      await query(
        `UPDATE marketplace_users
         SET last_login_at = NOW(), updated_at = NOW()
         WHERE id = $1`,
        [user.id]
      );
    } catch (error) {
      try {
        await revokeSession(session.token);
      } catch {
        // Preserve the original database error.
      }
      throw error;
    }

    return { user: publicUser(user), session };
  }

  async function findSession(token) {
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;

    const tokenHash = hashToken(token);
    const result = await query(
      `SELECT u.id, u.display_name, u.email, u.account_type,
              provider_application.status AS provider_status,
              provider_application.verification_status AS provider_verification_status
       FROM marketplace_sessions s
       JOIN marketplace_users u ON u.id = s.user_id
       LEFT JOIN LATERAL (
         SELECT pa.status, pa.verification_status
         FROM provider_applications pa
         WHERE pa.account_user_id = u.id
         ORDER BY pa.created_at DESC
         LIMIT 1
       ) provider_application ON TRUE
       WHERE s.token_hash = $1
         AND s.expires_at > NOW()
         AND s.revoked_at IS NULL
         AND u.is_active = TRUE`,
      [tokenHash]
    );

    if (!result.rows[0]) return null;

    await query(
      `UPDATE marketplace_sessions
       SET last_seen_at = NOW()
       WHERE token_hash = $1
         AND (last_seen_at IS NULL OR last_seen_at < NOW() - INTERVAL '5 minutes')`,
      [tokenHash]
    );

    return publicUser(result.rows[0]);
  }

  async function revokeSession(token) {
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return false;
    const result = await query(
      `UPDATE marketplace_sessions
       SET revoked_at = NOW()
       WHERE token_hash = $1 AND revoked_at IS NULL`,
      [hashToken(token)]
    );
    return result.rowCount > 0;
  }

  return {
    registerCustomer,
    registerProvider,
    applyProviderApplication,
    authenticate,
    findSession,
    revokeSession
  };
}

const defaultService = createMarketplaceAuthService();

module.exports = {
  createMarketplaceAuthService,
  hashToken,
  registerCustomer: defaultService.registerCustomer,
  registerProvider: defaultService.registerProvider,
  applyProviderApplication: defaultService.applyProviderApplication,
  authenticate: defaultService.authenticate,
  findSession: defaultService.findSession,
  revokeSession: defaultService.revokeSession
};
