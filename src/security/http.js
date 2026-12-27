'use strict';

const SESSION_COOKIE = process.env.NODE_ENV === 'production'
  ? '__Host-mtaalink_admin'
  : 'mtaalink_admin';

const SESSION_MAX_AGE = 8 * 60 * 60;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

function getSessionToken(req) {
  const cookieHeader = req.headers.cookie || '';

  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;

    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();

    if (name === SESSION_COOKIE && /^[a-f0-9]{64}$/.test(value)) {
      return value;
    }
  }

  return null;
}

function hasValidOrigin(req) {
  const configuredOrigin = process.env.APP_ORIGIN;

  if (!configuredOrigin || !req.headers.origin) {
    return false;
  }

  try {
    const expected = new URL(configuredOrigin);

    if (
      expected.origin !== configuredOrigin ||
      (IS_PRODUCTION && expected.protocol !== 'https:')
    ) {
      return false;
    }

    return req.headers.origin === expected.origin;
  } catch {
    return false;
  }
}

function setSessionCookie(res, token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
    throw new Error('Invalid session token.');
  }

  const attributes = [
    `${SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${SESSION_MAX_AGE}`
  ];

  if (IS_PRODUCTION) attributes.push('Secure');

  res.setHeader('Set-Cookie', attributes.join('; '));
}

function clearSessionCookie(res) {
  const attributes = [
    `${SESSION_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=0'
  ];

  if (IS_PRODUCTION) attributes.push('Secure');

  res.setHeader('Set-Cookie', attributes.join('; '));
}

function preventCaching(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
}

module.exports = {
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  getSessionToken,
  hasValidOrigin,
  setSessionCookie,
  clearSessionCookie,
  preventCaching
};
