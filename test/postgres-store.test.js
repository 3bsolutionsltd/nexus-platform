import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import test from 'node:test';
import { runMigrations } from '../src/database-migrations.js';
import { PostgresExecutionStore } from '../src/execution-store.js';
import { PostgresAuthorizationAssignmentStore } from '../src/authorization-store.js';
import { PostgresOrganizationStore } from '../src/organization-store.js';
import { PostgresCapacityRegistry } from '../src/capacity-registry.js';
import { PostgresCommunicationCircuitBreaker } from '../src/communication-circuit-breaker.js';
import { PostgresCommunicationHistoryStore, PostgresCommunicationRateLimiter, PostgresCommunicationWebhookReplayStore } from '../src/communication-store.js';
import { PostgresIntegrationCircuitStore, PostgresIntegrationInvocationStore } from '../src/integration-store.js';
import { IntegrationFabric } from '../src/integration-fabric.js';
import { PostgresKnowledgeStore } from '../src/knowledge-store.js';
import { PostgresTokenRevocationStore } from '../src/revocation-store.js';
import { createIdentityProvider } from '../src/identity-provider.js';
import { PostgresTaskQueueStore } from '../src/task-queue.js';
import { PostgresWorkflowTimerStore } from '../src/workflow-timer-store.js';
import { createRegistrarService, EXECUTING_WORKER } from '../src/registrar.js';

const connectionString = process.env.DATABASE_URL;

test('postgres migrated schema includes the bounded audit-read indexes', { skip: !connectionString }, async () => {
  const pool = new pg.Pool({ connectionString });
  try {
    const migration = await pool.query(
      'SELECT version FROM nexus_schema_migrations WHERE version = ANY($1::text[])',
      [['020', '021', '022', '023', '024', '025', '026', '027', '028', '029', '030', '031']]
    );
    assert.deepEqual(
      migration.rows.map(row => row.version).sort(),
      ['020', '021', '022', '023', '024', '025', '026', '027', '028', '029', '030', '031']
    );
    const indexes = await pool.query(
      `SELECT indexname
       FROM pg_indexes
       WHERE schemaname = current_schema()
         AND indexname = ANY($1::text[])`,
      [[
        'nexus_authorization_assignment_events_assignment_time',
        'nexus_onboarding_events_entity_time',
        'nexus_department_events_department_time'
      ]]
    );
    assert.deepEqual(
      indexes.rows.map(row => row.indexname).sort(),
      [
        'nexus_authorization_assignment_events_assignment_time',
        'nexus_department_events_department_time',
        'nexus_onboarding_events_entity_time'
      ]
    );
  } finally {
    await pool.end();
  }
});

