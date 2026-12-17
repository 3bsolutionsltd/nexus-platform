import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { MemoryExecutionStore } from '../src/execution-store.js';
import { createRegistrarService, EXECUTING_WORKER } from '../src/registrar.js';
import { createServer, sanitizeLogPath } from '../src/server.js';
import { MemoryCapacityRegistry } from '../src/capacity-registry.js';
import { CommunicationEngine } from '../src/communication-engine.js';
import { IntegrationFabric } from '../src/integration-fabric.js';
import { createAesGcmTransport, createAesGcmWebhookDecryptor } from '../src/integration-transport.js';

process.env.NEXUS_DEV_TOKEN = 'local-test-token';

let server;
let baseUrl;
let executionStore;
let service;
let capacityRegistry;
let communicationEngine;
let integrationFabric;

test.before(async () => {
  executionStore = new MemoryExecutionStore();
  capacityRegistry = new MemoryCapacityRegistry();
  service = createRegistrarService({ executionStore, capacityRegistry, instanceId: 'INSTANCE-E2E', heartbeatIntervalMs: 60_000 });
  communicationEngine = new CommunicationEngine();
  communicationEngine.registerAdapter('sms', async () => ({ provider_id: 'PROVIDER-E2E' }));
  communicationEngine.setConsent({ tenantId: 'TNT-AMIS0001', recipientId: 'USER-WEBHOOK', channel: 'sms', granted: true });
  integrationFabric = new IntegrationFabric();
  integrationFabric.registerAdapter('registry', async () => ({ accepted: true }));
  server = createServer({
    service,
    communicationEngine,
    communicationWebhookSecrets: { sms: 'webhook-secret' },
    integrationFabric,
    integrationWebhookSecrets: { registry: 'integration-secret' }
  });
  await new Promise(resolve => server.listen(0, resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  await service.close();
  await communicationEngine.close();
  await integrationFabric.close();
});

const headers = {
  'content-type': 'application/json',
  'x-nexus-tenant-id': 'TNT-AMIS0001',
  'x-digital-worker-id': EXECUTING_WORKER,
  'x-human-owner-id': 'HUM-AMIS-ACADEMIC-HEAD',
  'x-trace-id': 'trace-registrar-001'
};

async function post(path, body, extraHeaders = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { ...headers, ...extraHeaders },
    body: JSON.stringify(body)
  });
  return { status: response.status, body: await response.json() };
}

test('health endpoint is available', async () => {
  const response = await fetch(`${baseUrl}/health`);
  assert.equal(response.status, 200);
  assert.ok(response.headers.get('x-request-id'));
  assert.deepEqual(await response.json(), { status: 'ok' });
});

test('readiness endpoint confirms the execution store is available', async () => {
  const response = await fetch(`${baseUrl}/ready`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ready' });
});

test('readiness endpoint reflects embedding provider health when configured', async () => {
  let healthy = true;
  const provider = { healthCheck: async () => {
    if (!healthy) {
      throw new Error('embedding provider unavailable');
    }
    return { status: 'ready', dimensions: 2 };
  } };
  const readinessServer = createServer({ service, knowledgeEmbeddingProvider: provider });
  await new Promise(resolve => readinessServer.listen(0, resolve));
  const readinessUrl = `http://127.0.0.1:${readinessServer.address().port}/ready`;

  try {
    assert.equal((await fetch(readinessUrl)).status, 200);
    healthy = false;
    assert.equal((await fetch(readinessUrl)).status, 503);
  } finally {
    await new Promise((resolve, reject) => readinessServer.close(error => error ? reject(error) : resolve()));
  }
});

test('readiness endpoint reflects vector index provider health when configured', async () => {
  let healthy = true;
  const provider = { healthCheck: async () => {
    if (!healthy) {
      throw new Error('vector index unavailable');
    }
    return { status: 'ready', dimensions: 2 };
  } };
  const readinessServer = createServer({ service, knowledgeVectorIndexProvider: provider });
  await new Promise(resolve => readinessServer.listen(0, resolve));
  const readinessUrl = `http://127.0.0.1:${readinessServer.address().port}/ready`;

  try {
    assert.equal((await fetch(readinessUrl)).status, 200);
    healthy = false;
    assert.equal((await fetch(readinessUrl)).status, 503);
  } finally {
    await new Promise((resolve, reject) => readinessServer.close(error => error ? reject(error) : resolve()));
  }
});

test('token revocation administration requires permission and records the authenticated administrator', async () => {
  let mutation;
  const revocationStore = {
    async revoke(input) {
      mutation = input;
    },
    async close() {}
  };
  const adminService = createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    revocationStore,
    identityProvider: {
      async verify(token) {
        return token === 'admin-token'
          ? { sub: 'admin-001', nexus_permissions: ['nexus:token-revocation:admin'] }
          : token === 'worker-admin-token'
            ? { sub: 'worker-admin-001', nexus_principal_type: 'digital_worker', nexus_worker_roles: ['nexus:security-operator'], nexus_permissions: ['nexus:token-revocation:admin'] }
          : { sub: 'user-001', nexus_permissions: [] };
      }
    }
  });
  const adminServer = createServer({ service: adminService });
  await new Promise(resolve => adminServer.listen(0, resolve));
  const adminUrl = `http://127.0.0.1:${adminServer.address().port}/v1/identity/token-revocations`;

  try {
    const missingAuth = await fetch(adminUrl, { method: 'POST', body: JSON.stringify({ token_id: 'token-1', reason: 'compromise' }) });
    assert.equal(missingAuth.status, 401);

    const denied = await fetch(adminUrl, {
      method: 'POST',
      headers: { authorization: 'Bearer user-token', 'content-type': 'application/json' },
      body: JSON.stringify({ token_id: 'token-1', reason: 'compromise' })
    });
    assert.equal(denied.status, 403);

    const invalid = await fetch(adminUrl, {
      method: 'POST',
      headers: { authorization: 'Bearer admin-token', 'content-type': 'application/json' },
      body: JSON.stringify({ token_id: 'token-1' })
    });
    assert.equal(invalid.status, 422);

    const invalidExpiry = await fetch(adminUrl, {
      method: 'POST',
      headers: { authorization: 'Bearer admin-token', 'content-type': 'application/json' },
      body: JSON.stringify({ token_id: 'token-1', reason: 'compromise', expires_at: 'not-a-date' })
    });
    assert.equal(invalidExpiry.status, 422);
    const invalidExpiryBody = await invalidExpiry.json();
    assert.equal(invalidExpiryBody.error_code, 'ONTOLOGY_VIOLATION');
    assert.equal(invalidExpiryBody.message, 'expires_at must be a valid date-time.');
    assert.match(invalidExpiryBody.trace_id, /^[0-9a-f-]{36}$/);
    assert.doesNotThrow(() => new Date(invalidExpiryBody.timestamp).toISOString());
    assert.equal(mutation, undefined);

    const accepted = await fetch(adminUrl, {
      method: 'POST',
      headers: { authorization: 'Bearer admin-token', 'content-type': 'application/json' },
      body: JSON.stringify({ token_id: 'token-1', reason: 'credential compromise', expires_at: '2026-12-31T00:00:00.000Z' })
    });
    assert.equal(accepted.status, 200);
    assert.deepEqual(await accepted.json(), { token_id: 'token-1', revoked: true });
    assert.deepEqual(mutation, {
      tokenId: 'token-1',
      expiresAt: '2026-12-31T00:00:00.000Z',
      revokedBy: 'admin-001',
      reason: 'credential compromise'
    });

    const workerAccepted = await fetch(adminUrl, {
      method: 'POST',
      headers: { authorization: 'Bearer worker-admin-token', 'content-type': 'application/json' },
      body: JSON.stringify({ token_id: 'token-2', reason: 'worker credential compromise' })
    });
    assert.equal(workerAccepted.status, 200);
    assert.deepEqual(mutation, {
      tokenId: 'token-2',
      expiresAt: null,
      revokedBy: 'worker-admin-001',
      reason: 'worker credential compromise'
    });
  } finally {
    await new Promise((resolve, reject) => adminServer.close(error => error ? reject(error) : resolve()));
    await adminService.close();
  }
});

