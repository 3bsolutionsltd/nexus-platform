import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { MemoryExecutionStore } from '../src/execution-store.js';
import { createRegistrarService, EXECUTING_WORKER } from '../src/registrar.js';
import { createAuthorizationContext, MemoryAuthorizationRegistry, resolveRolePermissions } from '../src/authorization.js';
import { AuthorizationAssignmentProviderError, CanonAuthorizationAssignmentProvider } from '../src/authorization-assignment-provider.js';
import { createIdentityProvider } from '../src/identity-provider.js';
import { MetricsRegistry } from '../src/metrics.js';
import { TokenRevocationRetentionScheduler } from '../src/revocation-store.js';

const claims = {
  sub: 'worker-principal-001',
  tenant_id: 'TNT-AMIS0001',
  worker_role_id: EXECUTING_WORKER,
  human_owner_id: 'HUM-AMIS-ACADEMIC-HEAD',
  nexus_principal_type: 'digital_worker',
  nexus_permissions: ['nexus:dispatch', 'nexus:execution:read']
};

function createProductionService() {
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

function dispatchHeaders(overrides = {}) {
  return {
    authorization: 'Bearer verified-token',
    'x-trace-id': 'trace-production-001',
    ...overrides
  };
}

const request = {
  worker_role_id: EXECUTING_WORKER,
  confidence_threshold: 0.95,
  payload: { request_id: 'REQ-PRODUCTION-AUTH-001', student_id: 'STU-000009', program_code: 'BSC-CS', course_code: 'CSC-101' }
};

const roleCatalog = {
  permissions: [
    { id: 'nexus:dispatch', scope: 'tenant' },
    { id: 'nexus:execution:read', scope: 'tenant' },
    { id: 'nexus:token-revocation:admin', scope: 'global' }
  ],
  roles: [
    { id: 'nexus:role:tenant-operator', principal_types: ['digital_worker'], scope: 'tenant', permissions: ['nexus:dispatch', 'nexus:execution:read'] },
    { id: 'nexus:role:security-worker', principal_types: ['digital_worker'], scope: 'global', permissions: ['nexus:token-revocation:admin'] }
  ]
};

function roleContext(overrides = {}) {
  return createAuthorizationContext({
    sub: 'worker-role-001',
    tenant_id: 'TNT-AMIS0001',
    nexus_principal_type: 'digital_worker',
    nexus_roles: ['nexus:role:tenant-operator'],
    ...overrides
  });
}

function assignedRoleRegistry(roles) {
  return new MemoryAuthorizationRegistry({
    roles: roles.map(role => ({ subject: 'worker-role-001', principalType: 'digital_worker', ...role }))
  });
}

test('resolves assigned Canon roles into explicit permissions', async () => {
  const result = await resolveRolePermissions({
    context: roleContext(),
    catalog: roleCatalog,
    authorizationRegistry: assignedRoleRegistry([{ tenantId: 'TNT-AMIS0001', roleId: 'nexus:role:tenant-operator' }]),
    production: true
  });
  assert.deepEqual(result.permissions, ['nexus:dispatch', 'nexus:execution:read']);
  assert.equal(result.authorizationError, undefined);
});

test('unions multiple assigned Canon roles', async () => {
  const result = await resolveRolePermissions({
    context: roleContext({ nexus_roles: ['nexus:role:tenant-operator', 'nexus:role:security-worker'] }),
    catalog: roleCatalog,
    authorizationRegistry: assignedRoleRegistry([
      { tenantId: 'TNT-AMIS0001', roleId: 'nexus:role:tenant-operator' },
      { tenantId: '*', roleId: 'nexus:role:security-worker' }
    ]),
    production: true
  });
  assert.deepEqual(result.permissions, ['nexus:dispatch', 'nexus:execution:read', 'nexus:token-revocation:admin']);
});

test('fails closed for an unknown role claim', async () => {
  const result = await resolveRolePermissions({
    context: roleContext({ nexus_roles: ['nexus:role:unknown'] }),
    catalog: roleCatalog,
    authorizationRegistry: assignedRoleRegistry([]),
    production: true
  });
  assert.equal(result.authorizationError, 'ROLE_CLAIM_INVALID');
  assert.deepEqual(result.permissions, []);
});

test('fails closed when a role principal type does not match', async () => {
  const result = await resolveRolePermissions({
    context: roleContext({ nexus_principal_type: 'human' }),
    catalog: roleCatalog,
    authorizationRegistry: assignedRoleRegistry([{ tenantId: 'TNT-AMIS0001', roleId: 'nexus:role:tenant-operator' }]),
    production: true
  });
  assert.equal(result.authorizationError, 'ROLE_CLAIM_INVALID');
});

test('fails closed when a role assignment is missing', async () => {
  const result = await resolveRolePermissions({
    context: roleContext(),
    catalog: roleCatalog,
    authorizationRegistry: assignedRoleRegistry([]),
    production: true
  });
  assert.equal(result.authorizationError, 'ROLE_ASSIGNMENT_DENIED');
});

test('fails closed when a tenant role grants a global permission', async () => {
  const result = await resolveRolePermissions({
    context: roleContext({ nexus_roles: ['nexus:role:invalid-scope'] }),
    catalog: {
      ...roleCatalog,
      roles: [{ id: 'nexus:role:invalid-scope', principal_types: ['digital_worker'], scope: 'tenant', permissions: ['nexus:token-revocation:admin'] }]
    },
    authorizationRegistry: assignedRoleRegistry([{ tenantId: 'TNT-AMIS0001', roleId: 'nexus:role:invalid-scope' }]),
    production: true
  });
  assert.equal(result.authorizationError, 'ROLE_SCOPE_INVALID');
});

test('fails closed when global Digital Worker authority is unassigned', async () => {
  const result = await resolveRolePermissions({
    context: roleContext({ nexus_roles: ['nexus:role:security-worker'] }),
    catalog: roleCatalog,
    authorizationRegistry: assignedRoleRegistry([]),
    production: true
  });
  assert.equal(result.authorizationError, 'ROLE_ASSIGNMENT_DENIED');
});

test('assignment provider resolves a matching Canon role assignment', async () => {
  let providerRequest;
  const provider = new CanonAuthorizationAssignmentProvider({
    canonRelease: '1.3.0',
    resolveAssignments: async requestBody => {
      providerRequest = requestBody;
      return {
        canon_release: '1.3.0',
        evaluated_at: '2026-10-01T12:00:00Z',
        assignment_version: '42',
        assignments: [{ role_id: 'nexus:role:tenant-operator', tenant_id: 'TNT-AMIS0001' }]
      };
    }
  });
  const assigned = await provider.authorizeRole({
    tenantId: 'TNT-AMIS0001',
    principalType: 'digital_worker',
    subject: 'worker-role-001',
    roleId: 'nexus:role:tenant-operator',
    requestId: 'assignment-request-001'
  });
  assert.equal(assigned, true);
  assert.deepEqual(providerRequest, {
    subject: 'worker-role-001',
    principal_type: 'digital_worker',
    tenant_id: 'TNT-AMIS0001',
    canon_release: '1.3.0',
    request_id: 'assignment-request-001'
  });
});

test('assignment provider isolates concurrent authorization requests', async () => {
  const pendingRequests = [];
  const provider = new CanonAuthorizationAssignmentProvider({
    canonRelease: '1.3.0',
    resolveAssignments: requestBody => new Promise(resolve => {
      pendingRequests.push({ requestBody, resolve });
    })
  });
  const firstAuthorization = provider.authorizeRole({
    tenantId: 'TNT-FIRST01',
    principalType: 'digital_worker',
    subject: 'worker-first',
    roleId: 'nexus:role:tenant-operator',
    requestId: 'assignment-request-first'
  });
  const secondAuthorization = provider.authorizeRole({
    tenantId: 'TNT-SECOND1',
    principalType: 'digital_worker',
    subject: 'worker-second',
    roleId: 'nexus:role:tenant-operator',
    requestId: 'assignment-request-second'
  });

  await new Promise(resolve => setImmediate(resolve));
  assert.equal(pendingRequests.length, 2);
  for (const pendingRequest of pendingRequests) {
    pendingRequest.resolve({
      canon_release: '1.3.0',
      evaluated_at: '2026-10-01T12:00:00Z',
      assignment_version: '42',
      assignments: [{
        role_id: 'nexus:role:tenant-operator',
        tenant_id: pendingRequest.requestBody.tenant_id
      }]
    });
  }

  assert.deepEqual(await Promise.all([firstAuthorization, secondAuthorization]), [true, true]);
  assert.deepEqual(pendingRequests.map(({ requestBody }) => requestBody.tenant_id).sort(), ['TNT-FIRST01', 'TNT-SECOND1']);
  assert.deepEqual(pendingRequests.map(({ requestBody }) => requestBody.request_id).sort(), ['assignment-request-first', 'assignment-request-second']);
});

test('assignment provider handles a bounded concurrent authorization burst', async () => {
  const pendingRequests = [];
  const provider = new CanonAuthorizationAssignmentProvider({
    canonRelease: '1.3.0',
    resolveAssignments: requestBody => new Promise(resolve => {
      pendingRequests.push({ requestBody, resolve });
    })
  });
  const authorizations = Array.from({ length: 32 }, (_, index) => provider.authorizeRole({
    tenantId: `TNT-BURST${String(index).padStart(2, '0')}`,
    principalType: 'digital_worker',
    subject: `worker-burst-${index}`,
    roleId: 'nexus:role:tenant-operator',
    requestId: `assignment-request-burst-${index}`
  }));

  await new Promise(resolve => setImmediate(resolve));
  assert.equal(pendingRequests.length, 32);
  for (const pendingRequest of pendingRequests) {
    pendingRequest.resolve({
      canon_release: '1.3.0',
      evaluated_at: '2026-10-01T12:00:00Z',
      assignment_version: '42',
      assignments: [{
        role_id: 'nexus:role:tenant-operator',
        tenant_id: pendingRequest.requestBody.tenant_id
      }]
    });
  }

  assert.deepEqual(await Promise.all(authorizations), Array(32).fill(true));
  assert.equal(new Set(pendingRequests.map(({ requestBody }) => requestBody.tenant_id)).size, 32);
});

test('assignment provider recovers after a transient provider failure', async () => {
  let attempts = 0;
  const provider = new CanonAuthorizationAssignmentProvider({
    canonRelease: '1.3.0',
    resolveAssignments: async requestBody => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('temporary provider outage');
      }
      return {
        canon_release: '1.3.0',
        evaluated_at: '2026-10-01T12:00:00Z',
        assignment_version: '42',
        assignments: [{ role_id: 'nexus:role:tenant-operator', tenant_id: requestBody.tenant_id }]
      };
    }
  });

  await assert.rejects(
    provider.authorizeRole({
      tenantId: 'TNT-RECOVER1',
      principalType: 'digital_worker',
      subject: 'worker-recover',
      roleId: 'nexus:role:tenant-operator'
    }),
    error => error instanceof AuthorizationAssignmentProviderError && error.code === 'PROVIDER_UNAVAILABLE'
  );
  assert.equal(await provider.authorizeRole({
    tenantId: 'TNT-RECOVER1',
    principalType: 'digital_worker',
    subject: 'worker-recover',
    roleId: 'nexus:role:tenant-operator'
  }), true);
  assert.equal(attempts, 2);
});

