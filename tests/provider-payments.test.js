 'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createProviderPaymentsService, getCreditPricing, livePaymentsEnabled, verifyPaystackSignature } = require('../src/marketplace/provider-payments');

const raw = Buffer.from('{"event":"charge.success","data":{"reference":"mtaalink-test"}}');
const webhookSecret = 'whsec_test_signing_secret';
const secretKey = 'sk_live_test_secret_for_signature_unit_test';

function modernSignature(body, timestamp) {
  const signature = crypto.createHmac('sha512', webhookSecret)
    .update(String(timestamp)).update('.').update(body).digest('hex');
  return `t=${timestamp},v1=whk_test-key:${signature}`;
}

test('KES lead-credit price defaults to KES 100 in subunits', () => {
  const previous = process.env.PAYSTACK_LEAD_CREDIT_PRICE_KES;
  delete process.env.PAYSTACK_LEAD_CREDIT_PRICE_KES;
  assert.deepEqual(getCreditPricing(), { currency: 'KES', amountKes: 100, amountSubunits: 10000, credits: 1 });
  if (previous !== undefined) process.env.PAYSTACK_LEAD_CREDIT_PRICE_KES = previous;
});

test('modern Paystack-Signature verifies the exact raw body and timestamp', () => {
  const now = 1760270400;
  assert.equal(verifyPaystackSignature(raw, { 'paystack-signature': modernSignature(raw, now) }, {
    webhookSecret, secretKey, nowSeconds: now
  }), true);
});

test('modern Paystack-Signature rejects a stale timestamp', () => {
  const now = 1760270400;
  assert.equal(verifyPaystackSignature(raw, { 'paystack-signature': modernSignature(raw, now - 301) }, {
    webhookSecret, secretKey, nowSeconds: now
  }), false);
});

test('modern Paystack-Signature rejects a modified body', () => {
  const now = 1760270400;
  const signature = modernSignature(raw, now);
  assert.equal(verifyPaystackSignature(Buffer.from(raw.toString() + ' '), { 'paystack-signature': signature }, {
    webhookSecret, secretKey, nowSeconds: now
  }), false);
});

test('invalid modern signature cannot downgrade to a valid legacy signature', () => {
  const legacy = crypto.createHmac('sha512', secretKey).update(raw).digest('hex');
  const now = 1760270400;
  assert.equal(verifyPaystackSignature(raw, {
    'paystack-signature': modernSignature(raw, now) + 'tampered',
    'x-paystack-signature': legacy
  }, { webhookSecret, secretKey, nowSeconds: now }), false);
});

test('legacy X-Paystack-Signature verifies raw-body HMAC', () => {
  const signature = crypto.createHmac('sha512', secretKey).update(raw).digest('hex');
  assert.equal(verifyPaystackSignature(raw, { 'x-paystack-signature': signature }, { webhookSecret, secretKey }), true);
});

test('webhook signatures reject missing headers and non-buffer bodies', () => {
  assert.equal(verifyPaystackSignature(raw, {}, { webhookSecret, secretKey }), false);
  assert.equal(verifyPaystackSignature(raw.toString(), {}, { webhookSecret, secretKey }), false);
});

test('live checkout stays disabled outside an explicitly configured production environment', () => {
  const previous = {
    nodeEnv: process.env.NODE_ENV,
    enabled: process.env.PAYSTACK_LIVE_ENABLED,
    secret: process.env.PAYSTACK_SECRET_KEY,
    webhook: process.env.PAYSTACK_WEBHOOK_SECRET,
    origin: process.env.APP_ORIGIN
  };
  process.env.NODE_ENV = 'development';
  process.env.PAYSTACK_LIVE_ENABLED = 'true';
  process.env.PAYSTACK_SECRET_KEY = 'sk_live_examplekey';
  process.env.PAYSTACK_WEBHOOK_SECRET = 'whsec_example';
  process.env.APP_ORIGIN = 'https://mtaalink.example';
  assert.equal(livePaymentsEnabled(), false);
  Object.entries({ NODE_ENV: previous.nodeEnv, PAYSTACK_LIVE_ENABLED: previous.enabled, PAYSTACK_SECRET_KEY: previous.secret, PAYSTACK_WEBHOOK_SECRET: previous.webhook, APP_ORIGIN: previous.origin }).forEach(([key, value]) => {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  });
});