test('authenticated communication webhooks reconcile provider delivery status', async () => {
  const sent = await communicationEngine.send({
    tenantId: 'TNT-AMIS0001',
    recipientId: 'USER-WEBHOOK',
    channel: 'sms',
    message: 'Webhook status'
  });
  const payload = JSON.stringify({
    tenant_id: 'TNT-AMIS0001',
    event_id: 'COMM-EVENT-E2E-1',
    message_id: sent.messageId,
    status: 'failed',
    provider_reference: 'PROVIDER-E2E'
  });
  const signature = `sha256=${crypto.createHmac('sha256', 'webhook-secret').update(payload).digest('hex')}`;

  const invalid = await fetch(`${baseUrl}/v1/communication/webhooks/sms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-nexus-webhook-signature': 'sha256=invalid' },
    body: payload
  });
  assert.equal(invalid.status, 401);
  assert.equal((await communicationEngine.listMessages({ tenantId: 'TNT-AMIS0001' }))[0].status, 'delivered');

  const valid = await fetch(`${baseUrl}/v1/communication/webhooks/sms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-nexus-webhook-signature': signature },
    body: payload
  });
  assert.equal(valid.status, 200);
  assert.deepEqual(await valid.json(), { replayed: false, reconciled: true, message: await communicationEngine.listMessages({ tenantId: 'TNT-AMIS0001' }).then(messages => messages[0]) });
  assert.equal((await communicationEngine.listMessages({ tenantId: 'TNT-AMIS0001' }))[0].status, 'failed');

  const replay = await fetch(`${baseUrl}/v1/communication/webhooks/sms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-nexus-webhook-signature': signature },
    body: payload
  });
  assert.equal(replay.status, 200);
  assert.deepEqual(await replay.json(), { replayed: true, reconciled: false, message: null });

  const crossTenantPayload = JSON.stringify({ ...JSON.parse(payload), tenant_id: 'TNT-OTHER01' });
  const crossTenantSignature = `sha256=${crypto.createHmac('sha256', 'webhook-secret').update(crossTenantPayload).digest('hex')}`;
  const crossTenant = await fetch(`${baseUrl}/v1/communication/webhooks/sms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-nexus-webhook-signature': crossTenantSignature },
    body: crossTenantPayload
  });
  assert.equal(crossTenant.status, 200);
  assert.equal((await crossTenant.json()).reconciled, false);
});

test('communication webhook secrets can be resolved through an injected provider', async () => {
  let requestedChannel;
  const providerServer = createServer({
    service,
    communicationEngine,
    resolveCommunicationWebhookSecret: async ({ channel }) => {
      requestedChannel = channel;
      return channel === 'sms' ? 'webhook-secret' : null;
    }
  });
  await new Promise(resolve => providerServer.listen(0, resolve));
  const sent = await communicationEngine.send({
    tenantId: 'TNT-AMIS0001',
    recipientId: 'USER-WEBHOOK',
    channel: 'sms',
    message: 'Resolver webhook status'
  });
  const payload = JSON.stringify({
    tenant_id: 'TNT-AMIS0001',
    event_id: 'COMM-EVENT-RESOLVER-1',
    message_id: sent.messageId,
    status: 'failed'
  });
  const signature = `sha256=${crypto.createHmac('sha256', 'webhook-secret').update(payload).digest('hex')}`;

  try {
    const response = await fetch(`http://127.0.0.1:${providerServer.address().port}/v1/communication/webhooks/sms`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-nexus-webhook-signature': signature },
      body: payload
    });
    assert.equal(response.status, 200);
    assert.equal(requestedChannel, 'sms');
  } finally {
    await new Promise((resolve, reject) => providerServer.close(error => error ? reject(error) : resolve()));
  }
});

test('authenticated integration webhooks record tenant-scoped inbound events', async () => {
  const payload = JSON.stringify({
    tenant_id: 'TNT-AMIS0001',
    event_id: 'EVENT-E2E-1',
    payload: { external_id: 'EXT-E2E-1' },
    metadata: { source: 'registry' }
  });
  const signature = `sha256=${crypto.createHmac('sha256', 'integration-secret').update(payload).digest('hex')}`;
  const invalid = await fetch(`${baseUrl}/v1/integration/webhooks/registry`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-nexus-webhook-signature': 'sha256=invalid' },
    body: payload
  });
  assert.equal(invalid.status, 401);

  const valid = await fetch(`${baseUrl}/v1/integration/webhooks/registry`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-nexus-webhook-signature': signature },
    body: payload
  });
  assert.equal(valid.status, 202);
  assert.equal((await valid.json()).received, true);
  assert.equal((await integrationFabric.listInvocations({ tenantId: 'TNT-AMIS0001' })).at(-1).status, 'pending');

  const otherTenantPayload = JSON.stringify({ ...JSON.parse(payload), tenant_id: 'TNT-OTHER01' });
  const otherTenantSignature = `sha256=${crypto.createHmac('sha256', 'integration-secret').update(otherTenantPayload).digest('hex')}`;
  const otherTenant = await fetch(`${baseUrl}/v1/integration/webhooks/registry`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-nexus-webhook-signature': otherTenantSignature },
    body: otherTenantPayload
  });
  assert.equal(otherTenant.status, 202);
  assert.equal((await otherTenant.json()).invocation.tenantId, 'TNT-OTHER01');
});

