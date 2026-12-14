import { randomUUID } from 'node:crypto';
import pg from 'pg';

const TENANT_PATTERN = /^TNT-[A-Z0-9]{8}$/;
const RELEASE_PATTERN = /^\d+\.\d+\.\d+$/;

function requireText(value, name) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError(`${name} must be a non-empty string`);
  }
  return value.trim();
}

function validateAssignment({ tenantId, institutionId, principalType, subject, roleId, canonRelease, assignedBy }) {
  if (!TENANT_PATTERN.test(requireText(tenantId, 'tenantId'))) {
    throw new TypeError('tenantId must match TNT-XXXXXXXX');
  }
  if (institutionId !== undefined && institutionId !== null) {
    requireText(institutionId, 'institutionId');
  }
  if (!['human', 'digital_worker'].includes(principalType)) {
    throw new TypeError('principalType is unsupported');
  }
  requireText(subject, 'subject');
  requireText(roleId, 'roleId');
  if (!RELEASE_PATTERN.test(requireText(canonRelease, 'canonRelease'))) {
    throw new TypeError('canonRelease must be a semantic version');
  }
  requireText(assignedBy, 'assignedBy');
}

function validateCatalogAssignment({ authorizationCatalog, institutionId, principalType, roleId }) {
  if (!authorizationCatalog) {
    return;
  }
  if (!Array.isArray(authorizationCatalog.roles)) {
    throw new TypeError('authorizationCatalog.roles must be an array');
  }
  const role = authorizationCatalog.roles.find(candidate => candidate?.id === roleId.trim());
  if (!role) {
    throw new TypeError('roleId is not defined by the Canon authorization catalog');
  }
  if (!Array.isArray(role.principal_types) || !role.principal_types.includes(principalType)) {
    throw new TypeError('roleId does not permit the principal type');
  }
  if (role.scope === 'global' && institutionId !== undefined && institutionId !== null) {
    throw new TypeError('global roles cannot be institution-scoped');
  }
}

export class PostgresAuthorizationAssignmentStore {
  #pool;
  #canonRelease;
  #authorizationCatalog;
  #ready;

  constructor({ connectionString = process.env.DATABASE_URL, canonRelease = process.env.NEXUS_CANON_RELEASE, authorizationCatalog = null } = {}) {
    if (!connectionString) {
      throw new Error('DATABASE_URL is required for PostgresAuthorizationAssignmentStore');
    }
    if (!RELEASE_PATTERN.test(canonRelease || '')) {
      throw new TypeError('canonRelease must be a semantic version');
    }
    this.#pool = new pg.Pool({ connectionString });
    this.#canonRelease = canonRelease;
    this.#authorizationCatalog = authorizationCatalog;
    this.#ready = this.#verifySchema();
  }

