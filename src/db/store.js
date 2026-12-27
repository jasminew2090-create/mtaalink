'use strict';

if (process.env.NODE_ENV === 'production') {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required in production.');
  }

  module.exports = require('./postgres-store');
} else {
  module.exports = require('./json-store');
}
