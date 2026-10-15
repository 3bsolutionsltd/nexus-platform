import fs from 'node:fs';
import path from 'node:path';

const RELEASE_PATTERN = /^\d+\.\d+\.\d+$/;

export function loadCanonManifest({ canonRoot, expectedRelease = null, environment = process.env.NODE_ENV } = {}) {
  if (typeof canonRoot !== 'string' || canonRoot.length === 0) {
    throw new TypeError('canonRoot must be a non-empty string');
  }
  const manifestPath = path.join(canonRoot, '06-implementations', 'workers', 'digital-registrar.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, '').trim());
  if (!RELEASE_PATTERN.test(manifest.version)) {
    throw new Error(`Canon manifest version is invalid: ${manifest.version}`);
  }
  if (environment === 'production' && (!expectedRelease || !RELEASE_PATTERN.test(expectedRelease))) {
    throw new Error('NEXUS_CANON_RELEASE must be a pinned semantic version in production');
  }
  if (expectedRelease !== null && expectedRelease !== manifest.version) {
    throw new Error(`Canon release mismatch: expected ${expectedRelease}, received ${manifest.version}`);
  }
  return manifest;
}

export function loadCanonAuthorizationCatalog({ canonRoot } = {}) {
  if (typeof canonRoot !== 'string' || canonRoot.length === 0) {
    throw new TypeError('canonRoot must be a non-empty string');
  }
  return JSON.parse(fs.readFileSync(path.join(canonRoot, '04-blueprint', 'schemas', 'authorization-permissions.json'), 'utf8').replace(/^\uFEFF/, '').trim());
}