test('assignment provider opens a bounded fail-closed circuit after repeated outages', async () => {
  let now = 1000;
  let providerCalls = 0;
  let failures = 0;
  let circuitOpens = 0;
  const provider = new CanonAuthorizationAssignmentProvider({
    canonRelease: '1.3.0',
    failureThreshold: 2,
    cooldownMs: 100,
    now: () => now,
    onProviderFailure: () => { failures += 1; },
    onCircuitOpen: () => { circuitOpens += 1; },
    resolveAssignments: async () => {
      providerCalls += 1;
      throw new Error('provider offline');
    }
  });
  const request = {
    tenantId: 'TNT-AMIS0001',
    principalType: 'digital_worker',
    subject: 'worker-001',
    roleId: 'nexus:role:tenant-operator'
  };
  await assert.rejects(provider.authorizeRole(request), error => error.code === 'PROVIDER_UNAVAILABLE');
  await assert.rejects(provider.authorizeRole(request), error => error.code === 'PROVIDER_UNAVAILABLE');
  await assert.rejects(provider.authorizeRole(request), error => error.code === 'PROVIDER_UNAVAILABLE' && error.message.includes('circuit is open'));
  assert.equal(providerCalls, 2);
  assert.equal(failures, 2);
  assert.equal(circuitOpens, 1);
  now += 100;
  await assert.rejects(provider.authorizeRole(request), error => error.code === 'PROVIDER_UNAVAILABLE');
  assert.equal(providerCalls, 3);
  assert.equal(failures, 3);
  assert.equal(circuitOpens, 1);
});

