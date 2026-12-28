'use strict';

const isProduction = process.env.NODE_ENV === 'production';
const isTest = process.env.NODE_ENV === 'test';
const hasDatabaseUrl = Boolean(process.env.DATABASE_URL?.trim());

if (isProduction && !hasDatabaseUrl) {
  throw new Error('DATABASE_URL is required in production.');
}

// Use PostgreSQL whenever a database URL is explicitly configured,
// including local development. Automated tests remain isolated.
if (hasDatabaseUrl && !isTest) {
  module.exports = require('./postgres-store');
} else {
  module.exports = require('./json-store');
}
