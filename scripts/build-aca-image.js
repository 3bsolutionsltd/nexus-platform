import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCanonAuthorizationCatalog, loadCanonManifest } from '../src/canon-release.js';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const canonFiles = [
  '04-blueprint/schemas/authorization-permissions.json',
  '06-implementations/workers/digital-registrar.json'
];

export function createAcaBuildContext({
  canonRoot = process.env.NEXUS_CANON_PATH || path.resolve(repositoryRoot, '../nexus-canon'),
  expectedRelease = process.env.NEXUS_CANON_RELEASE || '1.3.0',
  temporaryRoot = os.tmpdir()
} = {}) {
  const manifest = loadCanonManifest({
    canonRoot,
    expectedRelease,
    environment: 'production'
  });
  loadCanonAuthorizationCatalog({ canonRoot });
  assert.equal(manifest.version, expectedRelease);

  const contextRoot = fs.mkdtempSync(path.join(temporaryRoot, 'nexus-platform-aca-'));
  try {
    for (const entry of ['package.json', 'package-lock.json', 'src', 'migrations', 'scripts']) {
      fs.cpSync(path.join(repositoryRoot, entry), path.join(contextRoot, entry), { recursive: true });
    }

    fs.copyFileSync(
      path.join(repositoryRoot, 'deploy', 'azure-container-apps', 'Dockerfile'),
      path.join(contextRoot, 'Dockerfile')
    );

    for (const relativePath of canonFiles) {
      const sourcePath = path.join(canonRoot, ...relativePath.split('/'));
      const destinationPath = path.join(contextRoot, 'canon', ...relativePath.split('/'));
      fs.mkdirSync(path.dirname(destinationPath), { recursive: true });
      fs.copyFileSync(sourcePath, destinationPath);
    }
  } catch (error) {
    fs.rmSync(contextRoot, { recursive: true, force: true });
    throw error;
  }

  return contextRoot;
}

export function buildAcaImage({
  tag = 'nexus-platform:devqa',
  canonRoot,
  expectedRelease,
  dockerExecutable = 'docker'
} = {}) {
  const contextRoot = createAcaBuildContext({ canonRoot, expectedRelease });
  try {
    const release = expectedRelease || process.env.NEXUS_CANON_RELEASE || '1.3.0';
    const result = spawnSync(dockerExecutable, [
      'build',
      '--file',
      path.join(contextRoot, 'Dockerfile'),
      '--build-arg',
      `NEXUS_CANON_RELEASE=${release}`,
      '--tag',
      tag,
      contextRoot
    ], { stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      throw new Error(`Docker image build failed with exit code ${result.status}`);
    }
  } finally {
    fs.rmSync(contextRoot, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    buildAcaImage({ tag: process.argv[2] || 'nexus-platform:devqa' });
  } catch (error) {
    console.error(`ACA image build failed: ${error.message}`);
    process.exitCode = 1;
  }
}
