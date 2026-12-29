-- Allow provider-owned evidence submissions while preserving administrator review attribution.
-- No file contents or public document URLs are stored by this workflow.

ALTER TABLE provider_verification_evidence
    ADD COLUMN IF NOT EXISTS submitted_by_user_id UUID REFERENCES marketplace_users(id);

ALTER TABLE provider_verification_evidence
    ALTER COLUMN recorded_by DROP NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'provider_verification_evidence_actor_check'
          AND conrelid = 'provider_verification_evidence'::regclass
    ) THEN
        ALTER TABLE provider_verification_evidence
        ADD CONSTRAINT provider_verification_evidence_actor_check
        CHECK (
            (recorded_by IS NOT NULL AND submitted_by_user_id IS NULL)
            OR
            (recorded_by IS NULL AND submitted_by_user_id IS NOT NULL)
        );
    END IF;
END $$;

ALTER TABLE provider_verification_history
    ADD COLUMN IF NOT EXISTS marketplace_user_id UUID REFERENCES marketplace_users(id);

ALTER TABLE provider_verification_history
    ALTER COLUMN admin_user_id DROP NOT NULL;

ALTER TABLE provider_verification_history
    DROP CONSTRAINT IF EXISTS provider_verification_history_event_type_check;

ALTER TABLE provider_verification_history
    ADD CONSTRAINT provider_verification_history_event_type_check
    CHECK (event_type IN (
        'verification_started',
        'evidence_added',
        'evidence_submitted',
        'evidence_accepted',
        'evidence_rejected',
        'status_changed'
    ));

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'provider_verification_history_actor_check'
          AND conrelid = 'provider_verification_history'::regclass
    ) THEN
        ALTER TABLE provider_verification_history
        ADD CONSTRAINT provider_verification_history_actor_check
        CHECK (
            (admin_user_id IS NOT NULL AND marketplace_user_id IS NULL)
            OR
            (admin_user_id IS NULL AND marketplace_user_id IS NOT NULL)
        );
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS provider_verification_evidence_submitter_idx
ON provider_verification_evidence (submitted_by_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS provider_verification_history_user_idx
ON provider_verification_history (marketplace_user_id, created_at DESC);
