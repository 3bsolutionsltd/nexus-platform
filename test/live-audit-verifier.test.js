import assert from 'node:assert/strict';
import test from 'node:test';
import { MemoryAuthorizationRegistry } from '../src/authorization.js';
import { MemoryExecutionStore } from '../src/execution-store.js';
import { createRegistrarService, EXECUTING_WORKER } from '../src/registrar.js';
import { createServer } from '../src/server.js';
import { verifyLiveAudit } from '../scripts/verify-live-audit.js';

test('verifyLiveAudit exercises dispatch, idempotency, least-privilege denial, audit lookup, and cross-tenant isolation without leaking tokens', async () => {
  const dispatchToken = 'secret-dispatch-jwt-token';
  const auditToken = 'secret-audit-jwt-token';
  const crossTenantToken = 'secret-other-tenant-jwt-token';

  const service = createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    authorizationRegistry: new MemoryAuthorizationRegistry({
      workers: [{ tenantId: 'TNT-AMIS0001', workerRoleId: EXECUTING_WORKER, subject: 'worker-live-001' }],
      owners: [{ tenantId: 'TNT-AMIS0001', ownerId: 'HUM-AMIS-OWNER-01' }]
    }),
    identityProvider: {
      async verify(token) {
        if (token === dispatchToken) {
          return {
            sub: 'worker-live-001',
            tenant_id: 'TNT-AMIS0001',
            worker_role_id: EXECUTING_WORKER,
            human_owner_id: 'HUM-AMIS-OWNER-01',
            nexus_principal_type: 'digital_worker',
            nexus_permissions: ['nexus:dispatch']
          };
        }
        if (token === auditToken) {
          return {
            sub: 'auditor-live-001',
            tenant_id: 'TNT-AMIS0001',
            nexus_principal_type: 'human',
            nexus_permissions: ['nexus:execution:read']
          };
        }
        if (token === crossTenantToken) {
          return {
            sub: 'auditor-other-001',
            tenant_id: 'TNT-OTHER999',
            nexus_principal_type: 'human',
            nexus_permissions: ['nexus:execution:read']
          };
        }
        throw new Error('invalid token');
      }
    }
  });
  const server = createServer({ service });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const summary = await verifyLiveAudit({
      baseUrl,
      dispatchToken,
      auditToken,
      crossTenantAuditToken: crossTenantToken,
      tenantId: 'TNT-AMIS0001',
      otherTenantId: 'TNT-OTHER999',
      workerId: EXECUTING_WORKER,
      humanOwnerId: 'HUM-AMIS-OWNER-01'
    });

    assert.equal(summary.tenantId, 'TNT-AMIS0001');
    assert.match(summary.executionId, /^EXE-/);
    assert.deepEqual(
      summary.checks.map(check => check.step),
      [
        'health',
        'ready',
        'dispatch',
        'idempotent_replay',
        'dispatch_token_denied_audit_read',
        'authorized_execution_read',
        'cross_tenant_header_rejected',
        'cross_tenant_record_isolated'
      ]
    );
    const serialized = JSON.stringify(summary);
    assert.equal(serialized.includes(dispatchToken), false);
    assert.equal(serialized.includes(auditToken), false);
    assert.equal(serialized.includes(crossTenantToken), false);

    await assert.rejects(
      verifyLiveAudit({
        baseUrl: 'http://platform.3bs.ltd',
        dispatchToken,
        tenantId: 'TNT-AMIS0001',
        humanOwnerId: 'HUM-AMIS-OWNER-01'
      }),
      /https:\/\//
    );
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await service.close();
  }
});