test('postgres organization store isolates institutions by tenant and audits onboarding mutations', { skip: !connectionString }, async () => {
  const store = new PostgresOrganizationStore({ connectionString });
  const tenantId = `TNT-${crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase()}`;
  const institutionId = `institution-${crypto.randomUUID()}`;
  const actor = `governance-${crypto.randomUUID()}`;
  try {
    const organization = await store.createOrganization({
      tenantId,
      organizationName: 'Governance Test Organization',
      environment: 'pilot',
      createdBy: actor,
      reason: 'create pilot organization',
      traceId: `trace-${crypto.randomUUID()}`
    });
    assert.equal(organization.tenant_id, tenantId);
    assert.equal(organization.status, 'onboarding');
    assert.equal((await store.transitionOrganizationStatus({
      tenantId,
      status: 'active',
      updatedBy: actor,
      reason: 'complete organization onboarding',
      traceId: `trace-${crypto.randomUUID()}`
    })).status, 'active');
    assert.equal((await store.transitionOrganizationStatus({
      tenantId,
      status: 'suspended',
      updatedBy: actor,
      reason: 'pause organization',
      traceId: `trace-${crypto.randomUUID()}`
    })).status, 'suspended');
    assert.equal((await store.transitionOrganizationStatus({
      tenantId,
      status: 'active',
      updatedBy: actor,
      reason: 'resume organization',
      traceId: `trace-${crypto.randomUUID()}`
    })).status, 'active');
    await assert.rejects(
      () => store.transitionOrganizationStatus({
        tenantId,
        status: 'onboarding',
        updatedBy: actor,
        reason: 'invalid backwards transition',
        traceId: `trace-${crypto.randomUUID()}`
      }),
      /organization status cannot transition from active to onboarding/
    );
    const institution = await store.createInstitution({
      tenantId,
      institutionId,
      institutionName: 'Test Institution',
      createdBy: actor,
      reason: 'create institution',
      traceId: `trace-${crypto.randomUUID()}`
    });
    assert.equal(institution.tenant_id, tenantId);
    assert.deepEqual((await store.listInstitutions(tenantId)).map(item => item.institution_id), [institutionId]);
    assert.equal((await store.transitionInstitutionStatus({
      tenantId,
      institutionId,
      status: 'suspended',
      updatedBy: actor,
      reason: 'pause institution',
      traceId: `trace-${crypto.randomUUID()}`
    })).status, 'suspended');
    const resumedInstitution = await store.transitionInstitutionStatus({
      tenantId,
      institutionId,
      status: 'active',
      updatedBy: actor,
      reason: 'resume institution',
      traceId: `trace-${crypto.randomUUID()}`
    });
    assert.equal(resumedInstitution.status, 'active');
    assert.equal(resumedInstitution.updated_by, actor);
    await assert.rejects(
      () => store.transitionInstitutionStatus({
        tenantId,
        institutionId,
        status: 'onboarding',
        updatedBy: actor,
        reason: 'invalid institution transition',
        traceId: `trace-${crypto.randomUUID()}`
      }),
      /organization status cannot transition from active to onboarding/
    );
    const parentDepartment = await store.createDepartment({
      tenantId,
      institutionId,
      departmentId: 'registrar',
      departmentName: 'Registrar',
      createdBy: actor,
      reason: 'create registrar department',
      traceId: `trace-${crypto.randomUUID()}`
    });
    const childDepartment = await store.createDepartment({
      tenantId,
      institutionId,
      departmentId: 'admissions',
      departmentName: 'Admissions',
      parentDepartmentId: parentDepartment.department_id,
      createdBy: actor,
      reason: 'create admissions department',
      traceId: `trace-${crypto.randomUUID()}`
    });
    assert.equal(childDepartment.parent_department_id, parentDepartment.department_id);
    assert.deepEqual((await store.listDepartments(tenantId, institutionId)).map(item => item.department_id), ['admissions', 'registrar']);
    const suspendedDepartment = await store.transitionDepartmentStatus({
      tenantId,
      institutionId,
      departmentId: 'admissions',
      status: 'suspended',
      updatedBy: actor,
      reason: 'pause admissions',
      traceId: `trace-${crypto.randomUUID()}`
    });
    assert.equal(suspendedDepartment.status, 'suspended');
    assert.equal(suspendedDepartment.updated_by, actor);
    assert.equal((await store.transitionDepartmentStatus({
      tenantId,
      institutionId,
      departmentId: 'admissions',
      status: 'active',
      updatedBy: actor,
      reason: 'resume admissions',
      traceId: `trace-${crypto.randomUUID()}`
    })).status, 'active');
    await assert.rejects(
      () => store.transitionDepartmentStatus({
        tenantId,
        institutionId,
        departmentId: 'admissions',
        status: 'onboarding',
        updatedBy: actor,
        reason: 'invalid department transition',
        traceId: `trace-${crypto.randomUUID()}`
      }),
      /department status cannot transition from active to onboarding/
    );
    assert.equal(await store.transitionDepartmentStatus({
      tenantId: 'TNT-PLT00002',
      institutionId,
      departmentId: 'admissions',
      status: 'suspended',
      updatedBy: actor,
      reason: 'cross-tenant attempt',
      traceId: `trace-${crypto.randomUUID()}`
    }), null);
    assert.equal(await store.transitionDepartmentStatus({
      tenantId,
      institutionId: 'other-institution',
      departmentId: 'admissions',
      status: 'suspended',
      updatedBy: actor,
      reason: 'cross-institution attempt',
      traceId: `trace-${crypto.randomUUID()}`
    }), null);
    const onboardingEvents = await store.listOnboardingEvents({ tenantId, entityType: 'institution', entityId: institutionId });
    assert.equal(onboardingEvents.length, 3);
    assert.deepEqual(onboardingEvents.map(event => event.event_type), ['activated', 'suspended', 'created']);
    assert.equal(onboardingEvents.every(event => event.tenant_id === tenantId), true);
    assert.equal((await store.listOnboardingEvents({ tenantId: 'TNT-PLT00002' })).length, 0);
    const departmentEvents = await store.listDepartmentEvents({ tenantId, institutionId, departmentId: 'admissions' });
    assert.equal(departmentEvents.length, 3);
    assert.deepEqual(departmentEvents.map(event => event.event_type), ['activated', 'suspended', 'created']);
    assert.equal(departmentEvents[0].reason, 'resume admissions');
    const auditPool = new pg.Pool({ connectionString });
    try {
      await assert.rejects(
        () => auditPool.query(
          'UPDATE nexus_onboarding_events SET reason = $1 WHERE event_id = $2',
          ['tampered', onboardingEvents[0].event_id]
        ),
        /onboarding events are immutable/
      );
      await assert.rejects(
        () => auditPool.query(
          'DELETE FROM nexus_onboarding_events WHERE event_id = $1',
          [onboardingEvents[0].event_id]
        ),
        /onboarding events are immutable/
      );
      await assert.rejects(
        () => auditPool.query(
          'UPDATE nexus_department_events SET reason = $1 WHERE event_id = $2',
          ['tampered', departmentEvents[0].event_id]
        ),
        /department events are immutable/
      );
      await assert.rejects(
        () => auditPool.query(
          'DELETE FROM nexus_department_events WHERE event_id = $1',
          [departmentEvents[0].event_id]
        ),
        /department events are immutable/
      );
    } finally {
      await auditPool.end();
    }
    await assert.rejects(
      () => store.listOnboardingEvents({ tenantId, limit: 0 }),
      /limit must be an integer between 1 and 1000/
    );
    await assert.rejects(
      () => store.listDepartmentEvents({ tenantId, institutionId, limit: 1001 }),
      /limit must be an integer between 1 and 1000/
    );
    await assert.rejects(
      () => store.createDepartment({
        tenantId,
        institutionId,
        departmentId: 'invalid',
        departmentName: 'Invalid',
        parentDepartmentId: 'invalid',
        createdBy: actor,
        reason: 'invalid',
        traceId: 'invalid'
      }),
      /parentDepartmentId cannot equal departmentId/
    );
    assert.equal(await store.getOrganization('TNT-PLT00002'), null);
    await assert.rejects(
      () => store.createOrganization({
        tenantId: 'pilot-tenant',
        organizationName: 'Invalid',
        environment: 'pilot',
        createdBy: actor,
        reason: 'invalid',
        traceId: 'invalid'
      }),
      /tenantId must match TNT-XXXXXXXX/
    );
  } finally {
    await store.close();
  }
});

