'use strict';

const express = require('express');
const { z } = require('zod');
const { rateLimit } = require('express-rate-limit');
const { submitApplication } = require('../db/store');

const router = express.Router();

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

router.post('/provider-applications', applicationLimiter, async (req, res, next) => {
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

  try {
    const application = {
      ...parsed.data,
      website: parsed.data.website || ''
    };

    const result = await submitApplication(application);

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

module.exports = router;
