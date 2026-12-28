'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

function checkStore({ nodeEnv, databaseUrl, expected }) {
  const env = { ...process.env, NODE_ENV: nodeEnv };
  delete env.DATABASE_URL;

  if (databaseUrl) env.DATABASE_URL = databaseUrl;
  env.EXPECTED_STORE = expected;

  const script = `
    const actual = require('./src/db/store');
    const expected = require(
      process.env.EXPECTED_STORE === 'postgres'
        ? './src/db/postgres-store'
        : './src/db/json-store'
    );

    if (actual.listApprovedProviders !== expected.listApprovedProviders) {
      console.error('Unexpected database store selected.');
      process.exit(1);
    }

    console.log('Correct store selected:', process.env.EXPECTED_STORE);
  `;

  const result = spawnSync(process.execPath, ['-e', script], {
    cwd: root,
    env,
    encoding: 'utf8'
  });

  assert.equal(
    result.status,
    0,
    `Store selection failed.\n${result.stdout}\n${result.stderr}`
  );
}

test('development uses PostgreSQL when DATABASE_URL is configured', () => {
  checkStore({
    nodeEnv: 'development',
    databaseUrl: 'postgresql://test:test@127.0.0.1:5432/mtaalink_test',
    expected: 'postgres'
  });
});

test('automated tests retain isolated JSON storage', () => {
  checkStore({
    nodeEnv: 'test',
    databaseUrl: 'postgresql://test:test@127.0.0.1:5432/mtaalink_test',
    expected: 'json'
  });
});

test('development without DATABASE_URL retains JSON storage', () => {
  checkStore({
    nodeEnv: 'development',
    expected: 'json'
  });
});

test('production refuses to start without DATABASE_URL', () => {
  const env = { ...process.env, NODE_ENV: 'production' };
  delete env.DATABASE_URL;

  const result = spawnSync(
    process.execPath,
    ['-e', "require('./src/db/store')"],
    { cwd: root, env, encoding: 'utf8' }
  );

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /DATABASE_URL is required in production/);
});