test('postgres authorization assignment store preserves tenant and institution scope', { skip: !connectionString }, async () => {
  const store = new PostgresAuthorizationAssignmentStore({
    connectionString,
    canonRelease: '1.3.0',
    authorizationCatalog: {
      roles: [
        { id: 'tenant-operator', principal_types: ['human'], scope: 'tenant' },
        { id: 'institution-operator', principal_types: ['human'], scope: 'tenant' },
        { id: 'other-tenant-role', principal_types: ['human'], scope: 'tenant' },
        { id: 'global-operator', principal_types: ['human'], scope: 'global' }
      ]
    }
  });
  const subject = `subject-${crypto.randomUUID()}`;
  const tenantId = `TNT-${crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase()}`;
  const otherTenantId = `TNT-${crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase()}`;

  try {
    await store.assign({
      tenantId,
      principalType: 'human',
      subject,
      roleId: 'tenant-operator',
      assignedBy: 'governance-test',
      reason: 'initial tenant operator assignment',
      traceId: `trace-${crypto.randomUUID()}`
    });
    await store.assign({
      tenantId,
      institutionId: 'institution-a',
      principalType: 'human',
      subject,
      roleId: 'institution-operator',
      assignedBy: 'governance-test',
      reason: 'institution operator assignment',
      traceId: `trace-${crypto.randomUUID()}`
    });
    const revoked = await store.unassign({
      tenantId,
      institutionId: 'institution-a',
      principalType: 'human',
      subject,
      roleId: 'institution-operator',
      revokedBy: 'governance-test',
      reason: 'institution operator left',
      traceId: `trace-${crypto.randomUUID()}`
    });
    assert.equal(revoked.revoked_by, 'governance-test');
    assert.deepEqual((await store.resolveAssignments({
      tenant_id: tenantId,
      institution_id: 'institution-a',
      principal_type: 'human',
      subject
    })).assignments.map(assignment => assignment.role_id), ['tenant-operator']);
    assert.deepEqual((await store.listAssignments({ tenantId })).map(assignment => assignment.role_id), ['tenant-operator']);
    assert.equal((await store.listAssignments({ tenantId, includeRevoked: true })).length, 2);
    const assignmentEvents = await store.listAssignmentEvents({ tenantId, limit: 10 });
    assert.equal(assignmentEvents.length, 3);
    assert.equal(assignmentEvents.filter(event => event.event_type === 'assigned').length, 2);
    assert.equal(assignmentEvents.filter(event => event.event_type === 'unassigned').length, 1);
    assert.ok(assignmentEvents.every(event => event.tenant_id === tenantId && event.reason && event.trace_id));
    const auditPool = new pg.Pool({ connectionString });
    try {
      await assert.rejects(
        () => auditPool.query(
          'UPDATE nexus_authorization_assignment_events SET reason = $1 WHERE event_id = $2',
          ['tampered', assignmentEvents[0].event_id]
        ),
        /authorization assignment events are immutable/
      );
      await assert.rejects(
        () => auditPool.query(
          'DELETE FROM nexus_authorization_assignment_events WHERE event_id = $1',
          [assignmentEvents[0].event_id]
        ),
        /authorization assignment events are immutable/
      );
    } finally {
      await auditPool.end();
    }
    const restored = await store.assign({
      tenantId,
      institutionId: 'institution-a',
      principalType: 'human',
      subject,
      roleId: 'institution-operator',
      assignedBy: 'governance-test',
      reason: 'institution operator returned',
      traceId: `trace-${crypto.randomUUID()}`
    });
    assert.equal(restored.revoked_at, null);
    const restoredAssignmentEvents = await store.listAssignmentEvents({ tenantId, limit: 10 });
    assert.equal(restoredAssignmentEvents.length, 4);
    assert.equal(restoredAssignmentEvents.filter(event => event.event_type === 'assigned').length, 3);
    await store.assign({
      tenantId: otherTenantId,
      principalType: 'human',
      subject,
      roleId: 'other-tenant-role',
      assignedBy: 'governance-test',
      reason: 'other tenant isolation assignment',
      traceId: `trace-${crypto.randomUUID()}`
    });

    const tenantAssignments = await store.resolveAssignments({
      tenant_id: tenantId,
      principal_type: 'human',
      subject
    });
    assert.deepEqual(tenantAssignments.assignments.map(assignment => assignment.role_id), ['tenant-operator']);

    const institutionAssignments = await store.resolveAssignments({
      tenant_id: tenantId,
      institution_id: 'institution-a',
      principal_type: 'human',
      subject
    });
    assert.deepEqual(institutionAssignments.assignments.map(assignment => assignment.role_id), ['tenant-operator', 'institution-operator']);

    const otherTenantAssignments = await store.resolveAssignments({
      tenant_id: otherTenantId,
      principal_type: 'human',
      subject
    });
    assert.deepEqual(otherTenantAssignments.assignments.map(assignment => assignment.role_id), ['other-tenant-role']);
    await assert.rejects(
      () => store.assign({ tenantId: 'pilot-tenant', principalType: 'human', subject, roleId: 'invalid', assignedBy: 'governance-test', reason: 'invalid', traceId: 'invalid' }),
      /tenantId must match TNT-XXXXXXXX/
    );
    await assert.rejects(
      () => store.assign({ tenantId, principalType: 'human', subject, roleId: 'missing-audit', assignedBy: 'governance-test', reason: '', traceId: 'trace-invalid' }),
      /reason must be a non-empty string/
    );
    await assert.rejects(
      () => store.assign({ tenantId, principalType: 'human', subject, roleId: 'unknown-role', assignedBy: 'governance-test', reason: 'unknown role', traceId: 'trace-invalid' }),
      /roleId is not defined by the Canon authorization catalog/
    );
    await assert.rejects(
      () => store.assign({ tenantId, institutionId: 'institution-a', principalType: 'human', subject, roleId: 'global-operator', assignedBy: 'governance-test', reason: 'invalid scope', traceId: 'trace-invalid' }),
      /global roles cannot be institution-scoped/
    );
  } finally {
    await store.close();
  }
});

test('postgres migrations roll back DDL when the migration ledger insert fails', { skip: !connectionString }, async () => {
  const pool = new pg.Pool({ connectionString, max: 3 });
  const suffix = crypto.randomUUID().replaceAll('-', '');
  const schemaName = `nexus_migration_atomicity_${suffix}`;
  const migrationDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'nexus-migration-atomicity-'));
  const successfulTable = `nexus_migration_success_${suffix}`;
  const failedTable = `nexus_migration_rollback_${suffix}`;
  let alternatingClients = [];
  let queryIndex = 0;
  const failLedgerInsert = (query, values) => {
    const sql = typeof query === 'string' ? query : query.text;
    const parameters = Array.isArray(values?.[0]) ? values[0] : values;
    if (/^\s*INSERT INTO nexus_schema_migrations/i.test(sql) && parameters?.[0] === '021') {
      throw new Error('injected migration ledger failure');
    }
  };
  const alternatingPool = {
    query: (query, ...values) => {
      const client = alternatingClients[queryIndex++ % alternatingClients.length];
      failLedgerInsert(query, values);
      return client.query(query, ...values);
    },
    connect: async () => {
      const client = await pool.connect();
      await client.query(`SET search_path TO ${schemaName}, public`);
      const query = client.query.bind(client);
      client.query = (statement, ...values) => {
        failLedgerInsert(statement, values);
        return query(statement, ...values);
      };
      return client;
    }
  };

  try {
    await pool.query(`CREATE SCHEMA ${schemaName}`);
    alternatingClients = [await pool.connect(), await pool.connect()];
    await Promise.all(alternatingClients.map(client => client.query(`SET search_path TO ${schemaName}, public`)));
    await fs.writeFile(
      path.join(migrationDirectory, '020_test_success.sql'),
      `CREATE TABLE ${successfulTable} (id integer NOT NULL);`
    );
    await runMigrations(alternatingPool, migrationDirectory);
    const committed = await pool.query(
      'SELECT to_regclass($1) AS table_name, EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = $2 AND table_name = $3) AS recorded',
      [`${schemaName}.${successfulTable}`, schemaName, successfulTable]
    );
    assert.ok(committed.rows[0].table_name);
    assert.equal(committed.rows[0].recorded, true);

    await fs.writeFile(
      path.join(migrationDirectory, '021_test_rollback.sql'),
      `CREATE TABLE ${failedTable} (id integer NOT NULL);`
    );
    await assert.rejects(
      () => runMigrations(alternatingPool, migrationDirectory),
      /injected migration ledger failure/
    );
    const rolledBack = await pool.query(
      `SELECT to_regclass($1) AS table_name,
        EXISTS (SELECT 1 FROM ${schemaName}.nexus_schema_migrations WHERE version = '020') AS prior_migration_recorded,
        EXISTS (SELECT 1 FROM ${schemaName}.nexus_schema_migrations WHERE version = '021') AS failed_migration_recorded`,
      [`${schemaName}.${failedTable}`]
    );
    assert.equal(rolledBack.rows[0].table_name, null);
    assert.equal(rolledBack.rows[0].prior_migration_recorded, true);
    assert.equal(rolledBack.rows[0].failed_migration_recorded, false);
  } finally {
    for (const client of alternatingClients) {
      try {
        await client.query('ROLLBACK');
      } finally {
        client.release();
      }
    }
    await pool.query(`DROP SCHEMA IF EXISTS ${schemaName} CASCADE`);
    await pool.end();
    await fs.rm(migrationDirectory, { recursive: true, force: true });
  }
});

