'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'public/account.html'), 'utf8');
const authJs = fs.readFileSync(path.join(root, 'public/assets/js/auth.js'), 'utf8');
const authCss = fs.readFileSync(path.join(root, 'public/assets/css/auth.css'), 'utf8');

test('account page presents separate customer and provider workspaces', () => {
  assert.match(html, /id="customer-workspace-title"/);
  assert.match(html, /id="provider-workspace-title"/);
  assert.match(html, /CUSTOMER WORKSPACE/);
  assert.match(html, /PROVIDER WORKSPACE/);
});

test('customer workspace clearly says customer use is free and offers service actions', () => {
  assert.match(html, /Customers do not pay MtaaLink/);
  assert.match(html, /href="\/search"[^>]*>Find a service</);
  assert.match(html, /href="\/(?:request-service(?:\.html)?)"[^>]*>Request a service</);
});

test('provider workspace explains approval and the KES 100 lead unlock price', () => {
  assert.match(html, /Administrator approval is required/);
  assert.match(html, /Browsing matching leads is free/);
  assert.match(html, /lead unlock costs KES 100/);
  assert.match(html, /no subscription or commission at launch/i);
});

test('provider application and business verification remain separate status fields', () => {
  assert.match(html, /id="provider-status-row"/);
  assert.match(html, /id="verification-status-row"/);
  assert.match(authJs, /providerVerificationStatus/);
  assert.match(authJs, /Business verification is a separate review process/);
});

test('only approved providers are shown the matching-leads action', () => {
  const approvedBlock = authJs.indexOf("if (status === 'approved') {");
  const applyBlock = authJs.indexOf("if (status === 'rejected' || !status)");
  assert.notEqual(approvedBlock, -1);
  assert.ok(authJs.indexOf('provider-leads-link', approvedBlock) > approvedBlock);
  assert.ok(applyBlock > approvedBlock);
});

test('accounts without a provider application can apply from the same account', () => {
  assert.ok(authJs.includes("if (status === 'rejected' || !status)"));
  assert.match(html, /href="\/join"/);
});

test('responsive styling is present for both account workspaces', () => {
  assert.match(authCss, /MTAALINK ACCOUNT WORKSPACES/);
  assert.match(authCss, /\.account-workspaces/);
  assert.match(authCss, /@media\(max-width:600px\)/);
});