test('assignment provider caches healthy responses only within the configured freshness window', async () => {
  let now = 1000;
  let providerCalls = 0;
  let cacheHits = 0;
  const provider = new CanonAuthorizationAssignmentProvider({
    canonRelease: '1.3.0',
    cacheTtlMs: 100,
    now: () => now,
    onCacheHit: () => { cacheHits += 1; },
    resolveAssignments: async requestBody => {
      providerCalls += 1;
      return {
        canon_release: '1.3.0',
        evaluated_at: new Date(now).toISOString(),
        assignment_version: String(providerCalls),
        assignments: [{ role_id: 'nexus:role:tenant-operator', tenant_id: requestBody.tenant_id }]
      };
    }
  });
  const request = {
    tenantId: 'TNT-AMIS0001',
    principalType: 'digital_worker',
    subject: 'worker-001',
    roleId: 'nexus:role:tenant-operator'
  };
  assert.equal(await provider.authorizeRole(request), true);
  now += 50;
  assert.equal(await provider.authorizeRole(request), true);
  assert.equal(providerCalls, 1);
  assert.equal(cacheHits, 1);
  now += 100;
  assert.equal(await provider.authorizeRole(request), true);
  assert.equal(providerCalls, 2);
  assert.equal(cacheHits, 1);
});

test('assignment provider rejects malformed authorization input before transport', async () => {
  let providerCalls = 0;
  const provider = new CanonAuthorizationAssignmentProvider({
    canonRelease: '1.3.0',
    resolveAssignments: async () => {
      providerCalls += 1;
      return { assignments: [] };
    }
  });
  for (const input of [
    { tenantId: '', principalType: 'digital_worker', subject: 'worker-001', roleId: 'role-001' },
    { tenantId: '   ', principalType: 'digital_worker', subject: 'worker-001', roleId: 'role-001' },
    { tenantId: 'TNT-INPUT01', principalType: 'service', subject: 'worker-001', roleId: 'role-001' },
    { tenantId: 'TNT-INPUT01', principalType: 'digital_worker', subject: '  ', roleId: 'role-001' },
    { tenantId: 'TNT-INPUT01', principalType: 'digital_worker', subject: 'worker-001', roleId: '' },
    { tenantId: 'TNT-INPUT01', principalType: 'digital_worker', subject: 'worker-001', roleId: '\t' },
    { tenantId: 'TNT-INPUT01', institutionId: '', principalType: 'digital_worker', subject: 'worker-001', roleId: 'role-001' },
    { tenantId: 'TNT-INPUT01', institutionId: '\n', principalType: 'digital_worker', subject: 'worker-001', roleId: 'role-001' }
  ]) {
    await assert.rejects(
      provider.authorizeRole(input),
      error => error instanceof AuthorizationAssignmentProviderError && error.code === 'CONTRACT_INVALID'
    );
  }
  assert.equal(providerCalls, 0);
});

test('assignment provider denies an empty or mismatched assignment set', async () => {
  const provider = new CanonAuthorizationAssignmentProvider({
    canonRelease: '1.3.0',
    resolveAssignments: async () => ({
      canon_release: '1.3.0',
      evaluated_at: '2026-10-01T12:00:00Z',
      assignment_version: '42',
      assignments: [{
        role_id: 'nexus:role:tenant-operator',
        tenant_id: 'TNT-OTHER01'
      }]
    })
  });
  assert.equal(await provider.authorizeRole({
    tenantId: 'TNT-AMIS0001',
    principalType: 'digital_worker',
    subject: 'worker-role-001',
    roleId: 'nexus:role:tenant-operator'
  }), false);
  const emptyProvider = new CanonAuthorizationAssignmentProvider({
    canonRelease: '1.3.0',
    resolveAssignments: async () => ({
      canon_release: '1.3.0',
      evaluated_at: '2026-10-01T12:00:00Z',
      assignment_version: '43',
      assignments: []
    })
  });
  assert.equal(await emptyProvider.authorizeRole({
    tenantId: 'TNT-AMIS0001',
    principalType: 'digital_worker',
    subject: 'worker-role-001',
    roleId: 'nexus:role:tenant-operator'
  }), false);
});

test('assignment provider denies an institution assignment from another institution', async () => {
  const provider = new CanonAuthorizationAssignmentProvider({
    canonRelease: '1.3.0',
    resolveAssignments: async () => ({
      canon_release: '1.3.0',
      evaluated_at: '2026-10-01T12:00:00Z',
      assignment_version: '42',
      assignments: [{
        role_id: 'nexus:role:tenant-operator',
        tenant_id: 'TNT-AMIS0001',
        institution_id: 'INST-OTHER'
      }]
    })
  });
  assert.equal(await provider.authorizeRole({
    tenantId: 'TNT-AMIS0001',
    institutionId: 'INST-AMIS',
    principalType: 'digital_worker',
    subject: 'worker-role-001',
    roleId: 'nexus:role:tenant-operator'
  }), false);
});

