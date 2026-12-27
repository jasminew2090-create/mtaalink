CREATE TABLE IF NOT EXISTS provider_applications (
    id UUID PRIMARY KEY,
    business_name VARCHAR(120) NOT NULL,
    contact_name VARCHAR(100) NOT NULL,
    email VARCHAR(254) NOT NULL,
    phone VARCHAR(25) NOT NULL,
    country VARCHAR(80) NOT NULL,
    city VARCHAR(100) NOT NULL,
    category VARCHAR(40) NOT NULL,
    description VARCHAR(1500) NOT NULL,
    website VARCHAR(300) NOT NULL DEFAULT '',
    status VARCHAR(20) NOT NULL DEFAULT 'pending',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT provider_applications_status_check
        CHECK (status IN ('pending', 'approved', 'rejected')),
    CONSTRAINT provider_applications_category_check
        CHECK (category IN (
            'home-services',
            'cleaning',
            'professional',
            'beauty-wellness',
            'transport',
            'local-business'
        ))
);

CREATE UNIQUE INDEX IF NOT EXISTS provider_applications_active_email_unique
ON provider_applications (LOWER(email))
WHERE status IN ('pending', 'approved');

CREATE INDEX IF NOT EXISTS provider_applications_location_category_idx
ON provider_applications (country, city, category);
