'use strict';

const fs = require('fs/promises');
const path = require('path');
const pool = require('./pool');

async function migrate() {
  const client = await pool.connect();

  try {
    await client.query('SELECT pg_advisory_lock($1)', [731204]);

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    const directory = path.join(__dirname, 'migrations');
    const files = (await fs.readdir(directory))
      .filter(file => /^\d+_[a-z0-9_-]+\.sql$/.test(file))
      .sort();

    for (const file of files) {
      await client.query('BEGIN');

      try {
        const existing = await client.query(
          'SELECT name FROM schema_migrations WHERE name = $1',
          [file]
        );

        if (existing.rowCount === 0) {
          const sql = await fs.readFile(
            path.join(directory, file),
            'utf8'
          );

          await client.query(sql);
          await client.query(
            'INSERT INTO schema_migrations (name) VALUES ($1)',
            [file]
          );

          console.log('Applied migration:', file);
        }

        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock($1)', [731204]);
    } finally {
      client.release();
    }
  }
}

module.exports = { migrate };