test('assignment provider fails closed for unavailable, malformed, unsupported, and timed-out providers', async () => {
  const cases = [
    {
      code: 'PROVIDER_UNAVAILABLE',
      resolveAssignments: async () => { throw new Error('provider offline'); }
    },
    {
      code: 'CONTRACT_INVALID',
      resolveAssignments: async () => ({ malformed: true })
    },
    {
      code: 'CONTRACT_INVALID',
      resolveAssignments: async () => ({
        canon_release: '1.1.0',
        evaluated_at: '2026-10-01T12:00:00Z',
        assignment_version: '42',
        assignments: []
      })
    },
    {
      code: 'PROVIDER_UNAVAILABLE',
      timeoutMs: 5,
      resolveAssignments: async () => new Promise(() => {})
    }
  ];
  for (const testCase of cases) {
    const provider = new CanonAuthorizationAssignmentProvider({ canonRelease: '1.3.0', ...testCase });
    await assert.rejects(
      provider.authorizeRole({
        tenantId: 'TNT-AMIS0001',
        principalType: 'digital_worker',
        subject: 'worker-role-001',
        roleId: 'nexus:role:tenant-operator'
      }),
      error => error instanceof AuthorizationAssignmentProviderError && error.code === testCase.code
    );
  }
});

test('assignment provider rejects duplicate assignments', async () => {
  const provider = new CanonAuthorizationAssignmentProvider({
    canonRelease: '1.3.0',
    resolveAssignments: async () => ({
      canon_release: '1.3.0',
      evaluated_at: '2026-10-01T12:00:00Z',
      assignment_version: '42',
      assignments: [
        { role_id: 'nexus:role:tenant-operator', tenant_id: 'TNT-AMIS0001' },
        { role_id: 'nexus:role:tenant-operator', tenant_id: 'TNT-AMIS0001' }
      ]
    })
  });
  await assert.rejects(
    provider.authorizeRole({
      tenantId: 'TNT-AMIS0001',
      principalType: 'digital_worker',
      subject: 'worker-role-001',
      roleId: 'nexus:role:tenant-operator'
    }),
    error => error instanceof AuthorizationAssignmentProviderError && error.code === 'CONTRACT_INVALID'
  );
});

test('assignment provider feeds validated role assignments into Canon permission resolution', async () => {
  const provider = new CanonAuthorizationAssignmentProvider({
    canonRelease: '1.3.0',
    resolveAssignments: async () => ({
      canon_release: '1.3.0',
      evaluated_at: '2026-10-01T12:00:00Z',
      assignment_version: '42',
      assignments: [{ role_id: 'nexus:role:tenant-operator', tenant_id: 'TNT-AMIS0001' }]
    })
  });
  const result = await resolveRolePermissions({
    context: roleContext(),
    catalog: roleCatalog,
    authorizationRegistry: provider,
    production: true
  });
  assert.deepEqual(result.permissions, ['nexus:dispatch', 'nexus:execution:read']);
  assert.equal(result.authorizationError, undefined);
});

test('registrar uses the assignment provider for roles and the registry for dispatch governance', async () => {
  const provider = new CanonAuthorizationAssignmentProvider({
    canonRelease: '1.3.0',
    resolveAssignments: async () => ({
      canon_release: '1.3.0',
      evaluated_at: '2026-10-01T12:00:00Z',
      assignment_version: '42',
      assignments: [{ role_id: 'nexus:role:tenant-operator', tenant_id: 'TNT-AMIS0001' }]
    })
  });
  const service = createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    identityProvider: { verify: async () => ({ ...claims, nexus_roles: ['nexus:role:tenant-operator'] }) },
    authorizationAssignmentProvider: provider,
    authorizationRegistry: new MemoryAuthorizationRegistry({
      workers: [{ tenantId: claims.tenant_id, workerRoleId: claims.worker_role_id, subject: claims.sub }],
      owners: [{ tenantId: claims.tenant_id, ownerId: claims.human_owner_id }]
    })
  });
  const authentication = await service.authenticateRequest(dispatchHeaders());
  assert.deepEqual(authentication.permissions, ['nexus:dispatch', 'nexus:execution:read']);
  const dispatchResult = await service.dispatch(dispatchHeaders(), request);
  assert.equal(dispatchResult.statusCode, 200);
  await service.close();
});

test('registrar composes the durable assignment store in production and closes it with the service', async () => {
  let readyCalls = 0;
  let closeCalls = 0;
  const assignmentStore = {
    async resolveAssignments() {
      return {
        canon_release: '1.3.0',
        evaluated_at: '2026-10-01T12:00:00Z',
        assignment_version: 'postgres',
        assignments: [{ role_id: 'nexus:role:tenant-operator', tenant_id: claims.tenant_id }]
      };
    },
    async ready() {
      readyCalls += 1;
    },
    async close() {
      closeCalls += 1;
    }
  };
  const service = createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    identityProvider: { verify: async () => ({ ...claims, nexus_permissions: [], nexus_roles: ['nexus:role:tenant-operator'] }) },
    authorizationAssignmentStore: assignmentStore,
    authorizationRegistry: new MemoryAuthorizationRegistry({
      workers: [{ tenantId: claims.tenant_id, workerRoleId: claims.worker_role_id, subject: claims.sub }],
      owners: [{ tenantId: claims.tenant_id, ownerId: claims.human_owner_id }]
    })
  });

  await service.ready();
  const authentication = await service.authenticateRequest(dispatchHeaders());
  assert.deepEqual(authentication.permissions, ['nexus:dispatch', 'nexus:execution:read']);
  assert.equal(readyCalls, 1);
  await service.close();
  assert.equal(closeCalls, 1);
});

