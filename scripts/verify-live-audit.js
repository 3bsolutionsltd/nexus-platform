import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const TENANT_PATTERN = /^TNT-[A-Z0-9]{8}$/;

function assertSecureBaseUrl(baseUrl) {
  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new Error('NEXUS_BASE_URL must be a valid URL');
  }
  const isLocal = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
    throw new Error('NEXUS_BASE_URL must use https:// for non-local targets');
  }
  return parsed.origin;
}

async function readJsonSafe(response) {
  const text = await response.text();
  if (!text) {
    return {};
  }
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

export async function verifyLiveAudit({
  baseUrl,
  dispatchToken,
  auditToken = null,
  crossTenantAuditToken = null,
  tenantId,
  otherTenantId = 'TNT-OTHER999',
  workerId = 'DW-AMIS-REGISTRAR-01',
  humanOwnerId,
  studentId = 'STUDENT-SMOKE-001',
  programCode = 'PROGRAM-001',
  courseCode = 'COURSE-001',
  allowCombinedToken = false,
  fetchImpl = fetch
} = {}) {
  if (!baseUrl) {
    throw new Error('NEXUS_BASE_URL is required');
  }
  const origin = assertSecureBaseUrl(baseUrl);
  if (!dispatchToken) {
    throw new Error('NEXUS_DISPATCH_TOKEN is required');
  }
  if (!TENANT_PATTERN.test(tenantId || '')) {
    throw new Error('NEXUS_TENANT_ID must match TNT-XXXXXXXX format');
  }
  if (!humanOwnerId) {
    throw new Error('NEXUS_HUMAN_OWNER_ID is required');
  }
  if (otherTenantId === tenantId) {
    throw new Error('NEXUS_OTHER_TENANT_ID must differ from NEXUS_TENANT_ID');
  }

  const effectiveAuditToken = auditToken || dispatchToken;
  const checks = [];

  const healthRes = await fetchImpl(`${origin}/health`);
  const healthBody = await readJsonSafe(healthRes);
  if (healthRes.status !== 200 || healthBody.status !== 'ok') {
    throw new Error(`Health probe failed with HTTP ${healthRes.status}`);
  }
  checks.push({ step: 'health', status: healthRes.status, request_id: healthRes.headers.get('x-request-id') });

  const readyRes = await fetchImpl(`${origin}/ready`);
  const readyBody = await readJsonSafe(readyRes);
  if (readyRes.status !== 200 || readyBody.status !== 'ready') {
    throw new Error(`Readiness probe failed with HTTP ${readyRes.status}`);
  }
  checks.push({ step: 'ready', status: readyRes.status, request_id: readyRes.headers.get('x-request-id') });

  const traceId = `live-audit-${crypto.randomUUID()}`;
  const idempotencyKey = `live-audit-idem-${crypto.randomUUID()}`;
  const dispatchHeaders = {
    authorization: `Bearer ${dispatchToken}`,
    'content-type': 'application/json',
    'x-nexus-tenant-id': tenantId,
    'x-digital-worker-id': workerId,
    'x-human-owner-id': humanOwnerId,
    'x-trace-id': traceId,
    'x-idempotency-key': idempotencyKey
  };
  const dispatchPayload = {
    worker_role_id: workerId,
    confidence_threshold: 0.95,
    payload: {
      request_id: `REQ-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      student_id: studentId,
      program_code: programCode,
      course_code: courseCode
    }
  };

  const dispatchRes = await fetchImpl(`${origin}/v1/orchestration/dispatch`, {
    method: 'POST',
    headers: dispatchHeaders,
    body: JSON.stringify(dispatchPayload)
  });
  const dispatchBody = await readJsonSafe(dispatchRes);
  if (dispatchRes.status !== 200 || !dispatchBody.execution_id) {
    throw new Error(`Dispatch failed with HTTP ${dispatchRes.status} (${dispatchBody.error_code || 'UNKNOWN'})`);
  }
  const executionId = dispatchBody.execution_id;
  checks.push({
    step: 'dispatch',
    status: dispatchRes.status,
    execution_id: executionId,
    outcome: dispatchBody.status,
    request_id: dispatchRes.headers.get('x-request-id'),
    trace_id: dispatchRes.headers.get('x-trace-id') || traceId
  });

  const replayRes = await fetchImpl(`${origin}/v1/orchestration/dispatch`, {
    method: 'POST',
    headers: dispatchHeaders,
    body: JSON.stringify(dispatchPayload)
  });
  const replayBody = await readJsonSafe(replayRes);
  if (replayRes.status !== 200 || replayBody.execution_id !== executionId || replayBody.replayed !== true) {
    throw new Error(`Idempotent replay check failed with HTTP ${replayRes.status}`);
  }
  checks.push({
    step: 'idempotent_replay',
    status: replayRes.status,
    execution_id: replayBody.execution_id,
    replayed: replayBody.replayed
  });

  if (auditToken && auditToken !== dispatchToken && !allowCombinedToken) {
    const deniedRes = await fetchImpl(`${origin}/v1/executions/${encodeURIComponent(executionId)}`, {
      headers: {
        authorization: `Bearer ${dispatchToken}`,
        'x-nexus-tenant-id': tenantId,
        'x-trace-id': `${traceId}-least-priv`
      }
    });
    const deniedBody = await readJsonSafe(deniedRes);
    if (deniedRes.status !== 403 || deniedBody.error_code !== 'PERMISSION_DENIED') {
      throw new Error(`Expected 403 PERMISSION_DENIED for dispatch-only token on execution read, got HTTP ${deniedRes.status}`);
    }
    checks.push({
      step: 'dispatch_token_denied_audit_read',
      status: deniedRes.status,
      error_code: deniedBody.error_code
    });
  }

  const auditRes = await fetchImpl(`${origin}/v1/executions/${encodeURIComponent(executionId)}`, {
    headers: {
      authorization: `Bearer ${effectiveAuditToken}`,
      'x-nexus-tenant-id': tenantId,
      'x-trace-id': `${traceId}-audit`
    }
  });
  const auditBody = await readJsonSafe(auditRes);
  if (auditRes.status !== 200 || auditBody.execution_id !== executionId || auditBody.tenant_id !== tenantId) {
    throw new Error(`Authorized execution audit lookup failed with HTTP ${auditRes.status} (${auditBody.error_code || 'UNKNOWN'})`);
  }
  checks.push({
    step: 'authorized_execution_read',
    status: auditRes.status,
    execution_id: auditBody.execution_id,
    tenant_id: auditBody.tenant_id,
    state: auditBody.state
  });

  const mismatchRes = await fetchImpl(`${origin}/v1/executions/${encodeURIComponent(executionId)}`, {
    headers: {
      authorization: `Bearer ${effectiveAuditToken}`,
      'x-nexus-tenant-id': otherTenantId,
      'x-trace-id': `${traceId}-mismatch`
    }
  });
  const mismatchBody = await readJsonSafe(mismatchRes);
  if (mismatchRes.status !== 403 || mismatchBody.error_code !== 'PERMISSION_DENIED') {
    throw new Error(`Expected 403 PERMISSION_DENIED on cross-tenant header mismatch, got HTTP ${mismatchRes.status}`);
  }
  checks.push({
    step: 'cross_tenant_header_rejected',
    status: mismatchRes.status,
    error_code: mismatchBody.error_code
  });

  if (crossTenantAuditToken) {
    const crossTokenRes = await fetchImpl(`${origin}/v1/executions/${encodeURIComponent(executionId)}`, {
      headers: {
        authorization: `Bearer ${crossTenantAuditToken}`,
        'x-nexus-tenant-id': otherTenantId,
        'x-trace-id': `${traceId}-cross-token`
      }
    });
    const crossTokenBody = await readJsonSafe(crossTokenRes);
    if (crossTokenRes.status !== 404 || crossTokenBody.error_code !== 'EXECUTION_NOT_FOUND') {
      throw new Error(`Expected 404 EXECUTION_NOT_FOUND for separate tenant audit token, got HTTP ${crossTokenRes.status}`);
    }
    checks.push({
      step: 'cross_tenant_record_isolated',
      status: crossTokenRes.status,
      error_code: crossTokenBody.error_code
    });
  }

  return {
    baseUrl: origin,
    tenantId,
    executionId,
    verifiedAt: new Date().toISOString(),
    checks
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  verifyLiveAudit({
    baseUrl: process.env.NEXUS_BASE_URL,
    dispatchToken: process.env.NEXUS_DISPATCH_TOKEN,
    auditToken: process.env.NEXUS_AUDIT_TOKEN || null,
    crossTenantAuditToken: process.env.NEXUS_CROSS_TENANT_AUDIT_TOKEN || null,
    tenantId: process.env.NEXUS_TENANT_ID,
    otherTenantId: process.env.NEXUS_OTHER_TENANT_ID || 'TNT-OTHER999',
    workerId: process.env.NEXUS_WORKER_ID || 'DW-AMIS-REGISTRAR-01',
    humanOwnerId: process.env.NEXUS_HUMAN_OWNER_ID,
    studentId: process.env.NEXUS_STUDENT_ID || 'STUDENT-SMOKE-001',
    programCode: process.env.NEXUS_PROGRAM_CODE || 'PROGRAM-001',
    courseCode: process.env.NEXUS_COURSE_CODE || 'COURSE-001',
    allowCombinedToken: process.env.NEXUS_ALLOW_COMBINED_TOKEN === 'true'
  })
    .then(summary => {
      console.log(JSON.stringify(summary, null, 2));
    })
    .catch(error => {
      console.error(`Live audit verification failed: ${error.message}`);
      process.exit(1);
    });
}
