import { randomUUID } from 'node:crypto';
import pg from 'pg';

const TENANT_PATTERN = /^TNT-[A-Z0-9]{8}$/;
const ENVIRONMENTS = new Set(['development', 'pilot', 'production']);

function requireText(value, name) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError(`${name} must be a non-empty string`);
  }
  return value.trim();
}

function requireTenantId(value) {
  const tenantId = requireText(value, 'tenantId');
  if (!TENANT_PATTERN.test(tenantId)) {
    throw new TypeError('tenantId must match TNT-XXXXXXXX');
  }
  return tenantId;
}

function requireEnvironment(value) {
  const environment = requireText(value, 'environment');
  if (!ENVIRONMENTS.has(environment)) {
    throw new TypeError('environment is unsupported');
  }
  return environment;
}

function validateAudit({ createdBy, reason, traceId }) {
  return {
    createdBy: requireText(createdBy, 'createdBy'),
    reason: requireText(reason, 'reason'),
    traceId: requireText(traceId, 'traceId')
  };
}

export class PostgresOrganizationStore {
  #pool;
  #ready;

  constructor({ connectionString = process.env.DATABASE_URL } = {}) {
    if (!connectionString) {
      throw new Error('DATABASE_URL is required for PostgresOrganizationStore');
    }
    this.#pool = new pg.Pool({ connectionString });
    this.#ready = this.#verifySchema();
  }

  async #verifySchema() {
    await this.#pool.query('SELECT 1 FROM nexus_schema_migrations LIMIT 1');
    await this.#pool.query('SELECT 1 FROM nexus_organizations LIMIT 1');
    await this.#pool.query('SELECT 1 FROM nexus_institutions LIMIT 1');
    await this.#pool.query('SELECT 1 FROM nexus_onboarding_events LIMIT 1');
  }

  async createOrganization({ tenantId, organizationName, environment, createdBy, reason, traceId }) {
    const normalizedTenantId = requireTenantId(tenantId);
    const normalizedName = requireText(organizationName, 'organizationName');
    const normalizedEnvironment = requireEnvironment(environment);
    const audit = validateAudit({ createdBy, reason, traceId });
    await this.#ready;
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `INSERT INTO nexus_organizations
         (tenant_id, organization_name, environment, created_by)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_id) DO NOTHING
         RETURNING tenant_id, organization_name, environment, status, created_by, created_at, updated_at`,
        [normalizedTenantId, normalizedName, normalizedEnvironment, audit.createdBy]
      );
      if (!result.rows[0]) {
        await client.query('ROLLBACK');
        return this.getOrganization(normalizedTenantId);
      }
      await client.query(
        `INSERT INTO nexus_onboarding_events
         (event_id, tenant_id, entity_type, entity_id, event_type, actor_subject, reason, trace_id)
         VALUES ($1, $2, 'organization', $2, 'created', $3, $4, $5)`,
        [randomUUID(), normalizedTenantId, audit.createdBy, audit.reason, audit.traceId]
      );
      await client.query('COMMIT');
      return result.rows[0];
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async createInstitution({ tenantId, institutionId, institutionName, createdBy, reason, traceId }) {
    const normalizedTenantId = requireTenantId(tenantId);
    const normalizedInstitutionId = requireText(institutionId, 'institutionId');
    const normalizedName = requireText(institutionName, 'institutionName');
    const audit = validateAudit({ createdBy, reason, traceId });
    await this.#ready;
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `INSERT INTO nexus_institutions
         (institution_id, tenant_id, institution_name, created_by)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_id, institution_id) DO NOTHING
         RETURNING institution_id, tenant_id, institution_name, status, created_by, created_at, updated_at`,
        [normalizedInstitutionId, normalizedTenantId, normalizedName, audit.createdBy]
      );
      if (!result.rows[0]) {
        await client.query('ROLLBACK');
        const existing = await this.#pool.query(
          `SELECT institution_id, tenant_id, institution_name, status, created_by, created_at, updated_at
           FROM nexus_institutions WHERE institution_id = $1 AND tenant_id = $2`,
          [normalizedInstitutionId, normalizedTenantId]
        );
        if (!existing.rows[0]) {
          throw new Error('Institution belongs to another tenant');
        }
        return existing.rows[0];
      }
      await client.query(
        `INSERT INTO nexus_onboarding_events
         (event_id, tenant_id, entity_type, entity_id, event_type, actor_subject, reason, trace_id)
         VALUES ($1, $2, 'institution', $3, 'created', $4, $5, $6)`,
        [randomUUID(), normalizedTenantId, normalizedInstitutionId, audit.createdBy, audit.reason, audit.traceId]
      );
      await client.query('COMMIT');
      return result.rows[0];
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async getOrganization(tenantId) {
    const normalizedTenantId = requireTenantId(tenantId);
    await this.#ready;
    const result = await this.#pool.query(
      `SELECT tenant_id, organization_name, environment, status, created_by, created_at, updated_at
       FROM nexus_organizations WHERE tenant_id = $1`,
      [normalizedTenantId]
    );
    return result.rows[0] || null;
  }

  async listInstitutions(tenantId) {
    const normalizedTenantId = requireTenantId(tenantId);
    await this.#ready;
    const result = await this.#pool.query(
      `SELECT institution_id, tenant_id, institution_name, status, created_by, created_at, updated_at
       FROM nexus_institutions WHERE tenant_id = $1
       ORDER BY institution_id`,
      [normalizedTenantId]
    );
    return result.rows;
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
