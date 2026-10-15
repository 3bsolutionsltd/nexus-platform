import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { MemoryExecutionStore } from '../src/execution-store.js';
import { createRegistrarService, EXECUTING_WORKER } from '../src/registrar.js';
import { createServer } from '../src/server.js';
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
