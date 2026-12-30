'use strict';

const express = require('express');
const { z } = require('zod');
const { rateLimit } = require('express-rate-limit');
const {
  submitApplication: defaultSubmitApplication,
  listApprovedProviders: defaultListApprovedProviders
} = require('../db/store');
const authRoutes = require('./auth');
const defaultAuthService = require('../security/marketplace-auth');
const { hasValidOrigin, preventCaching } = require('../security/http');



const categories = [
  'home-services',
  'cleaning',
  'professional',
  'beauty-wellness',
  'transport',
  'local-business'
];

const providerEvidenceSchema = z.object({
  evidenceType: z.enum([
    'business_registration',
    'operating_address',
    'contact_ownership',
    'professional_license',
    'insurance',
    'website_presence',
    'other'
  ]),
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().min(10).max(1000)
}).strict();

const applicationSchema = z.object({
  businessName: z.string().trim().min(2).max(120),
  contactName: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().regex(/^\+?[0-9\s().-]{7,25}$/),
  country: z.string().trim().min(2).max(80),
  city: z.string().trim().min(2).max(100),
  serviceName: z.string().trim().min(2).max(120).optional().default(''),
  category: z.string().trim().min(2).max(80),
  description: z.string().trim().min(20).max(1500),
  website: z.union([z.string().trim().url().max(300), z.literal('')]).optional()
}).strict();

function createProviderRouter({
  authService = defaultAuthService,
  saveApplication = defaultSubmitApplication,
  getApprovedProviders = defaultListApprovedProviders,
  getPool = () => require('../db/pool')
} = {}) {
  const router = express.Router();
  const applicationLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many applications. Please try again later.' }
  });
  const verificationLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 8,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many evidence submissions. Please try again later.' }
  });

router.get('/providers/categories', (req, res) => {
  res.json({ categories, suggestionsOnly: true });
});

router.get('/providers', async (req, res, next) => {
  const schema = z.object({
    q: z.string().trim().max(100).optional().default(''),
    category: z.string().trim().min(2).max(80).optional(),
    location: z.string().trim().max(100).optional().default(''),
    page: z.coerce.number().int().min(1).max(1000).optional().default(1)
  }).strict();

  const parsed = schema.safeParse(req.query);

  if (!parsed.success) {
    return res.status(400).json({
      error: 'Invalid provider search filters.'
    });
  }

  try {
    const { q, category = '', location, page } = parsed.data;
    const limit = 12;

    const result = await getApprovedProviders({
      query: q,
      category,
      location,
      limit,
      offset: (page - 1) * limit
    });

    res.set('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');

    return res.json({
      providers: result.providers,
      pagination: {
        page,
        limit,
        total: result.total,
        pages: Math.ceil(result.total / limit)
      }
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/provider-applications', applicationLimiter, async (req, res, next) => {
  try {
    const token = authRoutes.getUserToken(req);
    let user = null;

    if (token) {
      if (!hasValidOrigin(req)) {
        return res.status(403).json({
          error: 'Invalid request origin.'
        });
      }

      preventCaching(res);
      user = await authService.findSession(token);

      if (!user) {
        return res.status(401).json({
          error: 'Your session has expired. Please sign in again.'
        });
      }
    }

    const parsed = applicationSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: 'Please check the application details.',
        fields: parsed.error.issues.map(issue => ({
          field: issue.path.join('.'),
          message: issue.message
        }))
      });
    }

    const application = {
      ...parsed.data,
      serviceName: parsed.data.serviceName || parsed.data.businessName,
      website: parsed.data.website || ''
    };

    const result = user
      ? await authService.applyProviderApplication({ user, application })
      : await saveApplication(application);

    return res.status(201).json({
      message: 'Your application has been received and is awaiting review.',
      application: result
    });
  } catch (error) {
    if (error.code === 'DUPLICATE_APPLICATION') {
      return res.status(409).json({ error: error.message });
    }
    return next(error);
  }
});



/* Provider-owned business verification evidence submission.
 * This endpoint accepts metadata only; private documents are not uploaded here.
 */
