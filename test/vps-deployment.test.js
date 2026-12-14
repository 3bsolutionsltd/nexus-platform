import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const profileRoot = path.join(repositoryRoot, 'deploy', 'vps');
const compose = fs.readFileSync(path.join(profileRoot, 'docker-compose.yml'), 'utf8');
const guide = fs.readFileSync(path.join(profileRoot, 'README.md'), 'utf8');
const alerts = fs.readFileSync(path.join(profileRoot, 'prometheus-alerts.yml'), 'utf8');

test('VPS profile keeps application and PostgreSQL ports private', () => {
  assert.match(compose, /expose:\s*\r?\n\s+- "3000"/);
  assert.match(compose, /expose:\s*\r?\n\s+- "5432"/);
  assert.doesNotMatch(compose, /- "3000:3000"/);
  assert.doesNotMatch(compose, /- "5432:5432"/);
});

test('VPS profile gates application startup on migrations and readiness', () => {
  assert.match(compose, /npm run db:migrate && node src\/server\.js/);
  assert.match(compose, /fetch\('http:\/\/127\.0\.0\.1:3000\/ready'\)/);
  assert.match(compose, /depends_on:\s*\r?\n\s+app:\s*\r?\n\s+condition: service_healthy/);
});

test('VPS guide requires private ports, TLS, backups, and recovery evidence', () => {
  assert.match(guide, /Open\s+only TCP ports `80` and `443`/);
  assert.match(guide, /Caddy\s+obtains and renews TLS certificates/);
  assert.match(guide, /encrypted off-host storage/);
  assert.match(guide, /A backup that has not been restored is not\s+recovery evidence/);
});

test('VPS alert baseline covers authorization-provider failures and circuit openings', () => {
  assert.match(alerts, /alert: NexusAuthorizationProviderFailures/);
  assert.match(alerts, /increase\(nexus_authorization_provider_failures_total\[5m\]\) > 0/);
  assert.match(alerts, /alert: NexusAuthorizationProviderCircuitOpen/);
  assert.match(alerts, /increase\(nexus_authorization_provider_circuit_opens_total\[5m\]\) > 0/);
});

test('VPS profile passes its offline verifier', () => {
  const output = execFileSync(process.execPath, [path.join(repositoryRoot, 'scripts', 'verify-vps-deployment.js')], { encoding: 'utf8' });
  assert.match(output, /VPS deployment profile verified offline/);
});
