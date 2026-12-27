CREATE TABLE IF NOT EXISTS admin_users (
    id UUID PRIMARY KEY,
    email VARCHAR(254) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role VARCHAR(20) NOT NULL DEFAULT 'admin',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_login_at TIMESTAMPTZ,
    CONSTRAINT admin_users_role_check
        CHECK (role IN ('admin', 'super_admin'))
);

CREATE TABLE IF NOT EXISTS admin_sessions (
    token_hash CHAR(64) PRIMARY KEY,
    admin_user_id UUID NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    last_seen_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS admin_sessions_user_idx
ON admin_sessions (admin_user_id);

CREATE INDEX IF NOT EXISTS admin_sessions_expiry_idx
ON admin_sessions (expires_at);

ALTER TABLE provider_applications
    ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES admin_users(id),
    ADD COLUMN IF NOT EXISTS review_note TEXT,
    ADD COLUMN IF NOT EXISTS verification_status VARCHAR(20)
        NOT NULL DEFAULT 'unverified';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'provider_applications_verification_status_check'
    ) THEN
        ALTER TABLE provider_applications
        ADD CONSTRAINT provider_applications_verification_status_check
        CHECK (
            verification_status IN (
                'unverified',
                'in_review',
                'verified',
                'rejected'
            )
        );
    END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS provider_applications_status_created_idx
ON provider_applications (status, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS admin_audit_log (
    id UUID PRIMARY KEY,
    admin_user_id UUID NOT NULL REFERENCES admin_users(id),
    action VARCHAR(80) NOT NULL,
    application_id UUID REFERENCES provider_applications(id),
    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS admin_audit_log_created_idx
ON admin_audit_log (created_at DESC);

CREATE INDEX IF NOT EXISTS admin_audit_log_application_idx
ON admin_audit_log (application_id);

CREATE UNIQUE INDEX IF NOT EXISTS admin_users_email_lower_unique
ON admin_users (LOWER(email));