test('postgres token revocation store persists active revocations and ignores expired ones', { skip: !connectionString }, async () => {
  const store = new PostgresTokenRevocationStore(connectionString);
  const tokenId = `token-${crypto.randomUUID()}`;
  const secondExpiredTokenId = `token-${crypto.randomUUID()}`;
  const activeTokenId = `token-${crypto.randomUUID()}`;

  try {
    assert.equal(await store.isRevoked(tokenId), false);
    await store.revoke({ tokenId, expiresAt: '2026-01-02T00:00:00.000Z', revokedBy: 'admin-001', reason: 'credential compromise' });
    await store.revoke({ tokenId: secondExpiredTokenId, expiresAt: '2026-01-01T00:00:00.000Z', revokedBy: 'admin-001', reason: 'credential compromise' });
    await store.revoke({ tokenId: activeTokenId, expiresAt: '2026-01-03T00:00:00.000Z', revokedBy: 'admin-002', reason: 'access review' });
    assert.equal(await store.isRevoked(tokenId, new Date('2026-01-01T00:00:00.000Z')), true);
    assert.equal(await store.isRevoked(tokenId, new Date('2026-01-03T00:00:00.000Z')), false);
    assert.equal(await store.purgeExpired({ before: new Date('2026-01-02T00:00:00.000Z'), limit: 1 }), 1);
    assert.equal(await store.purgeExpired({ before: new Date('2026-01-02T00:00:00.000Z') }), 1);
    assert.equal(await store.isRevoked(activeTokenId, new Date('2026-01-02T00:00:00.000Z')), true);
    await assert.rejects(() => store.purgeExpired({ limit: 0 }), /limit must be an integer/);
  } finally {
    await store.close();
  }
});

test('postgres token revocation store backs the identity provider revocation boundary', { skip: !connectionString }, async () => {
  const store = new PostgresTokenRevocationStore(connectionString);
  const tokenId = `token-${crypto.randomUUID()}`;
  const provider = createIdentityProvider({
    env: {
      NODE_ENV: 'production',
      NEXUS_OIDC_ISSUER: 'https://issuer.example.test',
      NEXUS_OIDC_AUDIENCE: 'nexus-api',
      NEXUS_OIDC_JWKS_URL: 'https://issuer.example.test/.well-known/jwks.json'
    },
    createRemoteJWKSetImpl: () => ({ keySet: true }),
    jwtVerifyImpl: async () => ({ payload: { sub: 'worker-001', jti: tokenId } }),
    isTokenRevoked: ({ claims }) => store.isRevoked(claims.jti)
  });

  try {
    await assert.rejects(() => store.revoke({ tokenId }), /revokedBy must be a non-empty string/);
    await store.revoke({ tokenId, revokedBy: 'admin-001', reason: 'manual security revocation' });
    await assert.rejects(() => provider.verify('signed-token'), /Authentication failed/);
  } finally {
    await store.close();
  }
});

test('postgres token revocation retention uses one transaction-scoped lease across stores', { skip: !connectionString }, async () => {
  const first = new PostgresTokenRevocationStore(connectionString);
  const second = new PostgresTokenRevocationStore(connectionString);
  let releaseFirstLease;
  let firstLeaseEntered;
  const firstLeaseReady = new Promise(resolve => { firstLeaseEntered = resolve; });

  try {
    const firstLease = first.withRetentionLease(async purgeExpired => {
      firstLeaseEntered();
      await new Promise(resolve => { releaseFirstLease = resolve; });
      return purgeExpired({ before: new Date('2026-01-02T00:00:00.000Z'), limit: 1 });
    });
    await firstLeaseReady;
    assert.equal(await second.withRetentionLease(async () => 99), null);
    releaseFirstLease();
    assert.equal(await firstLease, 0);
  } finally {
    await first.close();
    await second.close();
  }
});

test('postgres execution store persists and scopes idempotency records', { skip: !connectionString }, async () => {
  const store = new PostgresExecutionStore(connectionString);
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase();
  const first = {
    execution_id: `EXE-${crypto.randomUUID()}`,
    tenant_id: `TNT-${suffix}`,
    idempotency_key: `integration-${suffix}`,
    state: 'completed'
  };
  const duplicate = { ...first, execution_id: `EXE-${crypto.randomUUID()}` };

  try {
    assert.deepEqual(await store.save(first), first);
    assert.deepEqual(await store.findByIdempotencyKey(first.tenant_id, first.idempotency_key), first);
    assert.deepEqual(await store.save(duplicate), first);
    assert.deepEqual(await store.get(first.execution_id), first);
    assert.equal(await store.findByIdempotencyKey(`TNT-${'Z'.repeat(8)}`, first.idempotency_key), null);
  } finally {
    await store.close();
  }
});

