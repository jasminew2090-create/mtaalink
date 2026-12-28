CREATE TABLE IF NOT EXISTS service_requests (
    id UUID PRIMARY KEY,
    customer_user_id UUID NOT NULL REFERENCES marketplace_users(id) ON DELETE CASCADE,
    contact_name VARCHAR(120) NOT NULL,
    contact_email VARCHAR(254) NOT NULL,
    contact_phone VARCHAR(25) NOT NULL,
    service_title VARCHAR(120) NOT NULL,
    category VARCHAR(40) NOT NULL,
    description VARCHAR(1500) NOT NULL,
    city VARCHAR(100) NOT NULL,
    country VARCHAR(80) NOT NULL,
    status VARCHAR(24) NOT NULL DEFAULT 'pending_review',
    review_note VARCHAR(1000),
    reviewed_by UUID REFERENCES admin_users(id),
    reviewed_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT service_requests_status_check
      CHECK (status IN ('pending_review', 'approved', 'rejected', 'closed', 'cancelled')),
    CONSTRAINT service_requests_category_check
      CHECK (category IN ('home-services','cleaning','professional','beauty-wellness','transport','local-business'))
);
CREATE INDEX IF NOT EXISTS service_requests_customer_created_idx
ON service_requests (customer_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS service_requests_marketplace_match_idx
ON service_requests (status, category, country, city, created_at DESC);
CREATE INDEX IF NOT EXISTS service_requests_review_queue_idx
ON service_requests (status, created_at DESC);