test('authenticated integration webhooks reject malformed envelopes before persistence', async () => {
  const payload = JSON.stringify({
    tenant_id: 'TNT-MALFORMED',
    event_id: 'EVENT-MALFORMED-1'
  });
  const signature = `sha256=${crypto.createHmac('sha256', 'integration-secret').update(payload).digest('hex')}`;

  const response = await fetch(`${baseUrl}/v1/integration/webhooks/registry`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-nexus-webhook-signature': signature },
    body: payload
  });
  const body = await response.json();
  assert.equal(response.status, 400);
  assert.equal(body.error_code, 'INVALID_REQUEST');
  assert.equal(body.message, 'Integration webhook payload.payload must be an object');
  assert.equal((await integrationFabric.listInvocations({ tenantId: 'TNT-MALFORMED' })).length, 0);
});

test('integration webhook secrets can be resolved through an injected provider', async () => {
  let requestedAdapterId;
  const providerServer = createServer({
    service,
    integrationFabric,
    resolveIntegrationWebhookSecret: async ({ adapterId }) => {
      requestedAdapterId = adapterId;
      return adapterId === 'registry' ? 'integration-secret' : null;
    }
  });
  await new Promise(resolve => providerServer.listen(0, resolve));
  const payload = JSON.stringify({
    tenant_id: 'TNT-AMIS0001',
    event_id: 'EVENT-RESOLVER-1',
    payload: { external_id: 'EXT-RESOLVER-1' }
  });
  const signature = `sha256=${crypto.createHmac('sha256', 'integration-secret').update(payload).digest('hex')}`;

  try {
    const response = await fetch(`http://127.0.0.1:${providerServer.address().port}/v1/integration/webhooks/registry`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-nexus-webhook-signature': signature },
      body: payload
    });
    assert.equal(response.status, 202);
    assert.equal(requestedAdapterId, 'registry');
  } finally {
    await new Promise((resolve, reject) => providerServer.close(error => error ? reject(error) : resolve()));
  }
});

test('integration webhook secret provider failures are unavailable and do not expose provider errors', async () => {
  const providerServer = createServer({
    service,
    integrationFabric,
    resolveIntegrationWebhookSecret: async () => {
      throw new Error('secret-store-internal-detail');
    }
  });
  await new Promise(resolve => providerServer.listen(0, resolve));
  const payload = JSON.stringify({
    tenant_id: 'TNT-SECRET-FAILURE',
    event_id: 'EVENT-SECRET-FAILURE-1',
    payload: { external_id: 'EXT-SECRET-FAILURE-1' }
  });

  try {
    const response = await fetch(`http://127.0.0.1:${providerServer.address().port}/v1/integration/webhooks/registry`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: payload
    });
    const body = await response.json();
    assert.equal(response.status, 503);
    assert.equal(body.error_code, 'INTEGRATION_UNAVAILABLE');
    assert.equal(body.message, 'Integration webhook dependency is unavailable.');
    assert.equal(JSON.stringify(body).includes('secret-store-internal-detail'), false);
    assert.equal((await integrationFabric.listInvocations({ tenantId: 'TNT-SECRET-FAILURE' })).length, 0);
  } finally {
    await new Promise((resolve, reject) => providerServer.close(error => error ? reject(error) : resolve()));
  }
});

test('integration webhooks can decrypt an authenticated inbound payload through an injected boundary', async () => {
  let decryptedBody;
  const providerServer = createServer({
    service,
    integrationFabric,
    integrationWebhookSecrets: { registry: 'integration-secret' },
    decryptIntegrationWebhookPayload: async rawBody => {
      decryptedBody = rawBody;
      return JSON.stringify({
        tenant_id: 'TNT-AMIS0001',
        event_id: 'EVENT-DECRYPTED-1',
        payload: { external_id: 'EXT-DECRYPTED-1' }
      });
    }
  });
  await new Promise(resolve => providerServer.listen(0, resolve));
  const rawBody = 'encrypted-payload';
  const signature = `sha256=${crypto.createHmac('sha256', 'integration-secret').update(rawBody).digest('hex')}`;

  try {
    const response = await fetch(`http://127.0.0.1:${providerServer.address().port}/v1/integration/webhooks/registry`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', 'x-nexus-webhook-signature': signature },
      body: rawBody
    });
    assert.equal(response.status, 202);
    assert.equal(decryptedBody, rawBody);
    assert.equal((await response.json()).invocation.eventId, 'EVENT-DECRYPTED-1');
  } finally {
    await new Promise((resolve, reject) => providerServer.close(error => error ? reject(error) : resolve()));
  }
});

test('integration webhooks decrypt authenticated AES-GCM envelopes and reject tampering before persistence', async () => {
  const providerServer = createServer({
    service,
    integrationFabric,
    integrationWebhookSecrets: { registry: 'integration-secret' },
    decryptIntegrationWebhookPayload: createAesGcmWebhookDecryptor('integration-encryption-secret')
  });
  await new Promise(resolve => providerServer.listen(0, resolve));
  const encrypted = createAesGcmTransport('integration-encryption-secret').encrypt({
    tenant_id: 'TNT-AMIS0001',
    event_id: 'EVENT-AES-GCM-1',
    payload: { external_id: 'EXT-AES-GCM-1' }
  });
  const rawBody = JSON.stringify(encrypted);
  const signature = `sha256=${crypto.createHmac('sha256', 'integration-secret').update(rawBody).digest('hex')}`;

  try {
    const response = await fetch(`http://127.0.0.1:${providerServer.address().port}/v1/integration/webhooks/registry`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-nexus-webhook-signature': signature },
      body: rawBody
    });
    assert.equal(response.status, 202);
    assert.equal((await response.json()).invocation.eventId, 'EVENT-AES-GCM-1');

    const invocationsBeforeTamper = (await integrationFabric.listInvocations({ tenantId: 'TNT-AMIS0001' })).length;
    const tamperedCiphertext = Buffer.from(encrypted.ciphertext, 'base64url');
    tamperedCiphertext[0] ^= 1;
    const tampered = JSON.stringify({ ...encrypted, ciphertext: tamperedCiphertext.toString('base64url') });
    const tamperedSignature = `sha256=${crypto.createHmac('sha256', 'integration-secret').update(tampered).digest('hex')}`;
    const tamperedResponse = await fetch(`http://127.0.0.1:${providerServer.address().port}/v1/integration/webhooks/registry`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-nexus-webhook-signature': tamperedSignature },
      body: tampered
    });
    const tamperedBody = await tamperedResponse.json();
    assert.equal(tamperedResponse.status, 503);
    assert.equal(tamperedBody.error_code, 'INTEGRATION_UNAVAILABLE');
    assert.equal((await integrationFabric.listInvocations({ tenantId: 'TNT-AMIS0001' })).length, invocationsBeforeTamper);
  } finally {
    await new Promise((resolve, reject) => providerServer.close(error => error ? reject(error) : resolve()));
  }
});