test('registrar exposes assignment-provider cache metrics through the supplied registry', async () => {
  const previousCacheTtl = process.env.NEXUS_AUTHORIZATION_CACHE_TTL_MS;
  process.env.NEXUS_AUTHORIZATION_CACHE_TTL_MS = '1000';
  const metrics = new MetricsRegistry();
  const assignmentStore = {
    async resolveAssignments() {
      return {
        canon_release: '1.3.0',
        evaluated_at: '2026-10-01T12:00:00Z',
        assignment_version: 'metrics',
        assignments: [{ role_id: 'nexus:role:tenant-operator', tenant_id: claims.tenant_id }]
      };
    },
    async ready() {},
    async close() {}
  };
  const service = createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    identityProvider: { verify: async () => ({ ...claims, nexus_roles: ['nexus:role:tenant-operator'] }) },
    authorizationAssignmentStore: assignmentStore,
    metrics
  });
  try {
    await service.authenticateRequest(dispatchHeaders());
    await service.authenticateRequest(dispatchHeaders());
    assert.match(metrics.toPrometheus(), /nexus_authorization_provider_cache_hits_total 1/);
  } finally {
    await service.close();
    if (previousCacheTtl === undefined) {
      delete process.env.NEXUS_AUTHORIZATION_CACHE_TTL_MS;
    } else {
      process.env.NEXUS_AUTHORIZATION_CACHE_TTL_MS = previousCacheTtl;
    }
  }
});

test('registrar exposes assignment-provider failure and circuit metrics through the supplied registry', async () => {
  const metrics = new MetricsRegistry();
  const assignmentStore = {
    async resolveAssignments() {
      throw new Error('assignment provider unavailable');
    },
    async ready() {},
    async close() {}
  };
  const service = createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    identityProvider: { verify: async () => ({ ...claims, nexus_permissions: [], nexus_roles: ['nexus:role:tenant-operator'] }) },
    authorizationAssignmentStore: assignmentStore,
    metrics
  });
  try {
    const results = await Promise.all([
      service.authenticateRequest(dispatchHeaders()),
      service.authenticateRequest(dispatchHeaders()),
      service.authenticateRequest(dispatchHeaders())
    ]);
    assert.ok(results.every(result => result.authorizationError === 'ROLE_ASSIGNMENT_DENIED'));
    assert.match(metrics.toPrometheus(), /nexus_authorization_provider_failures_total 3/);
    assert.match(metrics.toPrometheus(), /nexus_authorization_provider_circuit_opens_total 1/);
  } finally {
    await service.close();
  }
});

test('production identity provider wires issuer, audience, and rotating JWKS source', async () => {
  let jwksUrl;
  let verification;
  const jwks = { keySet: true };
  const provider = createIdentityProvider({
    env: {
      NODE_ENV: 'production',
      NEXUS_OIDC_ISSUER: 'https://issuer.example.test',
      NEXUS_OIDC_AUDIENCE: 'nexus-api',
      NEXUS_OIDC_JWKS_URL: 'https://issuer.example.test/.well-known/jwks.json',
      NEXUS_OIDC_JWKS_COOLDOWN_MS: '15000',
      NEXUS_OIDC_JWKS_CACHE_MAX_AGE_MS: '300000'
    },
    createRemoteJWKSetImpl: (url, options) => {
      jwksUrl = url;
      assert.deepEqual(options, { cooldownDuration: 15000, cacheMaxAge: 300000 });
      return jwks;
    },
    jwtVerifyImpl: async (...args) => {
      verification = args;
      return { payload: { sub: 'worker-001', tenant_id: 'TNT-TEST0001' } };
    }
  });

  assert.deepEqual(await provider.verify('signed-token'), { sub: 'worker-001', tenant_id: 'TNT-TEST0001' });
  assert.equal(jwksUrl.href, 'https://issuer.example.test/.well-known/jwks.json');
  assert.deepEqual(verification, ['signed-token', jwks, {
    issuer: 'https://issuer.example.test',
    audience: 'nexus-api'
  }]);
});

