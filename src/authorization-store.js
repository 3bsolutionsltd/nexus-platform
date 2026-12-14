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

export class PostgresAuthorizationAssignmentStore {
  #pool;
  #canonRelease;
  #ready;

  constructor({ connectionString = process.env.DATABASE_URL, canonRelease = process.env.NEXUS_CANON_RELEASE } = {}) {
    if (!connectionString) {
      throw new Error('DATABASE_URL is required for PostgresAuthorizationAssignmentStore');
    }
    if (!RELEASE_PATTERN.test(canonRelease || '')) {
      throw new TypeError('canonRelease must be a semantic version');
    }
    this.#pool = new pg.Pool({ connectionString });
    this.#canonRelease = canonRelease;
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
         RETURNING assignment_id, tenant_id, institution_id, principal_type, subject, role_id, canon_release, assigned_by, assigned_at`,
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

  async #findAssignment(queryable, { tenantId, institutionId, principalType, subject, roleId }) {
    const result = await queryable.query(
      `SELECT assignment_id, tenant_id, institution_id, principal_type, subject, role_id, canon_release, assigned_by, assigned_at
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
