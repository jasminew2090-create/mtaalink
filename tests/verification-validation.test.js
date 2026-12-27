'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  evidenceSchema,
  evidenceDecisionSchema,
  verificationDecisionSchema
} = require('../src/validation/verification');

const validEvidence = {
  evidenceType: 'business_registration',
  title: 'Business registration certificate',
  description: 'Registration details supplied for review.',
  source: 'provider_submitted'
};

test('valid evidence metadata is accepted and trimmed', () => {
  const result = evidenceSchema.safeParse({
    ...validEvidence,
    title: '  Business registration certificate  '
  });

  assert.equal(result.success, true);
  assert.equal(result.data.title, 'Business registration certificate');
});

test('evidence rejects unsupported source values', () => {
  const result = evidenceSchema.safeParse({
    ...validEvidence,
    source: 'unverified_claim'
  });

  assert.equal(result.success, false);
});

test('third-party references do not imply independent confirmation', () => {
  assert.equal(
    evidenceSchema.safeParse({
      ...validEvidence,
      source: 'third_party_reference'
    }).success,
    true
  );

  assert.equal(
    evidenceSchema.safeParse({
      ...validEvidence,
      source: 'third_party_confirmed'
    }).success,
    false
  );
});

test('evidence rejects unexpected properties', () => {
  const result = evidenceSchema.safeParse({
    ...validEvidence,
    admin: true
  });

  assert.equal(result.success, false);
});

test('evidence rejects descriptions that are too short', () => {
  const result = evidenceSchema.safeParse({
    ...validEvidence,
    description: 'Too short'
  });

  assert.equal(result.success, false);
});

test('evidence decisions require a reason when rejecting evidence', () => {
  assert.equal(
    evidenceDecisionSchema.safeParse({ status: 'rejected' }).success,
    false
  );

  assert.equal(
    evidenceDecisionSchema.safeParse({
      status: 'rejected',
      note: 'Insufficient supporting information.'
    }).success,
    true
  );
});

test('evidence decisions reject unexpected properties', () => {
  assert.equal(
    evidenceDecisionSchema.safeParse({
      status: 'accepted',
      override: true
    }).success,
    false
  );
});

test('final verification decisions require a meaningful note', () => {
  assert.equal(
    verificationDecisionSchema.safeParse({
      status: 'verified',
      note: 'OK'
    }).success,
    false
  );

  assert.equal(
    verificationDecisionSchema.safeParse({
      status: 'verified',
      note: 'All required evidence has been reviewed.'
    }).success,
    true
  );
});
