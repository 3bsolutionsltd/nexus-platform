import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const profileRoot = path.join(repositoryRoot, 'deploy', 'vps');
const compose = fs.readFileSync(path.join(profileRoot, 'docker-compose.yml'), 'utf8');
const caddy = fs.readFileSync(path.join(profileRoot, 'Caddyfile'), 'utf8');
const service = fs.readFileSync(path.join(profileRoot, 'nexus-platform.service'), 'utf8');
const exampleEnv = fs.readFileSync(path.join(profileRoot, '.env.example'), 'utf8');

const requiredEntries = [
  ['private application network', /expose:\s*\r?\n\s+- "3000"/],
  ['private database network', /expose:\s*\r?\n\s+- "5432"/],
  ['migration gate', /node scripts\/migrate\.js && node src\/server\.js/],
  ['read-only application root', /read_only: true/],
  ['dropped capabilities', /cap_drop:\s*\r?\n\s+- ALL/],
  ['application readiness probe', /fetch\('http:\/\/127\.0\.0\.1:3000\/ready'\)/],
  ['TLS port', /- "443:443"/],
  ['Caddy proxy', /reverse_proxy app:3000/],
  ['systemd restart command', /docker compose -f deploy\/vps\/docker-compose\.yml/],
  ['Canon release pin', /NEXUS_CANON_RELEASE=1\.3\.0/]
];

const missingEntries = requiredEntries
  .filter(([, pattern]) => !pattern.test(`${compose}\n${caddy}\n${service}\n${exampleEnv}`))
  .map(([name]) => name);

if (missingEntries.length > 0) {
  console.error('VPS deployment profile verification failed');
  for (const entry of missingEntries) console.error(`- missing required entry: ${entry}`);
  process.exit(1);
}

if (/ports:\s*\r?\n\s+- "3000:3000"/.test(compose) || /ports:\s*\r?\n\s+- "5432:5432"/.test(compose)) {
  console.error('VPS deployment profile verification failed: application and database ports must not be published');
  process.exit(1);
}

console.log('VPS deployment profile verified offline: private app/database ports, migration gate, hardened app, Caddy TLS proxy, and systemd supervision');
