import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRegistrarService } from './registrar.js';
import { MetricsRegistry } from './metrics.js';
import { CommunicationWebhookAuthenticationError, handleCommunicationWebhook, MemoryCommunicationWebhookReplayStore } from './communication-webhook.js';
import { IntegrationWebhookAuthenticationError, IntegrationWebhookDependencyError, handleIntegrationWebhook } from './integration-webhook.js';

function createRequestId(request) {
  return request.headers['x-request-id'] || crypto.randomUUID();
}

function createTraceId(request) {
  return request.headers['x-trace-id'] || crypto.randomUUID();
}

export function sanitizeLogPath(requestUrl) {
  try {
    return new URL(requestUrl, 'http://nexus.invalid').pathname;
  } catch {
    return '[invalid-path]';
  }
}

function sendJson(response, statusCode, body) {
  const normalizedBody = statusCode >= 400 && body && typeof body === 'object' && typeof body.error_code === 'string'
    ? {
        ...body,
        trace_id: body.trace_id || response.traceId,
        timestamp: body.timestamp || new Date().toISOString(),
        escalation_required: typeof body.escalation_required === 'boolean' ? body.escalation_required : false
      }
    : body;
  const payload = JSON.stringify(normalizedBody);
  response.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-request-id': response.requestId,
    'x-trace-id': response.traceId
  });
  response.end(payload);
}

function sendMetrics(response, metrics) {
  const payload = metrics.toPrometheus();
  response.writeHead(200, {
    'content-type': 'text/plain; version=0.0.4; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-request-id': response.requestId,
    'x-trace-id': response.traceId
  });
  response.end(payload);
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let data = '';
    request.setEncoding('utf8');
    request.on('data', chunk => {
      data += chunk;
      if (data.length > 1_000_000) {
        reject(new Error('request body too large'));
        request.destroy();
      }
    });
    request.on('end', () => {
      if (!data) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new Error('invalid JSON'));
      }
    });
    request.on('error', reject);
  });
}

function readRawBody(request) {
  return new Promise((resolve, reject) => {
    let data = '';
    request.setEncoding('utf8');
    request.on('data', chunk => {
      data += chunk;
      if (data.length > 1_000_000) {
        reject(new Error('request body too large'));
        request.destroy();
      }
    });
    request.on('end', () => resolve(data));
    request.on('error', reject);
  });
}