test('production identity provider refreshes JWKS when a signing key rotates', async () => {
  const firstKey = await generateKeyPair('RS256');
  const rotatedKey = await generateKeyPair('RS256');
  const firstJwk = { ...(await exportJWK(firstKey.publicKey)), kid: 'key-1', alg: 'RS256', use: 'sig' };
  const rotatedJwk = { ...(await exportJWK(rotatedKey.publicKey)), kid: 'key-2', alg: 'RS256', use: 'sig' };
  let activeJwk = firstJwk;
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ keys: [activeJwk] }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const issuer = 'https://issuer.example.test';
  const provider = createIdentityProvider({
    env: {
      NODE_ENV: 'production',
      NEXUS_OIDC_ISSUER: issuer,
      NEXUS_OIDC_AUDIENCE: 'nexus-api',
      NEXUS_OIDC_JWKS_URL: `http://127.0.0.1:${address.port}/jwks.json`,
      NEXUS_OIDC_JWKS_COOLDOWN_MS: '1',
      NEXUS_OIDC_JWKS_CACHE_MAX_AGE_MS: '60000'
    }
  });

  const sign = (key, keyId, subject) => new SignJWT({ sub: subject })
    .setProtectedHeader({ alg: 'RS256', kid: keyId })
    .setIssuer(issuer)
    .setAudience('nexus-api')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(key.privateKey);

  try {
    assert.equal((await provider.verify(await sign(firstKey, 'key-1', 'worker-1'))).sub, 'worker-1');
    activeJwk = rotatedJwk;
    assert.equal((await provider.verify(await sign(rotatedKey, 'key-2', 'worker-2'))).sub, 'worker-2');
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test('production dispatch authorizes a token from a live JWKS provider', async () => {
  const keyPair = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(keyPair.publicKey)), kid: 'key-dispatch', alg: 'RS256', use: 'sig' };
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const issuer = 'https://issuer.example.test';
  const provider = createIdentityProvider({
    env: {
      NODE_ENV: 'production',
      NEXUS_OIDC_ISSUER: issuer,
      NEXUS_OIDC_AUDIENCE: 'nexus-api',
      NEXUS_OIDC_JWKS_URL: `http://127.0.0.1:${address.port}/jwks.json`
    }
  });
  const service = createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    identityProvider: provider,
    authorizationRegistry: new MemoryAuthorizationRegistry({
      workers: [{ tenantId: claims.tenant_id, workerRoleId: claims.worker_role_id, subject: claims.sub }],
      owners: [{ tenantId: claims.tenant_id, ownerId: claims.human_owner_id }]
    })
  });
  const token = await new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: 'key-dispatch' })
    .setIssuer(issuer)
    .setAudience('nexus-api')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(keyPair.privateKey);

  try {
    const result = await service.dispatch({
      authorization: `Bearer ${token}`,
      'x-trace-id': 'trace-live-jwks-001'
    }, request);
    assert.equal(result.statusCode, 200);
    assert.equal(result.body.execution.tenant_id, claims.tenant_id);
    assert.equal(result.body.execution.worker_id, claims.worker_role_id);
  } finally {
    await service.close();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test('production identity provider rejects a revoked token after live JWKS verification', async () => {
  const keyPair = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(keyPair.publicKey)), kid: 'key-live', alg: 'RS256', use: 'sig' };
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const issuer = 'https://issuer.example.test';
  const provider = createIdentityProvider({
    env: {
      NODE_ENV: 'production',
      NEXUS_OIDC_ISSUER: issuer,
      NEXUS_OIDC_AUDIENCE: 'nexus-api',
      NEXUS_OIDC_JWKS_URL: `http://127.0.0.1:${address.port}/jwks.json`
    },
    isTokenRevoked: async ({ claims: verifiedClaims }) => verifiedClaims.jti === 'revoked-live-token'
  });
  const token = await new SignJWT({ sub: 'worker-live', jti: 'revoked-live-token' })
    .setProtectedHeader({ alg: 'RS256', kid: 'key-live' })
    .setIssuer(issuer)
    .setAudience('nexus-api')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(keyPair.privateKey);

  try {
    await assert.rejects(() => provider.verify(token), /Authentication failed/);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test('production identity provider rejects revoked tokens through the revocation boundary', async () => {
  const revocationChecks = [];
  const provider = createIdentityProvider({
    env: {
      NODE_ENV: 'production',
      NEXUS_OIDC_ISSUER: 'https://issuer.example.test',
      NEXUS_OIDC_AUDIENCE: 'nexus-api',
      NEXUS_OIDC_JWKS_URL: 'https://issuer.example.test/.well-known/jwks.json'
    },
    createRemoteJWKSetImpl: () => ({ keySet: true }),
    jwtVerifyImpl: async () => ({ payload: { sub: 'worker-001', jti: 'token-001' } }),
    isTokenRevoked: async input => {
      revocationChecks.push(input);
      return input.claims.jti === 'token-001';
    }
  });

  await assert.rejects(() => provider.verify('signed-token'), /Authentication failed/);
  assert.deepEqual(revocationChecks, [{ token: 'signed-token', claims: { sub: 'worker-001', jti: 'token-001' } }]);
});

test('production identity provider fails closed when the revocation boundary is unavailable', async () => {
  const provider = createIdentityProvider({
    env: {
      NODE_ENV: 'production',
      NEXUS_OIDC_ISSUER: 'https://issuer.example.test',
      NEXUS_OIDC_AUDIENCE: 'nexus-api',
      NEXUS_OIDC_JWKS_URL: 'https://issuer.example.test/.well-known/jwks.json'
    },
    createRemoteJWKSetImpl: () => ({ keySet: true }),
    jwtVerifyImpl: async () => ({ payload: { sub: 'worker-001', jti: 'token-001' } }),
    isTokenRevoked: async () => { throw new Error('revocation store unavailable'); }
  });

  await assert.rejects(() => provider.verify('signed-token'), /Authentication failed/);
});

test('production identity provider fails closed when OIDC configuration is incomplete', () => {
  assert.throws(
    () => createIdentityProvider({ env: { NODE_ENV: 'production', NEXUS_OIDC_ISSUER: 'https://issuer.example.test' } }),
    /NEXUS_OIDC_ISSUER, NEXUS_OIDC_AUDIENCE, and NEXUS_OIDC_JWKS_URL are required/
  );
});

test('registrar wires and closes the configured revocation store with the default identity provider', async () => {
  let revocationChecker;
  let readyCalls = 0;
  let closeCalls = 0;
  const revocationStore = {
    async ready() {
      readyCalls += 1;
    },
    async isRevoked(tokenId) {
      return tokenId === 'token-registrar';
    },
    async close() {
      closeCalls += 1;
    }
  };
  const service = createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    revocationStore,
    createIdentityProviderImpl: ({ isTokenRevoked }) => {
      revocationChecker = isTokenRevoked;
      return { verify: async () => claims };
    }
  });

  await service.ready();
  assert.equal(readyCalls, 1);
  assert.equal(await revocationChecker({ claims: { jti: 'token-registrar' } }), true);
  await service.close();
  assert.equal(closeCalls, 1);
});

test('registrar starts and stops bounded revocation retention after store readiness', async () => {
  let schedulerOptions;
  let startCalls = 0;
  let stopCalls = 0;
  const onLeaseSkipped = () => {};
  const revocationStore = {
    async ready() {},
    async isRevoked() { return false; },
    async purgeExpired() { return 0; },
    async close() {}
  };
  const service = createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    revocationStore,
    revocationCleanupIntervalMs: 30_000,
    revocationCleanupBatchSize: 25,
    onRevocationCleanupLeaseSkipped: onLeaseSkipped,
    createRevocationRetentionSchedulerImpl: options => {
      schedulerOptions = options;
      return {
        start() { startCalls += 1; },
        stop() { stopCalls += 1; }
      };
    },
    identityProvider: { verify: async () => claims }
  });

  await service.ready();
  assert.equal(schedulerOptions.store, revocationStore);
  assert.equal(schedulerOptions.intervalMs, 30_000);
  assert.equal(schedulerOptions.batchSize, 25);
  assert.equal(schedulerOptions.onLeaseSkipped, onLeaseSkipped);
  assert.equal(startCalls, 1);
  await service.close();
  assert.equal(stopCalls, 1);
});

