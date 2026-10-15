import pg from 'pg';

export class WorkflowVersionConflictError extends Error {
  constructor(expectedVersion, actualVersion) {
    super(`Workflow version conflict: expected ${expectedVersion}, received ${actualVersion}`);
    this.name = 'WorkflowVersionConflictError';
    this.expectedVersion = expectedVersion;
    this.actualVersion = actualVersion;
  }
}

export class MemoryWorkflowStore {
  #instances = new Map();

  async save({ tenantId, instanceId, workflow, expectedVersion = null }) {
    validateIdentifiers(tenantId, instanceId);
    const key = workflowKey(tenantId, instanceId);
    const existing = this.#instances.get(key);
    if (existing && expectedVersion !== existing.workflow.version) {
      throw new WorkflowVersionConflictError(expectedVersion, existing.workflow.version);
    }
    if (!existing && expectedVersion !== null) {
      throw new WorkflowVersionConflictError(expectedVersion, null);
    }
    this.#instances.set(key, { tenantId, instanceId, workflow: structuredClone(workflow) });
    return structuredClone(workflow);
  }

  async get({ tenantId, instanceId }) {
    validateIdentifiers(tenantId, instanceId);
    const record = this.#instances.get(workflowKey(tenantId, instanceId));
    return record ? structuredClone(record.workflow) : null;
  }
}

export class PostgresWorkflowStore {
  #pool;
  #ready;

  constructor(connectionString = process.env.DATABASE_URL) {
    if (!connectionString) {
      throw new Error('DATABASE_URL is required for PostgresWorkflowStore');
    }
    this.#pool = new pg.Pool({ connectionString });
    this.#ready = this.#verifySchema();
  }

  async #verifySchema() {
    await this.#pool.query('SELECT 1 FROM nexus_schema_migrations LIMIT 1');
    await this.#pool.query('SELECT 1 FROM nexus_workflows LIMIT 1');
  }

  async save({ tenantId, instanceId, workflow, expectedVersion = null }) {
    validateIdentifiers(tenantId, instanceId);
    await this.#ready;
    if (expectedVersion === null) {
      try {
        await this.#pool.query(
          `INSERT INTO nexus_workflows (tenant_id, instance_id, version, workflow)
           VALUES ($1, $2, $3, $4)`,
          [tenantId, instanceId, workflow.version, workflow]
        );
      } catch (error) {
        if (error.code === '23505') {
          const current = await this.get({ tenantId, instanceId });
          throw new WorkflowVersionConflictError(null, current?.version ?? null);
        }
        throw error;
      }
      return structuredClone(workflow);
    }

    const result = await this.#pool.query(
      `UPDATE nexus_workflows
       SET version = $4, workflow = $5, updated_at = now()
       WHERE tenant_id = $1 AND instance_id = $2 AND version = $3
       RETURNING workflow`,
      [tenantId, instanceId, expectedVersion, workflow.version, workflow]
    );
    if (result.rowCount === 0) {
      const current = await this.get({ tenantId, instanceId });
      throw new WorkflowVersionConflictError(expectedVersion, current?.version ?? null);
    }
    return structuredClone(result.rows[0].workflow);
  }

  async get({ tenantId, instanceId }) {
    validateIdentifiers(tenantId, instanceId);
    await this.#ready;
    const result = await this.#pool.query(
      'SELECT workflow FROM nexus_workflows WHERE tenant_id = $1 AND instance_id = $2',
      [tenantId, instanceId]
    );
    return result.rows[0] ? structuredClone(result.rows[0].workflow) : null;
  }

  async ready() {
    await this.#ready;
    await this.#pool.query('SELECT 1');
  }

  async close() {
    await this.#pool.end();
  }
}

function validateIdentifiers(tenantId, instanceId) {
  if (typeof tenantId !== 'string' || tenantId.length === 0) {
    throw new TypeError('tenantId must be a non-empty string');
  }
  if (typeof instanceId !== 'string' || instanceId.length === 0) {
    throw new TypeError('instanceId must be a non-empty string');
  }
}

function workflowKey(tenantId, instanceId) {
  return `${tenantId}:${instanceId}`;
}
