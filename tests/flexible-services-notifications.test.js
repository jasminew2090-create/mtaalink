'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('provider and customer APIs no longer enforce the original six-category enum', () => {
  assert.doesNotMatch(read('src/routes/providers.js'), /category:\s*z\.enum\(categories\)/);
  assert.doesNotMatch(read('src/routes/auth.js'), /category:\s*z\.enum\(categories\)/);
  assert.doesNotMatch(read('src/routes/service-requests.js'), /category:\s*z\.enum\(categories\)/);
});

test('custom service names are stored, searchable and included in public safe fields', () => {
  assert.match(read('src/db/migrations/010_flexible_services_notifications.sql'), /ADD COLUMN IF NOT EXISTS service_name/);
  assert.match(read('src/db/postgres-store.js'), /service_name AS "serviceName"/);
  assert.match(read('src/db/postgres-store.js'), /service_name ILIKE/);
  assert.match(read('src/db/json-store.js'), /record\.serviceName/);
});

test('notifications use separate admin and account recipients and record read actors', () => {
  const migration = read('src/db/migrations/010_flexible_services_notifications.sql');
  assert.match(migration, /recipient_admin_id/);
  assert.match(migration, /recipient_user_id/);
  assert.match(migration, /read_by_admin_id/);
  assert.match(migration, /read_by_user_id/);
  assert.match(migration, /read_at IS NULL AND read_by_admin_id IS NULL AND read_by_user_id IS NULL/);
  assert.match(migration, /read_by_admin_id IS NOT NULL AND read_by_admin_id = recipient_admin_id/);
  assert.match(migration, /read_by_user_id IS NOT NULL AND read_by_user_id = recipient_user_id/);
  assert.match(migration, /FROM admin_users a CROSS JOIN provider_applications p/);
  assert.match(migration, /p.status = 'pending'/);
  assert.match(migration, /FROM admin_users a CROSS JOIN service_requests sr/);
  assert.match(migration, /sr.status = 'pending_review'/);
  assert.match(migration, /FROM admin_users a CROSS JOIN provider_verification_evidence e/);
  assert.match(migration, /e.source = 'provider_submitted' AND e.status = 'pending'/);
  assert.match(read('src/routes/admin.js'), /WHERE id = \$2 AND recipient_admin_id = \$1/);
  assert.match(read('src/routes/auth.js'), /WHERE id = \$2 AND recipient_user_id = \$1/);
});

test('provider application forms explicitly invite any legitimate business type', () => {
  const html = read('public/join.html');
  assert.match(html, /type="text" list="category-suggestions"/);
  assert.match(html, /id="serviceName"/);
  assert.match(html, /suggestions, not a fixed list/);
});
