'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('production startup refuses to run without administrator configuration', async () => {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: '0',
      ADMIN_EMAIL: '',
      ADMIN_PASSWORD_HASH: '',
      APP_ORIGIN: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let output = '';

  child.stdout.on('data', chunk => {
    output += chunk.toString();
  });

  child.stderr.on('data', chunk => {
    output += chunk.toString();
  });

  const [code] = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (exitCode, signal) => {
      resolve([exitCode, signal]);
    });
  });

  assert.equal(code, 1);
  assert.match(
    output,
    /ADMIN_EMAIL, ADMIN_PASSWORD_HASH and APP_ORIGIN are required/
  );
  assert.doesNotMatch(output, /Applied migration:/);
});
