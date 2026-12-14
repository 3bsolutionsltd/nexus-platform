import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FileExecutionStore, PostgresExecutionStore } from './execution-store.js';
import { createIdentityProvider } from './identity-provider.js';
import { createAuthorizationContext, createAuthorizationRegistry, hasPermission, PERMISSIONS, resolveRolePermissions } from './authorization.js';
import { createSecurityGovernanceMiddleware } from './security-governance.js';
import { AgentRuntime } from './agent-runtime.js';
import { OrchestrationEngine } from './orchestration-engine.js';
import { DecisionEngine, DECISION_OUTCOMES } from './decision-engine.js';
import { MemoryCapacityRegistry, PostgresCapacityRegistry } from './capacity-registry.js';
import { loadCanonAuthorizationCatalog, loadCanonManifest } from './canon-release.js';
import { PostgresTokenRevocationStore, TokenRevocationRetentionScheduler } from './revocation-store.js';
import { CanonAuthorizationAssignmentProvider } from './authorization-assignment-provider.js';
import { PostgresAuthorizationAssignmentStore } from './authorization-store.js';

const sourceDirectory = path.dirname(fileURLToPath(import.meta.url));
const canonRoot = process.env.NEXUS_CANON_PATH || path.resolve(sourceDirectory, '../../nexus-canon');
const manifest = loadCanonManifest({
  canonRoot,
  expectedRelease: process.env.NEXUS_CANON_RELEASE || null
});
const authorizationCatalog = loadCanonAuthorizationCatalog({ canonRoot });

const TENANT_PATTERN = /^TNT-[A-Z0-9]{8}$/;
const EXECUTING_WORKER = manifest.id;
const MINIMUM_CONFIDENCE = 0.9;

function createExecution(state, request, details = {}) {
  return {
    execution_id: `EXE-${crypto.randomUUID()}`,
    worker_id: EXECUTING_WORKER,
    worker_version: manifest.version,
    tenant_id: request.tenantId,
    idempotency_key: request.idempotencyKey,
    state,
    started_at: request.startedAt,
    completed_at: state === 'completed' || state === 'failed' ? new Date().toISOString() : null,
    input_references: [request.inputReference],
    validation_results: details.validationResults || [],
    process_version: 'enrollment-rules-1.0.0',
    output_references: details.outputReferences || [],
    delivery_status: details.deliveryStatus || 'not_applicable',
    accountable_human_role: manifest.accountability.accountable_human_role,
    approvals: details.approvals || [],
    warnings: details.warnings || [],
    escalations: details.escalations || [],
    failures: details.failures || [],
    retry_of: details.retryOf || null
  };
}

function createDefaultExecutionStore() {
  if (process.env.NODE_ENV === 'production' && !process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required in production');
  }
  return process.env.DATABASE_URL ? new PostgresExecutionStore() : new FileExecutionStore();
}

function createDefaultCapacityRegistry(environment) {
  if (process.env.NEXUS_CAPACITY_SCHEDULING !== 'true') {
    return null;
  }
  if (environment === 'production' && !process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required when capacity scheduling is enabled in production');
  }
  return process.env.DATABASE_URL ? new PostgresCapacityRegistry() : new MemoryCapacityRegistry();
}

