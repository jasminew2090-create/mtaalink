'use strict';

const express = require('express');
const { z } = require('zod');
const defaultAuth = require('../security/marketplace-auth');
const defaultPayments = require('../marketplace/provider-payments');
const defaultLeads = require('../marketplace/service-requests');
const { hasValidOrigin, preventCaching } = require('../security/http');

function readUserToken(req) {
  const name = process.env.NODE_ENV === 'production' ? '__Host-mtaalink_user' : 'mtaalink_user';
  for (const part of (req.headers.cookie || '').split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) {
      const token = part.slice(index + 1).trim();
      return /^[a-f0-9]{64}$/.test(token) ? token : null;
    }
  }
  return null;
}

function createProviderPaymentsRouter({ findSession = defaultAuth.findSession, payments = defaultPayments, leads = defaultLeads } = {}) {
  const router = express.Router();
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

  function requireApprovedProvider(req, res, next) {
    if (req.user.accountType !== 'provider' || req.user.providerStatus !== 'approved') {
      return res.status(403).json({ error: 'An approved provider account is required.' });
    }
    return next();
  }

  function requireOrigin(req, res, next) {
    if (!hasValidOrigin(req)) return res.status(403).json({ error: 'Request origin not allowed.' });
    return next();
  }

  router.get('/provider/wallet', requireUser, requireApprovedProvider, async (req, res, next) => {
    try { return res.status(200).json(await payments.getWallet(req.user.id)); }
    catch (error) { return next(error); }
  });

  router.post('/provider/wallet/checkout', requireUser, requireApprovedProvider, requireOrigin, async (req, res, next) => {
    try { return res.status(201).json(await payments.startCheckout(req.user.id)); }
    catch (error) { return next(error); }
  });

  router.get('/provider/payments/verify', requireUser, requireApprovedProvider, async (req, res, next) => {
    const parsed = z.object({ reference: z.string().min(20).max(100).regex(/^mtaalink-[A-Za-z0-9-]+$/) }).safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'A valid payment reference is required.' });
    try { return res.status(200).json(await payments.verifyPayment(req.user.id, parsed.data.reference)); }
    catch (error) { return next(error); }
  });

  router.post('/provider/leads/:leadId/unlock', requireUser, requireApprovedProvider, requireOrigin, async (req, res, next) => {
    const parsed = z.object({ leadId: z.string().uuid() }).safeParse(req.params);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid service request.' });
    try { return res.status(200).json(await leads.unlockProviderLead(req.user.id, parsed.data.leadId)); }
    catch (error) { return next(error); }
  });

  router.get('/provider/leads/:leadId/contact', requireUser, requireApprovedProvider, async (req, res, next) => {
    const parsed = z.object({ leadId: z.string().uuid() }).safeParse(req.params);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid service request.' });
    try { return res.status(200).json({ contact: await leads.getUnlockedLeadContact(req.user.id, parsed.data.leadId) }); }
    catch (error) { return next(error); }
  });

  router.post('/paystack/webhook', async (req, res) => {
    if (!Buffer.isBuffer(req.body)) return res.status(400).json({ error: 'Raw webhook body is required.' });
    try {
      const enqueue = payments.enqueueWebhook || payments.processWebhook;
      if (typeof enqueue !== 'function') {
        return res.status(503).json({ error: 'Webhook intake is temporarily unavailable.' });
      }
      await enqueue.call(payments, { rawBody: req.body, headers: req.headers });
      return res.status(200).json({ received: true });
    } catch (error) {
      const status = [400, 401].includes(error.statusCode) ? error.statusCode : 500;
      const message = status === 401
        ? 'Invalid webhook signature.'
        : status === 400
          ? 'Invalid webhook payload.'
          : 'Webhook processing failed.';
      return res.status(status).json({ error: message });
    }
  });

  router.use((error, req, res, next) => {
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
    return next(error);
  });
  return router;
}

const router = createProviderPaymentsRouter();
router.createProviderPaymentsRouter = createProviderPaymentsRouter;
module.exports = router;
