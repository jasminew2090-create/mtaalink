-- Durable Paystack webhook intake and retry queue.
-- Existing event rows were processed synchronously by the previous implementation.
ALTER TABLE provider_payment_webhook_events
  ADD COLUMN IF NOT EXISTS raw_body BYTEA NOT NULL DEFAULT ''::bytea,
  ADD COLUMN IF NOT EXISTS processing_status VARCHAR(16) NOT NULL DEFAULT 'processed',
  ADD COLUMN IF NOT EXISTS processing_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS processing_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS processing_token UUID,
  ADD COLUMN IF NOT EXISTS last_error VARCHAR(240),
  ADD COLUMN IF NOT EXISTS processed_at TIMESTAMPTZ;

ALTER TABLE provider_payment_webhook_events
  ALTER COLUMN raw_body DROP DEFAULT,
  ALTER COLUMN processing_status SET DEFAULT 'queued';

UPDATE provider_payment_webhook_events
SET processed_at = COALESCE(processed_at, received_at)
WHERE processing_status = 'processed' AND processed_at IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'provider_payment_webhook_attempts_check'
      AND conrelid = 'provider_payment_webhook_events'::regclass
  ) THEN
    ALTER TABLE provider_payment_webhook_events
      ADD CONSTRAINT provider_payment_webhook_attempts_check CHECK (processing_attempts >= 0);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'provider_payment_webhook_status_check'
      AND conrelid = 'provider_payment_webhook_events'::regclass
  ) THEN
    ALTER TABLE provider_payment_webhook_events
      ADD CONSTRAINT provider_payment_webhook_status_check
      CHECK (processing_status IN ('queued', 'processing', 'processed', 'failed'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS provider_payment_webhook_queue_idx
ON provider_payment_webhook_events (next_attempt_at, received_at)
WHERE processing_status IN ('queued', 'processing');

CREATE INDEX IF NOT EXISTS provider_payment_webhook_failed_idx
ON provider_payment_webhook_events (received_at DESC)
WHERE processing_status = 'failed';
