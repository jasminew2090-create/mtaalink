'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  SESSION_COOKIE,
  getSessionToken,
  hasValidOrigin,
  setSessionCookie,
  clearSessionCookie,
  preventCaching
} = require('../src/security/http');

function responseMock() {
  const headers = {};
  return {
    headers,
    setHeader(name, value) {
      headers[name] = value;
    }
  };
}

test('session cookie uses the expected development name', () => {
  assert.equal(SESSION_COOKIE, 'mtaalink_admin');
});

test('session token is extracted only from a valid cookie', () => {
  const token = 'a'.repeat(64);
  assert.equal(
    getSessionToken({ headers: { cookie: `other=value; mtaalink_admin=${token}` } }),
    token
  );
  assert.equal(
    getSessionToken({ headers: { cookie: 'mtaalink_admin=invalid' } }),
    null
  );
  assert.equal(getSessionToken({ headers: {} }), null);
});

test('Origin must exactly match the configured application origin', () => {
  process.env.APP_ORIGIN = 'http://localhost:3000';

  assert.equal(
    hasValidOrigin({ headers: { origin: 'http://localhost:3000' } }),
    true
  );
  assert.equal(
    hasValidOrigin({ headers: { origin: 'http://localhost:3000.evil.test' } }),
    false
  );
  assert.equal(hasValidOrigin({ headers: {} }), false);

  delete process.env.APP_ORIGIN;
});

test('session cookie is HttpOnly and SameSite Strict', () => {
  const res = responseMock();
  setSessionCookie(res, 'b'.repeat(64));

  assert.match(res.headers['Set-Cookie'], /HttpOnly/);
  assert.match(res.headers['Set-Cookie'], /SameSite=Strict/);
  assert.match(res.headers['Set-Cookie'], /Path=\//);
  assert.match(res.headers['Set-Cookie'], /Max-Age=28800/);
  assert.doesNotMatch(res.headers['Set-Cookie'], /Domain=/);
});

test('invalid session tokens cannot be placed in cookies', () => {
  assert.throws(
    () => setSessionCookie(responseMock(), 'not-a-token'),
    /Invalid session token/
  );
});

test('logout clears the session cookie', () => {
  const res = responseMock();
  clearSessionCookie(res);

  assert.match(res.headers['Set-Cookie'], /Max-Age=0/);
  assert.match(res.headers['Set-Cookie'], /HttpOnly/);
});

test('admin responses can be marked as non-cacheable', () => {
  const res = responseMock();
  preventCaching(res);

  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.equal(res.headers.Pragma, 'no-cache');
});


test('production session cookie uses secure host-only attributes', () => {
  const { execFileSync } = require('node:child_process');
  const path = require('node:path');

  const script = `
    process.env.NODE_ENV = 'production';
    process.env.APP_ORIGIN = 'https://mtaalink-y08r.onrender.com';

    const security = require('./src/security/http');
    const response = {
      headers: {},
      setHeader(name, value) {
        this.headers[name] = value;
      }
    };

    security.setSessionCookie(response, 'c'.repeat(64));

    process.stdout.write(JSON.stringify({
      cookie: response.headers['Set-Cookie'],
      accepted: security.hasValidOrigin({
        headers: { origin: process.env.APP_ORIGIN }
      }),
      rejected: security.hasValidOrigin({
        headers: { origin: 'http://localhost:3000' }
      })
    }));
  `;

  const output = execFileSync(process.execPath, ['-e', script], {
    cwd: path.join(__dirname, '..'),
    encoding: 'utf8'
  });

  const result = JSON.parse(output);

  assert.match(result.cookie, /^__Host-mtaalink_admin=/);
  assert.match(result.cookie, /Secure/);
  assert.match(result.cookie, /HttpOnly/);
  assert.match(result.cookie, /SameSite=Strict/);
  assert.match(result.cookie, /Path=\//);
  assert.doesNotMatch(result.cookie, /Domain=/);
  assert.equal(result.accepted, true);
  assert.equal(result.rejected, false);
});
