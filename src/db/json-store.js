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


async function listApprovedProviders({ query = '', category = '', location = '', limit = 12, offset = 0 }) {
  const records = await readApplications();
  const term = query.toLocaleLowerCase();
  const place = location.toLocaleLowerCase();
  const matches = records
    .filter(record => record.status === 'approved')
    .filter(record => !category || String(record.category || '').toLocaleLowerCase() === category.toLocaleLowerCase())
    .filter(record => !term || [
      record.businessName, record.serviceName, record.description, record.category,
      record.city, record.country
    ].some(value => String(value || '').toLocaleLowerCase().includes(term)))
    .filter(record => !place || [record.city, record.country]
      .some(value => String(value || '').toLocaleLowerCase().includes(place)))
    .map(record => ({
      id: record.id,
      businessName: record.businessName,
      city: record.city,
      country: record.country,
      category: record.category,
      serviceName: record.serviceName || record.businessName,
      description: record.description,
      website: record.website || '',
      verificationStatus: record.verificationStatus || record.verification_status || 'unverified'
    }))
    .sort((a, b) =>
      (Number(b.verificationStatus === 'verified') - Number(a.verificationStatus === 'verified')) ||
      String(a.businessName || '').localeCompare(String(b.businessName || ''))
    );
  return { providers: matches.slice(offset, offset + limit), total: matches.length };
}

module.exports = { submitApplication, listApprovedProviders };