  async #verifySchema() {
    await this.#pool.query('SELECT 1 FROM nexus_schema_migrations LIMIT 1');
    await this.#pool.query('SELECT 1 FROM nexus_authorization_role_assignments LIMIT 1');
  }

  async assign({ tenantId, institutionId = null, principalType, subject, roleId, assignedBy, reason, traceId }) {
    validateAssignment({
      tenantId,
      institutionId,
      principalType,
      subject,
      roleId,
      canonRelease: this.#canonRelease,
      assignedBy
    });
    requireText(reason, 'reason');
    requireText(traceId, 'traceId');
    validateCatalogAssignment({
      authorizationCatalog: this.#authorizationCatalog,
      institutionId,
      principalType,
      roleId
    });
    await this.#ready;
    const client = await this.#pool.connect();
    let transactionStarted = false;
    try {
      await client.query('BEGIN');
      transactionStarted = true;
      const assignmentId = randomUUID();
      const result = await client.query(
        `INSERT INTO nexus_authorization_role_assignments
         (assignment_id, tenant_id, institution_id, principal_type, subject, role_id, canon_release, assigned_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT DO NOTHING
         RETURNING assignment_id, tenant_id, institution_id, principal_type, subject, role_id, canon_release, assigned_by, assigned_at, revoked_at, revoked_by`,
        [
          assignmentId,
          tenantId.trim(),
          institutionId === null ? null : institutionId.trim(),
          principalType,
          subject.trim(),
          roleId.trim(),
          this.#canonRelease,
          assignedBy.trim()
        ]
      );
      if (result.rows[0]) {
        await client.query(
          `INSERT INTO nexus_authorization_assignment_events
           (event_id, assignment_id, tenant_id, event_type, actor_subject, reason, trace_id)
           VALUES ($1, $2, $3, 'assigned', $4, $5, $6)`,
          [randomUUID(), assignmentId, tenantId.trim(), assignedBy.trim(), reason.trim(), traceId.trim()]
        );
        await client.query('COMMIT');
        transactionStarted = false;
        return result.rows[0];
      }
      const existing = await this.#findAssignment(client, { tenantId, institutionId, principalType, subject, roleId });
      if (existing?.revoked_at) {
        const restored = await client.query(
          `UPDATE nexus_authorization_role_assignments
           SET revoked_at = NULL, revoked_by = NULL
           WHERE assignment_id = $1
           RETURNING assignment_id, tenant_id, institution_id, principal_type, subject, role_id, canon_release, assigned_by, assigned_at, revoked_at, revoked_by`,
          [existing.assignment_id]
        );
        await client.query(
          `INSERT INTO nexus_authorization_assignment_events
           (event_id, assignment_id, tenant_id, event_type, actor_subject, reason, trace_id)
           VALUES ($1, $2, $3, 'assigned', $4, $5, $6)`,
          [randomUUID(), existing.assignment_id, tenantId.trim(), assignedBy.trim(), reason.trim(), traceId.trim()]
        );
        await client.query('COMMIT');
        transactionStarted = false;
        return restored.rows[0];
      }
      await client.query('COMMIT');
      transactionStarted = false;
      if (!existing) {
        throw new Error('Authorization assignment could not be stored');
      }
      return existing;
    } catch (error) {
      if (transactionStarted) {
        await client.query('ROLLBACK').catch(() => {});
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async unassign({ tenantId, institutionId = null, principalType, subject, roleId, revokedBy, reason, traceId }) {
    validateAssignment({
      tenantId,
      institutionId,
      principalType,
      subject,
      roleId,
      canonRelease: this.#canonRelease,
      assignedBy: revokedBy
    });
    requireText(reason, 'reason');
    requireText(traceId, 'traceId');
    validateCatalogAssignment({
      authorizationCatalog: this.#authorizationCatalog,
      institutionId,
      principalType,
      roleId
    });
    await this.#ready;
    const client = await this.#pool.connect();
    let transactionStarted = false;
    try {
      await client.query('BEGIN');
      transactionStarted = true;
      const existing = await this.#findAssignment(client, { tenantId, institutionId, principalType, subject, roleId });
      if (!existing || existing.revoked_at) {
        await client.query('COMMIT');
        transactionStarted = false;
        return existing;
      }
      const revoked = await client.query(
        `UPDATE nexus_authorization_role_assignments
         SET revoked_at = now(), revoked_by = $2
         WHERE assignment_id = $1
         RETURNING assignment_id, tenant_id, institution_id, principal_type, subject, role_id, canon_release, assigned_by, assigned_at, revoked_at, revoked_by`,
        [existing.assignment_id, revokedBy.trim()]
      );
      await client.query(
        `INSERT INTO nexus_authorization_assignment_events
         (event_id, assignment_id, tenant_id, event_type, actor_subject, reason, trace_id)
         VALUES ($1, $2, $3, 'unassigned', $4, $5, $6)`,
        [randomUUID(), existing.assignment_id, tenantId.trim(), revokedBy.trim(), reason.trim(), traceId.trim()]
      );
      await client.query('COMMIT');
      transactionStarted = false;
      return revoked.rows[0];
    } catch (error) {
      if (transactionStarted) {
        await client.query('ROLLBACK').catch(() => {});
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async resolveAssignments({ tenant_id: tenantId, institution_id: institutionId = null, principal_type: principalType, subject }) {
    if (!TENANT_PATTERN.test(requireText(tenantId, 'tenant_id'))) {
      throw new TypeError('tenant_id must match TNT-XXXXXXXX');
    }
    if (institutionId !== undefined && institutionId !== null) {
      requireText(institutionId, 'institution_id');
    }
    if (!['human', 'digital_worker'].includes(principalType)) {
      throw new TypeError('principal_type is unsupported');
    }
    requireText(subject, 'subject');
    await this.#ready;
    const result = await this.#pool.query(
      `SELECT tenant_id, institution_id, principal_type, subject, role_id
       FROM nexus_authorization_role_assignments
       WHERE tenant_id = $1
         AND subject = $2
         AND principal_type = $3
         AND revoked_at IS NULL
         AND (institution_id IS NULL OR institution_id = $4)
         AND canon_release = $5
       ORDER BY institution_id NULLS FIRST, role_id`,
      [tenantId.trim(), subject.trim(), principalType, institutionId === undefined ? null : institutionId, this.#canonRelease]
    );
    return {
      canon_release: this.#canonRelease,
      evaluated_at: new Date().toISOString(),
      assignment_version: 'postgres',
      assignments: result.rows
    };
  }

  async listAssignments({ tenantId, institutionId, includeRevoked = false }) {
    if (!TENANT_PATTERN.test(requireText(tenantId, 'tenantId'))) {
      throw new TypeError('tenantId must match TNT-XXXXXXXX');
    }
    if (institutionId !== undefined && institutionId !== null) {
      requireText(institutionId, 'institutionId');
    }
    if (typeof includeRevoked !== 'boolean') {
      throw new TypeError('includeRevoked must be a boolean');
    }
    await this.#ready;
    const conditions = ['tenant_id = $1'];
    const values = [tenantId.trim()];
    if (institutionId !== undefined && institutionId !== null) {
      values.push(institutionId.trim());
      conditions.push(`institution_id = $${values.length}`);
    }
    if (!includeRevoked) {
      conditions.push('revoked_at IS NULL');
    }
    const result = await this.#pool.query(
      `SELECT assignment_id, tenant_id, institution_id, principal_type, subject, role_id,
              canon_release, assigned_by, assigned_at, revoked_at, revoked_by
       FROM nexus_authorization_role_assignments
       WHERE ${conditions.join(' AND ')}
       ORDER BY institution_id NULLS FIRST, subject, role_id`,
      values
    );
    return result.rows;
  }

  async listAssignmentEvents({ tenantId, assignmentId, limit = 100 }) {
    if (!TENANT_PATTERN.test(requireText(tenantId, 'tenantId'))) {
      throw new TypeError('tenantId must match TNT-XXXXXXXX');
    }
    if (assignmentId !== undefined) {
      requireText(assignmentId, 'assignmentId');
    }
    if (!Number.isInteger(limit) || limit <= 0 || limit > 1000) {
      throw new TypeError('limit must be an integer between 1 and 1000');
    }
    await this.#ready;
    const conditions = ['tenant_id = $1'];
    const values = [tenantId.trim()];
    if (assignmentId !== undefined) {
      values.push(assignmentId.trim());
      conditions.push(`assignment_id = $${values.length}`);
    }
    values.push(limit);
    const result = await this.#pool.query(
      `SELECT event_id, assignment_id, tenant_id, event_type, actor_subject, reason, trace_id, event_at
       FROM nexus_authorization_assignment_events
       WHERE ${conditions.join(' AND ')}
       ORDER BY event_at DESC, event_id DESC
       LIMIT $${values.length}`,
      values
    );
    return result.rows;
  }

  async #findAssignment(queryable, { tenantId, institutionId, principalType, subject, roleId }) {
    const result = await queryable.query(
      `      SELECT assignment_id, tenant_id, institution_id, principal_type, subject, role_id, canon_release, assigned_by, assigned_at, revoked_at, revoked_by
       FROM nexus_authorization_role_assignments
       WHERE tenant_id = $1
         AND institution_id IS NOT DISTINCT FROM $2
         AND principal_type = $3
         AND subject = $4
         AND role_id = $5
         AND canon_release = $6`,
      [tenantId.trim(), institutionId === undefined ? null : institutionId, principalType, subject.trim(), roleId.trim(), this.#canonRelease]
    );
    return result.rows[0] || null;
  }

  async ready() {
    await this.#ready;
    await this.#pool.query('SELECT 1');
  }

  async close() {
    await this.#ready.catch(() => {});
    await this.#pool.end();
  }
}