test('registrar records retention lease contention in the supplied metrics registry', async () => {
  let schedulerOptions;
  const metrics = new MetricsRegistry();
  const revocationStore = {
    async ready() {},
    async isRevoked() { return false; },
    async purgeExpired() {},
    async close() {}
  };
  const service = createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    revocationStore,
    metrics,
    createRevocationRetentionSchedulerImpl: options => {
      schedulerOptions = options;
      return { start() {}, stop() {} };
    },
    identityProvider: { verify: async () => claims }
  });

  await service.ready();
  schedulerOptions.onLeaseSkipped();
  assert.match(metrics.toPrometheus(), /nexus_token_revocation_retention_lease_skips_total 1/);
  await service.close();
});

test('registrar records retention cleanup failures in the supplied metrics registry', async () => {
  let schedulerOptions;
  const metrics = new MetricsRegistry();
  const revocationStore = {
    async ready() {},
    async isRevoked() { return false; },
    async purgeExpired() {},
    async close() {}
  };
  const service = createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    revocationStore,
    metrics,
    createRevocationRetentionSchedulerImpl: options => {
      schedulerOptions = options;
      return { start() {}, stop() {} };
    },
    identityProvider: { verify: async () => claims }
  });

  await service.ready();
  schedulerOptions.onError(new Error('retention database unavailable'));
  assert.match(metrics.toPrometheus(), /nexus_token_revocation_retention_cleanup_errors_total 1/);
  await service.close();
});

test('retention scheduler records completed deletion volume in the supplied metrics registry', async () => {
  let schedulerOptions;
  const metrics = new MetricsRegistry();
  const revocationStore = {
    async ready() {},
    async isRevoked() { return false; },
    async purgeExpired() { return 3; },
    async close() {}
  };
  const service = createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    revocationStore,
    metrics,
    createRevocationRetentionSchedulerImpl: options => {
      schedulerOptions = options;
      return { start() {}, stop() {} };
    },
    identityProvider: { verify: async () => claims }
  });

  await service.ready();
  schedulerOptions.onCleanup(3);
  assert.match(metrics.toPrometheus(), /nexus_token_revocation_retention_deleted_total 3/);
  await service.close();
});

test('token revocation retention scheduler bounds cleanup and prevents overlapping runs', async () => {
  let releaseFirstRun;
  let cleanupCalls = 0;
  const scheduler = new TokenRevocationRetentionScheduler({
    store: {
      async purgeExpired(input) {
        cleanupCalls += 1;
        assert.deepEqual(input, { before: new Date('2026-09-30T00:00:00.000Z'), limit: 25 });
        if (cleanupCalls === 1) {
          await new Promise(resolve => { releaseFirstRun = resolve; });
        }
        return 1;
      }
    },
    batchSize: 25,
    now: () => new Date('2026-09-30T00:00:00.000Z')
  });

  const firstRun = scheduler.runOnce();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(await scheduler.runOnce(), 0);
  releaseFirstRun();
  assert.equal(await firstRun, 1);
  assert.equal(cleanupCalls, 1);
});

test('token revocation retention scheduler uses a distributed lease when available', async () => {
  let leaseCalls = 0;
  let purgeCalls = 0;
  const scheduler = new TokenRevocationRetentionScheduler({
    store: {
      async withRetentionLease(cleanup) {
        leaseCalls += 1;
        return cleanup(async input => {
          purgeCalls += 1;
          assert.equal(input.limit, 10);
          return 3;
        });
      },
      async purgeExpired() {
        throw new Error('direct cleanup should be lease-protected');
      }
    },
    batchSize: 10
  });

  assert.equal(await scheduler.runOnce(), 3);
  assert.equal(leaseCalls, 1);
  assert.equal(purgeCalls, 1);
});

test('token revocation retention scheduler reports a skipped distributed lease', async () => {
  let skippedCalls = 0;
  let purgeCalls = 0;
  const scheduler = new TokenRevocationRetentionScheduler({
    store: {
      async withRetentionLease() {
        return null;
      },
      async purgeExpired() {
        purgeCalls += 1;
        return 1;
      }
    },
    onLeaseSkipped: () => { skippedCalls += 1; }
  });

  assert.equal(await scheduler.runOnce(), 0);
  assert.equal(skippedCalls, 1);
  assert.equal(purgeCalls, 0);
});

test('token revocation retention scheduler contains lease observability failures', async () => {
  const observabilityError = new Error('metrics sink unavailable');
  const errors = [];
  const scheduler = new TokenRevocationRetentionScheduler({
    store: {
      async withRetentionLease() {
        return null;
      },
      async purgeExpired() {
        throw new Error('direct cleanup should not run');
      }
    },
    onLeaseSkipped: () => { throw observabilityError; },
    onError: error => { errors.push(error); }
  });

  assert.equal(await scheduler.runOnce(), 0);
  assert.deepEqual(errors, [observabilityError]);
});

test('token revocation retention scheduler recovers after a lease failure', async () => {
  const leaseError = new Error('retention lease unavailable');
  const errors = [];
  let leaseCalls = 0;
  const scheduler = new TokenRevocationRetentionScheduler({
    store: {
      async withRetentionLease(cleanup) {
        leaseCalls += 1;
        if (leaseCalls === 1) {
          throw leaseError;
        }
        return cleanup(async () => 2);
      },
      async purgeExpired() {
        throw new Error('direct cleanup should not run');
      }
    },
    onError: error => { errors.push(error); }
  });

  await assert.rejects(() => scheduler.runOnce(), /retention lease unavailable/);
  assert.deepEqual(errors, []);
  assert.equal(await scheduler.runOnce(), 2);
  assert.equal(leaseCalls, 2);
});

