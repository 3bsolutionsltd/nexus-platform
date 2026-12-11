import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const template = fs.readFileSync(path.join(repositoryRoot, 'deploy', 'azure-container-apps', 'main.bicep'), 'utf8');
const exampleParameters = fs.readFileSync(path.join(repositoryRoot, 'deploy', 'azure-container-apps', 'parameters.devqa.example.bicepparam'), 'utf8');
const deploymentGuide = fs.readFileSync(path.join(repositoryRoot, 'deploy', 'azure-container-apps', 'README.md'), 'utf8');

test('ACA runtime resource is disabled until the migration gate is explicitly enabled', () => {
  assert.match(template, /param deployRuntime bool = false/);
  assert.match(template, /resource runtimeApp 'Microsoft\.App\/containerApps@[\w-]+' = if \(deployRuntime\)/);
  assert.match(deploymentGuide, /Continue only after it reports \*\*Succeeded\*\*/);
});

test('ACA migration Job is manual, serial, and does not retry automatically', () => {
  assert.match(template, /resource migrationJob 'Microsoft\.App\/jobs@[\w-]+'/);
  assert.match(template, /triggerType: 'Manual'/);
  assert.match(template, /manualTriggerConfig:\s*{\s*parallelism: 1\s*replicaCompletionCount: 1/s);
  assert.match(template, /replicaRetryLimit: 0/);
  assert.match(template, /command:\s*\[\s*'node'\s*'scripts\/migrate\.js'\s*\]/);
});

test('ACA app and migration database credentials use Key Vault references and separate identities', () => {
  assert.match(template, /keyVaultUrl: databaseUrlSecretUri/);
  assert.match(template, /keyVaultUrl: authorizationRegistrySecretUri/);
  assert.match(template, /identity: appKeyVaultIdentityResourceId/);
  assert.match(template, /identity: migrationKeyVaultIdentityResourceId/);
  assert.match(template, /secretRef: 'database-url'/);
  assert.match(template, /secretRef: 'authorization-registry-json'/);
  assert.doesNotMatch(template, /name: 'DATABASE_URL'\s*value:/);
});

test('ACA ingress is HTTPS-only and readiness checks the database-backed ready endpoint', () => {
  assert.match(template, /external: publicIngress/);
  assert.match(template, /allowInsecure: false/);
  assert.match(template, /path: '\/health'/);
  assert.match(template, /path: '\/ready'/);
});

test('example ACA parameters contain references rather than connection-string values', () => {
  assert.match(exampleParameters, /databaseUrlSecretUri = 'https:\/\/<key-vault-name>\.vault\.azure\.net\/secrets\/nexus-database-url'/);
  assert.match(exampleParameters, /authorizationRegistrySecretUri = 'https:\/\/<key-vault-name>\.vault\.azure\.net\/secrets\/nexus-authorization-registry'/);
  assert.doesNotMatch(exampleParameters, /postgres(?:ql)?:\/\/[^<\s]+/i);
});
