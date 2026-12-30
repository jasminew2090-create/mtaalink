'use strict';

const express = require('express');
const { z } = require('zod');
const { rateLimit } = require('express-rate-limit');
const defaultAuthService = require('../security/marketplace-auth');
const { hasValidOrigin, preventCaching } = require('../security/http');

const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const SESSION_COOKIE = IS_PRODUCTION ? '__Host-mtaalink_user' : 'mtaalink_user';
const SESSION_MAX_AGE = 8 * 60 * 60;

const categories = [
  'home-services', 'cleaning', 'professional',
  'beauty-wellness', 'transport', 'local-business'
];

const customerSchema = z.object({
  displayName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254).transform(value => value.toLowerCase()),
  password: z.string().min(12).max(128)
}).strict();

const providerSchema = z.object({
  businessName: z.string().trim().min(2).max(120),
  contactName: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(254).transform(value => value.toLowerCase()),
  phone: z.string().trim().regex(/^\+?[0-9\s().-]{7,25}$/),
  country: z.string().trim().min(2).max(80),
  city: z.string().trim().min(2).max(100),
  serviceName: z.string().trim().min(2).max(120).optional().default(''),
  category: z.string().trim().min(2).max(80),
  description: z.string().trim().min(20).max(1500),
  website: z.union([z.string().trim().url().max(300), z.literal('')]).optional(),
  password: z.string().min(12).max(128)
}).strict();

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128)
}).strict();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many sign-in attempts. Please try again later.' }
});

const registrationLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many registration attempts. Please try again later.' }
});

function getUserToken(req) {
  const cookieHeader = req.headers.cookie || '';
  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (name === SESSION_COOKIE && /^[a-f0-9]{64}$/.test(value)) return value;
  }
  return null;
}

function setUserCookie(res, token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
    throw new Error('Invalid user session token.');
  }
  const attributes = [
    `${SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${SESSION_MAX_AGE}`
  ];
  if (IS_PRODUCTION) attributes.push('Secure');
  res.setHeader('Set-Cookie', attributes.join('; '));
}

