'use strict';
require('dotenv').config();
const express=require('express');
const helmet=require('helmet');
const compression=require('compression');
const path=require('path');
const {rateLimit}=require('express-rate-limit');
const app=express();
const PORT=Number(process.env.PORT)||3000;
app.disable('x-powered-by');
if (process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

app.use(helmet());
app.use(compression());
app.use('/api/paystack/webhook', express.raw({ type: 'application/json', limit: '100kb' }));
app.use(express.json({limit:'20kb'}));
app.use(express.urlencoded({extended:false,limit:'20kb'}));
app.use('/api',rateLimit({windowMs:900000,limit:100,standardHeaders:'draft-8',legacyHeaders:false,skip:req=>req.path==='/paystack/webhook'}));
app.get('/api/health', async (req, res) => {
  const usePostgres = Boolean(process.env.DATABASE_URL?.trim()) &&
    process.env.NODE_ENV !== 'test';

  if (!usePostgres) {
    return res.status(200).json({
      status: 'ok',
      application: 'MtaaLink',
      storage: 'json',
      database: 'not_used',
      message: 'Your world. Connected.'
    });
  }

  try {
    const pool = require('./src/db/pool');
    await pool.query('SELECT 1');

    return res.status(200).json({
      status: 'ok',
      application: 'MtaaLink',
      storage: 'postgresql',
      database: 'connected',
      message: 'Your world. Connected.'
    });
  } catch (error) {
    console.error('Health check could not reach PostgreSQL:', error.message);

    return res.status(503).json({
      status: 'error',
      application: 'MtaaLink',
      storage: 'postgresql',
      database: 'unavailable'
    });
  }
});
app.get('/join',(req,res)=>res.sendFile(path.join(__dirname,'public','join.html')));
app.get('/search',(req,res)=>res.sendFile(path.join(__dirname,'public','search.html')));
app.get('/admin',(req,res)=>res.sendFile(path.join(__dirname,'public','admin.html')));
app.get('/login',(req,res)=>res.sendFile(path.join(__dirname,'public','login.html')));
app.get('/register',(req,res)=>res.sendFile(path.join(__dirname,'public','register.html')));
app.get('/account',(req,res)=>res.sendFile(path.join(__dirname,'public','account.html')));
app.get('/request-service',(req,res)=>res.sendFile(path.join(__dirname,'public','request-service.html')));
app.get('/admin/requests',(req,res)=>res.sendFile(path.join(__dirname,'public','admin-requests.html')));
app.get('/provider/leads',(req,res)=>res.sendFile(path.join(__dirname,'public','provider-leads.html')));
app.get('/provider/verification',(req,res)=>res.sendFile(path.join(__dirname,'public','provider-verification.html')));
app.get('/provider/payment/callback',(req,res)=>res.sendFile(path.join(__dirname,'public','provider-leads.html')));
function validateProductionConfig() {
  const email = process.env.ADMIN_EMAIL?.trim();
  const passwordHash = process.env.ADMIN_PASSWORD_HASH?.trim();
  const appOrigin = process.env.APP_ORIGIN;

  if (!email || !passwordHash || !appOrigin) {
    throw new Error(
      'ADMIN_EMAIL, ADMIN_PASSWORD_HASH and APP_ORIGIN are required in production.'
    );
  }

  if (
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    throw new Error('ADMIN_EMAIL is invalid.');
  }

  if (!/^scrypt\$16384\$8\$1\$[a-f0-9]{32}\$[a-f0-9]{128}$/.test(passwordHash)) {
    throw new Error('ADMIN_PASSWORD_HASH has an invalid format.');
  }

  let origin;

  try {
    origin = new URL(appOrigin);
  } catch {
    throw new Error('APP_ORIGIN must be a valid HTTPS origin.');
  }

  if (origin.origin !== appOrigin || origin.protocol !== 'https:') {
    throw new Error('APP_ORIGIN must be a canonical HTTPS origin without a path or trailing slash.');
  }
}

async function start() {
  if (process.env.NODE_ENV === 'production') {
    validateProductionConfig();

    const { migrate } = require('./src/db/migrate');
    await migrate();

    const { bootstrapAdmin } = require('./src/security/admin-accounts');
    const result = await bootstrapAdmin();

    console.log(
      result.created
        ? 'Initial administrator account created.'
        : 'Existing administrator account preserved.'
    );
  }

  const adminRoutes = require('./src/routes/admin');
  app.use('/api/admin', adminRoutes);

  const authRoutes = require('./src/routes/auth');
  app.use('/api/auth', authRoutes);

  const providerRoutes = require('./src/routes/providers');
  app.use('/api', providerRoutes);

  const serviceRequestRoutes = require('./src/routes/service-requests');
  app.use('/api', serviceRequestRoutes);

  const providerPaymentRoutes = require('./src/routes/provider-payments');
  app.use('/api', providerPaymentRoutes);

  // Register fallback middleware only after every application route.
  app.use(express.static(path.join(__dirname, 'public')));
  app.use((req, res) => res.status(404).json({ error: 'Route not found.' }));
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).json({ error: 'An unexpected server error occurred.' });
  });

  const paymentService = require('./src/marketplace/provider-payments');
  if (process.env.NODE_ENV === 'production') {
    paymentService.startWebhookWorker();
  }

  const httpServer = app.listen(PORT, () => {
    console.log('MtaaLink running at http://localhost:' + PORT);
  });

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('MtaaLink shutting down:', signal);
    httpServer.close(async () => {
      try {
        await paymentService.stopWebhookWorker();
        const pool = require('./src/db/pool');
        await pool.end();
      } catch (error) {
        console.error('Shutdown cleanup failed:', error.message);
        process.exitCode = 1;
      }
    });
    setTimeout(() => process.exit(1), 15000).unref();
  }
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

start().catch(error => {
  console.error('MtaaLink startup failed:', error.message);
  process.exit(1);
});
