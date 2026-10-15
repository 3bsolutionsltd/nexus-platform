import crypto from 'node:crypto';
import pg from 'pg';

export class MemoryIntegrationCircuitStore {
  #states = new Map();

  async get({ adapterId }) {
    validateAdapterId(adapterId);
    return structuredClone(this.#states.get(adapterId) || { failures: 0, openedAt: null });
  }

  async recordSuccess({ adapterId }) {
    validateAdapterId(adapterId);
    this.#states.set(adapterId, { failures: 0, openedAt: null });
  }

  async recordFailure({ adapterId, now, failureThreshold }) {
    validateAdapterId(adapterId);
    const current = this.#states.get(adapterId) || { failures: 0, openedAt: null };
    const failures = current.failures + 1;
    this.#states.set(adapterId, {
      failures,
      openedAt: failures >= failureThreshold ? now : null
    });
  }
}

export class PostgresIntegrationCircuitStore {
  #pool;
  #ready;

  constructor(connectionString = process.env.DATABASE_URL) {
    if (!connectionString) {
      throw new Error('DATABASE_URL is required for PostgresIntegrationCircuitStore');
    }
    this.#pool = new pg.Pool({ connectionString });
    this.#ready = this.#verifySchema();
  }

  async #verifySchema() {
    await this.#pool.query('SELECT 1 FROM nexus_schema_migrations LIMIT 1');
    await this.#pool.query('SELECT 1 FROM nexus_integration_circuit_states LIMIT 1');
  }

  async get({ adapterId }) {
    validateAdapterId(adapterId);
    await this.#ready;
    const result = await this.#pool.query(
      `SELECT failure_count, opened_at
       FROM nexus_integration_circuit_states
       WHERE adapter_id = $1`,
      [adapterId]
    );
    const row = result.rows[0];
    return row
      ? { failures: row.failure_count, openedAt: row.opened_at ? new Date(row.opened_at).getTime() : null }
      : { failures: 0, openedAt: null };
  }

  async recordSuccess({ adapterId }) {
    validateAdapterId(adapterId);
    await this.#ready;
    await this.#pool.query(
      `INSERT INTO nexus_integration_circuit_states (adapter_id, failure_count, opened_at)
       VALUES ($1, 0, NULL)
       ON CONFLICT (adapter_id) DO UPDATE
       SET failure_count = 0, opened_at = NULL, updated_at = now()`,
      [adapterId]
    );
  }

  async recordFailure({ adapterId, now, failureThreshold }) {
    validateAdapterId(adapterId);
    await this.#ready;
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
        [adapterId]
      );
      const current = await client.query(
        `SELECT failure_count
         FROM nexus_integration_circuit_states
         WHERE adapter_id = $1
         FOR UPDATE`,
        [adapterId]
      );
      const failures = (current.rows[0]?.failure_count || 0) + 1;
      await client.query(
        `INSERT INTO nexus_integration_circuit_states (adapter_id, failure_count, opened_at)
         VALUES ($1, $2, $3)
         ON CONFLICT (adapter_id) DO UPDATE
         SET failure_count = EXCLUDED.failure_count,
             opened_at = EXCLUDED.opened_at,
             updated_at = now()`,
        [adapterId, failures, failures >= failureThreshold ? new Date(now).toISOString() : null]
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async close() {
    await this.#pool.end();
  }
}

export class MemoryIntegrationInvocationStore {
  #invocations = [];

  async append(invocation) {
    this.#invocations.push(structuredClone(invocation));
    return structuredClone(invocation);
  }

