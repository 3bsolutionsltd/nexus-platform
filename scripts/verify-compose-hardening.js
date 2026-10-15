import { spawnSync } from 'node:child_process';

const result = spawnSync('docker', ['compose', 'config', '--format', 'json'], {
  encoding: 'utf8'
});

if (result.error || result.status !== 0) {
  console.error(`Compose hardening verification failed: ${result.error?.message || result.stderr.trim()}`);
  process.exit(1);
}

const config = JSON.parse(result.stdout);
const app = config.services?.app;
const failures = [];

if (!app) {
  failures.push('app service is missing');
} else {
  if (app.init !== true) failures.push('app.init must be true');
  if (app.read_only !== true) failures.push('app.read_only must be true');
  if (!app.cap_drop?.includes('ALL')) failures.push('app.cap_drop must include ALL');
  if (!app.security_opt?.includes('no-new-privileges:true')) failures.push('app.security_opt must include no-new-privileges:true');
  if (app.pids_limit !== 128) failures.push('app.pids_limit must be 128');
  if (Number(app.mem_limit) !== 536870912) failures.push('app.mem_limit must be 512 MiB');
  if (Number(app.cpus) !== 1) failures.push('app.cpus must be 1');
  if (!app.tmpfs?.includes('/tmp')) failures.push('app.tmpfs must include /tmp');
  const canonMount = app.volumes?.find(volume => volume.target === '/nexus-canon');
  if (!canonMount?.read_only) failures.push('the Canon mount must be read-only');
  if (!app.healthcheck?.test?.some(command => command.includes('http://127.0.0.1:3000/ready'))) failures.push('app healthcheck must probe /ready');
}

if (failures.length > 0) {
  console.error('Compose hardening verification failed');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log('Compose hardening profile verified: read-only root, dropped capabilities, no-new-privileges, bounded resources, and read-only Canon mount');
