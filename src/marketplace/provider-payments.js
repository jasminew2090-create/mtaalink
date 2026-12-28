'use strict';

const crypto = require('node:crypto');

const DEFAULT_CREDIT_PRICE_KES = 100;
const PAYSTACK_API = 'https://api.paystack.co';
const REFERENCE_REQUIRED_WEBHOOK_EVENTS = new Set([
  'charge.success', 'charge.failed',
  'refund.pending', 'refund.processing', 'refund.needs-attention',
  'refund.processed', 'refund.failed',
  'charge.dispute.create', 'charge.dispute.remind', 'charge.dispute.resolve'
]);

function getCreditPricing() {
  const raw = process.env.PAYSTACK_LEAD_CREDIT_PRICE_KES || String(DEFAULT_CREDIT_PRICE_KES);
  if (!/^\d+$/.test(raw)) throw new Error('PAYSTACK_LEAD_CREDIT_PRICE_KES must be a whole number.');
  const amountKes = Number(raw);
  if (!Number.isSafeInteger(amountKes) || amountKes < 3 || amountKes > 100000) {
    throw new Error('Lead credit price must be between KES 3 and KES 100,000.');
  }
  return { currency: 'KES', amountKes, amountSubunits: amountKes * 100, credits: 1 };
}

function safeHexEqual(expectedHex, receivedHex) {
  if (typeof receivedHex !== 'string' || !/^[a-f0-9]{128}$/i.test(receivedHex)) return false;
  const expected = Buffer.from(expectedHex, 'hex');
  const received = Buffer.from(receivedHex, 'hex');
  return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}

function verifyPaystackSignature(rawBody, headers, options = {}) {
  if (!Buffer.isBuffer(rawBody)) return false;
  const webhookSecret = options.webhookSecret ?? process.env.PAYSTACK_WEBHOOK_SECRET;
  const secretKey = options.secretKey ?? process.env.PAYSTACK_SECRET_KEY;
  const currentTimeSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const modernHeader = headers['paystack-signature'];

  if (typeof modernHeader === 'string') {
    if (typeof webhookSecret !== 'string' || !webhookSecret.startsWith('whsec_')) return false;
    const parts = modernHeader.split(',').map(value => value.trim());
    const timePart = parts.find(value => value.startsWith('t='));
    const timestamp = timePart ? Number(timePart.slice(2)) : NaN;
    if (!Number.isSafeInteger(timestamp) || Math.abs(currentTimeSeconds - timestamp) > 300) return false;
    const expected = crypto.createHmac('sha512', webhookSecret)
      .update(String(timestamp)).update('.').update(rawBody).digest('hex');
    const signatures = parts.filter(value => value.startsWith('v1='));
    for (const item of signatures) {
      const signatureValue = item.slice(3);
      const colon = signatureValue.indexOf(':');
      if (colon < 1) continue;
      const keyId = signatureValue.slice(0, colon);
      if (!/^whk_[A-Za-z0-9_-]+$/.test(keyId)) continue;
      if (safeHexEqual(expected, signatureValue.slice(colon + 1))) return true;
    }
    return false;
  }

  const legacyHeader = headers['x-paystack-signature'];
  if (typeof legacyHeader === 'string' && typeof secretKey === 'string' && secretKey.length > 0) {
    const expected = crypto.createHmac('sha512', secretKey).update(rawBody).digest('hex');
    if (safeHexEqual(expected, legacyHeader)) return true;
  }
  return false;
}

function livePaymentsEnabled() {
  if (process.env.NODE_ENV !== 'production' || process.env.PAYSTACK_LIVE_ENABLED !== 'true') return false;
  if (!/^sk_live_[A-Za-z0-9]+$/.test(process.env.PAYSTACK_SECRET_KEY || '')) return false;
  if (!(process.env.PAYSTACK_WEBHOOK_SECRET || '').startsWith('whsec_')) return false;
  try {
    const origin = new URL(process.env.APP_ORIGIN || '');
    return origin.protocol === 'https:' && origin.origin === process.env.APP_ORIGIN;
  } catch {
    return false;
  }
}