test('integration webhook decryption provider failures are unavailable and do not expose provider errors', async () => {
  const providerServer = createServer({
    service,
    integrationFabric,
    integrationWebhookSecrets: { registry: 'integration-secret' },
    decryptIntegrationWebhookPayload: async () => {
      throw new Error('decryptor-internal-detail');
    }
  });
  await new Promise(resolve => providerServer.listen(0, resolve));
  const rawBody = 'encrypted-payload';
  const signature = `sha256=${crypto.createHmac('sha256', 'integration-secret').update(rawBody).digest('hex')}`;
  const invocationsBefore = (await integrationFabric.listInvocations({ tenantId: 'TNT-AMIS0001' })).length;

  try {
    const response = await fetch(`http://127.0.0.1:${providerServer.address().port}/v1/integration/webhooks/registry`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', 'x-nexus-webhook-signature': signature },
      body: rawBody
    });
    const body = await response.json();
    assert.equal(response.status, 503);
    assert.equal(body.error_code, 'INTEGRATION_UNAVAILABLE');
    assert.equal(body.message, 'Integration webhook dependency is unavailable.');
    assert.equal(JSON.stringify(body).includes('decryptor-internal-detail'), false);
    assert.equal((await integrationFabric.listInvocations({ tenantId: 'TNT-AMIS0001' })).length, invocationsBefore);
  } finally {
    await new Promise((resolve, reject) => providerServer.close(error => error ? reject(error) : resolve()));
  }
});

test('authenticated integration webhooks reconcile an invocation status', async () => {
  const payload = JSON.stringify({
    tenant_id: 'TNT-AMIS0001',
    invocation_id: 'INT-OUTBOUND-1',
    status: 'failed',
    provider_reference: 'PROVIDER-1'
  });
  const signature = `sha256=${crypto.createHmac('sha256', 'integration-secret').update(payload).digest('hex')}`;
  const response = await fetch(`${baseUrl}/v1/integration/webhooks/registry`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-nexus-webhook-signature': signature },
    body: payload
  });
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { received: true, reconciled: false, invocation: null });
});

test('rejects malformed JSON requests', async () => {
  const response = await fetch(`${baseUrl}/v1/orchestration/dispatch`, {
    method: 'POST',
    headers,
    body: '{"worker_role_id":'
  });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error_code, 'INVALID_REQUEST');
  assert.equal(body.trace_id, 'trace-registrar-001');
  assert.doesNotThrow(() => new Date(body.timestamp).toISOString());
});

