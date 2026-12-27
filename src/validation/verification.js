'use strict';

const { z } = require('zod');

const evidenceSchema = z.object({
  evidenceType: z.enum([
    'business_registration',
    'operating_address',
    'contact_ownership',
    'professional_license',
    'insurance',
    'website_presence',
    'other'
  ]),
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().min(10).max(1000),
  source: z.enum([
    'provider_submitted',
    'admin_checked',
    'third_party_reference'
  ])
}).strict();

const evidenceDecisionSchema = z.object({
  status: z.enum(['accepted', 'rejected']),
  note: z.string().trim().max(1000).optional()
}).strict().superRefine((data, context) => {
  if (data.status === 'rejected' && (!data.note || data.note.length < 10)) {
    context.addIssue({
      code: 'custom',
      path: ['note'],
      message: 'A rejection reason of at least 10 characters is required.'
    });
  }
});

const verificationDecisionSchema = z.object({
  status: z.enum(['verified', 'rejected']),
  note: z.string().trim().min(10).max(1000)
}).strict();

module.exports = {
  evidenceSchema,
  evidenceDecisionSchema,
  verificationDecisionSchema
};
