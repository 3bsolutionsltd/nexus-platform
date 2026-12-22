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
const backupScript = fs.readFileSync(path.join(profileRoot, 'nexus-platform-backup.sh'), 'utf8');
const backupService = fs.readFileSync(path.join(profileRoot, 'nexus-platform-backup.service'), 'utf8');
const backupFailureService = fs.readFileSync(path.join(profileRoot, 'nexus-platform-backup-failure.service'), 'utf8');
const backupFailureNotify = fs.readFileSync(path.join(profileRoot, 'nexus-platform-backup-failure-notify'), 'utf8');
const backupTimer = fs.readFileSync(path.join(profileRoot, 'nexus-platform-backup.timer'), 'utf8');
const cloudwatchAlarms = fs.readFileSync(path.join(profileRoot, 'cloudwatch-alarms.yml'), 'utf8');

test('VPS profile keeps application and PostgreSQL ports private', () => {
  assert.match(compose, /expose:\s*\r?\n\s+- "3000"/);
  assert.match(compose, /expose:\s*\r?\n\s+- "5432"/);
  assert.doesNotMatch(compose, /- "3000:3000"/);
  assert.doesNotMatch(compose, /- "5432:5432"/);
});

test('VPS profile gates application startup on migrations and readiness', () => {
  assert.match(compose, /node scripts\/migrate\.js && node src\/server\.js/);
  assert.match(compose, /fetch\('http:\/\/127\.0\.0\.1:3000\/ready'\)/);
  assert.match(compose, /depends_on:\s*\r?\n\s+app:\s*\r?\n\s+condition: service_healthy/);
});

test('VPS profile declares restart and resource controls', () => {
  assert.equal((compose.match(/restart: unless-stopped/g) || []).length, 3);
  assert.match(compose, /pids_limit: 128/);
  assert.match(compose, /mem_limit: 512m/);
  assert.match(compose, /cpus: 1\.0/);
});

test('VPS profile declares an atomic, metadata-bearing backup timer', () => {
  assert.match(backupTimer, /OnCalendar=\*- \*- \* 02:00:00|OnCalendar=\*-\*-\* 02:00:00/);
  assert.match(backupTimer, /RandomizedDelaySec=15m/);
  assert.match(backupTimer, /Persistent=true/);
  assert.match(backupService, /Type=oneshot/);
  assert.match(backupService, /nexus-platform-backup\.sh/);
  assert.match(backupService, /OnFailure=nexus-platform-backup-failure\.service/);
  assert.match(backupScript, /--format=custom/);
  assert.match(backupScript, /nexus_schema_migrations/);
  assert.match(backupScript, /sha256sum/);
  assert.match(backupScript, /mv "\$TEMP_BACKUP" "\$BACKUP_PATH"/);
  assert.match(backupScript, /chmod 600 "\$BACKUP_PATH" "\$METADATA_PATH"/);
  assert.doesNotMatch(backupScript, /(?:echo|printf).*POSTGRES_PASSWORD/);
});

test('VPS profile declares backup failure notification and CloudWatch alarm configuration', () => {
  assert.match(backupFailureService, /Type=oneshot/);
  assert.match(backupFailureService, /backup-alert\.env/);
  assert.match(backupFailureService, /nexus-platform-backup-failure-notify/);
  assert.match(backupFailureNotify, /NEXUS_BACKUP_ALERT_TOPIC_ARN/);
  assert.match(backupFailureNotify, /aws sns publish/);
  assert.match(cloudwatchAlarms, /AWS::SNS::Topic/);
  assert.match(cloudwatchAlarms, /AWS::SNS::Subscription/);
  assert.match(cloudwatchAlarms, /NotificationEmail/);
  assert.match(cloudwatchAlarms, /MetricName: StatusCheckFailed/);
  assert.match(cloudwatchAlarms, /MetricName: CPUUtilization/);
  assert.match(cloudwatchAlarms, /AWS::CloudWatch::Alarm/);
  assert.match(backupFailureNotify, /arn:aws:sns/);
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
  assert.match(alerts, /alert: NexusAuthorizationProviderFailures[\s\S]*?for: 1m[\s\S]*?severity: warning/);
  assert.match(alerts, /Nexus authorization-provider failures detected/);
  assert.match(alerts, /alert: NexusAuthorizationProviderCircuitOpen/);
  assert.match(alerts, /increase\(nexus_authorization_provider_circuit_opens_total\[5m\]\) > 0/);
  assert.match(alerts, /alert: NexusAuthorizationProviderCircuitOpen[\s\S]*?for: 1m[\s\S]*?severity: critical/);
  assert.match(alerts, /Nexus authorization-provider circuit opened/);
});

test('VPS alert baseline covers application memory and host filesystem pressure', () => {
  assert.match(alerts, /alert: NexusApplicationMemoryPressure/);
  assert.match(alerts, /container_memory_working_set_bytes\{container_label_com_docker_compose_service="app"\}/);
  assert.match(alerts, /\) > 0\.90/);
  assert.match(alerts, /alert: NexusApplicationMemoryPressure[\s\S]*?for: 5m[\s\S]*?severity: warning/);
  assert.match(alerts, /Nexus application container memory pressure/);
  assert.match(alerts, /alert: NexusHostFilesystemSpaceLow/);
  assert.match(alerts, /node_filesystem_avail_bytes\{mountpoint="\/", fstype!~"tmpfs\|overlay"\}/);
  assert.match(alerts, /\) < 0\.15/);
  assert.match(alerts, /alert: NexusHostFilesystemSpaceLow[\s\S]*?for: 5m[\s\S]*?severity: critical/);
  assert.match(alerts, /Nexus VPS filesystem space is low/);
});

test('VPS profile passes its offline verifier', () => {
  const output = execFileSync(process.execPath, [path.join(repositoryRoot, 'scripts', 'verify-vps-deployment.js')], { encoding: 'utf8' });
  assert.match(output, /VPS deployment profile verified offline/);
});