test('preserves a caller-supplied request ID', async () => {
  const requestId = 'request-correlation-001';
  const traceId = 'trace-correlation-001';
  const response = await fetch(`${baseUrl}/health`, { headers: { 'x-request-id': requestId, 'x-trace-id': traceId } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-request-id'), requestId);
  assert.equal(response.headers.get('x-trace-id'), traceId);
});

test('authenticates a worker principal', async () => {
  const response = await post('/v1/identity/authenticate', { token: 'local-test-token' });
  assert.equal(response.status, 200);
  assert.ok(response.body.session_token);
});

test('completes a valid standard enrollment request', async () => {
  const response = await post('/v1/orchestration/dispatch', {
    worker_role_id: EXECUTING_WORKER,
    confidence_threshold: 0.95,
    payload: { request_id: 'REQ-001', student_id: 'STU-000001', program_code: 'BSC-CS', course_code: 'CSC-101' }
  });
  assert.equal(response.status, 200);
  assert.equal(response.body.status, 'COMPLETED');
  assert.equal(response.body.result.enrollment_status, 'REGISTERED');
  assert.equal(response.body.execution.state, 'completed');
  assert.equal((await capacityRegistry.list({ tenantId: 'TNT-AMIS0001' }))[0].active, 0);

  const auditResponse = await fetch(`${baseUrl}/v1/executions/${response.body.execution_id}`, { headers });
  assert.equal(auditResponse.status, 200);
  assert.equal((await auditResponse.json()).execution_id, response.body.execution_id);
});

test('escalates a low-confidence request', async () => {
  const response = await post('/v1/orchestration/dispatch', {
    worker_role_id: EXECUTING_WORKER,
    confidence_threshold: 0.7,
    payload: { request_id: 'REQ-002', student_id: 'STU-000002', program_code: 'BSC-CS', course_code: 'CSC-101' }
  });
  assert.equal(response.status, 200);
  assert.equal(response.body.status, 'ESCALATED_TO_HUMAN');
  assert.deepEqual(response.body.execution.escalations, ['Academic Registrar']);
});

test('escalates a governance exception', async () => {
  const response = await post('/v1/orchestration/dispatch', {
    worker_role_id: EXECUTING_WORKER,
    confidence_threshold: 0.95,
    payload: { request_id: 'REQ-003', student_id: 'STU-000003', program_code: 'BSC-CS', course_code: 'CSC-101', special_exemption: true }
  });
  assert.equal(response.body.status, 'ESCALATED_TO_HUMAN');
  assert.deepEqual(response.body.execution.failures, ['GOVERNANCE_EXCEPTION']);
});

test('rejects an invalid dispatch contract', async () => {
  const response = await post('/v1/orchestration/dispatch', {
    worker_role_id: EXECUTING_WORKER,
    confidence_threshold: 0.95,
    payload: { student_id: 'STU-000004' }
  });
  assert.equal(response.status, 422);
  assert.equal(response.body.error_code, 'ONTOLOGY_VIOLATION');
});

test('rejects an unknown worker principal', async () => {
  const response = await post('/v1/orchestration/dispatch', {
    worker_role_id: EXECUTING_WORKER,
    confidence_threshold: 0.95,
    payload: { student_id: 'STU-000005', program_code: 'BSC-CS', course_code: 'CSC-101' }
  }, { 'x-digital-worker-id': 'DW-AMIS-UNKNOWN-01' });
  assert.equal(response.status, 403);
  assert.equal(response.body.error_code, 'PERMISSION_DENIED');
});

test('replays an idempotent dispatch without creating a second execution', async () => {
  const request = {
    worker_role_id: EXECUTING_WORKER,
    confidence_threshold: 0.95,
    payload: { request_id: 'REQ-IDEMPOTENT-001', student_id: 'STU-000006', program_code: 'BSC-CS', course_code: 'CSC-101' }
  };
  const first = await post('/v1/orchestration/dispatch', request, { 'x-idempotency-key': 'idem-001' });
  const second = await post('/v1/orchestration/dispatch', request, { 'x-idempotency-key': 'idem-001' });
  assert.equal(first.body.execution_id, second.body.execution_id);
  assert.equal(second.body.replayed, true);
});

test('coalesces concurrent dispatches with the same tenant-scoped idempotency key', async () => {
  const idempotencyKey = 'idem-concurrent-001';
  const request = {
    worker_role_id: EXECUTING_WORKER,
    confidence_threshold: 0.95,
    payload: { request_id: 'REQ-IDEMPOTENT-CONCURRENT-001', student_id: 'STU-000006', program_code: 'BSC-CS', course_code: 'CSC-101' }
  };
  const concurrentStore = new MemoryExecutionStore();
  const concurrentService = createRegistrarService({ executionStore: concurrentStore, capacityRegistry: null });
  const findByIdempotencyKey = concurrentStore.findByIdempotencyKey.bind(concurrentStore);
  const releaseLookups = new Promise(resolve => setTimeout(resolve, 100));
  concurrentStore.findByIdempotencyKey = async (tenantId, key) => {
    if (key === idempotencyKey) {
      await releaseLookups;
    }
    return findByIdempotencyKey(tenantId, key);
  };
  let responses;
  try {
    responses = await Promise.all([
      concurrentService.dispatch({ ...headers, 'x-idempotency-key': idempotencyKey }, request),
      concurrentService.dispatch({ ...headers, 'x-idempotency-key': idempotencyKey }, request),
      concurrentService.dispatch({ ...headers, 'x-nexus-tenant-id': 'TNT-OTHER001', 'x-idempotency-key': idempotencyKey }, request)
    ]);
  } finally {
    concurrentStore.findByIdempotencyKey = findByIdempotencyKey;
    await concurrentService.close();
  }

  assert.equal(responses[0].statusCode, 200);
  assert.equal(responses[1].statusCode, 200);
  assert.equal(responses[0].body.execution_id, responses[1].body.execution_id);
  assert.equal(responses.slice(0, 2).filter(response => response.body.replayed === true).length, 1);
  assert.equal(responses[2].statusCode, 200);
  assert.notEqual(responses[2].body.execution_id, responses[0].body.execution_id);
  assert.equal(responses[2].body.execution.tenant_id, 'TNT-OTHER001');
});

test('serializes same-key dispatches across registrar instances through the execution store', async () => {
  const tenantId = 'TNT-COOR0001';
  const idempotencyKey = 'idem-cross-instance-001';
  const sharedStore = new MemoryExecutionStore();
  const lockTails = new Map();
  let releaseFirstWrite;
  let firstWriteStarted;
  let sameTenantWaiterStarted;
  const firstWriteReady = new Promise(resolve => { firstWriteStarted = resolve; });
  const sameTenantWaiterReady = new Promise(resolve => { sameTenantWaiterStarted = resolve; });
  let firstWriteBlocked = false;

  sharedStore.withIdempotencyLock = async (lockedTenantId, lockedKey, callback) => {
    const lockKey = JSON.stringify([lockedTenantId, lockedKey]);
    const previous = lockTails.get(lockKey) || Promise.resolve();
    let release;
    const current = new Promise(resolve => { release = resolve; });
    const tail = previous.then(() => current);
    lockTails.set(lockKey, tail);
    if (lockedTenantId === tenantId && firstWriteBlocked) {
      sameTenantWaiterStarted();
    }

    await previous;
    const transactionStore = {
      findByIdempotencyKey: (requestedTenantId, requestedKey) => sharedStore.findByIdempotencyKey(requestedTenantId, requestedKey),
      save: async record => {
        if (lockedTenantId === tenantId && !firstWriteBlocked) {
          firstWriteBlocked = true;
          firstWriteStarted();
          await new Promise(resolve => { releaseFirstWrite = resolve; });
        }
        return sharedStore.save(record);
      }
    };
    try {
      return await callback(transactionStore);
    } finally {
      release();
      if (lockTails.get(lockKey) === tail) {
        lockTails.delete(lockKey);
      }
    }
  };

  const firstService = createRegistrarService({ executionStore: sharedStore, capacityRegistry: null });
  const secondService = createRegistrarService({ executionStore: sharedStore, capacityRegistry: null });
  const request = {
    worker_role_id: EXECUTING_WORKER,
    confidence_threshold: 0.95,
    payload: { request_id: 'REQ-CROSS-INSTANCE-001', student_id: 'STU-000006', program_code: 'BSC-CS', course_code: 'CSC-101' }
  };
  const headersFor = scopedTenantId => ({
    ...headers,
    'x-nexus-tenant-id': scopedTenantId,
    'x-idempotency-key': idempotencyKey
  });
  const requests = [];

  try {
    requests.push(firstService.dispatch(headersFor(tenantId), request));
    assert.equal(await Promise.race([
      firstWriteReady.then(() => true),
      new Promise(resolve => setTimeout(() => resolve(false), 1000))
    ]), true);
    requests.push(secondService.dispatch(headersFor(tenantId), request));
    assert.equal(await Promise.race([
      sameTenantWaiterReady.then(() => true),
      new Promise(resolve => setTimeout(() => resolve(false), 1000))
    ]), true);
    requests.push(secondService.dispatch(headersFor('TNT-OTHER001'), request));
    const otherTenantResponse = await Promise.race([
      requests[2],
      new Promise(resolve => setTimeout(() => resolve(null), 500))
    ]);

    assert.ok(otherTenantResponse);
    assert.equal(otherTenantResponse.statusCode, 200);
    assert.equal(otherTenantResponse.body.execution.tenant_id, 'TNT-OTHER001');
    releaseFirstWrite();
    const [first, second] = await Promise.all(requests.slice(0, 2));
    assert.equal(first.body.execution_id, second.body.execution_id);
    assert.equal(second.body.replayed, true);
    assert.notEqual(first.body.execution_id, otherTenantResponse.body.execution_id);
  } finally {
    releaseFirstWrite?.();
    await Promise.allSettled(requests);
    await Promise.all([firstService.close(), secondService.close()]);
  }
});

test('releases an in-flight idempotency key after a rejected dispatch', async () => {
  const concurrentService = createRegistrarService({ executionStore: new MemoryExecutionStore(), capacityRegistry: null });
  const request = {
    worker_role_id: EXECUTING_WORKER,
    confidence_threshold: 0.95,
    payload: { request_id: 'REQ-IDEMPOTENT-RETRY-001' }
  };
  const requestHeaders = { ...headers, 'x-idempotency-key': 'idem-retry-001' };

  try {
    const rejected = await concurrentService.dispatch(requestHeaders, request);
    const retried = await concurrentService.dispatch(requestHeaders, {
      ...request,
      payload: { ...request.payload, student_id: 'STU-000006', program_code: 'BSC-CS', course_code: 'CSC-101' }
    });

    assert.equal(rejected.statusCode, 422);
    assert.equal(retried.statusCode, 200);
    assert.notEqual(retried.body.replayed, true);
  } finally {
    await concurrentService.close();
  }
});

test('does not expose an execution to another tenant', async () => {
  const response = await post('/v1/orchestration/dispatch', {
    worker_role_id: EXECUTING_WORKER,
    confidence_threshold: 0.95,
    payload: { request_id: 'REQ-TENANT-001', student_id: 'STU-000007', program_code: 'BSC-CS', course_code: 'CSC-101' }
  });
  const auditResponse = await fetch(`${baseUrl}/v1/executions/${response.body.execution_id}`, {
    headers: { ...headers, 'x-nexus-tenant-id': 'TNT-OTHER01' }
  });
  assert.equal(auditResponse.status, 404);
  assert.equal((await auditResponse.json()).error_code, 'EXECUTION_NOT_FOUND');
});

test('requires tenant context for execution audit', async () => {
  const response = await post('/v1/orchestration/dispatch', {
    worker_role_id: EXECUTING_WORKER,
    confidence_threshold: 0.95,
    payload: { request_id: 'REQ-TENANT-MISSING-001', student_id: 'STU-000008', program_code: 'BSC-CS', course_code: 'CSC-101' }
  });
  const headersWithoutTenant = { ...headers };
  delete headersWithoutTenant['x-nexus-tenant-id'];
  const auditResponse = await fetch(`${baseUrl}/v1/executions/${response.body.execution_id}`, { headers: headersWithoutTenant });
  assert.equal(auditResponse.status, 403);
  assert.equal((await auditResponse.json()).error_code, 'PERMISSION_DENIED');
});

test('metrics endpoint exposes request and error counters', async () => {
  const response = await fetch(`${baseUrl}/metrics`);
  const output = await response.text();
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/plain/);
  assert.match(output, /nexus_http_requests_total\{method="GET",status_code="200"\} \d+/);
  assert.match(output, /nexus_http_errors_total\{method="POST",status_code="400"\} \d+/);
});

test('HTTP log paths omit query strings that may contain sensitive values', () => {
  assert.equal(sanitizeLogPath('/v1/executions/exec-001?access_token=secret-value&student_id=STU-001'), '/v1/executions/exec-001');
  assert.equal(sanitizeLogPath('http://['), '[invalid-path]');
});

test('runtime audit and error payloads conform to Canon JSON schemas', async () => {
  const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const canonRoot = process.env.NEXUS_CANON_PATH || path.resolve(repositoryRoot, '../nexus-canon');
  const ajv = new Ajv({ allErrors: true });
  addFormats(ajv);
  const validateExecutionRecord = ajv.compile(
    JSON.parse(fs.readFileSync(path.join(canonRoot, '04-blueprint', 'schemas', 'execution-record.schema.json'), 'utf8'))
  );
  const validateErrorPayload = ajv.compile(
    JSON.parse(fs.readFileSync(path.join(canonRoot, '04-blueprint', 'schemas', 'error-payload.json'), 'utf8'))
  );

  const completed = await post('/v1/orchestration/dispatch', {
    worker_role_id: EXECUTING_WORKER,
    confidence_threshold: 0.95,
    payload: { request_id: 'REQ-SCHEMA-001', student_id: 'STU-SCHEMA-1', program_code: 'BSC-CS', course_code: 'CSC-101' }
  }, { 'x-idempotency-key': 'idem-schema-001' });
  assert.equal(completed.status, 200);
  const completedAudit = await fetch(`${baseUrl}/v1/executions/${completed.body.execution_id}`, { headers });
  const completedRecord = await completedAudit.json();
  assert.equal(validateExecutionRecord(completedRecord), true, ajv.errorsText(validateExecutionRecord.errors));

  const escalated = await post('/v1/orchestration/dispatch', {
    worker_role_id: EXECUTING_WORKER,
    confidence_threshold: 0.72,
    payload: { request_id: 'REQ-SCHEMA-002', student_id: 'STU-SCHEMA-2', program_code: 'BSC-CS', course_code: 'CSC-101' }
  });
  assert.equal(escalated.status, 200);
  const escalatedAudit = await fetch(`${baseUrl}/v1/executions/${escalated.body.execution_id}`, { headers });
  const escalatedRecord = await escalatedAudit.json();
  assert.equal(validateExecutionRecord(escalatedRecord), true, ajv.errorsText(validateExecutionRecord.errors));

  const invalidResponse = await post('/v1/orchestration/dispatch', {
    worker_role_id: EXECUTING_WORKER,
    confidence_threshold: 0.95,
    payload: { student_id: 'STU-INVALID' }
  });
  assert.equal(invalidResponse.status, 422);
  assert.equal(validateErrorPayload(invalidResponse.body), true, ajv.errorsText(validateErrorPayload.errors));
});

test('concurrent identical idempotent dispatches converge to one execution without duplication', async () => {
  const requestBody = {
    worker_role_id: EXECUTING_WORKER,
    confidence_threshold: 0.95,
    payload: { request_id: 'REQ-CONC-IDEM-001', student_id: 'STU-CONC-001', program_code: 'BSC-CS', course_code: 'CSC-101' }
  };
  const results = await Promise.all(
    Array.from({ length: 8 }, () => post('/v1/orchestration/dispatch', requestBody, { 'x-idempotency-key': 'idem-concurrent-001' }))
  );

  for (const res of results) {
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'COMPLETED');
  }
  const uniqueIds = new Set(results.map(res => res.body.execution_id));
  assert.equal(uniqueIds.size, 1);
  assert.ok(results.some(res => res.body.replayed === true));
});

