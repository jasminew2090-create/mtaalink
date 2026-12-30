'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const root = path.join(__dirname, '..');
const port = 43127;
const base = `http://127.0.0.1:${port}`;
let server;

before(async () => {
  server = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: { ...process.env, NODE_ENV: 'test', DATABASE_URL: '', PORT: String(port) },
    stdio: 'ignore'
  });

  for (let i = 0; i < 50; i++) {
    if (server.exitCode !== null) throw new Error('Test server exited unexpectedly.');
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error('Test server did not start within 10 seconds.');
});

after(() => {
  if (server && server.exitCode === null) server.kill();
});

test('health endpoint returns application status', async () => {
  const response = await fetch(`${base}/api/health`);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.status, 'ok');
  assert.equal(body.application, 'MtaaLink');
  assert.ok(['json', 'postgresql'].includes(body.storage));
  assert.equal(
    body.database,
    body.storage === 'postgresql' ? 'connected' : 'not_used'
  );
});

test('provider category endpoint returns examples and states they are suggestions only', async () => {
  const response = await fetch(`${base}/api/providers/categories`);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.categories.length, 6);
  assert.equal(body.suggestionsOnly, true);
  assert.ok(body.categories.includes('home-services'));
});

test('invalid provider application is rejected', async () => {
  const response = await fetch(`${base}/api/provider-applications`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({})
  });
  const body = await response.json();
  assert.equal(response.status, 400);
  assert.ok(Array.isArray(body.fields));
  assert.ok(body.fields.some(field => field.field === 'email'));
});

test('unknown API route returns JSON 404', async () => {
  const response = await fetch(`${base}/api/not-a-real-route`);
  const body = await response.json();
  assert.equal(response.status, 404);
  assert.equal(body.error, 'Route not found.');
});

test('provider registration page is served', async () => {
  const response = await fetch(`${base}/join`);
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /join-form/);
  assert.match(html, /join-title/);
  assert.match(html, /Create your MtaaLink account and add your business/);
});


test('admin dashboard is served at /admin', async () => {
  const response = await fetch(`${base}/admin`);
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /MtaaLink Admin/);
  assert.match(html, /login-form/);
  assert.match(html, /dashboard-view/);
  assert.match(html, /noindex, nofollow/);
});

test('customer request workspace uses the shared admin shell', async () => {
  const response = await fetch(`${base}/admin/requests`);
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /noindex,nofollow/);
  assert.match(html, /class="dashboard-layout admin-requests-layout"/);
  assert.match(html, /href="\/admin#applications"/);
  assert.match(html, /href="\/admin#verification"/);
  assert.match(html, /aria-current="page"/);
  assert.match(html, /id="admin-request-list"/);
  assert.equal(html.toLowerCase().split('</body>').length - 1, 1);
});

test('admin stylesheet is served', async () => {
  const response = await fetch(`${base}/assets/css/admin.css`);
  const css = await response.text();

  assert.equal(response.status, 200);
  assert.match(css, /\.dashboard-layout/);
  assert.match(css, /\.admin-navigation/);
  assert.match(css, /grid-column:1\/-1/);
  assert.match(css, /@media/);
});

test('admin JavaScript is served', async () => {
  const response = await fetch(`${base}/assets/js/admin.js`);
  const javascript = await response.text();

  assert.equal(response.status, 200);
  assert.match(javascript, /restoreSession/);
  assert.match(javascript, /submitDecision/);
  assert.ok(javascript.includes('function switchWorkspace(name, loadData = true)'));
  assert.ok(javascript.includes("name === 'verification' && loadData"));
  assert.equal(javascript.split('const initialWorkspace = restoreInitialWorkspace();').length - 1, 2);
  assert.ok(javascript.includes("window.location.hash === '#verification'"));
});


test('customer request dashboard script is served', async () => {
  const response = await fetch(`${base}/assets/js/admin-requests.js`);
  const javascript = await response.text();

  assert.equal(response.status, 200);
  assert.match(javascript, /requestSequence/);
  assert.match(javascript, /admin-request-admin-email/);
  assert.match(javascript, /aria-pressed/);
});

test('public customer login page is served', async () => {
  const response = await fetch(`${base}/login`);
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /id=\"login-form\"/);
  assert.match(html, /href=\"\/register\"/);
});

test('public customer registration page is served', async () => {
  const response = await fetch(`${base}/register`);
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /id=\"register-form\"/);
  assert.match(html, /minlength=\"12\"/);
});

test('public account page is served without embedding account data', async () => {
  const response = await fetch(`${base}/account`);
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /id=\"account-title\"/);
  assert.match(html, /Add your business/);
  assert.match(html, /noindex, nofollow/);
});

test('public account API rejects requests without a session', async () => {
  const response = await fetch(`${base}/api/auth/me`);
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('public provider directory endpoint returns a paginated approved listing', async () => {
  const response = await fetch(`${base}/api/providers?page=1`);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.ok(Array.isArray(body.providers));
  assert.ok(body.pagination);
  assert.equal(body.pagination.page, 1);
  assert.equal(body.pagination.limit, 12);
  assert.equal(typeof body.pagination.total, 'number');
});

test('public provider directory accepts custom category filters', async () => {
  const response = await fetch(`${base}/api/providers?category=photography`);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.ok(Array.isArray(body.providers));
});

test('public search page serves the interactive directory', async () => {
  const response = await fetch(`${base}/search`);
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /id="provider-results"/);
  assert.ok(html.includes('/assets/js/search.js'));
});