test('postgres idempotency lock coalesces dispatches across registrar instances', { skip: !connectionString }, async () => {
  const firstStore = new PostgresExecutionStore(connectionString);
  const secondStore = new PostgresExecutionStore(connectionString);
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase();
  const tenantId = `TNT-${suffix}`;
  const otherTenantId = `TNT-${crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase()}`;
  const idempotencyKey = `cross-instance-${suffix}`;
  const headers = {
    'x-nexus-tenant-id': tenantId,
    'x-digital-worker-id': EXECUTING_WORKER,
    'x-human-owner-id': 'HUM-AMIS-ACADEMIC-HEAD',
    'x-trace-id': `trace-${suffix}`,
    'x-idempotency-key': idempotencyKey
  };
  const request = {
    worker_role_id: EXECUTING_WORKER,
    confidence_threshold: 0.95,
    payload: { request_id: `REQ-${suffix}`, student_id: 'STU-000006', program_code: 'BSC-CS', course_code: 'CSC-101' }
  };
  const headersFor = scopedTenantId => ({ ...headers, 'x-nexus-tenant-id': scopedTenantId });
  const firstService = createRegistrarService({ executionStore: firstStore, capacityRegistry: null });
  const secondService = createRegistrarService({ executionStore: secondStore, capacityRegistry: null });
  let releaseFirstSave;
  let firstSaveEntered;
  const firstSaveReady = new Promise(resolve => { firstSaveEntered = resolve; });
  const withFirstLock = firstStore.withIdempotencyLock.bind(firstStore);
  firstStore.withIdempotencyLock = (lockedTenantId, lockedKey, callback) => withFirstLock(
    lockedTenantId,
    lockedKey,
    transactionStore => callback({
      findByIdempotencyKey: transactionStore.findByIdempotencyKey,
      save: async record => {
        firstSaveEntered();
        await new Promise(resolve => { releaseFirstSave = resolve; });
        return transactionStore.save(record);
      }
    })
  );
  const requests = [];

  try {
    requests.push(firstService.dispatch(headers, request));
    await firstSaveReady;
    requests.push(secondService.dispatch(headers, request));
    const secondCompletedBeforeRelease = await Promise.race([
      requests[1].then(() => true),
      new Promise(resolve => setTimeout(() => resolve(false), 100))
    ]);

    assert.equal(secondCompletedBeforeRelease, false);
    requests.push(secondService.dispatch(headersFor(otherTenantId), request));
    const otherTenantResponse = await Promise.race([
      requests[2],
      new Promise(resolve => setTimeout(() => resolve(null), 2000))
    ]);

    assert.ok(otherTenantResponse);
    assert.equal(otherTenantResponse.statusCode, 200);
    assert.equal(otherTenantResponse.body.execution.tenant_id, otherTenantId);
    releaseFirstSave();
    const [first, second] = await Promise.all(requests.slice(0, 2));
    assert.equal(first.statusCode, 200);
    assert.equal(second.statusCode, 200);
    assert.equal(first.body.execution_id, second.body.execution_id);
    assert.equal(second.body.replayed, true);
    assert.notEqual(first.body.execution_id, otherTenantResponse.body.execution_id);
  } finally {
    releaseFirstSave?.();
    await Promise.allSettled(requests);
    await Promise.all([firstService.close(), secondService.close()]);
  }
});

test('postgres idempotency transaction rolls back failed claims and releases its lock', { skip: !connectionString }, async () => {
  const firstStore = new PostgresExecutionStore(connectionString);
  const secondStore = new PostgresExecutionStore(connectionString);
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase();
  const tenantId = `TNT-${suffix}`;
  const idempotencyKey = `rollback-${suffix}`;
  const failed = {
    execution_id: `EXE-${crypto.randomUUID()}`,
    tenant_id: tenantId,
    idempotency_key: idempotencyKey,
    state: 'failed'
  };
  const retry = { ...failed, execution_id: `EXE-${crypto.randomUUID()}`, state: 'completed' };

  try {
    await assert.rejects(
      () => firstStore.withIdempotencyLock(tenantId, idempotencyKey, async transactionStore => {
        await transactionStore.save(failed);
        throw new Error('injected execution failure');
      }),
      /injected execution failure/
    );
    assert.equal(await secondStore.findByIdempotencyKey(tenantId, idempotencyKey), null);
    assert.deepEqual(
      await secondStore.withIdempotencyLock(tenantId, idempotencyKey, transactionStore => transactionStore.save(retry)),
      retry
    );
  } finally {
    await Promise.all([firstStore.close(), secondStore.close()]);
  }
});

test('postgres task queue claims, requeues, and acknowledges tenant work', { skip: !connectionString }, async () => {
  const store = new PostgresTaskQueueStore(connectionString);
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase();
  const tenantId = `TNT-${suffix}`;
  const task = { task_id: `TASK-${suffix}`, worker_id: 'worker-1', payload: { value: 1 } };

  try {
    assert.deepEqual(await store.enqueue({ tenantId, task }), task);
    assert.deepEqual(await store.dequeue({ tenantId }), task);
    assert.equal(await store.requeue({ tenantId, taskId: task.task_id }), true);
    assert.deepEqual(await store.dequeue({ tenantId }), task);
    assert.equal(await store.acknowledge({ tenantId, taskId: task.task_id }), true);
    assert.equal(await store.dequeue({ tenantId }), null);
  } finally {
    await store.close();
  }
});

test('postgres workflow timer store claims due timers and supports cancellation', { skip: !connectionString }, async () => {
  const store = new PostgresWorkflowTimerStore(connectionString);
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase();
  const tenantId = `TNT-${suffix}`;
  const timer = { tenantId, timerId: `TIMER-${suffix}`, dueAt: '2026-01-02T00:00:00.000Z', payload: { event: 'approve' } };

  try {
    const scheduled = await store.schedule(timer);
    assert.equal(scheduled.status, 'pending');
    assert.deepEqual((await store.claimDue({ tenantId, now: new Date('2026-01-03T00:00:00.000Z') })).payload, timer.payload);
    assert.equal(await store.acknowledge({ tenantId, timerId: timer.timerId }), true);
    assert.equal(await store.cancel({ tenantId, timerId: timer.timerId }), false);
  } finally {
    await store.close();
  }
});

