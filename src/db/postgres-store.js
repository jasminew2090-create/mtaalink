'use strict';

const crypto = require('crypto');
const pool = require('./pool');

async function submitApplication(application) {
  const id = crypto.randomUUID();

  try {
    const result = await pool.query(
      `INSERT INTO provider_applications
       (id, business_name, contact_name, email, phone, country,
        city, category, description, website)
       VALUES ($1,$2,$3,LOWER($4),$5,$6,$7,$8,$9,$10)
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

module.exports = { submitApplication };
