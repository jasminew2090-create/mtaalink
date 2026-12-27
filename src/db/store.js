'use strict';
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const FILE = path.join(DATA_DIR, 'provider-applications.json');

async function readApplications() {
  try {
    const content = await fs.readFile(FILE, 'utf8');
    const records = JSON.parse(content);
    if (!Array.isArray(records)) throw new Error('Invalid application storage.');
    return records;
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

async function submitApplication(application) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const records = await readApplications();

  const email = application.email.trim().toLowerCase();
  const duplicate = records.some(record =>
    record.email === email &&
    ['pending', 'approved'].includes(record.status)
  );

  if (duplicate) {
    const error = new Error('An application already exists for this email.');
    error.code = 'DUPLICATE_APPLICATION';
    throw error;
  }

  const record = {
    id: crypto.randomUUID(),
    ...application,
    email,
    status: 'pending',
    createdAt: new Date().toISOString()
  };

  records.push(record);

  const temporaryFile = FILE + '.' + crypto.randomUUID() + '.tmp';
  try {
    await fs.writeFile(temporaryFile, JSON.stringify(records, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx'
    });
    await fs.rename(temporaryFile, FILE);
  } catch (error) {
    await fs.rm(temporaryFile, { force: true }).catch(() => {});
    throw error;
  }

  return { id: record.id, status: record.status, createdAt: record.createdAt };
}

module.exports = { submitApplication };