test('KES credit price rejects unsafe or non-integer configuration', () => {
  const previous = process.env.PAYSTACK_LEAD_CREDIT_PRICE_KES;
  process.env.PAYSTACK_LEAD_CREDIT_PRICE_KES = '100.50';
  assert.throws(() => getCreditPricing(), /whole number/);
  process.env.PAYSTACK_LEAD_CREDIT_PRICE_KES = '2';
  assert.throws(() => getCreditPricing(), /between KES 3/);
  if (previous === undefined) delete process.env.PAYSTACK_LEAD_CREDIT_PRICE_KES;
  else process.env.PAYSTACK_LEAD_CREDIT_PRICE_KES = previous;
});


function signedWebhook(body) {
  const timestamp = Math.floor(Date.now() / 1000);
  return {
    'paystack-signature': modernSignature(body, timestamp)
  };
}

test('webhook intake persists the exact signed raw payload', async () => {
  const previous = process.env.PAYSTACK_WEBHOOK_SECRET;
  process.env.PAYSTACK_WEBHOOK_SECRET = webhookSecret;

  let inserted;
  let insertSql;
  const pool = {
    async query(sql, values) {
      assert.match(sql, /INSERT INTO provider_payment_webhook_events/);
      assert.match(sql, /ON CONFLICT/);
      assert.match(sql, /VALUES\s*\(\$1,\s*\$2,\s*\$3,\s*\$4,\s*\$5,\s*'queued'\)/i);
      insertSql = sql;
      inserted = values;
      return { rowCount: 1, rows: [{ id: values[0] }] };
    }
  };

  try {
    const service = createProviderPaymentsService({ getPool: () => pool });
    const body = Buffer.from(JSON.stringify({
      event: 'customeridentification.success',
      data: { reference: 'mtaalink-queue-test-1' }
    }));

    const result = await service.enqueueWebhook({
      rawBody: body,
      headers: signedWebhook(body)
    });

    assert.deepEqual(result, { queued: true, duplicate: false });
    assert.ok(Buffer.isBuffer(inserted[4]));
    assert.deepEqual(inserted[4], body);
    assert.equal(inserted[1], 'customeridentification.success');
    assert.equal(inserted[2], 'mtaalink-queue-test-1');
    assert.ok(insertSql.includes("'queued'"));
  } finally {
    if (previous === undefined) delete process.env.PAYSTACK_WEBHOOK_SECRET;
    else process.env.PAYSTACK_WEBHOOK_SECRET = previous;
  }
});

test('duplicate webhook delivery does not insert a second event', async () => {
  const previous = process.env.PAYSTACK_WEBHOOK_SECRET;
  process.env.PAYSTACK_WEBHOOK_SECRET = webhookSecret;

  let insertCalls = 0;
  const pool = {
    async query(sql) {
      assert.match(sql, /ON CONFLICT/);
      insertCalls += 1;
      return insertCalls === 1
        ? { rowCount: 1, rows: [{ id: 'event-1' }] }
        : { rowCount: 0, rows: [] };
    }
  };

  try {
    const service = createProviderPaymentsService({ getPool: () => pool });
    const body = Buffer.from(JSON.stringify({
      event: 'customeridentification.success',
      data: { reference: 'mtaalink-duplicate-test' }
    }));
    const headers = signedWebhook(body);

    const first = await service.enqueueWebhook({ rawBody: body, headers });
    const second = await service.enqueueWebhook({ rawBody: body, headers });

    assert.equal(first.duplicate, false);
    assert.equal(second.duplicate, true);
    assert.equal(insertCalls, 2);
  } finally {
    if (previous === undefined) delete process.env.PAYSTACK_WEBHOOK_SECRET;
    else process.env.PAYSTACK_WEBHOOK_SECRET = previous;
  }
});

test('webhook worker marks a successfully handled event as processed', async () => {
  const body = Buffer.from(JSON.stringify({
    event: 'customeridentification.success',
    data: { reference: 'mtaalink-worker-success' }
  }));

  const updates = [];
  const pool = {
    async query(sql, values) {
      if (sql.includes('WITH candidates AS')) {
        assert.match(sql, /FOR UPDATE SKIP LOCKED/);
        assert.match(sql, /LIMIT \$1\s+FOR UPDATE SKIP LOCKED/);
        return {
          rowCount: 1,
          rows: [{ id: 'event-success', raw_body: body, processing_attempts: 1, processing_token: 'claim-token-success' }]
        };
      }

      if (sql.includes("SET processing_status = 'processed'")) {
        updates.push({ sql, values });
        return { rowCount: 1, rows: [] };
      }

      throw new Error('Unexpected database query in worker success test.');
    }
  };

  const service = createProviderPaymentsService({ getPool: () => pool });
  const result = await service.processWebhookQueue();

  assert.deepEqual(result, { claimed: 1, processed: 1 });
  assert.equal(updates.length, 1);
  assert.match(updates[0].sql, /processing_token = \$2/);
  assert.deepEqual(updates[0].values, ['event-success', 'claim-token-success']);
});

