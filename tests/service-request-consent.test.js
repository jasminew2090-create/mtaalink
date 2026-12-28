'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createServiceRequestService } = require('../src/marketplace/service-requests');

const user = {
  id: '550e8400-e29b-41d4-a716-446655440001',
  displayName: 'Test Customer',
  email: 'customer@example.test'
};
const disclosure = 'I agree that, after MtaaLink reviews my request, my name, phone number and email address may be shared with an approved provider who spends a lead credit to unlock my request, so they can contact me about the job.';
const base = {
  user,
  phone: '+254700000000',
  serviceTitle: 'Deep cleaning for a two-bedroom home',
  category: 'cleaning',
  description: 'I need a full deep clean of a two-bedroom apartment, including the kitchen and bathrooms.',
  city: 'Nairobi',
  country: 'Kenya',
  contactSharingConsent: true,
  contactSharingConsentVersion: 'contact-sharing-v2',
  contactSharingConsentText: disclosure
};

test('request creation rejects missing consent before database write', async () => {
  let calls = 0;
  const service = createServiceRequestService({
    getPool: () => ({ async query() { calls++; return { rows: [] }; } })
  });

  await assert.rejects(
    service.createRequest({ ...base, contactSharingConsent: false }),
    error => error.statusCode === 400
  );
  assert.equal(calls, 0);
});

test('request creation persists consent version, disclosure and server timestamp', async () => {
  let captured;
  const service = createServiceRequestService({
    getPool: () => ({
      async query(sql, values) {
        captured = { sql, values };
        return { rows: [{ id: 'request-1', status: 'pending_review' }] };
      }
    })
  });

  const result = await service.createRequest(base);

  assert.equal(result.id, 'request-1');
  assert.match(captured.sql, /contact_sharing_consent/);
  assert.match(captured.sql, /contact_sharing_consent_version/);
  assert.match(captured.sql, /contact_sharing_consent_text/);
  assert.match(captured.sql, /contact_sharing_consented_at/);
  assert.match(captured.sql, /NOW\(\)/);
  assert.equal(captured.values.at(-2), 'contact-sharing-v2');
  assert.equal(captured.values.at(-1), disclosure);
});

test('unlocked contact lookup requires recorded contact-sharing consent', async () => {
  let captured;
  const service = createServiceRequestService({
    getPool: () => ({
      async query(sql, values) {
        captured = { sql, values };
        return { rowCount: 1, rows: [{ contactPhone: '+254700000000' }] };
      }
    })
  });

  const contact = await service.getUnlockedLeadContact(
    '550e8400-e29b-41d4-a716-446655440002',
    '550e8400-e29b-41d4-a716-446655440003'
  );

  assert.equal(contact.contactPhone, '+254700000000');
  assert.match(captured.sql, /sr\.contact_sharing_consent = TRUE/);
});
