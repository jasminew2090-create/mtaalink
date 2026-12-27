CREATE TABLE IF NOT EXISTS provider_verification_evidence (
    id UUID PRIMARY KEY,
    application_id UUID NOT NULL
        REFERENCES provider_applications(id) ON DELETE CASCADE,
    evidence_type VARCHAR(50) NOT NULL
        CHECK (evidence_type IN (
            'business_registration',
            'operating_address',
            'contact_ownership',
            'professional_license',
            'insurance',
            'website_presence',
            'other'
        )),
    title VARCHAR(160) NOT NULL,
    description VARCHAR(1000) NOT NULL,
    source VARCHAR(30) NOT NULL DEFAULT 'admin_checked'
        CHECK (source IN (
            'provider_submitted',
            'admin_checked',
            'third_party_reference'
        )),
    status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'accepted', 'rejected')),
    recorded_by UUID NOT NULL REFERENCES admin_users(id),
    reviewed_by UUID REFERENCES admin_users(id),
    review_note VARCHAR(1000),
    reviewed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS provider_verification_evidence_application_idx
ON provider_verification_evidence (application_id, created_at DESC);

CREATE INDEX IF NOT EXISTS provider_verification_evidence_status_idx
ON provider_verification_evidence (application_id, status);

CREATE TABLE IF NOT EXISTS provider_verification_history (
    id UUID PRIMARY KEY,
    application_id UUID NOT NULL
        REFERENCES provider_applications(id) ON DELETE CASCADE,
    evidence_id UUID
        REFERENCES provider_verification_evidence(id) ON DELETE SET NULL,
    admin_user_id UUID NOT NULL REFERENCES admin_users(id),
    event_type VARCHAR(40) NOT NULL
        CHECK (event_type IN (
            'verification_started',
            'evidence_added',
            'evidence_accepted',
            'evidence_rejected',
            'status_changed'
        )),
    from_status VARCHAR(20),
    to_status VARCHAR(20),
    note TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS provider_verification_history_application_idx
ON provider_verification_history (application_id, created_at DESC);

CREATE INDEX IF NOT EXISTS provider_verification_history_admin_idx
ON provider_verification_history (admin_user_id, created_at DESC);