function createProviderPaymentsService({ getPool = () => require('../db/pool'), fetchImpl = (...args) => fetch(...args) } = {}) {
  function requireLivePayments() {
    if (!livePaymentsEnabled()) {
      const error = new Error('Live payments are not enabled on this MtaaLink environment.');
      error.statusCode = 503;
      throw error;
    }
  }

  async function getApprovedProvider(providerUserId) {
    const result = await getPool().query(
      `SELECT u.id, u.email
       FROM marketplace_users u
       INNER JOIN provider_applications pa ON pa.account_user_id = u.id AND pa.status = 'approved'
       WHERE u.id = $1 AND u.account_type = 'provider' AND u.is_active = TRUE
       ORDER BY pa.created_at DESC LIMIT 1`,
      [providerUserId]
    );
    if (!result.rowCount) {
      const error = new Error('An approved provider account is required.');
      error.statusCode = 403;
      throw error;
    }
    return result.rows[0];
  }

  async function paystackRequest(path, options = {}) {
    const response = await fetchImpl(`${PAYSTACK_API}${path}`, {
      ...options,
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
        Accept: 'application/json',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {})
      }
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.status !== true) {
      const error = new Error('Paystack could not complete the payment request.');
      error.statusCode = 502;
      throw error;
    }
    return body.data;
  }

  async function getWallet(providerUserId) {
    const provider = await getApprovedProvider(providerUserId);
    const pool = getPool();
    await pool.query(
      'INSERT INTO provider_wallets (provider_user_id) VALUES ($1) ON CONFLICT (provider_user_id) DO NOTHING',
      [providerUserId]
    );
    const walletResult = await pool.query(
      `SELECT credits, status, hold_reason AS "holdReason", updated_at AS "updatedAt"
       FROM provider_wallets WHERE provider_user_id = $1`,
      [providerUserId]
    );
    const history = await pool.query(
      `SELECT reference, amount_subunits AS "amountSubunits", currency, credits,
              status, created_at AS "createdAt", paid_at AS "paidAt"
       FROM provider_payments WHERE provider_user_id = $1
       ORDER BY created_at DESC LIMIT 10`,
      [providerUserId]
    );
    const ledger = await pool.query(
      `SELECT entry_type AS "entryType", credits_delta AS "creditsDelta",
              description, created_at AS "createdAt"
       FROM provider_wallet_ledger WHERE provider_user_id = $1
       ORDER BY created_at DESC LIMIT 20`,
      [providerUserId]
    );
    return {
      provider: { email: provider.email },
      wallet: walletResult.rows[0],
      pricing: getCreditPricing(),
      paymentsEnabled: livePaymentsEnabled(),
      payments: history.rows,
      activity: ledger.rows
    };
  }

  async function startCheckout(providerUserId) {
    requireLivePayments();
    const provider = await getApprovedProvider(providerUserId);
    const pool = getPool();
    await pool.query(
      'INSERT INTO provider_wallets (provider_user_id) VALUES ($1) ON CONFLICT (provider_user_id) DO NOTHING',
      [providerUserId]
    );
    const wallet = await pool.query(
      'SELECT status FROM provider_wallets WHERE provider_user_id = $1', [providerUserId]
    );
    if (wallet.rows[0]?.status !== 'active') {
      const error = new Error('Your wallet is on hold and cannot purchase or unlock credits. Contact MtaaLink support.');
      error.statusCode = 423;
      throw error;
    }
    const pricing = getCreditPricing();
    const reference = `mtaalink-${crypto.randomUUID()}`;
    const paymentId = crypto.randomUUID();

    await pool.query(
      `INSERT INTO provider_payments
       (id, provider_user_id, reference, amount_subunits, currency, credits, status)
       VALUES ($1,$2,$3,$4,'KES',1,'initializing')`,
      [paymentId, providerUserId, reference, pricing.amountSubunits]
    );

    try {
      const data = await paystackRequest('/transaction/initialize', {
        method: 'POST',
        body: JSON.stringify({
          email: provider.email,
          amount: String(pricing.amountSubunits),
          currency: 'KES',
          reference,
          callback_url: `${process.env.APP_ORIGIN}/provider/payment/callback`
        })
      });
      if (!data.authorization_url || data.reference !== reference) {
        throw new Error('Paystack returned an invalid checkout response.');
      }
      await pool.query(
        `UPDATE provider_payments SET status = 'pending', checkout_url = $1, updated_at = NOW()
         WHERE reference = $2 AND status = 'initializing'`,
        [data.authorization_url, reference]
      );
      return { authorizationUrl: data.authorization_url, reference };
    } catch (error) {
      await pool.query(
        `UPDATE provider_payments SET status = 'failed', failure_reason = $1, updated_at = NOW()
         WHERE reference = $2 AND status = 'initializing'`,
        ['Checkout initialization failed.', reference]
      ).catch(() => {});
      throw error.statusCode ? error : Object.assign(new Error('Unable to initialize Paystack checkout.'), { statusCode: 502 });
    }
  }

  async function fulfillSuccessfulPayment(reference, transaction) {
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `SELECT p.*, u.email AS provider_email
         FROM provider_payments p
         INNER JOIN marketplace_users u ON u.id = p.provider_user_id
         WHERE p.reference = $1 FOR UPDATE OF p`,
        [reference]
      );
      if (!result.rowCount) {
        const error = new Error('Payment reference was not created by MtaaLink.'); error.statusCode = 404; throw error;
      }
      const payment = result.rows[0];
      const customerEmail = transaction.customer && transaction.customer.email;
      if (
        transaction.status !== 'success' ||
        transaction.domain !== 'live' ||
        transaction.reference !== payment.reference ||
        Number(transaction.amount) !== Number(payment.amount_subunits) ||
        transaction.currency !== payment.currency ||
        typeof customerEmail !== 'string' || customerEmail.trim().toLowerCase() !== payment.provider_email.toLowerCase()
      ) {
        const error = new Error('Paystack transaction details do not match the MtaaLink payment.');
        error.statusCode = 409;
        throw error;
      }
      if (payment.status === 'success') {
        await client.query('COMMIT');
        const wallet = await getPool().query('SELECT credits FROM provider_wallets WHERE provider_user_id = $1', [payment.provider_user_id]);
        return { credited: false, alreadyProcessed: true, credits: wallet.rows[0]?.credits ?? 0 };
      }
      if (!['initializing', 'pending'].includes(payment.status)) {
        const error = new Error('This payment is not eligible for credit fulfillment.'); error.statusCode = 409; throw error;
      }
      await client.query(
        `INSERT INTO provider_wallets (provider_user_id) VALUES ($1) ON CONFLICT (provider_user_id) DO NOTHING`,
        [payment.provider_user_id]
      );
      await client.query(
        `UPDATE provider_wallets SET credits = credits + $1, updated_at = NOW()
         WHERE provider_user_id = $2`,
        [payment.credits, payment.provider_user_id]
      );
      await client.query(
        `INSERT INTO provider_wallet_ledger
         (id, provider_user_id, entry_type, credits_delta, payment_reference, description)
         VALUES ($1,$2,'purchase',$3,$4,$5)`,
        [crypto.randomUUID(), payment.provider_user_id, payment.credits, payment.reference, 'Paystack lead credit purchase']
      );
      await client.query(
        `UPDATE provider_payments SET status = 'success', paystack_transaction_id = $1,
         paid_at = NOW(), updated_at = NOW(), failure_reason = NULL WHERE reference = $2`,
        [String(transaction.id), payment.reference]
      );
      const wallet = await client.query('SELECT credits FROM provider_wallets WHERE provider_user_id = $1', [payment.provider_user_id]);
      await client.query('COMMIT');
      return { credited: true, alreadyProcessed: false, credits: wallet.rows[0].credits };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async function verifyPayment(providerUserId, reference) {
    requireLivePayments();
    if (typeof reference !== 'string' || !/^mtaalink-[A-Za-z0-9-]{20,80}$/.test(reference)) {
      const error = new Error('Invalid payment reference.'); error.statusCode = 400; throw error;
    }
    const existing = await getPool().query(
      'SELECT status FROM provider_payments WHERE reference = $1 AND provider_user_id = $2',
      [reference, providerUserId]
    );
    if (!existing.rowCount) {
      const error = new Error('Payment reference not found.'); error.statusCode = 404; throw error;
    }
    if (existing.rows[0].status === 'success') {
      const wallet = await getPool().query('SELECT credits FROM provider_wallets WHERE provider_user_id = $1', [providerUserId]);
      return { status: 'success', credited: false, alreadyProcessed: true, credits: wallet.rows[0]?.credits ?? 0 };
    }
    const data = await paystackRequest(`/transaction/verify/${encodeURIComponent(reference)}`);
    if (data.status !== 'success') return { status: data.status || 'pending', credited: false };
    return { status: 'success', ...(await fulfillSuccessfulPayment(reference, data)) };
  }

  async function recordRiskEvent(reference, eventType) {
    if (typeof reference !== 'string' || !reference) return { ignored: true };
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const paymentResult = await client.query(
        'SELECT provider_user_id, status FROM provider_payments WHERE reference = $1 FOR UPDATE',
        [reference]
      );
      if (!paymentResult.rowCount) {
        await client.query('COMMIT');
        return { ignored: true };
      }
      const providerUserId = paymentResult.rows[0].provider_user_id;
      const holdReason = eventType.startsWith('refund.')
        ? 'A Paystack refund event was received. Wallet access is paused for reconciliation.'
        : 'A Paystack payment dispute event was received. Wallet access is paused for reconciliation.';
      await client.query(
        `UPDATE provider_wallets SET status = 'held', hold_reason = $1, updated_at = NOW()
         WHERE provider_user_id = $2`,
        [holdReason, providerUserId]
      );
      await client.query(
        `UPDATE provider_payments SET status = $1, updated_at = NOW()
         WHERE reference = $2 AND status IN ('success','refund_pending','refund_failed','disputed')`,
        [eventType === 'refund.processed' ? 'refunded' : eventType === 'refund.failed' ? 'refund_failed' : eventType.startsWith('refund.') ? 'refund_pending' : 'disputed', reference]
      );
      await client.query('COMMIT');
      return { held: true };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async function enqueueWebhook({ rawBody, headers }) {
    if (!verifyPaystackSignature(rawBody, headers)) {
      const error = new Error('Invalid Paystack webhook signature.'); error.statusCode = 401; throw error;
    }
    let event;
    try { event = JSON.parse(rawBody.toString('utf8')); }
    catch { const error = new Error('Invalid webhook payload.'); error.statusCode = 400; throw error; }
    if (!event || typeof event.event !== 'string' || !event.data || typeof event.data !== 'object') {
      const error = new Error('Invalid webhook event.'); error.statusCode = 400; throw error;
    }
    const data = event.data;
    const rawReference = data.reference ?? data.transaction_reference;
    const reference = (typeof rawReference === 'string' || typeof rawReference === 'number')
      ? String(rawReference).trim()
      : '';
    if (REFERENCE_REQUIRED_WEBHOOK_EVENTS.has(event.event) && (!reference || reference.length > 100)) {
      const error = new Error('A valid payment reference is required for this webhook event.');
      error.statusCode = 400;
      throw error;
    }
    const payloadHash = crypto.createHash('sha256').update(rawBody).digest('hex');
    const inserted = await getPool().query(
      `INSERT INTO provider_payment_webhook_events
         (id, event_type, reference, payload_sha256, raw_body, processing_status)
       VALUES ($1,$2,$3,$4,$5,'queued')
       ON CONFLICT (event_type, reference, payload_sha256) DO NOTHING
       RETURNING id`,
      [crypto.randomUUID(), event.event, String(reference), payloadHash, rawBody]
    );
    return { queued: true, duplicate: inserted.rowCount === 0 };
  }

  async function listFailedWebhooks({ limit = 50 } = {}) {
    const boundedLimit = Math.max(1, Math.min(100, Number(limit) || 50));
    const result = await getPool().query(
      `SELECT id, event_type, reference, processing_attempts, last_error, received_at
       FROM provider_payment_webhook_events
       WHERE processing_status = 'failed'
       ORDER BY received_at DESC
       LIMIT $1`,
      [boundedLimit]
    );
    return result.rows;
  }

  async function requeueFailedWebhook({ eventId, adminId, reason }) {
    if (typeof eventId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(eventId)) {
      const error = new Error('Invalid webhook event ID.'); error.statusCode = 400; throw error;
    }
    if (typeof reason !== 'string' || reason.trim().length < 10 || reason.trim().length > 500) {
      const error = new Error('A recovery reason between 10 and 500 characters is required.');
      error.statusCode = 400;
      throw error;
    }
    if (typeof adminId !== 'string' || !adminId) {
      const error = new Error('An authenticated admin is required.'); error.statusCode = 401; throw error;
    }

    const client = await getPool().connect();
    let transactionStarted = false;
    try {
      await client.query('BEGIN');
      transactionStarted = true;
      const current = await client.query(
        `SELECT id, event_type, reference, processing_status,
                processing_attempts, last_error
         FROM provider_payment_webhook_events
         WHERE id = $1
         FOR UPDATE`,
        [eventId]
      );
      if (!current.rowCount) {
        const error = new Error('Webhook event was not found.'); error.statusCode = 404; throw error;
      }
      const event = current.rows[0];
      if (event.processing_status !== 'failed') {
        const error = new Error('Only failed webhook events can be requeued.'); error.statusCode = 409; throw error;
      }

      await client.query(
        `UPDATE provider_payment_webhook_events
         SET processing_status = 'queued',
             processing_attempts = 0,
             next_attempt_at = NOW(),
             processing_started_at = NULL,
             lease_expires_at = NULL,
             processing_token = NULL,
             processed_at = NULL
         WHERE id = $1 AND processing_status = 'failed'`,
        [eventId]
      );
      await client.query(
        `INSERT INTO admin_audit_log
           (id, admin_user_id, action, application_id, metadata)
         VALUES ($1, $2, 'paystack_webhook_requeued', NULL, $3::jsonb)`,
        [
          crypto.randomUUID(), adminId,
          JSON.stringify({
            eventId: event.id,
            eventType: event.event_type,
            reference: event.reference,
            previousAttempts: Number(event.processing_attempts),
            previousError: event.last_error || null,
            reason: reason.trim()
          })
        ]
      );
      await client.query('COMMIT');
      transactionStarted = false;
      return { id: eventId, eventType: event.event_type, status: 'queued' };
    } catch (error) {
      if (transactionStarted) await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async function processWebhookEvent(rawBody) {
    let event;
    try { event = JSON.parse(rawBody.toString('utf8')); }
    catch { throw new Error('Stored webhook payload is invalid.'); }
    if (!event || typeof event.event !== 'string' || !event.data || typeof event.data !== 'object') {
      throw new Error('Stored webhook event is invalid.');
    }
    const data = event.data;
    const rawReference = data.reference ?? data.transaction_reference;
    const reference = (typeof rawReference === 'string' || typeof rawReference === 'number')
      ? String(rawReference).trim()
      : '';
    if (REFERENCE_REQUIRED_WEBHOOK_EVENTS.has(event.event) && (!reference || reference.length > 100)) {
      throw new Error('Stored payment webhook has no valid reference.');
    }
    if (event.event === 'charge.success') {
      requireLivePayments();
      const verified = await paystackRequest(`/transaction/verify/${encodeURIComponent(String(reference))}`);
      if (verified.status !== 'success') throw new Error('Paystack charge is not verified as successful.');
      return fulfillSuccessfulPayment(String(reference), verified);
    }
    if (event.event === 'charge.failed') {
      await getPool().query(
        `UPDATE provider_payments SET status = 'failed', updated_at = NOW()
         WHERE reference = $1 AND status IN ('initializing','pending')`, [String(reference)]
      );
      return { failed: true };
    }
    if (['refund.pending', 'refund.processing', 'refund.needs-attention',
         'refund.processed', 'refund.failed',
         'charge.dispute.create', 'charge.dispute.remind', 'charge.dispute.resolve'].includes(event.event)) {
      return recordRiskEvent(String(reference), event.event);
    }
    return { ignored: true };
  }

  const MAX_WEBHOOK_ATTEMPTS = 8;
  let webhookTimer = null;
  let webhookRun = null;

  async function processWebhookQueue({ batchSize = 5 } = {}) {
    if (webhookRun) return webhookRun;
    webhookRun = (async () => {
      const pool = getPool();
      const claimed = await pool.query(
        `WITH candidates AS (
           SELECT id
           FROM provider_payment_webhook_events
           WHERE processing_attempts < $2
             AND (
               (processing_status = 'queued' AND next_attempt_at <= NOW())
               OR (processing_status = 'processing' AND lease_expires_at < NOW())
             )
           ORDER BY received_at ASC
           LIMIT $1
           FOR UPDATE SKIP LOCKED
         )
         UPDATE provider_payment_webhook_events e
         SET processing_status = 'processing',
             processing_attempts = e.processing_attempts + 1,
             processing_started_at = NOW(),
             lease_expires_at = NOW() + INTERVAL '2 minutes',
             processing_token = gen_random_uuid(),
             last_error = NULL
         FROM candidates
         WHERE e.id = candidates.id
         RETURNING e.id, e.raw_body, e.processing_attempts, e.processing_token`,
        [Math.max(1, Math.min(20, Number(batchSize) || 5)), MAX_WEBHOOK_ATTEMPTS]
      );

      let processed = 0;
      for (const item of claimed.rows) {
        try {
          await processWebhookEvent(item.raw_body);
          const completed = await pool.query(
            `UPDATE provider_payment_webhook_events
             SET processing_status = 'processed', processed_at = NOW(),
                 lease_expires_at = NULL, processing_token = NULL, last_error = NULL
             WHERE id = $1 AND processing_status = 'processing'
               AND processing_token = $2`,
            [item.id, item.processing_token]
          );
          if (completed.rowCount === 1) processed += 1;
        } catch (error) {
          const attempts = Number(item.processing_attempts);
          const terminal = attempts >= MAX_WEBHOOK_ATTEMPTS;
          const delaySeconds = Math.min(3600, 5 * (2 ** Math.min(attempts, 9)));
          const safeError = String(error && error.message || 'Webhook processing failed.')
            .replace(/[\r\n\t]+/g, ' ').slice(0, 240);
          await pool.query(
            `UPDATE provider_payment_webhook_events
             SET processing_status = $2,
                 next_attempt_at = NOW() + ($3 * INTERVAL '1 second'),
                 lease_expires_at = NULL,
                 processing_token = NULL,
                 last_error = $4
             WHERE id = $1 AND processing_status = 'processing'
               AND processing_token = $5`,
            [item.id, terminal ? 'failed' : 'queued', delaySeconds, safeError, item.processing_token]
          );
          console.error('Paystack webhook job failed:', {
            eventId: item.id, attempt: attempts, terminal, error: safeError
          });
        }
      }
      return { claimed: claimed.rowCount, processed };
    })();
    try {
      return await webhookRun;
    } finally {
      webhookRun = null;
    }
  }

  function startWebhookWorker({ intervalMs = 3000 } = {}) {
    if (webhookTimer) return;
    const run = () => {
      processWebhookQueue().catch(error => {
        console.error('Paystack webhook queue poll failed:', error.message);
      });
    };
    run();
    webhookTimer = setInterval(run, Math.max(1000, intervalMs));
    if (typeof webhookTimer.unref === 'function') webhookTimer.unref();
  }

  async function stopWebhookWorker() {
    if (webhookTimer) {
      clearInterval(webhookTimer);
      webhookTimer = null;
    }
    if (webhookRun) await webhookRun.catch(() => {});
  }

  // Compatibility alias for existing integrations/tests; this now only durably enqueues.
  const processWebhook = enqueueWebhook;

  return {
    getWallet, startCheckout, verifyPayment,
    enqueueWebhook, processWebhook, processWebhookQueue,
    listFailedWebhooks, requeueFailedWebhook,
    startWebhookWorker, stopWebhookWorker
  };
}

const defaultService = createProviderPaymentsService();
module.exports = {
  createProviderPaymentsService,
  getCreditPricing,
  livePaymentsEnabled,
  verifyPaystackSignature,
  getWallet: defaultService.getWallet,
  startCheckout: defaultService.startCheckout,
  verifyPayment: defaultService.verifyPayment,
  enqueueWebhook: defaultService.enqueueWebhook,
  processWebhook: defaultService.processWebhook,
  processWebhookQueue: defaultService.processWebhookQueue,
  listFailedWebhooks: defaultService.listFailedWebhooks,
  requeueFailedWebhook: defaultService.requeueFailedWebhook,
  startWebhookWorker: defaultService.startWebhookWorker,
  stopWebhookWorker: defaultService.stopWebhookWorker
};
