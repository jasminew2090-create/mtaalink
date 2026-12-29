'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const authSource = fs.readFileSync(path.join(root, 'public/assets/js/auth.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'public/account.html'), 'utf8');

async function renderAccount(user) {
  const elements = new Map();
  const hiddenIds = new Set(['provider-status-row', 'verification-status-row', 'provider-leads-link', 'provider-apply-link']);
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      id, textContent: '', hidden: hiddenIds.has(id), disabled: false,
      addEventListener() {}, classList: { toggle() {} }
    });
    return elements.get(id);
  }
  const document = { body: { dataset: { authPage: 'account' } }, getElementById: element };
  const fetch = async () => ({ ok: true, async json() { return { user }; } });
  const window = { location: { replace() {} } };
  vm.runInNewContext(authSource, { document, fetch, window, console });
  await new Promise(resolve => setImmediate(resolve));
  return { get: element };
}

test('pending provider sees administrator-review wording and no lead access', async () => {
  const ui = await renderAccount({ displayName: 'Test', email: 'test@example.test', accountType: 'customer', providerStatus: 'pending', providerVerificationStatus: null });
  assert.equal(ui.get('provider-workspace-status').textContent, 'Your business application is awaiting administrator review.');
  assert.equal(ui.get('account-message').textContent, 'You can continue using customer features while we review your application.');
  assert.equal(ui.get('provider-leads-link').hidden, true);
  assert.equal(ui.get('provider-apply-link').hidden, true);
});

test('approved provider sees approved wording and matching-leads access', async () => {
  const ui = await renderAccount({ displayName: 'Test', email: 'test@example.test', accountType: 'customer', providerStatus: 'approved', providerVerificationStatus: null });
  assert.match(ui.get('provider-workspace-status').textContent, /application is approved/i);
  assert.equal(ui.get('provider-workspace-status').textContent, 'Your provider application is approved. You can now browse matching leads. Business verification is a separate review process.');
  assert.equal(ui.get('account-message').textContent, 'You can continue using customer features from the workspace above.');
  assert.equal(ui.get('provider-leads-link').hidden, false);
  assert.equal(ui.get('provider-apply-link').hidden, true);
});

test('rejected provider sees resubmission guidance and no lead access', async () => {
  const ui = await renderAccount({ displayName: 'Test', email: 'test@example.test', accountType: 'customer', providerStatus: 'rejected', providerVerificationStatus: null });
  assert.match(ui.get('provider-workspace-status').textContent, /not approved/i);
  assert.equal(ui.get('account-message').textContent, 'You can continue using customer features while you address the review feedback.');
  assert.equal(ui.get('provider-apply-link').hidden, false);
  assert.equal(ui.get('provider-leads-link').hidden, true);
});

test('account without a provider application is invited to apply using the same account', async () => {
  const ui = await renderAccount({ displayName: 'Test', email: 'test@example.test', accountType: 'customer', providerStatus: null, providerVerificationStatus: null });
  assert.match(ui.get('provider-workspace-status').textContent, /not submitted a provider application/i);
  assert.equal(ui.get('account-message').textContent, 'You can use customer features without applying as a provider.');
  assert.equal(ui.get('provider-apply-link').hidden, false);
  assert.equal(ui.get('provider-leads-link').hidden, true);
});

test('business verification remains separate for approved providers', async () => {
  const ui = await renderAccount({ displayName: 'Test', email: 'test@example.test', accountType: 'customer', providerStatus: 'approved', providerVerificationStatus: 'in_review' });
  assert.equal(ui.get('verification-status-row').hidden, false);
  assert.equal(ui.get('verification-status').textContent, 'in review');
  assert.match(ui.get('provider-workspace-status').textContent, /separate review process/i);
});

test('KES 100 pricing is separate from the status-dependent provider message', () => {
  assert.match(html, /class="provider-workspace-pricing"[^>]*>Browsing matching leads is free; each lead unlock costs KES 100./);
  assert.match(html, /id="provider-workspace-status"/);
});