export function createServer({ service = null, knowledgeEmbeddingProvider = null, knowledgeVectorIndexProvider = null, communicationEngine = null, communicationWebhookSecrets = {}, resolveCommunicationWebhookSecret = null, communicationWebhookReplayStore = new MemoryCommunicationWebhookReplayStore(), integrationFabric = null, integrationWebhookSecrets = {}, resolveIntegrationWebhookSecret = null, decryptIntegrationWebhookPayload = null, metrics = new MetricsRegistry() } = {}) {
  const activeService = service || createRegistrarService({ metrics });
  if (knowledgeEmbeddingProvider !== null && typeof knowledgeEmbeddingProvider.healthCheck !== 'function') {
    throw new TypeError('knowledgeEmbeddingProvider must expose healthCheck');
  }
  if (knowledgeVectorIndexProvider !== null && typeof knowledgeVectorIndexProvider.healthCheck !== 'function') {
    throw new TypeError('knowledgeVectorIndexProvider must expose healthCheck');
  }
  return http.createServer(async (request, response) => {
    const startedAt = Date.now();
    response.requestId = createRequestId(request);
    response.traceId = createTraceId(request);
    response.on('finish', () => {
      metrics.increment('nexus_http_requests_total', { method: request.method, status_code: response.statusCode });
      if (response.statusCode >= 400) {
        metrics.increment('nexus_http_errors_total', { method: request.method, status_code: response.statusCode });
      }
      metrics.observe('nexus_http_request_duration_ms', Date.now() - startedAt, { method: request.method });
      console.log(JSON.stringify({
        event: 'http_request',
        request_id: response.requestId,
        trace_id: response.traceId,
        method: request.method,
        path: sanitizeLogPath(request.url),
        status_code: response.statusCode,
        duration_ms: Date.now() - startedAt
      }));
    });
    try {
      if (request.method === 'GET' && request.url === '/health') {
        sendJson(response, 200, { status: 'ok' });
        return;
      }
      if (request.method === 'GET' && request.url === '/ready') {
        try {
          await activeService.ready();
          if (knowledgeEmbeddingProvider) {
            await knowledgeEmbeddingProvider.healthCheck();
          }
          if (knowledgeVectorIndexProvider) {
            await knowledgeVectorIndexProvider.healthCheck();
          }
        } catch {
          sendJson(response, 503, { status: 'unavailable' });
          return;
        }
        sendJson(response, 200, { status: 'ready' });
        return;
      }
      if (request.method === 'GET' && request.url === '/metrics') {
        sendMetrics(response, metrics);
        return;
      }
      if (request.method === 'POST' && request.url === '/v1/identity/authenticate') {
        const body = await readBody(request);
        const result = await activeService.authenticate(body.token);
        sendJson(response, result.ok ? 200 : 403, result.ok ? result : { error_code: 'PERMISSION_DENIED', message: 'Authentication failed.', escalation_required: false });
        return;
      }
      if (request.method === 'POST' && request.url === '/v1/identity/token-revocations') {
        const body = await readBody(request);
        const result = await activeService.revokeToken(request.headers, body);
        sendJson(response, result.statusCode, result.body);
        return;
      }
      if (request.method === 'POST' && request.url.startsWith('/v1/communication/webhooks/')) {
        if (!communicationEngine) {
          sendJson(response, 503, { error_code: 'COMMUNICATION_UNAVAILABLE', message: 'Communication webhook handling is unavailable.', escalation_required: false });
          return;
        }
        const channel = decodeURIComponent(request.url.slice('/v1/communication/webhooks/'.length));
        const secret = resolveCommunicationWebhookSecret
          ? await resolveCommunicationWebhookSecret({ channel })
          : communicationWebhookSecrets[channel];
        if (!secret) {
          sendJson(response, 404, { error_code: 'NOT_FOUND', message: 'Communication webhook channel is not configured.', escalation_required: false });
          return;
        }
        const rawBody = await readRawBody(request);
        const result = await handleCommunicationWebhook({
          engine: communicationEngine,
          rawBody,
          signature: request.headers['x-nexus-webhook-signature'],
          secret,
          replayStore: communicationWebhookReplayStore
        });
        sendJson(response, 200, result);
        return;
      }
      if (request.method === 'POST' && request.url.startsWith('/v1/integration/webhooks/')) {
        if (!integrationFabric) {
          sendJson(response, 503, { error_code: 'INTEGRATION_UNAVAILABLE', message: 'Integration webhook handling is unavailable.', escalation_required: false });
          return;
        }
        const adapterId = decodeURIComponent(request.url.slice('/v1/integration/webhooks/'.length));
        let secret;
        try {
          secret = resolveIntegrationWebhookSecret
            ? await resolveIntegrationWebhookSecret({ adapterId })
            : integrationWebhookSecrets[adapterId];
        } catch (error) {
          throw new IntegrationWebhookDependencyError('Integration webhook secret resolution failed.', error);
        }
        if (!secret) {
          sendJson(response, 404, { error_code: 'NOT_FOUND', message: 'Integration webhook adapter is not configured.', escalation_required: false });
          return;
        }
        const rawBody = await readRawBody(request);
        const result = await handleIntegrationWebhook({
          fabric: integrationFabric,
          adapterId,
          rawBody,
          signature: request.headers['x-nexus-webhook-signature'],
          secret,
          decryptPayload: decryptIntegrationWebhookPayload
        });
        sendJson(response, 202, result);
        return;
      }
      if (request.method === 'POST' && request.url === '/v1/orchestration/dispatch') {
        const body = await readBody(request);
        const result = await activeService.dispatch(request.headers, body);
        sendJson(response, result.statusCode, result.body);
        return;
      }
      if (request.method === 'GET' && request.url.startsWith('/v1/executions/')) {
        const authentication = await activeService.authenticateRequest(request.headers);
        const authorization = typeof activeService.authorizeExecutionRead === 'function'
          ? activeService.authorizeExecutionRead(request.headers, authentication)
          : (() => {
              if (!authentication.ok) {
                return { error_code: 'AUTHENTICATION_REQUIRED', message: 'A valid bearer token is required.', statusCode: 401 };
              }
              if (!activeService.canReadExecution(authentication)) {
                return { error_code: 'PERMISSION_DENIED', message: 'EXECUTION_READ_PERMISSION_REQUIRED', statusCode: 403 };
              }
              if (authentication.tenantId && request.headers['x-nexus-tenant-id'] && request.headers['x-nexus-tenant-id'] !== authentication.tenantId) {
                return { error_code: 'PERMISSION_DENIED', message: 'Tenant claim does not match the requested tenant.', statusCode: 403 };
              }
              const tenantId = authentication.production ? authentication.tenantId : (authentication.tenantId || request.headers['x-nexus-tenant-id']);
              if (!tenantId) {
                return { error_code: 'PERMISSION_DENIED', message: 'Tenant header is required.', statusCode: 403 };
              }
              return { tenantId };
            })();
        if (authorization.statusCode) {
          sendJson(response, authorization.statusCode, { error_code: authorization.error_code, message: authorization.message, escalation_required: false });
          return;
        }
        const pathname = request.url.split('?', 1)[0];
        const executionId = decodeURIComponent(pathname.slice('/v1/executions/'.length)).trim();
        if (!executionId) {
          sendJson(response, 404, { error_code: 'EXECUTION_NOT_FOUND', message: 'Execution record not found.', escalation_required: false });
          return;
        }
        const execution = await activeService.getExecution(executionId, authorization.tenantId);
        if (!execution) {
          sendJson(response, 404, { error_code: 'EXECUTION_NOT_FOUND', message: 'Execution record not found.', escalation_required: false });
          return;
        }
        sendJson(response, 200, execution);
        return;
      }
      sendJson(response, 404, { error_code: 'NOT_FOUND', message: 'Route not found.', escalation_required: false });
    } catch (error) {
      const authenticationFailure = error instanceof CommunicationWebhookAuthenticationError || error instanceof IntegrationWebhookAuthenticationError;
      const integrationDependencyFailure = error instanceof IntegrationWebhookDependencyError;
      sendJson(response, authenticationFailure ? 401 : integrationDependencyFailure ? 503 : 400, {
        error_code: authenticationFailure ? 'WEBHOOK_AUTHENTICATION_REQUIRED' : integrationDependencyFailure ? 'INTEGRATION_UNAVAILABLE' : 'INVALID_REQUEST',
        message: integrationDependencyFailure ? 'Integration webhook dependency is unavailable.' : error.message,
        escalation_required: false
      });
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT || 3000);
  const service = createRegistrarService();
  const server = createServer({ service });
  server.listen(port, () => console.log(`Nexus runtime listening on http://localhost:${port}`));
  const shutdown = async () => {
    server.close(async () => {
      await activeService.close();
      process.exit(0);
    });
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}
