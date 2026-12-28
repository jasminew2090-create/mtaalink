'use strict';
const express = require('express');
const { z } = require('zod');
const { rateLimit } = require('express-rate-limit');
const defaultAuth = require('../security/marketplace-auth');
const defaultService = require('../marketplace/service-requests');
const { hasValidOrigin, preventCaching } = require('../security/http');

const categories = ['home-services','cleaning','professional','beauty-wellness','transport','local-business'];
const CONTACT_SHARING_CONSENT_VERSION = 'contact-sharing-v2';
const CONTACT_SHARING_CONSENT_TEXT = 'I agree that, after MtaaLink reviews my request, my name, phone number and email address may be shared with an approved provider who spends a lead credit to unlock my request, so they can contact me about the job.';
const requestSchema = z.object({
  phone: z.string().trim().regex(/^\+?[0-9\s().-]{7,25}$/),
  serviceTitle: z.string().trim().min(5).max(120),
  category: z.enum(categories),
  description: z.string().trim().min(30).max(1500),
  city: z.string().trim().min(2).max(100),
  country: z.string().trim().min(2).max(80),
  contactSharingConsent: z.literal(true)
}).strict();

function readUserToken(req) {
  const name = process.env.NODE_ENV === 'production' ? '__Host-mtaalink_user' : 'mtaalink_user';
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) {
      const token = part.slice(i + 1).trim();
      return /^[a-f0-9]{64}$/.test(token) ? token : null;
    }
  }
  return null;
}

function createServiceRequestRouter({ findSession = defaultAuth.findSession, service = defaultService } = {}) {
  const router = express.Router();
  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: 'Too many service requests. Please try again later.' } });
  router.use((req, res, next) => { preventCaching(res); next(); });

  async function requireUser(req, res, next) {
    try {
      const token = readUserToken(req);
      const user = token ? await findSession(token) : null;
      if (!user) return res.status(401).json({ error: 'Please sign in to continue.' });
      req.user = user;
      return next();
    } catch (error) { return next(error); }
  }
  function requireCustomer(req, res, next) {
    if (req.user.accountType !== 'customer') return res.status(403).json({ error: 'Only customer accounts can submit service requests.' });
    return next();
  }
  function requireOrigin(req, res, next) {
    if (!hasValidOrigin(req)) return res.status(403).json({ error: 'Request origin not allowed.' });
    return next();
  }

  router.get('/service-requests', requireUser, requireCustomer, async (req, res, next) => {
    try { return res.status(200).json({ requests: await service.listCustomerRequests(req.user.id) }); }
    catch (error) { return next(error); }
  });

  function requireApprovedProvider(req, res, next) {
    if (req.user.accountType !== 'provider') {
      return res.status(403).json({ error: 'Only provider accounts can access the lead inbox.' });
    }
    if (req.user.providerStatus !== 'approved') {
      return res.status(403).json({ error: 'An approved business application is required to access matching leads.' });
    }
    return next();
  }

  router.get('/provider/leads', requireUser, requireApprovedProvider, async (req, res, next) => {
    try {
      const result = await service.listProviderLeads(req.user.id);
      if (!result.provider) {
        return res.status(403).json({ error: 'An approved business application is required to access matching leads.' });
      }
      return res.status(200).json(result);
    } catch (error) {
      return next(error);
    }
  });

  router.post('/service-requests', limiter, requireUser, requireCustomer, requireOrigin, async (req, res, next) => {
    const parsed = requestSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Check the service details, contact number and location.' });
    try {
      const request = await service.createRequest({
        user: req.user,
        ...parsed.data,
        contactSharingConsentVersion: CONTACT_SHARING_CONSENT_VERSION,
        contactSharingConsentText: CONTACT_SHARING_CONSENT_TEXT
      });
      return res.status(201).json({ message: 'Your request has been submitted for MtaaLink review.', request });
    } catch (error) { return next(error); }
  });

  router.use((error, req, res, next) => {
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
    return next(error);
  });
  return router;
}
const router = createServiceRequestRouter();
router.createServiceRequestRouter = createServiceRequestRouter;
module.exports = router;