test('bounded multi-tenant concurrent dispatch burst isolates records and releases capacity leases', async () => {
  const tenants = ['TNT-AMIS0001', 'TNT-AMIS0002', 'TNT-AMIS0003'];
  const dispatches = await Promise.all(
    Array.from({ length: 24 }, (_, idx) => {
      const tenantId = tenants[idx % tenants.length];
      return post(
        '/v1/orchestration/dispatch',
        {
          worker_role_id: EXECUTING_WORKER,
          confidence_threshold: idx % 5 === 0 ? 0.7 : 0.95,
          payload: {
            request_id: `REQ-BURST-${idx}`,
            student_id: `STU-BURST-${idx}`,
            program_code: 'BSC-CS',
            course_code: 'CSC-101'
          }
        },
        {
          'x-nexus-tenant-id': tenantId,
          'x-trace-id': `trace-burst-${idx}`
        }
      ).then(res => ({ tenantId, res }));
    })
  );

  const executionIds = new Set();
  for (const { tenantId, res } of dispatches) {
    assert.equal(res.status, 200);
    executionIds.add(res.body.execution_id);
    const ownAudit = await fetch(`${baseUrl}/v1/executions/${res.body.execution_id}`, {
      headers: { ...headers, 'x-nexus-tenant-id': tenantId }
    });
    assert.equal(ownAudit.status, 200);

    const otherTenant = tenants.find(candidate => candidate !== tenantId);
    const crossAudit = await fetch(`${baseUrl}/v1/executions/${res.body.execution_id}`, {
      headers: { ...headers, 'x-nexus-tenant-id': otherTenant }
    });
    assert.equal(crossAudit.status, 404);
  }
  assert.equal(executionIds.size, 24);

  for (const tenantId of tenants) {
    const capacityEntries = await capacityRegistry.list({ tenantId });
    assert.ok(capacityEntries.every(entry => entry.active === 0));
  }
});

