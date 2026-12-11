import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const deploymentGuide = fs.readFileSync(path.join(repositoryRoot, 'deploy', 'google-cloud', 'README.md'), 'utf8');

test('Google Cloud deployment uses the selected regional services and existing image', () => {
  assert.match(deploymentGuide, /Cloud Run with Artifact Registry, Cloud SQL for PostgreSQL, and Secret Manager/);
  assert.match(deploymentGuide, /africa-south1/);
  assert.match(deploymentGuide, /docker push africa-south1-docker\.pkg\.dev\/PROJECT_ID\/nexus-devqa\/nexus-platform:devqa/);
});

test('Google Cloud migration Job is single-task, manual, and gates service deployment', () => {
  assert.match(deploymentGuide, /--tasks=1 --parallelism=1 --max-retries=0/);
  assert.match(deploymentGuide, /gcloud run jobs execute nexus-platform-migrations/);
  assert.match(deploymentGuide, /Do not deploy the service unless the Job succeeds/);
  assert.ok(deploymentGuide.indexOf('gcloud run jobs execute') < deploymentGuide.indexOf('gcloud run deploy nexus-platform-devqa'));
});

test('Google Cloud configuration references Secret Manager and limits default Cloud Run scale', () => {
  assert.match(deploymentGuide, /--set-secrets=DATABASE_URL=nexus-database-url:SECRET_VERSION/);
  assert.match(deploymentGuide, /NEXUS_AUTHORIZATION_REGISTRY=nexus-authorization-registry:SECRET_VERSION/);
  assert.match(deploymentGuide, /--min=0 --max=2/);
  assert.match(deploymentGuide, /roles\/cloudsql\.client/);
  assert.match(deploymentGuide, /roles\/secretmanager\.secretAccessor/);
  assert.match(deploymentGuide, /postgresql:\/\/DB_USER:URL_ENCODED_PASSWORD@\/nexus/);
});

test('Google Cloud deployment guide preserves Azure resources until verification and calls out budget limits', () => {
  assert.match(deploymentGuide, /Keep the existing Azure resource group and ACR until the Google deployment has been verified/);
  assert.match(deploymentGuide, /Budgets are alerts, not hard spending caps/);
  assert.match(deploymentGuide, /Do not assume Azure credit applies to Google Cloud/);
});