function clearUserCookie(res) {
  const attributes = [
    `${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=0'
  ];
  if (IS_PRODUCTION) attributes.push('Secure');
  res.setHeader('Set-Cookie', attributes.join('; '));
}

function createAuthRouter({ authService = defaultAuthService, getPool = () => require('../db/pool') } = {}) {
  const router = express.Router();
  router.use((req, res, next) => {
    preventCaching(res);
    next();
  });

  function requireOrigin(req, res) {
    if (hasValidOrigin(req)) return true;
    res.status(403).json({ error: 'Request origin not allowed.' });
    return false;
  }

  function handleRegistrationError(error, res, next) {
    if (error.code === 'DUPLICATE_ACCOUNT') {
      return res.status(409).json({ error: error.message });
    }
    if (error.code === 'DUPLICATE_APPLICATION') {
      return res.status(409).json({ error: error.message });
    }
    return next(error);
  }

  router.post('/register', registrationLimiter, async (req, res, next) => {
    if (!requireOrigin(req, res)) return;
    const parsed = customerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Please provide a name, valid email and password of at least 12 characters.' });
    }

    try {
      const user = await authService.registerCustomer(parsed.data);
      const login = await authService.authenticate(parsed.data.email, parsed.data.password);
      if (!login) throw new Error('The account was created but automatic sign-in failed. Please sign in.');
      setUserCookie(res, login.session.token);
      return res.status(201).json({ message: 'Your MtaaLink account is ready.', user });
    } catch (error) {
      return handleRegistrationError(error, res, next);
    }
  });

  router.post('/register-provider', registrationLimiter, async (req, res, next) => {
    if (!requireOrigin(req, res)) return;
    const parsed = providerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Please check the business details and use a password of at least 12 characters.' });
    }

    try {
      const result = await authService.registerProvider({
        application: { ...parsed.data, serviceName: parsed.data.serviceName || parsed.data.businessName, website: parsed.data.website || '' },
        password: parsed.data.password
      });
      const login = await authService.authenticate(parsed.data.email, parsed.data.password);
      if (!login) throw new Error('The provider account was created but automatic sign-in failed. Please sign in.');
      setUserCookie(res, login.session.token);
      return res.status(201).json({
        message: 'Your provider account and business application have been created. Your application is pending review.',
        user: result.user,
        application: result.application
      });
    } catch (error) {
      return handleRegistrationError(error, res, next);
    }
  });

  router.post('/login', loginLimiter, async (req, res, next) => {
    if (!requireOrigin(req, res)) return;
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Please enter a valid email and password.' });
    }

    try {
      const result = await authService.authenticate(parsed.data.email, parsed.data.password);
      if (!result) return res.status(401).json({ error: 'Invalid email or password.' });
      setUserCookie(res, result.session.token);
      return res.status(200).json({ message: 'Sign-in successful.', user: result.user });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/me', async (req, res, next) => {
    try {
      const token = getUserToken(req);
      const user = token ? await authService.findSession(token) : null;
      if (!user) return res.status(401).json({ error: 'Authentication required.' });
      return res.status(200).json({ user });
    } catch (error) {
      return next(error);
    }
  });

  const notificationIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  async function requireMarketplaceUser(req, res) {
    const token = getUserToken(req);
    const user = token ? await authService.findSession(token) : null;
    if (!user) { res.status(401).json({ error: 'Authentication required.' }); return null; }
    return user;
  }
  router.get('/notifications', async (req, res, next) => {
    try {
      const user = await requireMarketplaceUser(req, res); if (!user) return;
      const pool = getPool();
      const [items, count] = await Promise.all([
        pool.query('SELECT id, recipient_scope AS scope, notification_type, title, message, href, read_at, created_at FROM notifications WHERE recipient_user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 30', [user.id]),
        pool.query('SELECT COUNT(*)::int AS unread FROM notifications WHERE recipient_user_id = $1 AND read_at IS NULL', [user.id])
      ]);
      return res.status(200).json({ notifications: items.rows, unreadCount: count.rows[0].unread });
    } catch (error) { return next(error); }
  });
  router.patch('/notifications/read-all', async (req, res, next) => {
    if (!requireOrigin(req, res)) return;
    try { const user = await requireMarketplaceUser(req, res); if (!user) return;
      const result = await getPool().query('UPDATE notifications SET read_at = NOW(), read_by_user_id = $1 WHERE recipient_user_id = $1 AND read_at IS NULL', [user.id]);
      return res.status(200).json({ updated: result.rowCount });
    } catch (error) { return next(error); }
  });
  router.patch('/notifications/:id/read', async (req, res, next) => {
    if (!requireOrigin(req, res)) return;
    if (!notificationIdPattern.test(req.params.id)) return res.status(400).json({ error: 'Invalid notification ID.' });
    try { const user = await requireMarketplaceUser(req, res); if (!user) return;
      const result = await getPool().query('UPDATE notifications SET read_at = COALESCE(read_at, NOW()), read_by_user_id = COALESCE(read_by_user_id, $1) WHERE id = $2 AND recipient_user_id = $1 RETURNING id', [user.id, req.params.id]);
      if (!result.rowCount) return res.status(404).json({ error: 'Notification not found.' });
      return res.status(200).json({ success: true });
    } catch (error) { return next(error); }
  });

  router.post('/logout', async (req, res, next) => {
    if (!requireOrigin(req, res)) return;
    try {
      const token = getUserToken(req);
      if (token) await authService.revokeSession(token);
      clearUserCookie(res);
      return res.status(200).json({ message: 'You have signed out.' });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

const router = createAuthRouter();
router.createAuthRouter = createAuthRouter;
router.SESSION_COOKIE = SESSION_COOKIE;
router.getUserToken = getUserToken;
module.exports = router;
