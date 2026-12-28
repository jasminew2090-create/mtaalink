CREATE TABLE IF NOT EXISTS marketplace_users (
    id UUID PRIMARY KEY,
    display_name VARCHAR(120) NOT NULL,
    email VARCHAR(254) NOT NULL,
    password_hash TEXT NOT NULL,
    account_type VARCHAR(20) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_login_at TIMESTAMPTZ,
    CONSTRAINT marketplace_users_account_type_check
        CHECK (account_type IN ('customer', 'provider'))
);

CREATE UNIQUE INDEX IF NOT EXISTS marketplace_users_email_lower_unique
ON marketplace_users (LOWER(email));

CREATE TABLE IF NOT EXISTS marketplace_sessions (
    token_hash CHAR(64) PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES marketplace_users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    last_seen_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS marketplace_sessions_user_idx
ON marketplace_sessions (user_id);

CREATE INDEX IF NOT EXISTS marketplace_sessions_expiry_idx
ON marketplace_sessions (expires_at);

ALTER TABLE provider_applications
    ADD COLUMN IF NOT EXISTS account_user_id UUID
        REFERENCES marketplace_users(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS provider_applications_account_active_unique
ON provider_applications (account_user_id)
WHERE account_user_id IS NOT NULL AND status IN ('pending', 'approved');