test('production dispatch derives tenant and worker identity from verified claims', async () => {
  const result = await createProductionService().dispatch(dispatchHeaders(), request);
  assert.equal(result.statusCode, 200);
  assert.equal(result.body.execution.tenant_id, claims.tenant_id);
  assert.equal(result.body.execution.worker_id, claims.worker_role_id);
});

test('production dispatch rejects a caller tenant that conflicts with verified claims', async () => {
  const result = await createProductionService().dispatch(dispatchHeaders({ 'x-nexus-tenant-id': 'TNT-OTHER01' }), request);
  assert.equal(result.statusCode, 403);
  assert.equal(result.body.message, 'TENANT_CLAIM_MISMATCH');
});

test('production dispatch fails closed when trusted worker claims are absent', async () => {
  const service = createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    identityProvider: { verify: async () => ({ ...claims, worker_role_id: undefined, nexus_worker_roles: [] }) }
  });
  const result = await service.dispatch(dispatchHeaders(), request);
  assert.equal(result.statusCode, 403);
  assert.equal(result.body.message, 'WORKER_CLAIM_REQUIRED');
});

test('production dispatch fails closed when the OIDC provider is unavailable', async () => {
  const service = createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    identityProvider: { verify: async () => { throw new Error('JWKS unavailable'); } }
  });
  const result = await service.dispatch(dispatchHeaders(), request);
  assert.equal(result.statusCode, 401);
  assert.equal(result.body.error_code, 'AUTHENTICATION_REQUIRED');
});

test('production dispatch requires the Digital Worker principal type', async () => {
  const service = createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    identityProvider: { verify: async () => ({ ...claims, nexus_principal_type: 'human' }) }
  });
  const result = await service.dispatch(dispatchHeaders(), request);
  assert.equal(result.statusCode, 403);
  assert.equal(result.body.message, 'WORKER_PRINCIPAL_TYPE_INVALID');
});

test('production dispatch requires the declared permission', async () => {
  const service = createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    identityProvider: { verify: async () => ({ ...claims, nexus_permissions: ['nexus:execution:read'] }) }
  });
  const result = await service.dispatch(dispatchHeaders(), request);
  assert.equal(result.statusCode, 403);
  assert.equal(result.body.message, 'DISPATCH_PERMISSION_REQUIRED');
});

test('production dispatch requires a registered worker and human owner', async () => {
  const service = createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    identityProvider: { verify: async () => claims },
    authorizationRegistry: new MemoryAuthorizationRegistry()
  });
  const result = await service.dispatch(dispatchHeaders(), request);
  assert.equal(result.statusCode, 403);
  assert.equal(result.body.message, 'AUTHORIZATION_REGISTRY_DENIED');
});

test('production dispatch accepts an institution-specific human owner assignment', async () => {
  const institutionClaims = { ...claims, institution_id: 'INST-AMIS-001' };
  const service = createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    identityProvider: { verify: async () => institutionClaims },
    authorizationRegistry: new MemoryAuthorizationRegistry({
      workers: [{ tenantId: claims.tenant_id, workerRoleId: claims.worker_role_id, subject: claims.sub }],
      owners: [{ tenantId: claims.tenant_id, institutionId: 'INST-AMIS-001', ownerId: claims.human_owner_id }]
    })
  });
  const result = await service.dispatch(dispatchHeaders(), request);
  assert.equal(result.statusCode, 200);
});

test('production dispatch denies an institution-specific owner from another institution', async () => {
  const institutionClaims = { ...claims, institution_id: 'INST-AMIS-002' };
  const service = createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    identityProvider: { verify: async () => institutionClaims },
    authorizationRegistry: new MemoryAuthorizationRegistry({
      workers: [{ tenantId: claims.tenant_id, workerRoleId: claims.worker_role_id, subject: claims.sub }],
      owners: [{ tenantId: claims.tenant_id, institutionId: 'INST-AMIS-001', ownerId: claims.human_owner_id }]
    })
  });
  const result = await service.dispatch(dispatchHeaders(), request);
  assert.equal(result.statusCode, 403);
  assert.equal(result.body.message, 'AUTHORIZATION_REGISTRY_DENIED');
});

test('production dispatch denies an institution-specific owner without institution context', async () => {
  const service = createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    identityProvider: { verify: async () => claims },
    authorizationRegistry: new MemoryAuthorizationRegistry({
      workers: [{ tenantId: claims.tenant_id, workerRoleId: claims.worker_role_id, subject: claims.sub }],
      owners: [{ tenantId: claims.tenant_id, institutionId: 'INST-AMIS-001', ownerId: claims.human_owner_id }]
    })
  });
  const result = await service.dispatch(dispatchHeaders(), request);
  assert.equal(result.statusCode, 403);
  assert.equal(result.body.message, 'AUTHORIZATION_REGISTRY_DENIED');
});

test('production dispatch rejects an unverified institution header', async () => {
  const service = createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    identityProvider: { verify: async () => claims },
    authorizationRegistry: new MemoryAuthorizationRegistry({
      workers: [{ tenantId: claims.tenant_id, workerRoleId: claims.worker_role_id, subject: claims.sub }],
      owners: [{ tenantId: claims.tenant_id, institutionId: 'INST-AMIS-001', ownerId: claims.human_owner_id }]
    })
  });
  const result = await service.dispatch(dispatchHeaders({ 'x-institution-id': 'INST-AMIS-001' }), request);
  assert.equal(result.statusCode, 403);
  assert.equal(result.body.message, 'INSTITUTION_CLAIM_MISMATCH');
});

test('production dispatch fails closed when the authorization registry is unavailable', async () => {
  const service = createRegistrarService({
    environment: 'production',
    executionStore: new MemoryExecutionStore(),
    identityProvider: { verify: async () => claims },
    authorizationRegistry: { authorize: async () => { throw new Error('authorization provider unavailable'); } }
  });
  const result = await service.dispatch(dispatchHeaders(), request);
  assert.equal(result.statusCode, 403);
  assert.equal(result.body.message, 'AUTHORIZATION_REGISTRY_DENIED');
});