  async appendWebhook(invocation) {
    const existing = this.#invocations.find(candidate => candidate.tenantId === invocation.tenantId
      && candidate.adapterId === invocation.adapterId
      && candidate.eventId === invocation.eventId);
    if (existing) {
      return structuredClone(existing);
    }
    return this.append(invocation);
  }

  async list({ tenantId }) {
    return this.#invocations
      .filter(invocation => invocation.tenantId === tenantId)
      .map(invocation => structuredClone(invocation));
  }

  async reconcileInvocation({ tenantId, invocationId, status, providerReference, reconciledAt }) {
    const index = this.#invocations.findIndex(invocation => invocation.tenantId === tenantId && invocation.invocationId === invocationId);
    if (index === -1) {
      return null;
    }
    const updated = {
      ...this.#invocations[index],
      status,
      providerReference: providerReference || this.#invocations[index].providerReference,
      reconciledAt
    };
    this.#invocations[index] = structuredClone(updated);
    return structuredClone(updated);
  }
}

export class PostgresIntegrationInvocationStore {
  #pool;
  #ready;

  constructor(connectionString = process.env.DATABASE_URL) {
    if (!connectionString) {
      throw new Error('DATABASE_URL is required for PostgresIntegrationInvocationStore');
    }
    this.#pool = new pg.Pool({ connectionString });
    this.#ready = this.#verifySchema();
  }

  async #verifySchema() {
    await this.#pool.query('SELECT 1 FROM nexus_schema_migrations LIMIT 1');
    await this.#pool.query('SELECT 1 FROM nexus_integration_invocations LIMIT 1');
  }

  async append(invocation) {
    await this.#ready;
    const result = await this.#pool.query(
      `INSERT INTO nexus_integration_invocations
       (invocation_id, tenant_id, adapter_id, status, invocation)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING invocation`,
      [invocation.invocationId, invocation.tenantId, invocation.adapterId, invocation.status, invocation]
    );
    return structuredClone(result.rows[0].invocation);
  }

  async appendWebhook(invocation) {
    await this.#ready;
    const result = await this.#pool.query(
      `INSERT INTO nexus_integration_invocations
       (invocation_id, tenant_id, adapter_id, status, invocation)
       VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (tenant_id, adapter_id, (invocation->>'eventId'))
      WHERE (invocation->>'eventId') IS NOT NULL DO NOTHING
       RETURNING invocation`,
      [invocation.invocationId, invocation.tenantId, invocation.adapterId, invocation.status, invocation]
    );
    if (result.rows[0]) {
      return structuredClone(result.rows[0].invocation);
    }
    const existing = await this.#pool.query(
      `SELECT invocation FROM nexus_integration_invocations
       WHERE tenant_id = $1 AND adapter_id = $2 AND invocation->>'eventId' = $3
       ORDER BY created_at, invocation_id LIMIT 1`,
      [invocation.tenantId, invocation.adapterId, invocation.eventId]
    );
    return structuredClone(existing.rows[0].invocation);
  }

  async list({ tenantId }) {
    await this.#ready;
    const result = await this.#pool.query(
      `SELECT invocation FROM nexus_integration_invocations
       WHERE tenant_id = $1 ORDER BY created_at, invocation_id`,
      [tenantId]
    );
    return result.rows.map(row => structuredClone(row.invocation));
  }

  async reconcileInvocation({ tenantId, invocationId, status, providerReference, reconciledAt }) {
    await this.#ready;
    const result = await this.#pool.query(
      `UPDATE nexus_integration_invocations
       SET status = $3,
           invocation = invocation || $4::jsonb
       WHERE tenant_id = $1 AND invocation_id = $2
       RETURNING invocation`,
      [
        tenantId,
        invocationId,
        status,
        JSON.stringify({ status, providerReference, reconciledAt })
      ]
    );
    return result.rows[0] ? structuredClone(result.rows[0].invocation) : null;
  }

  async ready() {
    await this.#ready;
    await this.#pool.query('SELECT 1');
  }

  async close() {
    await this.#pool.end();
  }
}

export function createInvocationId() {
  return `INT-${crypto.randomUUID()}`;
}

function validateAdapterId(adapterId) {
  if (typeof adapterId !== 'string' || adapterId.length === 0) {
    throw new TypeError('adapterId must be a non-empty string');
  }
}