export function createRegistrarService({ executionStore = createDefaultExecutionStore(), identityProvider = null, createIdentityProviderImpl = createIdentityProvider, revocationStore = null, createRevocationRetentionSchedulerImpl = options => new TokenRevocationRetentionScheduler(options), revocationCleanupIntervalMs = Number(process.env.NEXUS_TOKEN_REVOCATION_CLEANUP_INTERVAL_MS || 15 * 60 * 1000), revocationCleanupBatchSize = Number(process.env.NEXUS_TOKEN_REVOCATION_CLEANUP_BATCH_SIZE || 1000), onRevocationCleanupLeaseSkipped = null, onRevocationCleanupError = null, metrics = null, environment = process.env.NODE_ENV, authorizationRegistry = null, authorizationAssignmentProvider = null, authorizationAssignmentStore = null, createAuthorizationAssignmentStoreImpl = options => new PostgresAuthorizationAssignmentStore(options), capacityRegistry = createDefaultCapacityRegistry(environment), instanceId = process.env.NEXUS_INSTANCE_ID || null, workerCapacity = Number(process.env.NEXUS_WORKER_CAPACITY || 1), heartbeatIntervalMs = Number(process.env.NEXUS_CAPACITY_HEARTBEAT_MS || 15_000) } = {}) {
  const activeAuthorizationRegistry = authorizationRegistry || createAuthorizationRegistry(environment);
  const activeRevocationStore = revocationStore || (!identityProvider && environment === 'production' ? new PostgresTokenRevocationStore() : null);
  const activeAuthorizationAssignmentStore = authorizationAssignmentStore || (!authorizationAssignmentProvider && !authorizationRegistry && environment === 'production' && process.env.DATABASE_URL
    ? createAuthorizationAssignmentStoreImpl({ canonRelease: manifest.version, authorizationCatalog })
    : null);
  const activeAuthorizationAssignmentProvider = authorizationAssignmentProvider || (activeAuthorizationAssignmentStore
    ? new CanonAuthorizationAssignmentProvider({
      resolveAssignments: request => activeAuthorizationAssignmentStore.resolveAssignments(request),
      canonRelease: manifest.version,
      cacheTtlMs: Number(process.env.NEXUS_AUTHORIZATION_CACHE_TTL_MS || 0),
      cacheMaxEntries: Number(process.env.NEXUS_AUTHORIZATION_CACHE_MAX_ENTRIES || 1000),
      onCacheHit: metrics ? () => metrics.increment('nexus_authorization_provider_cache_hits_total') : undefined,
      onProviderFailure: metrics ? () => metrics.increment('nexus_authorization_provider_failures_total') : undefined,
      onCircuitOpen: metrics ? () => metrics.increment('nexus_authorization_provider_circuit_opens_total') : undefined
    })
    : null);
  const leaseSkipped = onRevocationCleanupLeaseSkipped || (metrics ? () => metrics.increment('nexus_token_revocation_retention_lease_skips_total') : () => {});
  const cleanupError = onRevocationCleanupError || (metrics ? () => metrics.increment('nexus_token_revocation_retention_cleanup_errors_total') : () => {});
  const cleanupCompleted = metrics ? deleted => metrics.increment('nexus_token_revocation_retention_deleted_total', {}, deleted) : () => {};
  const revocationRetentionScheduler = activeRevocationStore?.purgeExpired
    ? createRevocationRetentionSchedulerImpl({ store: activeRevocationStore, intervalMs: revocationCleanupIntervalMs, batchSize: revocationCleanupBatchSize, onLeaseSkipped: leaseSkipped, onError: cleanupError, onCleanup: cleanupCompleted })
    : null;
  const activeIdentityProvider = identityProvider || createIdentityProviderImpl({
    isTokenRevoked: activeRevocationStore ? ({ claims }) => activeRevocationStore.isRevoked(claims.jti) : null
  });
  const securityGovernance = createSecurityGovernanceMiddleware({ authorizationRegistry: activeAuthorizationRegistry, executingWorker: EXECUTING_WORKER, tenantPattern: TENANT_PATTERN });
  const agentRuntime = new AgentRuntime();
  const orchestrationEngine = new OrchestrationEngine({ agentRuntime, capacityRegistry, instanceId });
  const decisionEngine = new DecisionEngine({ minimumConfidence: MINIMUM_CONFIDENCE });
  let capacityReady;
  let heartbeatTimer;
  const capacityRegistrations = new Map();
  const inFlightExecutions = new Map();

  async function ensureCapacityReady() {
    if (!capacityRegistry) {
      return;
    }
    capacityReady ||= (async () => {
      await capacityRegistry.ready?.();
      heartbeatTimer = setInterval(() => {
        for (const tenantId of capacityRegistrations.keys()) {
          capacityRegistry.heartbeat({ tenantId, instanceId, workerId: EXECUTING_WORKER }).catch(() => {});
        }
      }, heartbeatIntervalMs);
      heartbeatTimer.unref?.();
    })();
    await capacityReady;
  }

  async function ensureTenantCapacity(tenantId) {
    if (!capacityRegistry) {
      return;
    }
    await ensureCapacityReady();
    let registration = capacityRegistrations.get(tenantId);
    if (!registration) {
      registration = capacityRegistry.register({ tenantId, instanceId, workerId: EXECUTING_WORKER, capacity: workerCapacity });
      capacityRegistrations.set(tenantId, registration);
    }
    await registration;
  }

  async function authenticate(token) {
    try {
      const claims = await activeIdentityProvider.verify(token);
      const result = { ok: true, subject: claims.sub || claims.subject, claims };
      if (environment !== 'production') {
        result.session_token = crypto.randomBytes(24).toString('hex');
        result.expires_at = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      }
      return result;
    } catch {
      return { ok: false };
    }
  }

  async function authenticateRequest(headers) {
    if (environment !== 'production') {
      return { ok: true, production: false };
    }
    const authorization = headers.authorization || '';
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      return { ok: false };
    }
    const result = await authenticate(match[1]);
    if (!result.ok) {
      return result;
    }
    const authorizationContext = await resolveRolePermissions({
      context: createAuthorizationContext(result.claims),
      catalog: authorizationCatalog,
      authorizationRegistry: activeAuthorizationAssignmentProvider || activeAuthorizationRegistry,
      production: true
    });
    return {
      ...result,
      production: true,
      ...authorizationContext
    };
  }

  async function dispatch(headers, body) {
    const authentication = await authenticateRequest(headers);
    if (!authentication.ok) {
      return { statusCode: 401, body: { error_code: 'AUTHENTICATION_REQUIRED', message: 'A valid bearer token is required.', escalation_required: false } };
    }
    const authorization = await securityGovernance.authorizeDispatch(headers, authentication);
    if (authorization.error) {
      const statusCode = authorization.statusCode;
      const errorCode = statusCode === 401 ? 'AUTHENTICATION_REQUIRED' : 'PERMISSION_DENIED';
      return { statusCode, body: { error_code: errorCode, message: authorization.error, escalation_required: false } };
    }
    await ensureTenantCapacity(authorization.context.tenantId);
    if (!body || body.worker_role_id !== EXECUTING_WORKER || !body.payload || typeof body.confidence_threshold !== 'number') {
      return { statusCode: 422, body: { error_code: 'ONTOLOGY_VIOLATION', message: 'Dispatch contract is invalid.', escalation_required: false } };
    }
    const context = { body, identity: authorization.context, tenant_id: authorization.context.tenantId };
    return capacityRegistry
      ? orchestrationEngine.dispatchBalanced(context, [body.worker_role_id])
      : orchestrationEngine.dispatch(body.worker_role_id, context);
  }

  async function revokeToken(headers, body) {
    const authentication = await authenticateRequest(headers);
    if (!authentication.ok) {
      return { statusCode: 401, body: { error_code: 'AUTHENTICATION_REQUIRED', message: 'A valid bearer token is required.', escalation_required: false } };
    }
    if (!hasPermission(authentication, PERMISSIONS.tokenRevocationAdmin)) {
      return { statusCode: 403, body: { error_code: 'PERMISSION_DENIED', message: 'TOKEN_REVOCATION_ADMIN_PERMISSION_REQUIRED', escalation_required: false } };
    }
    if (!activeRevocationStore) {
      return { statusCode: 503, body: { error_code: 'REVOCATION_UNAVAILABLE', message: 'Token revocation administration is unavailable.', escalation_required: false } };
    }
    if (!authentication.subject) {
      return { statusCode: 403, body: { error_code: 'PERMISSION_DENIED', message: 'ADMINISTRATOR_SUBJECT_REQUIRED', escalation_required: false } };
    }
    const expiresAt = body?.expires_at;
    const invalidExpiry = expiresAt !== undefined && expiresAt !== null && (typeof expiresAt !== 'string' || Number.isNaN(Date.parse(expiresAt)));
    if (!body || typeof body.token_id !== 'string' || body.token_id.trim().length === 0 || typeof body.reason !== 'string' || body.reason.trim().length === 0 || invalidExpiry) {
      return { statusCode: 422, body: { error_code: 'ONTOLOGY_VIOLATION', message: invalidExpiry ? 'expires_at must be a valid date-time.' : 'token_id and reason are required.', escalation_required: false } };
    }
    try {
      await activeRevocationStore.revoke({
        tokenId: body.token_id,
        expiresAt: expiresAt || null,
        revokedBy: authentication.subject,
        reason: body.reason
      });
    } catch {
      return { statusCode: 503, body: { error_code: 'REVOCATION_UNAVAILABLE', message: 'Token revocation administration is unavailable.', escalation_required: false } };
    }
    return { statusCode: 200, body: { token_id: body.token_id, revoked: true } };
  }

  async function executeEnrollment(input) {
    const { identity } = input;
    if (!identity.idempotencyKey) {
      return executeEnrollmentOnce(input);
    }

    const scopedKey = JSON.stringify([identity.tenantId, identity.idempotencyKey]);
    const inFlight = inFlightExecutions.get(scopedKey);
    if (inFlight) {
      const response = await inFlight;
      if (response.statusCode === 200 && response.body?.execution_id) {
        return { ...response, body: { ...response.body, replayed: true } };
      }
      return response;
    }

    const execution = typeof executionStore.withIdempotencyLock === 'function'
      ? executionStore.withIdempotencyLock(
        identity.tenantId,
        identity.idempotencyKey,
        transactionStore => executeEnrollmentOnce(input, transactionStore)
      )
      : executeEnrollmentOnce(input, executionStore);
    inFlightExecutions.set(scopedKey, execution);
    try {
      return await execution;
    } finally {
      if (inFlightExecutions.get(scopedKey) === execution) {
        inFlightExecutions.delete(scopedKey);
      }
    }
  }

  async function executeEnrollmentOnce({ body, identity }, store = executionStore) {
    const startedAt = new Date().toISOString();
    const payload = body.payload;
    const inputReference = payload.request_id || `REQ-${crypto.randomUUID()}`;
    const request = { ...identity, startedAt, inputReference };

  if (identity.idempotencyKey) {
    const existingExecution = await store.findByIdempotencyKey(identity.tenantId, identity.idempotencyKey);
    if (existingExecution) {
      return {
        statusCode: 200,
        body: {
          execution_id: existingExecution.execution_id,
          status: existingExecution.state === 'completed' ? 'COMPLETED' : 'ESCALATED_TO_HUMAN',
          replayed: true,
          execution: existingExecution
        }
      };
    }
  }

  const decision = decisionEngine.evaluate({ confidenceThreshold: body.confidence_threshold, payload });
  if (decision.outcome === DECISION_OUTCOMES.escalate) {
    const execution = createExecution('failed', request, {
      escalations: ['Academic Registrar'],
      failures: decision.failures
    });
    const savedExecution = await store.save(execution);
    if (savedExecution.execution_id !== execution.execution_id) {
      return {
        statusCode: 200,
        body: {
          execution_id: savedExecution.execution_id,
          status: savedExecution.state === 'completed' ? 'COMPLETED' : 'ESCALATED_TO_HUMAN',
          replayed: true,
          execution: savedExecution
        }
      };
    }
    return { statusCode: 200, body: { execution_id: savedExecution.execution_id, status: 'ESCALATED_TO_HUMAN', execution: savedExecution } };
  }

  if (!payload.student_id || !payload.program_code || !payload.course_code) {
    return { statusCode: 422, body: { error_code: 'ONTOLOGY_VIOLATION', message: 'student_id, program_code, and course_code are required.', escalation_required: false } };
  }

  const execution = createExecution('completed', request, {
    validationResults: ['student identity verified', 'required enrollment fields present'],
    outputReferences: [`ENR-${crypto.randomUUID()}`],
    deliveryStatus: 'delivered'
  });
  const savedExecution = await store.save(execution);
  if (savedExecution.execution_id !== execution.execution_id) {
    return {
      statusCode: 200,
      body: {
        execution_id: savedExecution.execution_id,
        status: savedExecution.state === 'completed' ? 'COMPLETED' : 'ESCALATED_TO_HUMAN',
        replayed: true,
        execution: savedExecution
      }
    };
  }
  return {
    statusCode: 200,
    body: {
      execution_id: savedExecution.execution_id,
      status: 'COMPLETED',
      result: { enrollment_status: 'REGISTERED', student_id: payload.student_id, course_code: payload.course_code },
      execution: savedExecution
    }
  };
  }

  agentRuntime.register(EXECUTING_WORKER, executeEnrollment);

  async function getExecution(executionId, tenantId) {
    const execution = await executionStore.get(executionId);
    return execution && execution.tenant_id === tenantId ? execution : null;
  }

  function canReadExecution(authentication) {
    return securityGovernance.canReadExecution(authentication);
  }

  function authorizeExecutionRead(headers, authentication) {
    return securityGovernance.authorizeExecutionRead(headers, authentication);
  }

  async function ready() {
    await executionStore.ready();
    await activeRevocationStore?.ready();
    await activeAuthorizationAssignmentStore?.ready();
    revocationRetentionScheduler?.start();
    await ensureCapacityReady();
  }

  async function close() {
    revocationRetentionScheduler?.stop();
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
    }
    await executionStore.close();
    if (capacityRegistry?.close) {
      await capacityRegistry.close();
    }
    await activeRevocationStore?.close();
    await activeAuthorizationAssignmentStore?.close();
  }

  return { authenticate, authenticateRequest, authorizeExecutionRead, canReadExecution, dispatch, getExecution, revokeToken, ready, close };
}

export { EXECUTING_WORKER, manifest };