test('postgres capacity registry leases the least-utilized worker by tenant', { skip: !connectionString }, async () => {
  const registry = new PostgresCapacityRegistry(connectionString);
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase();
  const tenantId = `TNT-${suffix}`;
  const first = { tenantId, instanceId: `INSTANCE-1-${suffix}`, workerId: 'worker-b', capacity: 2, active: 1, heartbeatAt: '2026-01-01T00:00:00.000Z' };
  const second = { tenantId, instanceId: `INSTANCE-2-${suffix}`, workerId: 'worker-a', capacity: 4 };

  try {
    await registry.register(first);
    await registry.register(second);
    const lease = await registry.acquire({ tenantId });
    assert.equal(lease.workerId, second.workerId);
    assert.equal(lease.active, 1);
    assert.equal(await registry.heartbeat({ ...second, heartbeatAt: '2026-01-02T00:00:00.000Z' }), true);
    assert.equal(await registry.release(second), true);
    assert.equal(await registry.recoverStale({ tenantId, before: '2026-01-02T00:00:00.000Z' }), 1);
    assert.equal((await registry.list({ tenantId })).find(worker => worker.workerId === first.workerId).active, 0);
    assert.equal((await registry.list({ tenantId: `TNT-${'Z'.repeat(8)}` })).length, 0);
  } finally {
    await registry.close();
  }
});

test('postgres communication history persists statuses and isolates tenants', { skip: !connectionString }, async () => {
  const store = new PostgresCommunicationHistoryStore(connectionString);
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase();
  const tenantId = `TNT-${suffix}`;
  const delivered = {
    messageId: `MSG-${suffix}-1`,
    tenantId,
    recipientId: 'USER-1',
    channel: 'sms',
    status: 'delivered',
    message: 'Welcome'
  };
  const failed = {
    messageId: `MSG-${suffix}-2`,
    tenantId,
    recipientId: 'USER-2',
    channel: 'sms',
    status: 'dead_letter',
    failure: 'PROVIDER_UNAVAILABLE',
    message: 'Retry later'
  };

  try {
    assert.deepEqual(await store.append(delivered), delivered);
    assert.deepEqual(await store.append(failed), failed);
    assert.deepEqual(await store.list({ tenantId }), [delivered, failed]);
    assert.deepEqual(await store.list({ tenantId: `TNT-${'Z'.repeat(8)}` }), []);
  } finally {
    await store.close();
  }
});

test('postgres communication delivery reconciliation is tenant-scoped', { skip: !connectionString }, async () => {
  const store = new PostgresCommunicationHistoryStore(connectionString);
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase();
  const tenantId = `TNT-${suffix}`;
  const message = {
    messageId: `MSG-${suffix}-reconcile`,
    tenantId,
    recipientId: 'USER-1',
    channel: 'sms',
    status: 'delivered',
    result: { provider_id: 'PROVIDER-1' },
    message: 'Reconcile me'
  };

  try {
    await store.append(message);
    assert.equal(await store.reconcileDelivery({
      tenantId: `TNT-${suffix}-OTHER`,
      messageId: message.messageId,
      status: 'failed',
      providerReference: 'PROVIDER-1',
      reconciledAt: '2026-01-02T03:04:05.000Z'
    }), null);
    const reconciled = await store.reconcileDelivery({
      tenantId,
      messageId: message.messageId,
      status: 'failed',
      providerReference: 'PROVIDER-1',
      reconciledAt: '2026-01-02T03:04:05.000Z'
    });
    assert.equal(reconciled.status, 'failed');
    assert.equal(reconciled.providerReference, 'PROVIDER-1');
    assert.equal((await store.list({ tenantId }))[0].status, 'failed');
  } finally {
    await store.close();
  }
});

test('postgres communication rate limiter shares atomic windows and isolates tenants and channels', { skip: !connectionString }, async () => {
  const first = new PostgresCommunicationRateLimiter(connectionString);
  const second = new PostgresCommunicationRateLimiter(connectionString);
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase();
  const tenantId = `TNT-${suffix}`;
  const now = Date.parse('2026-01-01T00:00:00.000Z');

  try {
    assert.equal(await first.consume({ tenantId, channel: 'sms', now, max: 1, windowMs: 60_000 }), true);
    assert.equal(await second.consume({ tenantId, channel: 'sms', now, max: 1, windowMs: 60_000 }), false);
    assert.equal(await second.consume({ tenantId: `TNT-${suffix}-OTHER`, channel: 'sms', now, max: 1, windowMs: 60_000 }), true);
    assert.equal(await second.consume({ tenantId, channel: 'email', now, max: 1, windowMs: 60_000 }), true);
    assert.equal(await second.consume({ tenantId, channel: 'sms', now: now + 60_000, max: 1, windowMs: 60_000 }), true);
  } finally {
    await first.close();
    await second.close();
  }
});

test('postgres communication webhook replay claims are atomic and tenant-scoped', { skip: !connectionString }, async () => {
  const store = new PostgresCommunicationWebhookReplayStore(connectionString);
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase();
  const tenantId = `TNT-${suffix}`;

  try {
    assert.equal(await store.claim({ tenantId, eventId: 'EVENT-1' }), true);
    assert.equal(await store.claim({ tenantId, eventId: 'EVENT-1' }), false);
    assert.equal(await store.claim({ tenantId: `TNT-${suffix}-OTHER`, eventId: 'EVENT-1' }), true);
    await assert.rejects(() => store.claim({ tenantId, eventId: '' }), /non-empty strings/);
  } finally {
    await store.close();
  }
});

test('postgres communication circuit state shares open and half-open probe decisions', { skip: !connectionString }, async () => {
  const first = new PostgresCommunicationCircuitBreaker({ connectionString, failureThreshold: 1, openMs: 100 });
  const second = new PostgresCommunicationCircuitBreaker({ connectionString, failureThreshold: 1, openMs: 100 });
  const channel = `sms-${crypto.randomUUID()}`;
  const now = Date.parse('2026-01-01T00:00:00.000Z');

  try {
    await first.recordFailure(channel, now);
    assert.equal(await second.allow(channel, now + 50), false);
    assert.equal(await first.allow(channel, now + 101), true);
    assert.equal(await second.allow(channel, now + 101), false);
    await first.recordSuccess(channel);
    assert.equal(await second.allow(channel, now + 101), true);
  } finally {
    await first.close();
    await second.close();
  }
});

