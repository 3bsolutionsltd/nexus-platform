import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const [backupPath, metadataPath = `${backupPath}.json`] = process.argv.slice(2);

function fail(message) {
  console.error(`Backup artifact verification failed: ${message}`);
  process.exit(1);
}

if (!backupPath) {
  fail('usage: node scripts/verify-backup-artifact.js <dump-path> [metadata-path]');
}

if (!fs.existsSync(backupPath) || !fs.statSync(backupPath).isFile()) {
  fail(`backup file does not exist: ${backupPath}`);
}
if (!fs.existsSync(metadataPath) || !fs.statSync(metadataPath).isFile()) {
  fail(`metadata file does not exist: ${metadataPath}`);
}

let metadata;
try {
  metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
} catch (error) {
  fail(`metadata is not valid JSON: ${error.message}`);
}

if (metadata.backup_file !== path.basename(backupPath)) {
  fail('metadata backup_file does not match the dump filename');
}
if (typeof metadata.migration_version !== 'string' || metadata.migration_version.trim().length === 0) {
  fail('metadata migration_version is required');
}
if (typeof metadata.created_at !== 'string' || Number.isNaN(Date.parse(metadata.created_at))) {
  fail('metadata created_at must be an ISO date-time');
}
if (!/^[a-f0-9]{64}$/.test(metadata.sha256)) {
  fail('metadata sha256 must be a lowercase SHA-256 digest');
}

const digest = crypto.createHash('sha256').update(fs.readFileSync(backupPath)).digest('hex');
if (digest !== metadata.sha256) {
  fail('SHA-256 checksum does not match the dump');
}

console.log(`Backup artifact verified: ${backupPath} (migration ${metadata.migration_version})`);
