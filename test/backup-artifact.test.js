import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const verifier = path.join(repositoryRoot, 'scripts', 'verify-backup-artifact.js');

test('backup artifact verifier accepts a matching dump and metadata pair', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-backup-'));
  const dumpPath = path.join(directory, 'nexus-20261217T210000Z.dump');
  const metadataPath = `${dumpPath}.json`;
  const contents = Buffer.from('disposable backup fixture');
  fs.writeFileSync(dumpPath, contents);
  fs.writeFileSync(metadataPath, JSON.stringify({
    backup_file: path.basename(dumpPath),
    created_at: '2026-12-17T21:00:00Z',
    migration_version: '031',
    sha256: crypto.createHash('sha256').update(contents).digest('hex')
  }));

  const output = execFileSync(process.execPath, [verifier, dumpPath], { encoding: 'utf8' });
  assert.match(output, /Backup artifact verified/);
});

test('backup artifact verifier rejects a checksum mismatch', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-backup-'));
  const dumpPath = path.join(directory, 'nexus-invalid.dump');
  const metadataPath = `${dumpPath}.json`;
  fs.writeFileSync(dumpPath, 'backup contents');
  fs.writeFileSync(metadataPath, JSON.stringify({
    backup_file: path.basename(dumpPath),
    created_at: '2026-12-17T21:00:00Z',
    migration_version: '031',
    sha256: '0'.repeat(64)
  }));

  assert.throws(
    () => execFileSync(process.execPath, [verifier, dumpPath], { encoding: 'utf8', stdio: 'pipe' }),
    /checksum does not match/
  );
});
