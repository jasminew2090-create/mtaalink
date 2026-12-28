ALTER TABLE service_requests
  ADD COLUMN contact_sharing_consent BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN contact_sharing_consent_version VARCHAR(40),
  ADD COLUMN contact_sharing_consent_text TEXT,
  ADD COLUMN contact_sharing_consented_at TIMESTAMPTZ;

ALTER TABLE service_requests
  ADD CONSTRAINT service_requests_consent_record_check
  CHECK (
    contact_sharing_consent = FALSE
    OR (
      contact_sharing_consent_version IS NOT NULL
      AND contact_sharing_consent_text IS NOT NULL
      AND contact_sharing_consented_at IS NOT NULL
    )
  );
