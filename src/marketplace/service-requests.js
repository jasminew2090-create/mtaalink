'use strict';
const crypto = require('crypto');

function createServiceRequestService({ getPool = () => require('../db/pool') } = {}) {
  async function createRequest({
    user, phone, serviceTitle, category, description, city, country,
    contactSharingConsent, contactSharingConsentVersion, contactSharingConsentText
  }) {
    if (contactSharingConsent !== true ||
        !contactSharingConsentVersion ||
        !contactSharingConsentText) {
      const error = new Error('Contact-sharing consent is required.');
      error.statusCode = 400;
      throw error;
    }

    const result = await getPool().query(
      `INSERT INTO service_requests
         (id, customer_user_id, contact_name, contact_email, contact_phone,
          service_title, category, description, city, country,
          contact_sharing_consent, contact_sharing_consent_version,
          contact_sharing_consent_text, contact_sharing_consented_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,TRUE,$11,$12,NOW())
       RETURNING id, service_title AS "serviceTitle", category, description,
                 city, country, status, created_at AS "createdAt"`,
      [crypto.randomUUID(), user.id, user.displayName, user.email, phone,
        serviceTitle, category, description, city, country,
        contactSharingConsentVersion, contactSharingConsentText]
    );
    return result.rows[0];
  }

  async function listCustomerRequests(userId) {
    const result = await getPool().query(
      `SELECT id, service_title AS "serviceTitle", category, description,
              city, country, status, review_note AS "reviewNote",
              created_at AS "createdAt"
       FROM service_requests WHERE customer_user_id = $1
       ORDER BY created_at DESC, id DESC LIMIT 50`,
      [userId]
    );
    return result.rows;
  }

  async function listAdminRequests({ status = 'pending_review', search = '', limit = 25, offset = 0 }) {
    const conditions = [];
    const values = [];
    if (status !== 'all') {
      values.push(status);
      conditions.push(`status = $${values.length}`);
    }
    if (search) {
      values.push(`%${search}%`);
      const p = `$${values.length}`;
      conditions.push(`(service_title ILIKE ${p} OR contact_name ILIKE ${p} OR contact_email ILIKE ${p} OR contact_phone ILIKE ${p} OR city ILIKE ${p} OR country ILIKE ${p})`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const pool = getPool();
    const count = await pool.query(`SELECT COUNT(*)::int AS total FROM service_requests ${where}`, values);
    const rows = await pool.query(
      `SELECT id, contact_name, contact_email, contact_phone, service_title,
              category, description, city, country, status, review_note, created_at
       FROM service_requests ${where}
       ORDER BY created_at DESC, id DESC
       LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, limit, offset]
    );
    return { requests: rows.rows, total: count.rows[0].total };
  }

  async function getAdminRequest(requestId) {
    const result = await getPool().query(
      `SELECT id, contact_name, contact_email, contact_phone, service_title, category, description, city, country, status, review_note, created_at
       FROM service_requests WHERE id = $1 LIMIT 1`, [requestId]
    );
    return result.rows[0] || null;
  }

  async function reviewRequest({ requestId, adminId, status, note = '' }) {
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(
        'SELECT id, status FROM service_requests WHERE id = $1 FOR UPDATE',
        [requestId]
      );
      if (!current.rowCount) {
        const error = new Error('Service request not found.'); error.statusCode = 404; throw error;
      }
      if (current.rows[0].status !== 'pending_review') {
        const error = new Error('This service request has already been reviewed.'); error.statusCode = 409; throw error;
      }
      const updated = await client.query(
        `UPDATE service_requests
         SET status = $1, review_note = $2, reviewed_by = $3,
             reviewed_at = NOW(), updated_at = NOW()
         WHERE id = $4 RETURNING id, status, reviewed_at`,
        [status, note || null, adminId, requestId]
      );
      await client.query(
        `INSERT INTO admin_audit_log (id, admin_user_id, action, application_id, metadata)
         VALUES ($1, $2, $3, NULL, $4::jsonb)`,
        [crypto.randomUUID(), adminId, `service_request_${status}`,
          JSON.stringify({ serviceRequestId: requestId, note: note || null })]
      );
      await client.query('COMMIT');
      return updated.rows[0];
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch {}
      throw error;
    } finally { client.release(); }
  }


  function redactLeadDescription(value) {
    let description = String(value || '');
    description = description.replace(/https?:\/\/(?:wa\.me|api\.whatsapp\.com)\/[^\s]+/gi, '[contact link hidden]');
    description = description.replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[email hidden]');
    description = description.replace(/\+?\d[\d\s().-]{5,}\d/g, match => {
      const digits = match.replace(/\D/g, '');
      return digits.length >= 7 && digits.length <= 15 ? '[phone hidden]' : match;
    });
    return description.slice(0, 1500);
  }

  async function listProviderLeads(providerUserId) {
    const pool = getPool();
    const providerResult = await pool.query(
      `SELECT business_name AS "businessName", service_name AS "serviceName", city, country, category
       FROM provider_applications
       WHERE account_user_id = $1 AND status = 'approved'
       ORDER BY created_at DESC, id DESC
       LIMIT 1`,
      [providerUserId]
    );

    if (!providerResult.rowCount) {
      return { provider: null, leads: [] };
    }

    const provider = providerResult.rows[0];

    const leadResult = await pool.query(
      `SELECT sr.id,
              sr.service_title AS "serviceTitle",
              sr.category,
              sr.description,
              sr.city,
              sr.country,
              sr.created_at AS "createdAt",
              EXISTS (
                SELECT 1 FROM provider_lead_unlocks plu
                WHERE plu.provider_user_id = $1 AND plu.service_request_id = sr.id
              ) AS "isUnlocked"
       FROM service_requests sr
       WHERE sr.status = 'approved'
         AND sr.expires_at > NOW()
         AND sr.contact_sharing_consent = TRUE
         AND LOWER(sr.category) = LOWER($2)
         AND LOWER(sr.city) = LOWER($3)
         AND LOWER(sr.country) = LOWER($4)
       ORDER BY sr.created_at DESC, sr.id DESC
       LIMIT 50`,
      [providerUserId, provider.category, provider.city, provider.country]
    );

    return {
      provider,
      leads: leadResult.rows.map(lead => ({
        ...lead,
        description: redactLeadDescription(lead.description)
      }))
    };
  }

  async function unlockProviderLead(providerUserId, requestId) {
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const providerResult = await client.query(
        `SELECT category, city, country FROM provider_applications
         WHERE account_user_id = $1 AND status = 'approved'
         ORDER BY created_at DESC, id DESC LIMIT 1`, [providerUserId]
      );
      if (!providerResult.rowCount) {
        const error = new Error('An approved provider business is required.'); error.statusCode = 403; throw error;
      }
      const provider = providerResult.rows[0];
      const leadResult = await client.query(
        `SELECT id FROM service_requests
         WHERE id = $1 AND status = 'approved' AND expires_at > NOW()
           AND contact_sharing_consent = TRUE
           AND LOWER(category) = LOWER($2) AND LOWER(city) = LOWER($3) AND LOWER(country) = LOWER($4)
         FOR SHARE`, [requestId, provider.category, provider.city, provider.country]
      );
      if (!leadResult.rowCount) {
        const error = new Error('This opportunity is no longer available to your business.'); error.statusCode = 404; throw error;
      }
      await client.query(
        `INSERT INTO provider_wallets (provider_user_id) VALUES ($1)
         ON CONFLICT (provider_user_id) DO NOTHING`, [providerUserId]
      );
      const walletResult = await client.query(
        'SELECT credits, status, hold_reason FROM provider_wallets WHERE provider_user_id = $1 FOR UPDATE', [providerUserId]
      );
      const wallet = walletResult.rows[0];
      if (wallet.status !== 'active') {
        const error = new Error('Your wallet is temporarily on hold. Contact MtaaLink support before unlocking more leads.'); error.statusCode = 423; throw error;
      }
      const existing = await client.query(
        'SELECT id FROM provider_lead_unlocks WHERE provider_user_id = $1 AND service_request_id = $2',
        [providerUserId, requestId]
      );
      if (existing.rowCount) {
        await client.query('COMMIT');
        return { unlocked: true, alreadyUnlocked: true, credits: wallet.credits };
      }
      if (wallet.credits < 1) {
        const error = new Error('You need at least one lead credit to unlock this contact.'); error.statusCode = 402; throw error;
      }
      const updated = await client.query(
        `UPDATE provider_wallets SET credits = credits - 1, updated_at = NOW()
         WHERE provider_user_id = $1 AND credits >= 1 RETURNING credits`, [providerUserId]
      );
      if (!updated.rowCount) {
        const error = new Error('Insufficient lead credits.'); error.statusCode = 402; throw error;
      }
      const ledgerId = crypto.randomUUID();
      await client.query(
        `INSERT INTO provider_wallet_ledger
         (id, provider_user_id, entry_type, credits_delta, service_request_id, description)
         VALUES ($1,$2,'lead_unlock',-1,$3,$4)`,
        [ledgerId, providerUserId, requestId, 'Unlocked an approved service request']
      );
      await client.query(
        `INSERT INTO provider_lead_unlocks
         (id, provider_user_id, service_request_id, ledger_id, credits_spent)
         VALUES ($1,$2,$3,$4,1)`,
        [crypto.randomUUID(), providerUserId, requestId, ledgerId]
      );
      await client.query('COMMIT');
      return { unlocked: true, alreadyUnlocked: false, credits: updated.rows[0].credits };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { client.release(); }
  }

  async function getUnlockedLeadContact(providerUserId, requestId) {
    const result = await getPool().query(
      `SELECT sr.contact_name AS "contactName", sr.contact_email AS "contactEmail",
              sr.contact_phone AS "contactPhone", sr.service_title AS "serviceTitle"
       FROM provider_lead_unlocks plu
       INNER JOIN service_requests sr ON sr.id = plu.service_request_id
       INNER JOIN provider_applications pa ON pa.account_user_id = plu.provider_user_id AND pa.status = 'approved'
       WHERE plu.provider_user_id = $1 AND plu.service_request_id = $2
         AND sr.contact_sharing_consent = TRUE
       LIMIT 1`, [providerUserId, requestId]
    );
    if (!result.rowCount) {
      const error = new Error('Unlock this lead with one credit before viewing customer contact details.'); error.statusCode = 403; throw error;
    }
    return result.rows[0];
  }

  return { createRequest, listCustomerRequests, listAdminRequests, getAdminRequest, reviewRequest, listProviderLeads, unlockProviderLead, getUnlockedLeadContact };
}
const defaultService = createServiceRequestService();
module.exports = {
  createServiceRequestService,
  createRequest: defaultService.createRequest,
  listCustomerRequests: defaultService.listCustomerRequests,
  listAdminRequests: defaultService.listAdminRequests,
  getAdminRequest: defaultService.getAdminRequest,
  reviewRequest: defaultService.reviewRequest,
  listProviderLeads: defaultService.listProviderLeads,
  unlockProviderLead: defaultService.unlockProviderLead,
  getUnlockedLeadContact: defaultService.getUnlockedLeadContact
};