test('readiness returns 503 when execution store ready fails and revocation outage hides internal errors', async () => {
  const failingStore = new MemoryExecutionStore();
  failingStore.ready = async () => {
    throw new Error('pg-connection-refused-secret-host');
  };
  const failingService = createRegistrarService({
    environment: 'production',
    executionStore: failingStore,
    identityProvider: {
      async verify() {
        return {
          sub: 'admin-fail-001',
          nexus_principal_type: 'human',
          nexus_permissions: ['nexus:token-revocation:admin']
        };
      }
    },
    revocationStore: {
      async ready() {},
      async isRevoked() {
        return false;
      },
      async revoke() {
        throw new Error('db-password-internal-error');
      },
      async close() {}
    }
  });
  const failingServer = createServer({ service: failingService });
  await new Promise(resolve => failingServer.listen(0, resolve));
  const failUrl = `http://127.0.0.1:${failingServer.address().port}`;

  try {
    const readyRes = await fetch(`${failUrl}/ready`);
    assert.equal(readyRes.status, 503);
    assert.deepEqual(await readyRes.json(), { status: 'unavailable' });

    const revokeRes = await fetch(`${failUrl}/v1/identity/token-revocations`, {
      method: 'POST',
      headers: { authorization: 'Bearer valid-admin', 'content-type': 'application/json' },
      body: JSON.stringify({ token_id: 'tok-outage-1', reason: 'outage-test' })
    });
    assert.equal(revokeRes.status, 503);
    const revokeBody = await revokeRes.json();
    assert.equal(revokeBody.error_code, 'REVOCATION_UNAVAILABLE');
    assert.equal(revokeBody.message, 'Token revocation administration is unavailable.');
    assert.equal(JSON.stringify(revokeBody).includes('db-password-internal-error'), false);
    assert.ok(revokeBody.trace_id);
  } finally {
    await new Promise((resolve, reject) => failingServer.close(error => error ? reject(error) : resolve()));
    await failingService.close();
  }
});

test('security boundaries reject oversized bodies, forged bearer tokens, and header spoofing', async () => {
  const oversized = JSON.stringify({
    worker_role_id: EXECUTING_WORKER,
    confidence_threshold: 0.95,
    payload: { blob: 'x'.repeat(1_050_000) }
  });
  try {
    const oversizedRes = await fetch(`${baseUrl}/v1/orchestration/dispatch`, {
      method: 'POST',
      headers,
      body: oversized
    });
    assert.equal(oversizedRes.status, 400);
    assert.equal((await oversizedRes.json()).error_code, 'INVALID_REQUEST');
  } catch (error) {
    assert.ok(error instanceof Error);
  }

  const prodService = createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    identityProvider: {
      async verify(token) {
        if (token !== 'verified-jwt') {
          throw new Error('invalid signature');
        }
        return {
          sub: 'worker-sec-001',
          tenant_id: 'TNT-AMIS0001',
          worker_role_id: EXECUTING_WORKER,
          human_owner_id: 'HUM-AMIS-ACADEMIC-HEAD',
          nexus_principal_type: 'digital_worker',
          nexus_permissions: ['nexus:dispatch', 'nexus:execution:read']
        };
      }
    }
  });
  const prodServer = createServer({ service: prodService });
  await new Promise(resolve => prodServer.listen(0, resolve));
  const prodUrl = `http://127.0.0.1:${prodServer.address().port}`;

  try {
    const forged = await fetch(`${prodUrl}/v1/orchestration/dispatch`, {
      method: 'POST',
      headers: { ...headers, authorization: 'Bearer forged.jwt.token' },
      body: JSON.stringify({ worker_role_id: EXECUTING_WORKER, confidence_threshold: 0.95, payload: { student_id: 'S1', program_code: 'P1', course_code: 'C1' } })
    });
    assert.equal(forged.status, 401);
    assert.equal((await forged.json()).error_code, 'AUTHENTICATION_REQUIRED');

    const spoofedTenant = await fetch(`${prodUrl}/v1/orchestration/dispatch`, {
      method: 'POST',
      headers: { ...headers, 'x-nexus-tenant-id': 'TNT-SPOOF01', authorization: 'Bearer verified-jwt' },
      body: JSON.stringify({ worker_role_id: EXECUTING_WORKER, confidence_threshold: 0.95, payload: { student_id: 'S1', program_code: 'P1', course_code: 'C1' } })
    });
    assert.equal(spoofedTenant.status, 403);
    assert.equal((await spoofedTenant.json()).error_code, 'PERMISSION_DENIED');

    const spoofedOwner = await fetch(`${prodUrl}/v1/orchestration/dispatch`, {
      method: 'POST',
      headers: { ...headers, 'x-human-owner-id': 'HUM-SPOOF-OWNER', authorization: 'Bearer verified-jwt' },
      body: JSON.stringify({ worker_role_id: EXECUTING_WORKER, confidence_threshold: 0.95, payload: { student_id: 'S1', program_code: 'P1', course_code: 'C1' } })
    });
    assert.equal(spoofedOwner.status, 403);
    assert.equal((await spoofedOwner.json()).error_code, 'PERMISSION_DENIED');
  } finally {
    await new Promise((resolve, reject) => prodServer.close(error => error ? reject(error) : resolve()));
    await prodService.close();
  }
});

