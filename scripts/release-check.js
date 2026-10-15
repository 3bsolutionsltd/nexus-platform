import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCanonManifest } from '../src/canon-release.js';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const canonRoot = process.env.NEXUS_CANON_PATH || path.resolve(repositoryRoot, '../nexus-canon');
const requiredFiles = [
  'Dockerfile',
  '.dockerignore',
  'migrations/001_create_nexus_executions.sql',
  'migrations/002_create_nexus_workflows.sql',
  'migrations/003_create_nexus_memory.sql',
  'migrations/004_create_nexus_tasks.sql',
  'migrations/005_create_nexus_workflow_timers.sql',
  'src/server.js',
  'src/knowledge-engine.js',
  'src/task-queue.js',
  'src/registrar.js',
  'docs/production-readiness-roadmap.md',
  'docs/recovery-runbook.md',
  'docs/certification/amis-digital-registrar.md',
  'scripts/certify-amis.js',
  'scripts/validate-contract.js'
];

const failures = [];
const packageJson = readJson(path.join(repositoryRoot, 'package.json'));
let manifest = {};
try {
  manifest = loadCanonManifest({
    canonRoot,
    expectedRelease: process.env.NEXUS_CANON_RELEASE || null
  });
} catch (error) {
  failures.push(error.message);
}

if (!packageJson.engines?.node || !packageJson.engines.node.includes('20')) {
  failures.push('package.json must declare Node.js 20 support');
}
if (!manifest.id || !manifest.version) {
  failures.push('Digital Registrar manifest must declare id and version');
}
for (const file of requiredFiles) {
  if (!fs.existsSync(path.join(repositoryRoot, file))) {
    failures.push(`required release file is missing: ${file}`);
  }
}

if (failures.length > 0) {
  console.error('Release check failed');
  for (const failure of failures) {
    console.error(`- ${failure}`);
  }
  process.exitCode = 1;
} else {
  const contractValidation = spawnSync(process.execPath, [path.join(repositoryRoot, 'scripts', 'validate-contract.js')], {
    cwd: repositoryRoot,
    env: process.env,
    stdio: 'inherit'
  });
  if (contractValidation.status !== 0) {
    console.error('Release check failed: Canon contract validation did not pass');
    process.exitCode = contractValidation.status || 1;
    process.exit();
  }
  const certification = spawnSync(process.execPath, [path.join(repositoryRoot, 'scripts', 'certify-amis.js')], {
    cwd: repositoryRoot,
    env: process.env,
    stdio: 'inherit'
  });
  if (certification.status !== 0) {
    console.error('Release check failed: AMIS certification did not pass');
    process.exitCode = certification.status || 1;
  } else {
    console.log(`Release check passed for Digital Registrar ${manifest.version}`);
  }
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').trim());
  } catch (error) {
    failures.push(`cannot read JSON file: ${filePath} (${error.message})`);
    return {};
  }
}