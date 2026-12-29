'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const migrationsDir = path.join(__dirname, '..', 'src', 'db', 'migrations');
const migrationName = '009_provider_verification_submissions.sql';

test('provider verification migration follows the already deployed migrations', () => {
  const names = fs.readdirSync(migrationsDir).filter(name => /^\d+_[a-z0-9_-]+\.sql$/.test(name)).sort();
  assert.ok(names.includes('007_paystack_webhook_queue.sql'));
  assert.ok(names.includes('008_service_request_consent.sql'));
  assert.ok(names.includes(migrationName));
  assert.ok(!names.includes('007_provider_verification_submissions.sql'));
  assert.ok(names.indexOf(migrationName) > names.indexOf('008_service_request_consent.sql'));
});

test('provider verification migration preserves separate evidence and audit actors', () => {
  const sql = fs.readFileSync(path.join(migrationsDir, migrationName), 'utf8');
  assert.match(sql, /submitted_by_user_id UUID REFERENCES marketplace_users\(id\)/);
  assert.match(sql, /marketplace_user_id UUID REFERENCES marketplace_users\(id\)/);
  assert.match(sql, /provider_verification_evidence_actor_check/);
  assert.match(sql, /provider_verification_history_actor_check/);
  assert.match(sql, /evidence_submitted/);
});
