'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  hashPassword,
  verifyPassword
} = require('../src/security/passwords');

test('password hashes use unique random salts', async () => {
  const password = 'Example-Strong-Password-2026!';
  const first = await hashPassword(password);
  const second = await hashPassword(password);

  assert.notEqual(first, second);
  assert.match(first, /^scrypt\$16384\$8\$1\$/);
});

test('correct password is accepted', async () => {
  const password = 'Example-Strong-Password-2026!';
  const hash = await hashPassword(password);

  assert.equal(await verifyPassword(password, hash), true);
});

test('incorrect password is rejected', async () => {
  const hash = await hashPassword('Example-Strong-Password-2026!');

  assert.equal(
    await verifyPassword('Wrong-Password-2026!', hash),
    false
  );
});

test('malformed password hashes are rejected', async () => {
  assert.equal(await verifyPassword('anything', 'invalid-hash'), false);
  assert.equal(await verifyPassword('anything', ''), false);
});

test('weak passwords are rejected when hashing', async () => {
  await assert.rejects(
    () => hashPassword('short'),
    /between 12 and 128 characters/
  );
});

test('oversized passwords are rejected before verification', async () => {
  const oversizedPassword = 'A'.repeat(129);

  assert.equal(
    await verifyPassword(oversizedPassword, 'invalid-hash'),
    false
  );
});