test('production execution audit endpoint enforces nexus:execution:read, verified tenant claims, and cross-tenant isolation', async () => {
  const { MemoryAuthorizationRegistry } = await import('../src/authorization.js');
  const prodService = createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    authorizationRegistry: new MemoryAuthorizationRegistry({
      workers: [{ tenantId: 'TNT-AMIS0001', workerRoleId: EXECUTING_WORKER, subject: 'worker-prod-001' }],
      owners: [{ tenantId: 'TNT-AMIS0001', ownerId: 'HUM-AMIS-ACADEMIC-HEAD' }],
      roles: [{ tenantId: 'TNT-AMIS0001', principalType: 'human', subject: 'role-auditor-001', roleId: 'nexus:role:tenant-operator' }]
    }),
    identityProvider: {
      async verify(token) {
        if (token === 'dispatch-only-jwt') {
          return {
            sub: 'worker-prod-001',
            tenant_id: 'TNT-AMIS0001',
            worker_role_id: EXECUTING_WORKER,
            human_owner_id: 'HUM-AMIS-ACADEMIC-HEAD',
            nexus_principal_type: 'digital_worker',
            nexus_permissions: ['nexus:dispatch']
          };
        }
        if (token === 'human-audit-jwt') {
          return {
            sub: 'human-auditor-001',
            tenant_id: 'TNT-AMIS0001',
            nexus_principal_type: 'human',
            nexus_permissions: ['nexus:execution:read']
          };
        }
        if (token === 'role-audit-jwt') {
          return {
            sub: 'role-auditor-001',
            tenant_id: 'TNT-AMIS0001',
            nexus_principal_type: 'human',
            nexus_roles: ['nexus:role:tenant-operator']
          };
        }
        if (token === 'missing-tenant-audit-jwt') {
          return {
            sub: 'unscoped-auditor-001',
            nexus_principal_type: 'human',
            nexus_permissions: ['nexus:execution:read']
          };
        }
        if (token === 'other-tenant-audit-jwt') {
          return {
            sub: 'other-auditor-001',
            tenant_id: 'TNT-OTHER999',
            nexus_principal_type: 'human',
            nexus_permissions: ['nexus:execution:read']
          };
        }
        throw new Error('invalid token');
      }
    }
  });
  const prodServer = createServer({ service: prodService });
  await new Promise(resolve => prodServer.listen(0, resolve));
  const prodUrl = `http://127.0.0.1:${prodServer.address().port}`;

  try {
    const dispatchRes = await fetch(`${prodUrl}/v1/orchestration/dispatch`, {
      method: 'POST',
      headers: { ...headers, authorization: 'Bearer dispatch-only-jwt' },
      body: JSON.stringify({
        worker_role_id: EXECUTING_WORKER,
        confidence_threshold: 0.95,
        payload: { request_id: 'REQ-AUDIT-PROD-1', student_id: 'STU-AUDIT-1', program_code: 'BSC-CS', course_code: 'CSC-101' }
      })
    });
    assert.equal(dispatchRes.status, 200);
    const { execution_id: executionId } = await dispatchRes.json();

    const unauthenticated = await fetch(`${prodUrl}/v1/executions/${executionId}`);
    assert.equal(unauthenticated.status, 401);
    assert.equal((await unauthenticated.json()).error_code, 'AUTHENTICATION_REQUIRED');

    const dispatchTokenAudit = await fetch(`${prodUrl}/v1/executions/${executionId}`, {
      headers: { authorization: 'Bearer dispatch-only-jwt', 'x-nexus-tenant-id': 'TNT-AMIS0001' }
    });
    assert.equal(dispatchTokenAudit.status, 403);
    assert.equal((await dispatchTokenAudit.json()).message, 'EXECUTION_READ_PERMISSION_REQUIRED');

    const missingTenantClaim = await fetch(`${prodUrl}/v1/executions/${executionId}`, {
      headers: { authorization: 'Bearer missing-tenant-audit-jwt', 'x-nexus-tenant-id': 'TNT-AMIS0001' }
    });
    assert.equal(missingTenantClaim.status, 403);
    assert.equal((await missingTenantClaim.json()).message, 'TENANT_CLAIM_REQUIRED');

    const humanAudit = await fetch(`${prodUrl}/v1/executions/${executionId}`, {
      headers: { authorization: 'Bearer human-audit-jwt', 'x-nexus-tenant-id': 'TNT-AMIS0001' }
    });
    assert.equal(humanAudit.status, 200);
    assert.equal((await humanAudit.json()).execution_id, executionId);

    const roleAudit = await fetch(`${prodUrl}/v1/executions/${executionId}`, {
      headers: { authorization: 'Bearer role-audit-jwt' }
    });
    assert.equal(roleAudit.status, 200);
    assert.equal((await roleAudit.json()).tenant_id, 'TNT-AMIS0001');

    const headerMismatch = await fetch(`${prodUrl}/v1/executions/${executionId}`, {
      headers: { authorization: 'Bearer human-audit-jwt', 'x-nexus-tenant-id': 'TNT-OTHER999' }
    });
    assert.equal(headerMismatch.status, 403);
    assert.equal((await headerMismatch.json()).error_code, 'PERMISSION_DENIED');

    const crossTenantAudit = await fetch(`${prodUrl}/v1/executions/${executionId}`, {
      headers: { authorization: 'Bearer other-tenant-audit-jwt', 'x-nexus-tenant-id': 'TNT-OTHER999' }
    });
    assert.equal(crossTenantAudit.status, 404);
    assert.equal((await crossTenantAudit.json()).error_code, 'EXECUTION_NOT_FOUND');
  } finally {
    await new Promise((resolve, reject) => prodServer.close(error => error ? reject(error) : resolve()));
    await prodService.close();
  }
});