test('webhook worker schedules a retry when live payment verification is unavailable', async () => {
  const previous = {
    nodeEnv: process.env.NODE_ENV,
    enabled: process.env.PAYSTACK_LIVE_ENABLED,
    secret: process.env.PAYSTACK_SECRET_KEY,
    webhook: process.env.PAYSTACK_WEBHOOK_SECRET,
    origin: process.env.APP_ORIGIN
  };

  process.env.NODE_ENV = 'development';
  process.env.PAYSTACK_LIVE_ENABLED = 'false';
  delete process.env.PAYSTACK_SECRET_KEY;
  delete process.env.PAYSTACK_WEBHOOK_SECRET;
  delete process.env.APP_ORIGIN;

  const body = Buffer.from(JSON.stringify({
    event: 'charge.success',
    data: { reference: 'mtaalink-worker-retry' }
  }));

  let retryUpdate;
  const pool = {
    async query(sql, values) {
      if (sql.includes('WITH candidates AS')) {
        return {
          rowCount: 1,
          rows: [{ id: 'event-retry', raw_body: body, processing_attempts: 1, processing_token: 'claim-token-retry' }]
        };
      }

      if (sql.includes('SET processing_status = $2')) {
        retryUpdate = { sql, values };
        return { rowCount: 1, rows: [] };
      }

      throw new Error('Unexpected database query in worker retry test.');
    }
  };

  const originalConsoleError = console.error;
  console.error = () => {};

  try {
    const service = createProviderPaymentsService({ getPool: () => pool });
    const result = await service.processWebhookQueue();

    assert.deepEqual(result, { claimed: 1, processed: 0 });
    assert.ok(retryUpdate);
    assert.equal(retryUpdate.values[0], 'event-retry');
    assert.equal(retryUpdate.values[1], 'queued');
    assert.ok(Number(retryUpdate.values[2]) > 0);
    assert.match(retryUpdate.sql, /processing_token = \$5/);
    assert.equal(retryUpdate.values[4], 'claim-token-retry');
  } finally {
    console.error = originalConsoleError;

    for (const [key, value] of Object.entries({
      NODE_ENV: previous.nodeEnv,
      PAYSTACK_LIVE_ENABLED: previous.enabled,
      PAYSTACK_SECRET_KEY: previous.secret,
      PAYSTACK_WEBHOOK_SECRET: previous.webhook,
      APP_ORIGIN: previous.origin
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});


test('stale webhook workers cannot complete a reclaimed event', async () => {
  const body = Buffer.from(JSON.stringify({
    event: 'customeridentification.success',
    data: { reference: 'mtaalink-stale-worker' }
  }));
  let completion;
  const pool = {
    async query(sql, values) {
      if (sql.includes('WITH candidates AS')) {
        assert.match(sql, /processing_token = gen_random_uuid\(\)/);
        return {
          rowCount: 1,
          rows: [{ id: 'event-stale', raw_body: body, processing_attempts: 2, processing_token: 'old-lease-token' }]
        };
      }
      if (sql.includes("SET processing_status = 'processed'")) {
        completion = { sql, values };
        // The row was reclaimed by another worker, so the token-guarded update affects zero rows.
        return { rowCount: 0, rows: [] };
      }
      throw new Error('Unexpected database query in stale-worker test.');
    }
  };
  const service = createProviderPaymentsService({ getPool: () => pool });
  const result = await service.processWebhookQueue();
  assert.deepEqual(result, { claimed: 1, processed: 0 });
  assert.match(completion.sql, /processing_token = \$2/);
  assert.deepEqual(completion.values, ['event-stale', 'old-lease-token']);
});

test('payment-related webhook intake rejects references longer than the database column', async () => {
  const previous = process.env.PAYSTACK_WEBHOOK_SECRET;
  process.env.PAYSTACK_WEBHOOK_SECRET = webhookSecret;
  let databaseCalls = 0;
  const pool = { async query() { databaseCalls += 1; throw new Error('Should not reach database.'); } };

  try {
    const service = createProviderPaymentsService({ getPool: () => pool });
    const body = Buffer.from(JSON.stringify({
      event: 'charge.success',
      data: { reference: 'x'.repeat(101) }
    }));

    await assert.rejects(
      service.enqueueWebhook({ rawBody: body, headers: signedWebhook(body) }),
      error => error.statusCode === 400 && /reference/i.test(error.message)
    );
    assert.equal(databaseCalls, 0);
  } finally {
    if (previous === undefined) delete process.env.PAYSTACK_WEBHOOK_SECRET;
    else process.env.PAYSTACK_WEBHOOK_SECRET = previous;
  }
});

test('payment-related webhook intake rejects a missing reference', async () => {
  const previous = process.env.PAYSTACK_WEBHOOK_SECRET;
  process.env.PAYSTACK_WEBHOOK_SECRET = webhookSecret;
  let databaseCalls = 0;
  const pool = { async query() { databaseCalls += 1; throw new Error('Should not reach database.'); } };
  try {
    const service = createProviderPaymentsService({ getPool: () => pool });
    const body = Buffer.from(JSON.stringify({ event: 'charge.success', data: { amount: 10000 } }));
    await assert.rejects(
      service.enqueueWebhook({ rawBody: body, headers: signedWebhook(body) }),
      error => error.statusCode === 400 && /reference/i.test(error.message)
    );
    assert.equal(databaseCalls, 0);
  } finally {
    if (previous === undefined) delete process.env.PAYSTACK_WEBHOOK_SECRET;
    else process.env.PAYSTACK_WEBHOOK_SECRET = previous;
  }
});

test('failed webhook recovery resets queue state and writes an admin audit record in one transaction', async () => {
  const calls = [];
  const client = {
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rowCount: null, rows: [] };
      if (sql.includes('SELECT id, event_type, reference, processing_status')) {
        return {
          rowCount: 1,
          rows: [{
            id: '00000000-0000-4000-8000-000000000007',
            event_type: 'charge.success', reference: 'pay-ref-7',
            processing_status: 'failed', processing_attempts: 8,
            last_error: 'Verification service unavailable.'
          }]
        };
      }
      if (sql.includes('UPDATE provider_payment_webhook_events')) return { rowCount: 1, rows: [] };
      if (sql.includes('INSERT INTO admin_audit_log')) return { rowCount: 1, rows: [] };
      throw new Error(`Unexpected recovery query: ${sql}`);
    },
    release() { calls.push({ sql: 'RELEASE', values: [] }); }
  };
  const pool = { connect: async () => client };
  const service = createProviderPaymentsService({ getPool: () => pool });
  const result = await service.requeueFailedWebhook({
    eventId: '00000000-0000-4000-8000-000000000007',
    adminId: '00000000-0000-4000-8000-000000000008',
    reason: 'Paystack verification service is healthy again.'
  });
  assert.deepEqual(result, {
    id: '00000000-0000-4000-8000-000000000007',
    eventType: 'charge.success', status: 'queued'
  });
  const update = calls.find(call => call.sql.includes('UPDATE provider_payment_webhook_events'));
  assert.match(update.sql, /processing_attempts = 0/);
  assert.match(update.sql, /processing_token = NULL/);
  const audit = calls.find(call => call.sql.includes('INSERT INTO admin_audit_log'));
  const metadata = JSON.parse(audit.values[2]);
  assert.equal(metadata.previousAttempts, 8);
  assert.equal(metadata.eventId, '00000000-0000-4000-8000-000000000007');
  assert.equal(metadata.reason, 'Paystack verification service is healthy again.');
  assert.deepEqual(calls.map(call => call.sql === 'RELEASE' ? 'RELEASE' : call.sql), [
    'BEGIN',
    calls[1].sql,
    calls[2].sql,
    calls[3].sql,
    'COMMIT',
    'RELEASE'
  ]);
});


test('approved customer-linked provider can load a wallet', async () => {
  const queries = [];
  const userId = '550e8400-e29b-41d4-a716-446655440004';

  const pool = {
    async query(sql, values = []) {
      queries.push({ sql, values });

      if (sql.includes('SELECT u.id, u.email')) {
        return {
          rowCount: 1,
          rows: [{ id: userId, email: 'customer@example.test' }]
        };
      }

      if (sql.includes('SELECT credits, status, hold_reason')) {
        return {
          rowCount: 1,
          rows: [{ credits: 0, status: 'active', hold_reason: null }]
        };
      }

      return { rowCount: 0, rows: [] };
    }
  };

  const service = createProviderPaymentsService({ getPool: () => pool });
  const wallet = await service.getWallet(userId);

  assert.equal(wallet.provider.email, 'customer@example.test');

  const eligibilityQuery = queries.find(query =>
    query.sql.includes('SELECT u.id, u.email')
  );

  assert.ok(eligibilityQuery);
  assert.match(eligibilityQuery.sql, /pa\.account_user_id = u\.id/);
  assert.match(eligibilityQuery.sql, /pa\.status = 'approved'/);
  assert.doesNotMatch(eligibilityQuery.sql, /account_type\s*=\s*'provider'/);
});