test('postgres knowledge store persists indexed versions and enforces tenant and principal access', { skip: !connectionString }, async () => {
  const embeddings = new Map([
    ['Academic policy\nPrerequisites require twelve credits.', [1, 0]],
    ['Academic policy\nPrerequisites require fifteen credits.', [0, 1]],
    ['fifteen credits', [0, 1]],
    ['mismatched query', [1, 0, 0]]
  ]);
  const store = new PostgresKnowledgeStore(connectionString, {
    embeddingProvider: value => embeddings.get(value) || [1, 0],
    expectedEmbeddingDimensions: 2
  });
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase();
  const tenantId = `TNT-${suffix}`;
  const otherTenantId = `TNT-${suffix}-OTHER`;
  const firstVersion = {
    tenantId,
    documentId: `academic-policy-${suffix}`,
    version: 1,
    title: 'Academic policy',
    content: 'Prerequisites require twelve credits.',
    allowedPrincipals: ['WRK-REGISTRAR']
  };
  const secondVersion = { ...firstVersion, version: 2, content: 'Prerequisites require fifteen credits.' };

  try {
    assert.deepEqual(await store.addDocument(firstVersion), firstVersion);
    assert.deepEqual(await store.addDocument(secondVersion), secondVersion);
    await assert.rejects(() => store.addDocument(secondVersion), /duplicate key/);
    assert.deepEqual(await store.getDocument({ tenantId, documentId: firstVersion.documentId, principalId: 'WRK-REGISTRAR' }), secondVersion);
    assert.equal(await store.getDocument({ tenantId, documentId: firstVersion.documentId, principalId: 'WRK-OTHER' }), null);
    assert.equal(await store.getDocument({ tenantId: otherTenantId, documentId: firstVersion.documentId, principalId: 'WRK-REGISTRAR' }), null);
    assert.equal((await store.search({ tenantId, query: 'fifteen credits', principalId: 'WRK-REGISTRAR' }))[0].document.version, 2);
    assert.deepEqual(await store.search({ tenantId, query: 'fifteen credits', principalId: 'WRK-OTHER' }), []);
    const context = await store.retrieveContext({ tenantId, query: 'fifteen credits', principalId: 'WRK-REGISTRAR', maxCharacters: 40 });
    assert.equal(context.passages[0].version, 2);
    assert.ok(context.context.length <= 40);
    assert.deepEqual((await store.retrieveContext({ tenantId, query: 'fifteen credits', principalId: 'WRK-OTHER' })).passages, []);
    assert.equal((await store.searchVector({ tenantId, query: 'fifteen credits', principalId: 'WRK-REGISTRAR' }))[0].document.version, 2);
    assert.deepEqual(await store.searchVector({ tenantId, query: 'fifteen credits', principalId: 'WRK-OTHER' }), []);
    await assert.rejects(
      () => store.searchVector({ tenantId, query: 'mismatched query', principalId: 'WRK-REGISTRAR' }),
      /expected 2/
    );
  } finally {
    await store.close();
  }
});

test('postgres integration history persists delivery failures and isolates tenants', { skip: !connectionString }, async () => {
  const store = new PostgresIntegrationInvocationStore(connectionString);
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase();
  const tenantId = `TNT-${suffix}`;
  const delivered = {
    invocationId: `INT-${suffix}-1`,
    tenantId,
    adapterId: 'registry',
    status: 'delivered',
    result: { accepted: true }
  };
  const failed = {
    invocationId: `INT-${suffix}-2`,
    tenantId,
    adapterId: 'registry',
    status: 'dead_letter',
    failure: 'ADAPTER_UNAVAILABLE'
  };

  try {
    assert.deepEqual(await store.append(delivered), delivered);
    assert.deepEqual(await store.append(failed), failed);
    assert.deepEqual(await store.list({ tenantId }), [delivered, failed]);
    assert.deepEqual(await store.list({ tenantId: `TNT-${'Z'.repeat(8)}` }), []);
  } finally {
    await store.close();
  }
});

test('postgres integration invocation reconciliation is tenant-scoped', { skip: !connectionString }, async () => {
  const store = new PostgresIntegrationInvocationStore(connectionString);
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase();
  const tenantId = `TNT-${suffix}`;
  const invocation = {
    invocationId: `INT-${suffix}-reconcile`,
    tenantId,
    adapterId: 'registry',
    status: 'delivered',
    result: { accepted: true }
  };

  try {
    await store.append(invocation);
    assert.equal(await store.reconcileInvocation({
      tenantId: `TNT-${suffix}-OTHER`,
      invocationId: invocation.invocationId,
      status: 'failed',
      providerReference: 'PROVIDER-1',
      reconciledAt: '2026-01-02T03:04:05.000Z'
    }), null);
    const reconciled = await store.reconcileInvocation({
      tenantId,
      invocationId: invocation.invocationId,
      status: 'failed',
      providerReference: 'PROVIDER-1',
      reconciledAt: '2026-01-02T03:04:05.000Z'
    });
    assert.equal(reconciled.status, 'failed');
    assert.equal(reconciled.providerReference, 'PROVIDER-1');
    assert.equal((await store.list({ tenantId }))[0].status, 'failed');
  } finally {
    await store.close();
  }
});

test('postgres integration queue claims tenant work and persists its invocation outcome', { skip: !connectionString }, async () => {
  const invocationStore = new PostgresIntegrationInvocationStore(connectionString);
  const queueStore = new PostgresTaskQueueStore(connectionString);
  const fabric = new IntegrationFabric({ invocationStore, queueStore });
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase();
  const tenantId = `TNT-${suffix}`;
  fabric.registerAdapter('registry', async envelope => ({ accepted: envelope.payload.accepted }));

  try {
    const queued = await fabric.enqueue({ tenantId, adapterId: 'registry', payload: { accepted: true } });
    assert.equal(await fabric.processNext({ tenantId: `TNT-${'Z'.repeat(8)}` }), null);
    const invocation = await fabric.processNext({ tenantId });
    assert.equal(invocation.invocationId, queued.task_id);
    assert.equal((await fabric.listInvocations({ tenantId }))[0].status, 'delivered');
    assert.equal(await fabric.processNext({ tenantId }), null);
  } finally {
    await fabric.close();
  }
});

test('postgres integration circuit state is shared across fabric instances', { skip: !connectionString }, async () => {
  const first = new PostgresIntegrationCircuitStore(connectionString);
  const second = new PostgresIntegrationCircuitStore(connectionString);
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase();
  const adapterId = `registry-${suffix}`;
  const now = Date.parse('2026-01-01T00:00:00.000Z');

  try {
    await first.recordFailure({ adapterId, now, failureThreshold: 1 });
    assert.deepEqual(await second.get({ adapterId }), { failures: 1, openedAt: now });
    assert.deepEqual(await second.get({ adapterId: `other-${adapterId}` }), { failures: 0, openedAt: null });
    await second.recordSuccess({ adapterId });
    assert.deepEqual(await first.get({ adapterId }), { failures: 0, openedAt: null });
  } finally {
    await first.close();
    await second.close();
  }
});

