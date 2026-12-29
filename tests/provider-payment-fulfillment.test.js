'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createProviderPaymentsService
} = require('../src/marketplace/provider-payments');

const PROVIDER_ID = '550e8400-e29b-41d4-a716-446655440004';
const REFERENCE = 'mtaalink-fulfillment-test-000000001';
const PROVIDER_EMAIL = 'provider@example.test';

function enableLivePaymentConfig(t) {
  const keys = [
    'NODE_ENV',
    'PAYSTACK_LIVE_ENABLED',
    'PAYSTACK_SECRET_KEY',
    'PAYSTACK_WEBHOOK_SECRET',
    'APP_ORIGIN'
  ];

  const previous = new Map(
    keys.map(key => [key, process.env[key]])
  );

  process.env.NODE_ENV = 'production';
  process.env.PAYSTACK_LIVE_ENABLED = 'true';
  process.env.PAYSTACK_SECRET_KEY = 'sk_live_testonly123';
  process.env.PAYSTACK_WEBHOOK_SECRET = 'whsec_test_signing_secret';
  process.env.APP_ORIGIN = 'https://mtaalink-y08r.onrender.com';

  t.after(() => {
    for (const key of keys) {
      const value = previous.get(key);

      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });
}

function createFulfillmentHarness(transactionOverrides = {}) {
  const state = {
    paymentStatus: 'pending',
    walletCredits: 0,
    ledgerEntries: [],
    fetchCalls: 0,
    connectCalls: 0,
    releaseCalls: 0,
    committed: false,
    rolledBack: false,
    transactionId: null,
    fetchUrl: null,
    authorization: null
  };

  const transaction = {
    id: 987654321,
    status: 'success',
    domain: 'live',
    reference: REFERENCE,
    amount: 10000,
    currency: 'KES',
    customer: { email: PROVIDER_EMAIL },
    ...transactionOverrides
  };

  const pool = {
    async query(sql) {
      if (sql.includes('SELECT status FROM provider_payments')) {
        return {
          rowCount: 1,
          rows: [{ status: state.paymentStatus }]
        };
      }

      if (sql.includes('SELECT credits FROM provider_wallets')) {
        return {
          rowCount: 1,
          rows: [{ credits: state.walletCredits }]
        };
      }

      throw new Error(`Unexpected pool query: ${sql}`);
    },

    async connect() {
      state.connectCalls += 1;

      return {
        async query(sql, values = []) {
          if (sql === 'BEGIN') {
            return { rowCount: 0, rows: [] };
          }

          if (sql === 'COMMIT') {
            state.committed = true;
            return { rowCount: 0, rows: [] };
          }

          if (sql === 'ROLLBACK') {
            state.rolledBack = true;
            return { rowCount: 0, rows: [] };
          }

          if (sql.includes('SELECT p.*, u.email AS provider_email')) {
            return {
              rowCount: 1,
              rows: [{
                id: '550e8400-e29b-41d4-a716-446655440005',
                provider_user_id: PROVIDER_ID,
                reference: REFERENCE,
                amount_subunits: 10000,
                currency: 'KES',
                credits: 1,
                status: state.paymentStatus,
                provider_email: PROVIDER_EMAIL
              }]
            };
          }

          if (sql.includes('INSERT INTO provider_wallets')) {
            return { rowCount: 0, rows: [] };
          }

          if (sql.includes('UPDATE provider_wallets SET credits = credits +')) {
            state.walletCredits += Number(values[0]);
            return { rowCount: 1, rows: [] };
          }

          if (sql.includes('INSERT INTO provider_wallet_ledger')) {
            state.ledgerEntries.push({
              providerId: values[1],
              entryType: 'purchase',
              credits: Number(values[2]),
              reference: values[3]
            });

            return { rowCount: 1, rows: [] };
          }

          if (sql.includes("UPDATE provider_payments SET status = 'success'")) {
            state.paymentStatus = 'success';
            state.transactionId = values[0];
            return { rowCount: 1, rows: [] };
          }

          if (sql.includes('SELECT credits FROM provider_wallets')) {
            return {
              rowCount: 1,
              rows: [{ credits: state.walletCredits }]
            };
          }

          throw new Error(`Unexpected transaction query: ${sql}`);
        },

        release() {
          state.releaseCalls += 1;
        }
      };
    }
  };

  const fetchImpl = async (url, options) => {
    state.fetchCalls += 1;
    state.fetchUrl = url;
    state.authorization = options.headers.Authorization;

    return {
      ok: true,
      async json() {
        return {
          status: true,
          data: transaction
        };
      }
    };
  };

  const service = createProviderPaymentsService({
    getPool: () => pool,
    fetchImpl
  });

  return { service, state };
}

test('verified live payment credits exactly one wallet credit', async t => {
  enableLivePaymentConfig(t);

  const { service, state } = createFulfillmentHarness();

  const result = await service.verifyPayment(PROVIDER_ID, REFERENCE);

  assert.deepEqual(result, {
    status: 'success',
    credited: true,
    alreadyProcessed: false,
    credits: 1
  });

  assert.equal(state.walletCredits, 1);
  assert.equal(state.ledgerEntries.length, 1);
  assert.equal(state.ledgerEntries[0].providerId, PROVIDER_ID);
  assert.equal(state.ledgerEntries[0].credits, 1);
  assert.equal(state.ledgerEntries[0].reference, REFERENCE);
  assert.equal(state.paymentStatus, 'success');
  assert.equal(state.transactionId, '987654321');
  assert.equal(state.committed, true);
  assert.equal(state.rolledBack, false);
  assert.equal(state.releaseCalls, 1);
  assert.equal(state.fetchCalls, 1);

  assert.equal(
    state.fetchUrl,
    `https://api.paystack.co/transaction/verify/${REFERENCE}`
  );
  assert.equal(
    state.authorization,
    'Bearer sk_live_testonly123'
  );
});

test('repeated payment verification does not credit the wallet twice', async t => {
  enableLivePaymentConfig(t);

  const { service, state } = createFulfillmentHarness();

  const first = await service.verifyPayment(PROVIDER_ID, REFERENCE);
  const second = await service.verifyPayment(PROVIDER_ID, REFERENCE);

  assert.equal(first.credited, true);
  assert.equal(second.credited, false);
  assert.equal(second.alreadyProcessed, true);
  assert.equal(second.credits, 1);

  assert.equal(state.walletCredits, 1);
  assert.equal(state.ledgerEntries.length, 1);
  assert.equal(state.fetchCalls, 1);
  assert.equal(state.connectCalls, 1);
  assert.equal(state.paymentStatus, 'success');
});

test('mismatched Paystack transactions never receive wallet credits', async t => {
  enableLivePaymentConfig(t);

  const cases = [
    ['non-live transaction', { domain: 'test' }],
    ['incorrect payment reference', {
      reference: 'mtaalink-another-payment-reference'
    }],
    ['incorrect amount', { amount: 9999 }],
    ['incorrect currency', { currency: 'USD' }],
    ['incorrect provider email', {
      customer: { email: 'another-provider@example.test' }
    }]
  ];

  for (const [description, overrides] of cases) {
    const { service, state } = createFulfillmentHarness(overrides);

    await assert.rejects(
      service.verifyPayment(PROVIDER_ID, REFERENCE),
      error => error.statusCode === 409,
      description
    );

    assert.equal(state.walletCredits, 0, description);
    assert.equal(state.ledgerEntries.length, 0, description);
    assert.equal(state.paymentStatus, 'pending', description);
    assert.equal(state.committed, false, description);
    assert.equal(state.rolledBack, true, description);
    assert.equal(state.releaseCalls, 1, description);
  }
});

test('unsuccessful Paystack transaction does not issue credits', async t => {
  enableLivePaymentConfig(t);

  const { service, state } = createFulfillmentHarness({
    status: 'failed'
  });

  const result = await service.verifyPayment(PROVIDER_ID, REFERENCE);

  assert.deepEqual(result, {
    status: 'failed',
    credited: false
  });

  assert.equal(state.walletCredits, 0);
  assert.equal(state.ledgerEntries.length, 0);
  assert.equal(state.connectCalls, 0);
  assert.equal(state.paymentStatus, 'pending');
});
