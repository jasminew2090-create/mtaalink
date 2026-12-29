'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const adminRoute = fs.readFileSync(path.join(root, 'src/routes/admin.js'), 'utf8');
const adminUi = fs.readFileSync(path.join(root, 'public/assets/js/admin.js'), 'utf8');

function verificationHistoryQuery() {
  const marker = 'const history = await pool.query(';
  const start = adminRoute.indexOf(marker);
  assert.notEqual(start, -1, 'verification history query should exist');
  const end = adminRoute.indexOf(');', start);
  assert.notEqual(end, -1, 'verification history query should close');
  return adminRoute.slice(start, end);
}

function verificationHistoryRenderer() {
  const marker = 'function renderVerificationHistory(records) {';
  const start = adminUi.indexOf(marker);
  const end = adminUi.indexOf('async function startVerificationReview', start);
  assert.ok(start >= 0 && end > start, 'verification history renderer should exist');
  return adminUi.slice(start, end);
}

test('verification history exposes a neutral email field for either actor type', () => {
  const query = verificationHistoryQuery();
  assert.match(query, /COALESCE\(a\.email,\s*u\.email\)\s+AS actor_email/);
  assert.match(query, /AS actor_type/);
});

test('administrator history UI labels provider and administrator actors using actor_email', () => {
  const renderer = verificationHistoryRenderer();
  assert.match(renderer, /record\.actor_type === 'provider'/);
  assert.match(renderer, /Provider submission[^\n]*record\.actor_email/);
  assert.match(renderer, /Administrator[^\n]*record\.actor_email/);
  assert.doesNotMatch(renderer, /record\.administrator_email/);
});