test('postgres integration webhook events are replay-safe and tenant-scoped', { skip: !connectionString }, async () => {
  const store = new PostgresIntegrationInvocationStore(connectionString);
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase();
  const tenantId = `TNT-${suffix}`;
  const first = {
    invocationId: `INT-${suffix}-webhook-1`,
    tenantId,
    adapterId: 'registry',
    eventId: 'EVENT-1',
    status: 'pending',
    payload: { value: 'first' }
  };
  const replay = { ...first, invocationId: `INT-${suffix}-webhook-2`, payload: { value: 'replay' } };
  const otherTenant = { ...first, invocationId: `INT-${suffix}-webhook-3`, tenantId: `TNT-${suffix}-OTHER` };

  try {
    assert.deepEqual(await store.appendWebhook(first), first);
    assert.deepEqual(await store.appendWebhook(replay), first);
    assert.deepEqual(await store.appendWebhook(otherTenant), otherTenant);
    assert.equal((await store.list({ tenantId })).length, 1);
    assert.equal((await store.list({ tenantId: otherTenant.tenantId })).length, 1);
  } finally {
    await store.close();
  }
});

test('postgres knowledge store delegates vector retrieval to an injected index', { skip: !connectionString }, async () => {
  const calls = [];
  const store = new PostgresKnowledgeStore(connectionString, {
    embeddingProvider: value => value === 'policy' ? [1, 0] : [1, 0],
    expectedEmbeddingDimensions: 2,
    env: { NEXUS_KNOWLEDGE_VECTOR_INDEX_OVERFETCH: '3' },
    vectorIndex: {
      search: async request => {
        calls.push(request);
        return [
          { document: { tenantId: 'other-tenant', documentId: 'foreign', allowedPrincipals: [] }, embedding: [1, 0] },
          { document: { tenantId: request.tenantId, documentId: 'restricted', allowedPrincipals: ['other-worker'] }, embedding: [1, 0] },
          { document: { tenantId: request.tenantId, documentId: 'indexed', allowedPrincipals: [] }, embedding: [1, 0] }
        ];
      }
    }
  });

  try {
    const results = await store.searchVector({ tenantId: 'tenant-a', query: 'policy', principalId: 'worker-a', limit: 1 });
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].queryEmbedding, [1, 0]);
    assert.equal(calls[0].limit, 3);
    assert.equal(results.length, 1);
    assert.equal(results[0].document.documentId, 'indexed');
  } finally {
    await store.close();
  }
});

test('postgres knowledge store rejects an unbounded vector index over-fetch factor before opening a pool', { skip: !connectionString }, () => {
  assert.throws(
    () => new PostgresKnowledgeStore(connectionString, { vectorIndexOverfetch: 0 }),
    /vectorIndexOverfetch must be an integer between 1 and 10/
  );
  assert.throws(
    () => new PostgresKnowledgeStore(connectionString, { vectorIndexOverfetch: 11 }),
    /vectorIndexOverfetch must be an integer between 1 and 10/
  );
});

test('postgres knowledge store rejects deterministic embeddings in production before opening a pool', { skip: !connectionString }, () => {
  assert.throws(
    () => new PostgresKnowledgeStore(connectionString, { env: { NODE_ENV: 'production' } }),
    /production Knowledge stores require an explicit embeddingProvider/
  );
});

test('postgres knowledge store selects the configured HTTP embedding provider in production', { skip: !connectionString }, async () => {
  const requests = [];
  const store = new PostgresKnowledgeStore(connectionString, {
    env: {
      NODE_ENV: 'production',
      NEXUS_KNOWLEDGE_EMBEDDING_ENDPOINT: 'http://embeddings.example.test/v1/embeddings',
      NEXUS_KNOWLEDGE_EMBEDDING_ALLOW_INSECURE_HTTP: 'true',
      NEXUS_KNOWLEDGE_EMBEDDING_DIMENSIONS: '2'
    },
    fetchImpl: async (_url, options) => {
      requests.push(JSON.parse(options.body));
      return { ok: true, status: 200, json: async () => ({ embedding: [1, 0] }) };
    }
  });

  try {
    assert.deepEqual(await store.searchVector({ tenantId: 'tenant-a', query: 'policy', principalId: 'worker-a' }), []);
    assert.deepEqual(requests, [{ input: 'policy' }]);
  } finally {
    await store.close();
  }
});

test('postgres knowledge store composes the configured HTTP vector index in production', { skip: !connectionString }, async () => {
  const requests = [];
  const store = new PostgresKnowledgeStore(connectionString, {
    env: {
      NODE_ENV: 'production',
      NEXUS_KNOWLEDGE_EMBEDDING_ENDPOINT: 'http://embeddings.example.test/v1/embeddings',
      NEXUS_KNOWLEDGE_EMBEDDING_ALLOW_INSECURE_HTTP: 'true',
      NEXUS_KNOWLEDGE_EMBEDDING_DIMENSIONS: '2',
      NEXUS_KNOWLEDGE_VECTOR_INDEX_ENDPOINT: 'http://vectors.example.test/query',
      NEXUS_KNOWLEDGE_VECTOR_INDEX_ALLOW_INSECURE_HTTP: 'true',
      NEXUS_KNOWLEDGE_VECTOR_INDEX_DIMENSIONS: '2'
    },
    fetchImpl: async (url, options) => {
      requests.push({ url, body: JSON.parse(options.body) });
      if (url.includes('embeddings')) {
        return { ok: true, status: 200, json: async () => ({ embedding: [1, 0] }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: [{ document: { tenantId: 'tenant-a', documentId: 'indexed', allowedPrincipals: [] }, embedding: [1, 0] }] })
      };
    }
  });

  try {
    const results = await store.searchVector({ tenantId: 'tenant-a', query: 'policy', principalId: 'worker-a', limit: 1 });
    assert.equal(results[0].document.documentId, 'indexed');
    assert.deepEqual(requests[1].body, {
      tenant_id: 'tenant-a',
      principal_id: 'worker-a',
      query_embedding: [1, 0],
      limit: 2
    });
  } finally {
    await store.close();
  }
});