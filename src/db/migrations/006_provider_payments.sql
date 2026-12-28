CREATE TABLE IF NOT EXISTS provider_wallets (
    provider_user_id UUID PRIMARY KEY REFERENCES marketplace_users(id) ON DELETE CASCADE,
    credits INTEGER NOT NULL DEFAULT 0 CHECK (credits >= 0),
    status VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'held')),
    hold_reason VARCHAR(240),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT provider_wallet_hold_reason_check CHECK (
      (status = 'active' AND hold_reason IS NULL) OR status = 'held'
    )
);

CREATE TABLE IF NOT EXISTS provider_payments (
    id UUID PRIMARY KEY,
    provider_user_id UUID NOT NULL REFERENCES marketplace_users(id) ON DELETE RESTRICT,
    reference VARCHAR(100) NOT NULL UNIQUE,
    paystack_transaction_id VARCHAR(64),
    amount_subunits BIGINT NOT NULL CHECK (amount_subunits > 0),
    currency CHAR(3) NOT NULL CHECK (currency = 'KES'),
    credits INTEGER NOT NULL CHECK (credits = 1),
    status VARCHAR(20) NOT NULL DEFAULT 'initializing'
      CHECK (status IN ('initializing', 'pending', 'success', 'failed', 'refund_pending', 'refund_failed', 'refunded', 'disputed')),
    checkout_url TEXT,
    failure_reason VARCHAR(240),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    paid_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS provider_wallet_ledger (
    id UUID PRIMARY KEY,
    provider_user_id UUID NOT NULL REFERENCES marketplace_users(id) ON DELETE RESTRICT,
    entry_type VARCHAR(20) NOT NULL CHECK (entry_type IN ('purchase', 'lead_unlock')),
    credits_delta INTEGER NOT NULL CHECK (credits_delta <> 0),
    payment_reference VARCHAR(100) REFERENCES provider_payments(reference) ON DELETE RESTRICT,
    service_request_id UUID REFERENCES service_requests(id) ON DELETE RESTRICT,
    description VARCHAR(240) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT provider_wallet_ledger_source_check CHECK (
      (entry_type = 'purchase' AND credits_delta > 0 AND payment_reference IS NOT NULL AND service_request_id IS NULL)
      OR
      (entry_type = 'lead_unlock' AND credits_delta = -1 AND payment_reference IS NULL AND service_request_id IS NOT NULL)
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS provider_wallet_ledger_payment_unique
ON provider_wallet_ledger (payment_reference) WHERE payment_reference IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS provider_wallet_ledger_unlock_unique
ON provider_wallet_ledger (provider_user_id, service_request_id)
WHERE service_request_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS provider_lead_unlocks (
    id UUID PRIMARY KEY,
    provider_user_id UUID NOT NULL REFERENCES marketplace_users(id) ON DELETE RESTRICT,
    service_request_id UUID NOT NULL REFERENCES service_requests(id) ON DELETE RESTRICT,
    ledger_id UUID NOT NULL UNIQUE REFERENCES provider_wallet_ledger(id) ON DELETE RESTRICT,
    credits_spent INTEGER NOT NULL DEFAULT 1 CHECK (credits_spent = 1),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (provider_user_id, service_request_id)
);

CREATE TABLE IF NOT EXISTS provider_payment_webhook_events (
    id UUID PRIMARY KEY,
    event_type VARCHAR(80) NOT NULL,
    reference VARCHAR(100) NOT NULL DEFAULT '',
    payload_sha256 CHAR(64) NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (event_type, reference, payload_sha256)
);

CREATE INDEX IF NOT EXISTS provider_payments_provider_created_idx
ON provider_payments (provider_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS provider_wallet_ledger_provider_created_idx
ON provider_wallet_ledger (provider_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS provider_lead_unlocks_provider_created_idx
ON provider_lead_unlocks (provider_user_id, created_at DESC);

INSERT INTO provider_wallets (provider_user_id)
SELECT id FROM marketplace_users WHERE account_type = 'provider'
ON CONFLICT (provider_user_id) DO NOTHING;
