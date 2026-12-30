'use strict';

const express = require('express');
const { z } = require('zod');
const { rateLimit } = require('express-rate-limit');
const {
  authenticateAdmin: defaultAuthenticateAdmin
} = require('../security/auth-service');
const {
  findSession: defaultFindSession,
  revokeSession: defaultRevokeSession
} = require('../security/sessions');

const {
  setSessionCookie,
  clearSessionCookie,
  getSessionToken,
  preventCaching,
  hasValidOrigin
} = require('../security/http');

function createAdminRouter(options = {}) {
  const authenticateAdmin =
    options.authenticateAdmin || defaultAuthenticateAdmin;
  const findSession = options.findSession || defaultFindSession;
  const revokeSession = options.revokeSession || defaultRevokeSession;
  const getPool = options.getPool || (() => require('../db/pool'));
  const serviceRequestService = options.serviceRequestService ||
    require('../marketplace/service-requests').createServiceRequestService({ getPool });
  const providerPaymentService = options.providerPaymentService ||
    require('../marketplace/provider-payments');

  const router = express.Router();

  router.use((req, res, next) => {
    preventCaching(res);
    next();
  });

const requireAdmin = async (req, res, next) => {
  preventCaching(res);

  try {
    const token = getSessionToken(req);
    const admin = token ? await findSession(token) : null;

    if (!admin) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    req.admin = {
      id: admin.admin_user_id,
      email: admin.email,
      role: admin.role
    };

    return next();
  } catch (error) {
    return next(error);
  }
};

const requireValidOrigin = (req, res, next) => {
  if (!hasValidOrigin(req)) {
    return res.status(403).json({ error: 'Request origin not allowed.' });
  }

  return next();
};

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128)
}).strict();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Please try again later.' }
});

router.post('/login', loginLimiter, async (req, res, next) => {
  preventCaching(res);

  if (!hasValidOrigin(req)) {
    return res.status(403).json({ error: 'Request origin not allowed.' });
  }

  const parsed = loginSchema.safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({ error: 'Please enter valid login details.' });
  }

  try {
    const result = await authenticateAdmin(
      parsed.data.email,
      parsed.data.password
    );

    if (!result) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    setSessionCookie(res, result.session.token);

    return res.status(200).json({
      message: 'Login successful.',
      admin: result.admin
    });
  } catch (error) {
    return next(error);
  }
});


router.post('/logout', async (req, res, next) => {
  preventCaching(res);

  if (!hasValidOrigin(req)) {
    return res.status(403).json({ error: 'Request origin not allowed.' });
  }

  try {
    const token = getSessionToken(req);

    if (token) {
      await revokeSession(token);
    }

    clearSessionCookie(res);
    return res.status(200).json({ message: 'Logout successful.' });
  } catch (error) {
    return next(error);
  }
});

router.get('/me', async (req, res, next) => {
  preventCaching(res);

  try {
    const token = getSessionToken(req);
    const admin = token ? await findSession(token) : null;

    if (!admin) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    return res.status(200).json({
      admin: {
        id: admin.admin_user_id,
        email: admin.email,
        role: admin.role
      }
    });
  } catch (error) {
    return next(error);
  }
});