router.get('/provider/verification', async (req, res, next) => {
  preventCaching(res);
  try {
    const token = authRoutes.getUserToken(req);
    const user = token ? await authService.findSession(token) : null;
    if (!user) return res.status(401).json({ error: 'Authentication required.' });

    const pool = getPool();
    const applicationResult = await pool.query(
      `SELECT id, business_name, status, verification_status
       FROM provider_applications
       WHERE account_user_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT 1`,
      [user.id]
    );

    if (!applicationResult.rowCount) {
      return res.status(404).json({ error: 'No business application is linked to this account.' });
    }

    const application = applicationResult.rows[0];
    const evidenceResult = await pool.query(
      `SELECT id, evidence_type, title, description, source, status,
              review_note, created_at, reviewed_at
       FROM provider_verification_evidence
       WHERE application_id = $1
       AND submitted_by_user_id = $2
       ORDER BY created_at DESC, id DESC`,
      [application.id, user.id]
    );

    return res.status(200).json({
      application: {
        businessName: application.business_name,
        status: application.status,
        verificationStatus: application.verification_status
      },
      evidence: evidenceResult.rows
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/provider/verification/evidence', verificationLimiter, async (req, res, next) => {
  preventCaching(res);
  if (!hasValidOrigin(req)) {
    return res.status(403).json({ error: 'Request origin not allowed.' });
  }

  const token = authRoutes.getUserToken(req);
  let user;
  try {
    user = token ? await authService.findSession(token) : null;
  } catch (error) {
    return next(error);
  }
  if (!user) return res.status(401).json({ error: 'Authentication required.' });

  const parsed = providerEvidenceSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Provide a valid evidence type, title and description. Do not include file uploads or document URLs.' });
  }

  let client;
  let transactionStarted = false;
  try {
    client = await getPool().connect();
    await client.query('BEGIN');
    transactionStarted = true;

    const current = await client.query(
      `SELECT id, status, verification_status
       FROM provider_applications
       WHERE account_user_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT 1
       FOR UPDATE`,
      [user.id]
    );

    if (!current.rowCount) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return res.status(404).json({ error: 'No business application is linked to this account.' });
    }

    const application = current.rows[0];
    if (application.status !== 'approved') {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return res.status(409).json({ error: 'Your business application must be approved before verification evidence can be submitted.' });
    }
    if (application.verification_status !== 'in_review') {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return res.status(409).json({ error: 'An administrator must start business verification review before you can submit evidence.' });
    }

    const evidenceId = require('node:crypto').randomUUID();
    const item = parsed.data;
    await client.query(
      `INSERT INTO provider_verification_evidence
         (id, application_id, evidence_type, title, description,
          source, status, recorded_by, submitted_by_user_id)
       VALUES ($1, $2, $3, $4, $5, 'provider_submitted', 'pending', NULL, $6)`,
      [evidenceId, application.id, item.evidenceType, item.title, item.description, user.id]
    );

    await client.query(
      `INSERT INTO provider_verification_history
         (id, application_id, evidence_id, admin_user_id, marketplace_user_id,
          event_type, from_status, to_status, note)
       VALUES ($1, $2, $3, NULL, $4, 'evidence_submitted', NULL, 'pending', $5)`,
      [require('node:crypto').randomUUID(), application.id, evidenceId, user.id, `Provider submitted evidence: ${item.title}`]
    );

    await client.query('COMMIT');
    transactionStarted = false;
    return res.status(201).json({
      message: 'Your evidence details have been submitted for administrator review.',
      evidence: {
        id: evidenceId,
        evidence_type: item.evidenceType,
        title: item.title,
        description: item.description,
        source: 'provider_submitted',
        status: 'pending'
      }
    });
  } catch (error) {
    if (client && transactionStarted) {
      try { await client.query('ROLLBACK'); } catch {}
    }
    return next(error);
  } finally {
    if (client) client.release();
  }
});

  return router;
}

const router = createProviderRouter();
router.createProviderRouter = createProviderRouter;
module.exports = router;
