'use strict';

const crypto = require('crypto');
const pool = require('./pool');

async function submitApplication(application) {
  const id = crypto.randomUUID();

  try {
    const result = await pool.query(
      `INSERT INTO provider_applications
       (id, business_name, contact_name, email, phone, country,
        city, category, service_name, description, website)
       VALUES ($1,$2,$3,LOWER($4),$5,$6,$7,$8,$9,$10,$11)
       RETURNING id, status, created_at`,
      [
        id,
        application.businessName,
        application.contactName,
        application.email,
        application.phone,
        application.country,
        application.city,
        application.category,
        application.serviceName || application.businessName,
        application.description,
        application.website || ''
      ]
    );

    const record = result.rows[0];

    return {
      id: record.id,
      status: record.status,
      createdAt: record.created_at
    };
  } catch (error) {
    if (error.code === '23505' && error.constraint === 'provider_applications_active_email_unique') {
      const duplicate = new Error(
        'An application already exists for this email.'
      );
      duplicate.code = 'DUPLICATE_APPLICATION';
      throw duplicate;
    }

    throw error;
  }
}


async function listApprovedProviders({ query = '', category = '', location = '', limit = 12, offset = 0 }) {
  const values = [`%${query}%`, category, `%${location}%`];
  const where = `status = 'approved'
    AND ($2 = '' OR LOWER(category) = LOWER($2))
    AND ($1 = '%%' OR business_name ILIKE $1 OR service_name ILIKE $1 OR description ILIKE $1 OR category ILIKE $1 OR city ILIKE $1 OR country ILIKE $1)
    AND ($3 = '%%' OR city ILIKE $3 OR country ILIKE $3)`;
  const count = await pool.query(
    `SELECT COUNT(*)::int AS total FROM provider_applications WHERE ${where}`, values
  );
  const result = await pool.query(
    `SELECT id, business_name AS "businessName", city, country, category,
            service_name AS "serviceName", description, website,
            COALESCE(verification_status, 'unverified') AS "verificationStatus"
     FROM provider_applications WHERE ${where}
     ORDER BY CASE WHEN verification_status = 'verified' THEN 0 ELSE 1 END,
              business_name ASC, id ASC
     LIMIT $4 OFFSET $5`,
    [...values, limit, offset]
  );
  return { providers: result.rows, total: count.rows[0].total };
}

module.exports = { submitApplication, listApprovedProviders };
