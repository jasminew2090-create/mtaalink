-- MtaaLink 010: flexible service categories and persistent notifications.
-- Existing six categories remain suggested examples; they are no longer database allow-lists.
ALTER TABLE provider_applications DROP CONSTRAINT IF EXISTS provider_applications_category_check;
ALTER TABLE provider_applications ALTER COLUMN category TYPE VARCHAR(80);
ALTER TABLE provider_applications ADD COLUMN IF NOT EXISTS service_name VARCHAR(120) NOT NULL DEFAULT '';
ALTER TABLE service_requests DROP CONSTRAINT IF EXISTS service_requests_category_check;
ALTER TABLE service_requests ALTER COLUMN category TYPE VARCHAR(80);
CREATE INDEX IF NOT EXISTS provider_applications_service_name_idx ON provider_applications (LOWER(service_name));
CREATE INDEX IF NOT EXISTS provider_applications_category_search_idx ON provider_applications (LOWER(category));

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY,
  recipient_admin_id UUID REFERENCES admin_users(id) ON DELETE CASCADE,
  recipient_user_id UUID REFERENCES marketplace_users(id) ON DELETE CASCADE,
  recipient_scope VARCHAR(16) NOT NULL CHECK (recipient_scope IN ('admin','customer','provider')),
  notification_type VARCHAR(48) NOT NULL,
  title VARCHAR(160) NOT NULL,
  message VARCHAR(500) NOT NULL,
  href VARCHAR(500) NOT NULL,
  related_record_id UUID,
  read_at TIMESTAMPTZ,
  read_by_admin_id UUID REFERENCES admin_users(id),
  read_by_user_id UUID REFERENCES marketplace_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT notifications_recipient_check CHECK (
    (recipient_admin_id IS NOT NULL AND recipient_user_id IS NULL AND recipient_scope = 'admin') OR
    (recipient_admin_id IS NULL AND recipient_user_id IS NOT NULL AND recipient_scope IN ('customer','provider'))
  ),
  CONSTRAINT notifications_reader_check CHECK (
    (read_at IS NULL AND read_by_admin_id IS NULL AND read_by_user_id IS NULL)
    OR
    (read_at IS NOT NULL AND (
      (recipient_admin_id IS NOT NULL AND read_by_admin_id IS NOT NULL AND read_by_admin_id = recipient_admin_id AND read_by_user_id IS NULL)
      OR
      (recipient_user_id IS NOT NULL AND read_by_user_id IS NOT NULL AND read_by_user_id = recipient_user_id AND read_by_admin_id IS NULL)
    ))
  )
);
CREATE INDEX IF NOT EXISTS notifications_admin_inbox_idx ON notifications (recipient_admin_id, read_at, created_at DESC) WHERE recipient_admin_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS notifications_user_inbox_idx ON notifications (recipient_user_id, read_at, created_at DESC) WHERE recipient_user_id IS NOT NULL;

CREATE OR REPLACE FUNCTION mtaalink_create_admin_notification() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE n_type VARCHAR(48); n_title VARCHAR(160); n_message VARCHAR(500); n_href VARCHAR(500); related_id UUID;
BEGIN
  IF TG_TABLE_NAME = 'provider_applications' THEN
    n_type := 'provider_application_submitted'; n_title := 'New provider application needs review';
    n_message := LEFT(COALESCE(NULLIF(NEW.service_name,''), NEW.business_name) || ' · ' || NEW.city || ', ' || NEW.country, 500);
    n_href := '/admin?application=' || NEW.id::text || '#applications'; related_id := NEW.id;
  ELSIF TG_TABLE_NAME = 'service_requests' THEN
    n_type := 'customer_request_submitted'; n_title := 'New customer service request needs review';
    n_message := LEFT(NEW.service_title || ' · ' || NEW.city || ', ' || NEW.country, 500);
    n_href := '/admin/requests?request=' || NEW.id::text; related_id := NEW.id;
  ELSIF TG_TABLE_NAME = 'provider_verification_evidence' THEN
    IF NEW.source <> 'provider_submitted' THEN RETURN NEW; END IF;
    n_type := 'provider_evidence_submitted'; n_title := 'Provider verification evidence needs review';
    n_message := LEFT(NEW.title, 500); n_href := '/admin?verification=' || NEW.application_id::text || '#verification'; related_id := NEW.application_id;
  ELSE RETURN NEW; END IF;
  INSERT INTO notifications (id, recipient_admin_id, recipient_scope, notification_type, title, message, href, related_record_id)
  SELECT gen_random_uuid(), a.id, 'admin', n_type, n_title, n_message, n_href, related_id FROM admin_users a WHERE a.is_active = TRUE;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS provider_application_admin_notification ON provider_applications;
CREATE TRIGGER provider_application_admin_notification AFTER INSERT ON provider_applications FOR EACH ROW EXECUTE FUNCTION mtaalink_create_admin_notification();
DROP TRIGGER IF EXISTS customer_request_admin_notification ON service_requests;
CREATE TRIGGER customer_request_admin_notification AFTER INSERT ON service_requests FOR EACH ROW EXECUTE FUNCTION mtaalink_create_admin_notification();
DROP TRIGGER IF EXISTS provider_evidence_admin_notification ON provider_verification_evidence;
CREATE TRIGGER provider_evidence_admin_notification AFTER INSERT ON provider_verification_evidence FOR EACH ROW EXECUTE FUNCTION mtaalink_create_admin_notification();

