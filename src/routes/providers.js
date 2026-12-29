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

const applicationSchema = z.object({
  businessName: z.string().trim().min(2).max(120),
  contactName: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().regex(/^\+?[0-9\s().-]{7,25}$/),
  country: z.string().trim().min(2).max(80),
  city: z.string().trim().min(2).max(100),
  category: z.enum(categories),
  description: z.string().trim().min(20).max(1500),
  website: z.union([z.string().trim().url().max(300), z.literal('')]).optional()
}).strict();

function createProviderRouter({
  authService = defaultAuthService,
  saveApplication = defaultSubmitApplication,
  getApprovedProviders = defaultListApprovedProviders
} = {}) {
  const router = express.Router();
  const applicationLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many applications. Please try again later.' }
  });

router.get('/providers/categories', (req, res) => {
  res.json({ categories });
});

router.get('/providers', async (req, res, next) => {
  const schema = z.object({
    q: z.string().trim().max(100).optional().default(''),
    category: z.enum(categories).optional(),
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

  return router;
}

const router = createProviderRouter();
router.createProviderRouter = createProviderRouter;
module.exports = router;
