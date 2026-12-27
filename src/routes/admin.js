'use strict';

const express = require('express');
const { z } = require('zod');
const { rateLimit } = require('express-rate-limit');
const { authenticateAdmin } = require('../security/auth-service');
const {
  findSession,
  revokeSession
} = require('../security/sessions');

const {
  setSessionCookie,
  clearSessionCookie,
  getSessionToken,
  preventCaching,
  hasValidOrigin
} = require('../security/http');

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
        OR email ILIKE $${index}
        OR city ILIKE $${index}
        OR country ILIKE $${index})`
    );
  }

  const whereClause = conditions.length
    ? `WHERE ${conditions.join(' AND ')}`
    : '';

  try {
    const pool = require('../db/pool');

    const countResult = await pool.query(
      `SELECT COUNT(*)::int AS total
       FROM provider_applications
       ${whereClause}`,
      values
    );

    const result = await pool.query(
      `SELECT id, business_name, contact_name, email, phone,
              country, city, category, description, website,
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
      const pool = require('../db/pool');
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
    const pool = require('../db/pool');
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

module.exports = router;
