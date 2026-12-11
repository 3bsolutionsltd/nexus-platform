import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createAcaBuildContext } from '../scripts/build-aca-image.js';
import { loadCanonAuthorizationCatalog, loadCanonManifest } from '../src/canon-release.js';

const repositoryRoot = process.cwd();
const canonRoot = process.env.NEXUS_CANON_PATH || path.resolve(repositoryRoot, '../nexus-canon');

test('ACA image context contains the pinned Canon runtime files', t => {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-platform-aca-test-'));
  t.after(() => fs.rmSync(temporaryRoot, { recursive: true, force: true }));

  const contextRoot = createAcaBuildContext({
    canonRoot,
    expectedRelease: '1.3.0',
    temporaryRoot
  });
  const packagedCanonRoot = path.join(contextRoot, 'canon');

  assert.equal(loadCanonManifest({
    canonRoot: packagedCanonRoot,
    expectedRelease: '1.3.0',
    environment: 'production'
  }).version, '1.3.0');
  assert.deepEqual(
    loadCanonAuthorizationCatalog({ canonRoot: packagedCanonRoot }),
    loadCanonAuthorizationCatalog({ canonRoot })
  );
  assert.equal(fs.existsSync(path.join(packagedCanonRoot, '04-blueprint', 'openapi.yaml')), false);
});

test('ACA image context rejects a Canon release that differs from the requested pin', t => {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-platform-aca-test-'));
  t.after(() => fs.rmSync(temporaryRoot, { recursive: true, force: true }));

  assert.throws(
    () => createAcaBuildContext({
      canonRoot,
      expectedRelease: '9.9.9',
      temporaryRoot
    }),
    /Canon release mismatch: expected 9\.9\.9, received 1\.3\.0/
  );
  assert.deepEqual(fs.readdirSync(temporaryRoot), []);
});
