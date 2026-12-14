import { hasPermission, PERMISSIONS, validateProductionClaims } from './authorization.js';

export function createSecurityGovernanceMiddleware({ authorizationRegistry, executingWorker, tenantPattern }) {
  function validateDispatchContext(headers, authentication) {
    const trustedTenantId = authentication.tenantId;
    const trustedWorkerId = authentication.workerRoleId;
    const tenantId = trustedTenantId || headers['x-nexus-tenant-id'];
    const workerId = trustedWorkerId || headers['x-digital-worker-id'];
    const humanOwnerId = authentication.humanOwnerId || headers['x-human-owner-id'];
    const institutionId = authentication.institutionId;
    const traceId = headers['x-trace-id'];

    if (authentication.production) {
      const claimError = validateProductionClaims(authentication);
      if (claimError) {
        return { error: claimError };
      }
    }
    if (!tenantPattern.test(tenantId || '')) {
      return { error: 'TENANT_ID_INVALID' };
    }
    if (workerId !== executingWorker) {
      return { error: 'WORKER_ID_INVALID' };
    }
    if (trustedTenantId && headers['x-nexus-tenant-id'] && headers['x-nexus-tenant-id'] !== trustedTenantId) {
      return { error: 'TENANT_CLAIM_MISMATCH' };
    }
    if (trustedWorkerId && headers['x-digital-worker-id'] && headers['x-digital-worker-id'] !== trustedWorkerId) {
      return { error: 'WORKER_CLAIM_MISMATCH' };
    }
    if (headers['x-institution-id'] && headers['x-institution-id'] !== institutionId) {
      return { error: 'INSTITUTION_CLAIM_MISMATCH' };
    }
    if (!humanOwnerId || !traceId) {
      return { error: 'ACCOUNTABILITY_HEADERS_REQUIRED' };
    }
    return { tenantId, workerId, humanOwnerId, institutionId, traceId, idempotencyKey: headers['x-idempotency-key'] || null };
  }

  async function authorizeDispatch(headers, authentication) {
    if (!authentication.ok) {
      return { error: 'AUTHENTICATION_REQUIRED', statusCode: 401 };
    }
    if (!hasPermission(authentication, PERMISSIONS.dispatch)) {
      return { error: 'DISPATCH_PERMISSION_REQUIRED', statusCode: 403 };
    }
    const context = validateDispatchContext(headers, authentication);
    if (context.error) {
      return { error: context.error, statusCode: 403 };
    }
    if (authentication.production) {
      let authorized = false;
      try {
        authorized = await authorizationRegistry.authorize({ ...authentication, institutionId: context.institutionId });
      } catch {
        authorized = false;
      }
      if (!authorized) {
        return { error: 'AUTHORIZATION_REGISTRY_DENIED', statusCode: 403 };
      }
    }
    return { context };
  }

  function canReadExecution(authentication) {
    return authentication.ok && hasPermission(authentication, PERMISSIONS.executionRead);
  }

  function authorizeExecutionRead(headers, authentication) {
    if (!authentication.ok) {
      return { error_code: 'AUTHENTICATION_REQUIRED', message: 'A valid bearer token is required.', statusCode: 401 };
    }
    if (!canReadExecution(authentication)) {
      return { error_code: 'PERMISSION_DENIED', message: 'EXECUTION_READ_PERMISSION_REQUIRED', statusCode: 403 };
    }
    const headerTenant = typeof headers['x-nexus-tenant-id'] === 'string' ? headers['x-nexus-tenant-id'].trim() : '';
    const trustedTenant = typeof authentication.tenantId === 'string' ? authentication.tenantId.trim() : '';

    if (authentication.production && !trustedTenant) {
      return { error_code: 'PERMISSION_DENIED', message: 'TENANT_CLAIM_REQUIRED', statusCode: 403 };
    }
    if (trustedTenant && headerTenant && headerTenant !== trustedTenant) {
      return { error_code: 'PERMISSION_DENIED', message: 'Tenant claim does not match the requested tenant.', statusCode: 403 };
    }
    const tenantId = authentication.production ? trustedTenant : (trustedTenant || headerTenant);
    if (!tenantId) {
      return { error_code: 'PERMISSION_DENIED', message: 'Tenant header is required.', statusCode: 403 };
    }
    return { tenantId };
  }

  return { authorizeDispatch, authorizeExecutionRead, canReadExecution, validateDispatchContext };
}