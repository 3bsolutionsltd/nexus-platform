import assert from 'node:assert/strict';
import { MemoryExecutionStore } from '../src/execution-store.js';
import { MemoryAuthorizationRegistry } from '../src/authorization.js';
import { createRegistrarService, EXECUTING_WORKER } from '../src/registrar.js';

const claims = {
  sub: 'worker-principal-amis-certification',
  tenant_id: 'TNT-AMIS0001',
  worker_role_id: EXECUTING_WORKER,
  human_owner_id: 'HUM-AMIS-ACADEMIC-HEAD',
  nexus_principal_type: 'digital_worker',
  nexus_permissions: ['nexus:dispatch', 'nexus:execution:read']
};

function createService() {
  return createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    identityProvider: { verify: async () => claims },
    authorizationRegistry: new MemoryAuthorizationRegistry({
      workers: [{ tenantId: claims.tenant_id, workerRoleId: claims.worker_role_id, subject: claims.sub }],
      owners: [{ tenantId: claims.tenant_id, ownerId: claims.human_owner_id }]
    })
  });
}

const headers = { authorization: 'Bearer certification-token', 'x-trace-id': 'trace-amis-certification' };
const service = createService();
const standard = await service.dispatch(headers, {
  worker_role_id: EXECUTING_WORKER,
  confidence_threshold: 0.95,
  payload: { request_id: 'REQ-AMIS-CERT-001', student_id: 'STU-CERT-001', program_code: 'BSC-CS', course_code: 'CSC-101' }
});
assert.equal(standard.statusCode, 200);
assert.equal(standard.body.status, 'COMPLETED');
assert.equal(standard.body.result.enrollment_status, 'REGISTERED');

const escalated = await service.dispatch(headers, {
  worker_role_id: EXECUTING_WORKER,
  confidence_threshold: 0.5,
  payload: { request_id: 'REQ-AMIS-CERT-002', student_id: 'STU-CERT-002', program_code: 'BSC-CS', course_code: 'CSC-101' }
});
assert.equal(escalated.statusCode, 200);
assert.equal(escalated.body.status, 'ESCALATED_TO_HUMAN');
assert.deepEqual(escalated.body.execution.failures, ['CONFIDENCE_BREACH']);

const denied = await service.dispatch({ ...headers, 'x-nexus-tenant-id': 'TNT-OTHER01' }, {
  worker_role_id: EXECUTING_WORKER,
  confidence_threshold: 0.95,
  payload: { request_id: 'REQ-AMIS-CERT-003', student_id: 'STU-CERT-003', program_code: 'BSC-CS', course_code: 'CSC-101' }
});
assert.equal(denied.statusCode, 403);
assert.equal(denied.body.message, 'TENANT_CLAIM_MISMATCH');

await service.close();
console.log('AMIS Digital Registrar certification passed: completion, escalation, and tenant isolation');