CREATE OR REPLACE FUNCTION mtaalink_notify_status_changes() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE n_type VARCHAR(48); n_title VARCHAR(160); n_message VARCHAR(500); n_href VARCHAR(500); user_id UUID; scope VARCHAR(16); related_id UUID;
BEGIN
  IF TG_TABLE_NAME = 'provider_applications' THEN
    user_id := NEW.account_user_id; scope := 'provider'; n_href := '/account'; related_id := NEW.id;
    IF OLD.status IS DISTINCT FROM NEW.status THEN
      IF NEW.status = 'approved' THEN n_type := 'provider_application_approved'; n_title := 'Your provider application was approved'; n_message := 'Your provider workspace is now available. Business verification is a separate process.'; n_href := '/provider/leads';
      ELSIF NEW.status = 'rejected' THEN n_type := 'provider_application_rejected'; n_title := 'Your provider application was not approved'; n_message := 'Review the administrator feedback in your account before applying again.'; END IF;
    ELSIF OLD.verification_status IS DISTINCT FROM NEW.verification_status THEN
      n_type := 'provider_verification_status'; n_href := '/provider/verification';
      IF NEW.verification_status = 'in_review' THEN n_title := 'Business verification review started'; n_message := 'An administrator has started reviewing your verification evidence.';
      ELSIF NEW.verification_status = 'verified' THEN n_title := 'Your business is verified'; n_message := 'Your business verification has been completed successfully.';
      ELSIF NEW.verification_status = 'rejected' THEN n_title := 'Business verification was not approved'; n_message := 'Review the verification feedback in your provider workspace.'; END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'service_requests' THEN
    user_id := NEW.customer_user_id; scope := 'customer'; related_id := NEW.id; n_href := '/request-service';
    IF OLD.status IS DISTINCT FROM NEW.status THEN
      IF NEW.status = 'approved' THEN n_type := 'customer_request_approved'; n_title := 'Your service request was approved'; n_message := 'Your request is now available to relevant approved providers.';
      ELSIF NEW.status = 'rejected' THEN n_type := 'customer_request_rejected'; n_title := 'Your service request needs attention'; n_message := 'Your request was not approved. Review the feedback in your customer workspace.'; END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'provider_verification_evidence' THEN
    user_id := NEW.submitted_by_user_id; scope := 'provider'; related_id := NEW.application_id; n_href := '/provider/verification';
    IF OLD.status IS DISTINCT FROM NEW.status AND user_id IS NOT NULL THEN
      IF NEW.status = 'accepted' THEN n_type := 'provider_evidence_accepted'; n_title := 'Verification evidence accepted'; n_message := 'An administrator accepted one of your submitted evidence records.';
      ELSIF NEW.status = 'rejected' THEN n_type := 'provider_evidence_rejected'; n_title := 'Verification evidence needs attention'; n_message := 'An administrator reviewed and declined one of your evidence records. Check the reviewer note.'; END IF;
    END IF;
  END IF;
  IF user_id IS NOT NULL AND n_type IS NOT NULL THEN
    INSERT INTO notifications (id, recipient_user_id, recipient_scope, notification_type, title, message, href, related_record_id) VALUES (gen_random_uuid(), user_id, scope, n_type, n_title, n_message, n_href, related_id);
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS provider_application_user_notifications ON provider_applications;
CREATE TRIGGER provider_application_user_notifications AFTER UPDATE OF status, verification_status ON provider_applications FOR EACH ROW EXECUTE FUNCTION mtaalink_notify_status_changes();
DROP TRIGGER IF EXISTS customer_request_user_notifications ON service_requests;
CREATE TRIGGER customer_request_user_notifications AFTER UPDATE OF status ON service_requests FOR EACH ROW EXECUTE FUNCTION mtaalink_notify_status_changes();
DROP TRIGGER IF EXISTS provider_evidence_user_notifications ON provider_verification_evidence;
CREATE TRIGGER provider_evidence_user_notifications AFTER UPDATE OF status ON provider_verification_evidence FOR EACH ROW EXECUTE FUNCTION mtaalink_notify_status_changes();

-- One-time inbox backfill for work that was already pending before migration 010.
INSERT INTO notifications
  (id, recipient_admin_id, recipient_scope, notification_type, title, message, href, related_record_id, created_at)
SELECT gen_random_uuid(), a.id, 'admin', 'provider_application_submitted',
       'New provider application needs review',
       LEFT(COALESCE(NULLIF(p.service_name, ''), p.business_name) || ' · ' || p.city || ', ' || p.country, 500),
       '/admin?application=' || p.id::text || '#applications', p.id, p.created_at
FROM admin_users a CROSS JOIN provider_applications p
WHERE a.is_active = TRUE AND p.status = 'pending'
UNION ALL
SELECT gen_random_uuid(), a.id, 'admin', 'customer_request_submitted',
       'New customer service request needs review',
       LEFT(sr.service_title || ' · ' || sr.city || ', ' || sr.country, 500),
       '/admin/requests?request=' || sr.id::text, sr.id, sr.created_at
FROM admin_users a CROSS JOIN service_requests sr
WHERE a.is_active = TRUE AND sr.status = 'pending_review'
UNION ALL
SELECT gen_random_uuid(), a.id, 'admin', 'provider_evidence_submitted',
       'Provider verification evidence needs review',
       LEFT(e.title, 500),
       '/admin?verification=' || e.application_id::text || '#verification', e.application_id, e.created_at
FROM admin_users a CROSS JOIN provider_verification_evidence e
WHERE a.is_active = TRUE AND e.source = 'provider_submitted' AND e.status = 'pending';