router.get('/applications', requireAdmin, async (req, res, next) => {
  const status = req.query.status === undefined ? 'pending' : req.query.status;
  const allowedStatuses = ['pending', 'approved', 'rejected', 'all'];

  if (typeof status !== 'string' || !allowedStatuses.includes(status)) {
    return res.status(400).json({ error: 'Invalid application status filter.' });
  }

  const search = req.query.search === undefined ? '' : req.query.search;

  if (typeof search !== 'string' || search.trim().length > 100) {
    return res.status(400).json({ error: 'Invalid search query.' });
  }

  const limit = req.query.limit === undefined ? 25 : Number(req.query.limit);
  const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);

  if (
    !Number.isInteger(limit) || limit < 1 || limit > 50 ||
    !Number.isInteger(offset) || offset < 0 || offset > 10000
  ) {
    return res.status(400).json({ error: 'Invalid pagination values.' });
  }

  const conditions = [];
  const values = [];

  if (status !== 'all') {
    values.push(status);
    conditions.push(`status = $${values.length}`);
  }

  if (search.trim()) {
    values.push(`%${search.trim()}%`);
    const index = values.length;
    conditions.push(
      `(business_name ILIKE $${index}
        OR contact_name ILIKE $${index}
        OR email ILIKE ${index}
        OR category ILIKE ${index}
        OR service_name ILIKE ${index}
        OR city ILIKE ${index}
        OR country ILIKE $${index})`
    );
  }

  const whereClause = conditions.length
    ? `WHERE ${conditions.join(' AND ')}`
    : '';

  try {
    const pool = getPool();

    const countResult = await pool.query(
      `SELECT COUNT(*)::int AS total
       FROM provider_applications
       ${whereClause}`,
      values
    );

    const result = await pool.query(
      `SELECT id, business_name, contact_name, email, phone,
              country, city, category, service_name, description, website,
              status, verification_status, created_at, reviewed_at,
              review_note
       FROM provider_applications
       ${whereClause}
       ORDER BY created_at DESC, id DESC
       LIMIT $${values.length + 1}
       OFFSET $${values.length + 2}`,
      [...values, limit, offset]
    );

    return res.status(200).json({
      applications: result.rows,
      pagination: {
        limit,
        offset,
        count: countResult.rows[0].total
      }
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/applications/:id', requireAdmin, async (req, res, next) => {
  if (!validVerificationId(req.params.id)) return res.status(400).json({ error: 'Invalid application ID.' });
  try {
    const result = await getPool().query(
      `SELECT id, business_name, contact_name, email, phone, country, city, category, service_name, description, website, status, verification_status, created_at, reviewed_at, review_note
       FROM provider_applications WHERE id = $1 LIMIT 1`, [req.params.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Application not found.' });
    return res.status(200).json({ application: result.rows[0] });
  } catch (error) { return next(error); }
});

const reviewSchema = z.object({
  status: z.enum(['approved', 'rejected']),
  note: z.string().trim().max(1000).optional()
}).strict().superRefine((data, context) => {
  if (data.status === 'rejected' && (!data.note || data.note.length < 10)) {
    context.addIssue({
      code: 'custom',
      path: ['note'],
      message: 'A rejection reason of at least 10 characters is required.'
    });
  }
});

router.patch(
  '/applications/:id/status',
  requireAdmin,
  requireValidOrigin,
  async (req, res, next) => {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.params.id)
    ) {
      return res.status(400).json({ error: 'Invalid application ID.' });
    }

    const parsed = reviewSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: 'Please provide a valid review decision and reason.'
      });
    }

    let client;
    let transactionStarted = false;

    try {
      const pool = getPool();
      client = await pool.connect();

      await client.query('BEGIN');
      transactionStarted = true;

      const current = await client.query(
        `SELECT id, status
         FROM provider_applications
         WHERE id = $1
         FOR UPDATE`,
        [req.params.id]
      );

      if (current.rowCount === 0) {
        await client.query('ROLLBACK');
        transactionStarted = false;
        return res.status(404).json({ error: 'Application not found.' });
      }

      if (current.rows[0].status !== 'pending') {
        await client.query('ROLLBACK');
        transactionStarted = false;
        return res.status(409).json({
          error: 'This application has already been reviewed.'
        });
      }

      const decision = parsed.data.status;
      const note = parsed.data.note || null;

      await client.query(
        `UPDATE provider_applications
         SET status = $1,
             reviewed_at = NOW(),
             reviewed_by = $2,
             review_note = $3
         WHERE id = $4`,
        [decision, req.admin.id, note, req.params.id]
      );

      await client.query(
        `INSERT INTO admin_audit_log
           (id, admin_user_id, action, application_id, metadata)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [
          require('crypto').randomUUID(),
          req.admin.id,
          `application_${decision}`,
          req.params.id,
          JSON.stringify({ from: 'pending', to: decision })
        ]
      );

      await client.query('COMMIT');
      transactionStarted = false;

      return res.status(200).json({
        message: `Application ${decision}.`,
        application: {
          id: req.params.id,
          status: decision,
          reviewedAt: new Date().toISOString()
        }
      });
    } catch (error) {
      if (client && transactionStarted) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Preserve the original error.
        }
      }

      return next(error);
    } finally {
      if (client) client.release();
    }
  }
);


router.get('/stats', requireAdmin, async (req, res, next) => {
  try {
    const pool = getPool();
    const result = await pool.query(
      `SELECT status, COUNT(*)::int AS total
       FROM provider_applications
       GROUP BY status`
    );

    const counts = {
      pending: 0,
      approved: 0,
      rejected: 0
    };

    for (const row of result.rows) {
      if (Object.hasOwn(counts, row.status)) {
        counts[row.status] = row.total;
      }
    }

    return res.status(200).json({ counts });
  } catch (error) {
    return next(error);
  }
});


const verificationUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const validVerificationId = value =>
  typeof value === 'string' && verificationUuidPattern.test(value);

const {
  evidenceSchema,
  evidenceDecisionSchema,
  verificationDecisionSchema
} = require('../validation/verification');

async function recordVerificationEvent(
  client,
  applicationId,
  adminId,
  eventType,
  fromStatus,
  toStatus,
  note,
  evidenceId = null
) {
  await client.query(
    `INSERT INTO provider_verification_history
       (id, application_id, evidence_id, admin_user_id,
        event_type, from_status, to_status, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      require('crypto').randomUUID(),
      applicationId,
      evidenceId,
      adminId,
      eventType,
      fromStatus,
      toStatus,
      note
    ]
  );

  await client.query(
    `INSERT INTO admin_audit_log
       (id, admin_user_id, action, application_id, metadata)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [
      require('crypto').randomUUID(),
      adminId,
      eventType,
      applicationId,
      JSON.stringify({
        evidenceId,
        fromStatus,
        toStatus,
        note
      })
    ]
  );
}

/* Approved businesses awaiting or undergoing verification. */

router.get('/verification/stats', requireAdmin, async (req, res, next) => {
  try {
    const pool = getPool();

    const result = await pool.query(
      `SELECT verification_status AS status, COUNT(*)::int AS total
       FROM provider_applications
       WHERE status = 'approved'
       GROUP BY verification_status`
    );

    const counts = {
      unverified: 0,
      in_review: 0,
      verified: 0,
      rejected: 0
    };

    for (const row of result.rows) {
      if (Object.hasOwn(counts, row.status)) {
        counts[row.status] = row.total;
      }
    }

    return res.status(200).json({ counts });
  } catch (error) {
    return next(error);
  }
});

router.get('/verification', requireAdmin, async (req, res, next) => {
  const status = req.query.status || 'unverified';
  const allowed = [
    'all', 'unverified', 'in_review', 'verified', 'rejected'
  ];

  if (typeof status !== 'string' || !allowed.includes(status)) {
    return res.status(400).json({ error: 'Invalid verification filter.' });
  }

  const search = req.query.search === undefined ? '' : req.query.search;
  const limit = req.query.limit === undefined ? 25 : Number(req.query.limit);
  const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);

  if (
    typeof search !== 'string' || search.trim().length > 100 ||
    !Number.isInteger(limit) || limit < 1 || limit > 50 ||
    !Number.isInteger(offset) || offset < 0 || offset > 10000
  ) {
    return res.status(400).json({ error: 'Invalid search or pagination values.' });
  }

  const conditions = ["status = 'approved'"];
  const values = [];

  if (status !== 'all') {
    values.push(status);
    conditions.push(`verification_status = $${values.length}`);
  }

  if (search.trim()) {
    values.push(`%${search.trim()}%`);
    const index = values.length;
    conditions.push(
      `(business_name ILIKE $${index}
        OR contact_name ILIKE $${index}
        OR email ILIKE $${index}
        OR city ILIKE $${index}
        OR country ILIKE $${index})`
    );
  }

  const whereClause = `WHERE ${conditions.join(' AND ')}`;

  try {
    const pool = getPool();

    const countResult = await pool.query(
      `SELECT COUNT(*)::int AS total
       FROM provider_applications ${whereClause}`,
      values
    );

    const result = await pool.query(
      `SELECT id, business_name, contact_name, email, phone,
              country, city, category, service_name, website,
              verification_status, created_at
       FROM provider_applications
       ${whereClause}
       ORDER BY created_at DESC, id DESC
       LIMIT $${values.length + 1}
       OFFSET $${values.length + 2}`,
      [...values, limit, offset]
    );

    return res.status(200).json({
      applications: result.rows,
      pagination: {
        limit,
        offset,
        count: countResult.rows[0].total
      }
    });
  } catch (error) {
    return next(error);
  }
});

/* Evidence and history for one approved business. */
router.get(
  '/applications/:id/verification',
  requireAdmin,
  async (req, res, next) => {
    if (!validVerificationId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid application ID.' });
    }

    try {
      const pool = getPool();

      const application = await pool.query(
        `SELECT id, business_name, contact_name, email, phone,
                country, city, category, service_name, website,
                status, verification_status
         FROM provider_applications
         WHERE id = $1 AND status = 'approved'`,
        [req.params.id]
      );

      if (application.rowCount === 0) {
        return res.status(404).json({ error: 'Approved application not found.' });
      }

      const evidence = await pool.query(
        `SELECT id, evidence_type, title, description, source,
                status, recorded_by, submitted_by_user_id, reviewed_by, review_note,
                created_at, reviewed_at
         FROM provider_verification_evidence
         WHERE application_id = $1
         ORDER BY created_at DESC, id DESC`,
        [req.params.id]
      );

      const history = await pool.query(
        `SELECT h.id, h.event_type, h.from_status, h.to_status,
                h.note, h.created_at, h.evidence_id,
                COALESCE(a.email, u.email) AS actor_email,
                CASE WHEN h.admin_user_id IS NULL THEN 'provider' ELSE 'administrator' END AS actor_type
         FROM provider_verification_history h
         LEFT JOIN admin_users a ON a.id = h.admin_user_id
         LEFT JOIN marketplace_users u ON u.id = h.marketplace_user_id
         WHERE h.application_id = $1
         ORDER BY h.created_at DESC, h.id DESC
         LIMIT 100`,
        [req.params.id]
      );

      return res.status(200).json({
        application: application.rows[0],
        evidence: evidence.rows,
        history: history.rows
      });
    } catch (error) {
      return next(error);
    }
  }
);

/* Start verification only after application approval. */
router.post(
  '/applications/:id/verification/start',
  requireAdmin,
  requireValidOrigin,
  async (req, res, next) => {
    if (!validVerificationId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid application ID.' });
    }

    let client;
    let transactionStarted = false;

    try {
      const pool = getPool();
      client = await pool.connect();

      await client.query('BEGIN');
      transactionStarted = true;

      const current = await client.query(
        `SELECT status, verification_status
         FROM provider_applications
         WHERE id = $1
         FOR UPDATE`,
        [req.params.id]
      );

      if (current.rowCount === 0) {
        await client.query('ROLLBACK');
        transactionStarted = false;
        return res.status(404).json({ error: 'Application not found.' });
      }

      if (current.rows[0].status !== 'approved') {
        await client.query('ROLLBACK');
        transactionStarted = false;
        return res.status(409).json({
          error: 'Only approved businesses can enter verification review.'
        });
      }

      if (current.rows[0].verification_status !== 'unverified') {
        await client.query('ROLLBACK');
        transactionStarted = false;
        return res.status(409).json({
          error: 'This business is not in an unverified state.'
        });
      }

      await client.query(
        `UPDATE provider_applications
         SET verification_status = 'in_review'
         WHERE id = $1`,
        [req.params.id]
      );

      await recordVerificationEvent(
        client,
        req.params.id,
        req.admin.id,
        'verification_started',
        'unverified',
        'in_review',
        'Administrator started business verification review.'
      );

      await client.query('COMMIT');
      transactionStarted = false;

      return res.status(200).json({
        message: 'Business verification review started.',
        verificationStatus: 'in_review'
      });
    } catch (error) {
      if (client && transactionStarted) {
        try {
          await client.query('ROLLBACK');
        } catch {}
      }
      return next(error);
    } finally {
      if (client) client.release();
    }
  }
);

/* Record evidence metadata; documents are not uploaded by this endpoint. */
router.post(
  '/applications/:id/verification/evidence',
  requireAdmin,
  requireValidOrigin,
  async (req, res, next) => {
    if (!validVerificationId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid application ID.' });
    }

    const parsed = evidenceSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: 'Provide a valid evidence type, title, description and source.'
      });
    }

    let client;
    let transactionStarted = false;

    try {
      const pool = getPool();
      client = await pool.connect();

      await client.query('BEGIN');
      transactionStarted = true;

      const current = await client.query(
        `SELECT status, verification_status
         FROM provider_applications
         WHERE id = $1
         FOR UPDATE`,
        [req.params.id]
      );

      if (current.rowCount === 0) {
        await client.query('ROLLBACK');
        transactionStarted = false;
        return res.status(404).json({ error: 'Application not found.' });
      }

      if (
        current.rows[0].status !== 'approved' ||
        current.rows[0].verification_status !== 'in_review'
      ) {
        await client.query('ROLLBACK');
        transactionStarted = false;
        return res.status(409).json({
          error: 'Start verification review before recording evidence.'
        });
      }

      const evidenceId = require('crypto').randomUUID();
      const item = parsed.data;

      await client.query(
        `INSERT INTO provider_verification_evidence
           (id, application_id, evidence_type, title, description,
            source, status, recorded_by)
         VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7)`,
        [
          evidenceId,
          req.params.id,
          item.evidenceType,
          item.title,
          item.description,
          item.source,
          req.admin.id
        ]
      );

      await recordVerificationEvent(
        client,
        req.params.id,
        req.admin.id,
        'evidence_added',
        null,
        'pending',
        `Evidence recorded: ${item.title}`,
        evidenceId
      );

      await client.query('COMMIT');
      transactionStarted = false;

      return res.status(201).json({
        message: 'Evidence record created.',
        evidence: {
          id: evidenceId,
          ...item,
          status: 'pending'
        }
      });
    } catch (error) {
      if (client && transactionStarted) {
        try {
          await client.query('ROLLBACK');
        } catch {}
      }
      return next(error);
    } finally {
      if (client) client.release();
    }
  }
);

/* Review one evidence record. */
router.patch(
  '/applications/:id/verification/evidence/:evidenceId',
  requireAdmin,
  requireValidOrigin,
  async (req, res, next) => {
    if (
      !validVerificationId(req.params.id) ||
      !validVerificationId(req.params.evidenceId)
    ) {
      return res.status(400).json({ error: 'Invalid application or evidence ID.' });
    }

    const parsed = evidenceDecisionSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: 'Provide a valid evidence decision and rejection reason.'
      });
    }

    let client;
    let transactionStarted = false;

    try {
      const pool = getPool();
      client = await pool.connect();

      await client.query('BEGIN');
      transactionStarted = true;

      const application = await client.query(
        `SELECT status, verification_status
         FROM provider_applications
         WHERE id = $1
         FOR UPDATE`,
        [req.params.id]
      );

      if (application.rowCount === 0) {
        await client.query('ROLLBACK');
        transactionStarted = false;
        return res.status(404).json({ error: 'Application not found.' });
      }

      if (
        application.rows[0].status !== 'approved' ||
        application.rows[0].verification_status !== 'in_review'
      ) {
        await client.query('ROLLBACK');
        transactionStarted = false;
        return res.status(409).json({
          error: 'The business is not currently under verification review.'
        });
      }

      const evidence = await client.query(
        `SELECT id, title, status
         FROM provider_verification_evidence
         WHERE id = $1 AND application_id = $2
         FOR UPDATE`,
        [req.params.evidenceId, req.params.id]
      );

      if (evidence.rowCount === 0) {
        await client.query('ROLLBACK');
        transactionStarted = false;
        return res.status(404).json({ error: 'Evidence record not found.' });
      }

      if (evidence.rows[0].status !== 'pending') {
        await client.query('ROLLBACK');
        transactionStarted = false;
        return res.status(409).json({
          error: 'This evidence has already been reviewed.'
        });
      }

      const decision = parsed.data.status;
      const note = parsed.data.note || null;

      await client.query(
        `UPDATE provider_verification_evidence
         SET status = $1,
             reviewed_by = $2,
             review_note = $3,
             reviewed_at = NOW()
         WHERE id = $4 AND application_id = $5`,
        [decision, req.admin.id, note, req.params.evidenceId, req.params.id]
      );

      await recordVerificationEvent(
        client,
        req.params.id,
        req.admin.id,
        decision === 'accepted' ? 'evidence_accepted' : 'evidence_rejected',
        'pending',
        decision,
        note || `Evidence accepted: ${evidence.rows[0].title}`,
        req.params.evidenceId
      );

      await client.query('COMMIT');
      transactionStarted = false;

      return res.status(200).json({
        message: `Evidence ${decision}.`,
        evidence: {
          id: req.params.evidenceId,
          status: decision
        }
      });
    } catch (error) {
      if (client && transactionStarted) {
        try {
          await client.query('ROLLBACK');
        } catch {}
      }
      return next(error);
    } finally {
      if (client) client.release();
    }
  }
);

/* Final verification decision, separate from application approval. */
router.patch(
  '/applications/:id/verification/status',
  requireAdmin,
  requireValidOrigin,
  async (req, res, next) => {
    if (!validVerificationId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid application ID.' });
    }

    const parsed = verificationDecisionSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: 'Provide a valid verification decision and review note.'
      });
    }

    let client;
    let transactionStarted = false;

    try {
      const pool = getPool();
      client = await pool.connect();

      await client.query('BEGIN');
      transactionStarted = true;

      const current = await client.query(
        `SELECT status, verification_status
         FROM provider_applications
         WHERE id = $1
         FOR UPDATE`,
        [req.params.id]
      );

      if (current.rowCount === 0) {
        await client.query('ROLLBACK');
        transactionStarted = false;
        return res.status(404).json({ error: 'Application not found.' });
      }

      if (
        current.rows[0].status !== 'approved' ||
        current.rows[0].verification_status !== 'in_review'
      ) {
        await client.query('ROLLBACK');
        transactionStarted = false;
        return res.status(409).json({
          error: 'The business must be approved and in verification review.'
        });
      }

      const decision = parsed.data.status;

      if (decision === 'verified') {
        const evidence = await client.query(
          `SELECT
             COUNT(*) FILTER (WHERE status = 'accepted')::int AS accepted,
             COUNT(*) FILTER (WHERE status = 'pending')::int AS pending
           FROM provider_verification_evidence
           WHERE application_id = $1`,
          [req.params.id]
        );

        if (
          evidence.rows[0].accepted < 1 ||
          evidence.rows[0].pending > 0
        ) {
          await client.query('ROLLBACK');
          transactionStarted = false;
          return res.status(409).json({
            error: 'At least one evidence record must be accepted and all evidence must be reviewed before verification.'
          });
        }
      }

      await client.query(
        `UPDATE provider_applications
         SET verification_status = $1
         WHERE id = $2`,
        [decision, req.params.id]
      );

      await recordVerificationEvent(
        client,
        req.params.id,
        req.admin.id,
        'status_changed',
        'in_review',
        decision,
        parsed.data.note
      );

      await client.query('COMMIT');
      transactionStarted = false;

      return res.status(200).json({
        message: `Business verification ${decision}.`,
        verificationStatus: decision
      });
    } catch (error) {
      if (client && transactionStarted) {
        try {
          await client.query('ROLLBACK');
        } catch {}
      }
      return next(error);
    } finally {
      if (client) client.release();
    }
  }
);

  const failedWebhookQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(100).optional().default(50)
  }).strict();

  router.get('/payments/webhook-events/failed', requireAdmin, async (req, res, next) => {
    if (req.admin.role !== 'super_admin') {
      return res.status(403).json({ error: 'Super administrator access is required.' });
    }
    const parsed = failedWebhookQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid failed-webhook filters.' });
    try {
      const events = await providerPaymentService.listFailedWebhooks(parsed.data);
      return res.status(200).json({ events });
    } catch (error) { return next(error); }
  });

  const requeueWebhookSchema = z.object({
    reason: z.string().trim().min(10).max(500)
  }).strict();

  router.post('/payments/webhook-events/:id/requeue', requireAdmin, requireValidOrigin, async (req, res, next) => {
    if (req.admin.role !== 'super_admin') {
      return res.status(403).json({ error: 'Super administrator access is required.' });
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.params.id)) {
      return res.status(400).json({ error: 'Invalid webhook event ID.' });
    }
    const parsed = requeueWebhookSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Provide a recovery reason between 10 and 500 characters.' });
    try {
      const result = await providerPaymentService.requeueFailedWebhook({
        eventId: req.params.id,
        adminId: req.admin.id,
        reason: parsed.data.reason
      });
      return res.status(200).json({ message: 'Webhook event requeued.', event: result });
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
      return next(error);
    }
  });

  const serviceRequestQuerySchema = z.object({
    status: z.enum(['pending_review','approved','rejected','closed','cancelled','all']).optional().default('pending_review'),
    search: z.string().trim().max(100).optional().default(''),
    limit: z.coerce.number().int().min(1).max(50).optional().default(25),
    offset: z.coerce.number().int().min(0).max(10000).optional().default(0)
  }).strict();

  router.get('/service-requests', requireAdmin, async (req, res, next) => {
    const parsed = serviceRequestQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid service-request filters.' });
    try {
      const result = await serviceRequestService.listAdminRequests(parsed.data);
      return res.status(200).json({
        requests: result.requests,
        pagination: { limit: parsed.data.limit, offset: parsed.data.offset, total: result.total }
      });
    } catch (error) { return next(error); }
  });

  router.get('/service-requests/:id', requireAdmin, async (req, res, next) => {
    if (!validVerificationId(req.params.id)) return res.status(400).json({ error: 'Invalid service-request ID.' });
    try { const item = await serviceRequestService.getAdminRequest(req.params.id);
      if (!item) return res.status(404).json({ error: 'Service request not found.' });
      return res.status(200).json({ request: item });
    } catch (error) { return next(error); }
  });

  const serviceRequestDecisionSchema = z.object({
    status: z.enum(['approved','rejected']),
    note: z.string().trim().max(1000).optional().default('')
  }).strict();

  router.patch('/service-requests/:id/status', requireAdmin, requireValidOrigin, async (req, res, next) => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.params.id)) {
      return res.status(400).json({ error: 'Invalid service-request ID.' });
    }
    const parsed = serviceRequestDecisionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Provide a valid service-request decision.' });
    if (parsed.data.status === 'rejected' && parsed.data.note.length < 10) {
      return res.status(400).json({ error: 'A rejection reason of at least 10 characters is required.' });
    }
    try {
      const result = await serviceRequestService.reviewRequest({
        requestId: req.params.id, adminId: req.admin.id,
        status: parsed.data.status, note: parsed.data.note
      });
      return res.status(200).json({ message: `Service request ${parsed.data.status}.`, request: result });
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
      return next(error);
    }
  });

  router.get('/notifications', requireAdmin, async (req, res, next) => {
    try { const pool = getPool();
      const [items, count] = await Promise.all([
        pool.query('SELECT id, notification_type, title, message, href, read_at, created_at FROM notifications WHERE recipient_admin_id = $1 ORDER BY created_at DESC, id DESC LIMIT 30', [req.admin.id]),
        pool.query('SELECT COUNT(*)::int AS unread FROM notifications WHERE recipient_admin_id = $1 AND read_at IS NULL', [req.admin.id])
      ]);
      return res.status(200).json({ notifications: items.rows, unreadCount: count.rows[0].unread });
    } catch (error) { return next(error); }
  });
  router.patch('/notifications/read-all', requireAdmin, requireValidOrigin, async (req, res, next) => {
    try { const result = await getPool().query('UPDATE notifications SET read_at = NOW(), read_by_admin_id = $1 WHERE recipient_admin_id = $1 AND read_at IS NULL', [req.admin.id]);
      return res.status(200).json({ updated: result.rowCount });
    } catch (error) { return next(error); }
  });
  router.patch('/notifications/:id/read', requireAdmin, requireValidOrigin, async (req, res, next) => {
    if (!validVerificationId(req.params.id)) return res.status(400).json({ error: 'Invalid notification ID.' });
    try { const result = await getPool().query('UPDATE notifications SET read_at = COALESCE(read_at, NOW()), read_by_admin_id = COALESCE(read_by_admin_id, $1) WHERE id = $2 AND recipient_admin_id = $1 RETURNING id', [req.admin.id, req.params.id]);
      if (!result.rowCount) return res.status(404).json({ error: 'Notification not found.' });
      return res.status(200).json({ success: true });
    } catch (error) { return next(error); }
  });

  return router;
}

const router = createAdminRouter();
router.createAdminRouter = createAdminRouter;

module.exports = router;
