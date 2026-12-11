import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

export class MemoryExecutionStore {
  #records = new Map();

  async ready() {
    return true;
  }

  async save(record) {
    if (record.tenant_id && record.idempotency_key) {
      const existing = this.#findByIdempotencyKeySync(record.tenant_id, record.idempotency_key);
      if (existing) {
        return existing;
      }
    }
    this.#records.set(record.execution_id, structuredClone(record));
    return structuredClone(record);
  }

  async get(executionId) {
    const record = this.#records.get(executionId);
    return record ? structuredClone(record) : null;
  }

  #findByIdempotencyKeySync(tenantId, idempotencyKey) {
    for (const record of this.#records.values()) {
      if (record.tenant_id === tenantId && record.idempotency_key === idempotencyKey) {
        return structuredClone(record);
      }
    }
    return null;
  }

  async findByIdempotencyKey(tenantId, idempotencyKey) {
    return this.#findByIdempotencyKeySync(tenantId, idempotencyKey);
  }

  async close() {}
}

export class FileExecutionStore {
  #filePath;
  #records;

  constructor(filePath = process.env.NEXUS_EXECUTION_STORE || path.resolve('data', 'executions.json')) {
    this.#filePath = filePath;
    this.#records = this.#load();
  }

  async ready() {
    return true;
  }

  async save(record) {
    if (record.tenant_id && record.idempotency_key) {
      const existing = this.#findByIdempotencyKeySync(record.tenant_id, record.idempotency_key);
      if (existing) {
        return existing;
      }
    }
    this.#records[record.execution_id] = structuredClone(record);
    this.#persist();
    return structuredClone(record);
  }

  async get(executionId) {
    const record = this.#records[executionId];
    return record ? structuredClone(record) : null;
  }

  #findByIdempotencyKeySync(tenantId, idempotencyKey) {
    const record = Object.values(this.#records).find(candidate => candidate.tenant_id === tenantId && candidate.idempotency_key === idempotencyKey);
    return record ? structuredClone(record) : null;
  }

  async findByIdempotencyKey(tenantId, idempotencyKey) {
    return this.#findByIdempotencyKeySync(tenantId, idempotencyKey);
  }

  async close() {}

  #load() {
    if (!fs.existsSync(this.#filePath)) {
      return {};
    }
    const content = fs.readFileSync(this.#filePath, 'utf8').trim();
    return content ? JSON.parse(content) : {};
  }

  #persist() {
    fs.mkdirSync(path.dirname(this.#filePath), { recursive: true });
    const temporaryPath = `${this.#filePath}.tmp`;
    fs.writeFileSync(temporaryPath, `${JSON.stringify(this.#records, null, 2)}\n`, 'utf8');
    fs.renameSync(temporaryPath, this.#filePath);
  }
}

export class PostgresExecutionStore {
  #pool;
  #ready;

  constructor(connectionString = process.env.DATABASE_URL) {
    if (!connectionString) {
      throw new Error('DATABASE_URL is required for PostgresExecutionStore');
    }
    this.#pool = new pg.Pool({ connectionString });
    this.#ready = this.#verifySchema();
  }

  async #verifySchema() {
    await this.#pool.query('SELECT 1 FROM nexus_schema_migrations LIMIT 1');
    await this.#pool.query('SELECT 1 FROM nexus_executions LIMIT 1');
  }

  async save(record) {
    await this.#ready;
    return this.#save(this.#pool, record);
  }

  async withIdempotencyLock(tenantId, idempotencyKey, callback) {
    if (typeof tenantId !== 'string' || tenantId.length === 0 || typeof idempotencyKey !== 'string' || idempotencyKey.length === 0) {
      throw new TypeError('tenantId and idempotencyKey must be non-empty strings');
    }
    if (typeof callback !== 'function') {
      throw new TypeError('callback must be a function');
    }
    await this.#ready;
    const client = await this.#pool.connect();
    let transactionStarted = false;
    try {
      await client.query('BEGIN');
      transactionStarted = true;
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [JSON.stringify([tenantId, idempotencyKey])]
      );
      const transactionStore = Object.freeze({
        findByIdempotencyKey: (requestedTenantId, requestedKey) => {
          if (requestedTenantId !== tenantId || requestedKey !== idempotencyKey) {
            throw new TypeError('idempotency transaction lookup must match its tenant and key');
          }
          return this.#findByIdempotencyKey(client, tenantId, idempotencyKey);
        },
        save: record => {
          if (record.tenant_id !== tenantId || record.idempotency_key !== idempotencyKey) {
            throw new TypeError('idempotency transaction record must match its tenant and key');
          }
          return this.#save(client, record);
        }
      });
      const result = await callback(transactionStore);
      await client.query('COMMIT');
      transactionStarted = false;
      return result;
    } catch (error) {
      if (transactionStarted) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackError) {
          throw new AggregateError([error, rollbackError], 'PostgreSQL idempotency transaction failed and rollback could not complete', { cause: error });
        }
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async #save(queryable, record) {
    const result = await queryable.query(
      `INSERT INTO nexus_executions (execution_id, tenant_id, idempotency_key, execution)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (tenant_id, idempotency_key) DO UPDATE SET execution = nexus_executions.execution
       RETURNING execution`,
      [record.execution_id, record.tenant_id, record.idempotency_key, record]
    );
    return structuredClone(result.rows[0].execution);
  }

  async #findByIdempotencyKey(queryable, tenantId, idempotencyKey) {
    const result = await queryable.query(
      'SELECT execution FROM nexus_executions WHERE tenant_id = $1 AND idempotency_key = $2',
      [tenantId, idempotencyKey]
    );
    return result.rows[0] ? structuredClone(result.rows[0].execution) : null;
  }

  async ready() {
    await this.#ready;
    await this.#pool.query('SELECT 1');
  }

  async get(executionId) {
    await this.#ready;
    const result = await this.#pool.query(
      'SELECT execution FROM nexus_executions WHERE execution_id = $1',
      [executionId]
    );
    return result.rows[0] ? structuredClone(result.rows[0].execution) : null;
  }

  async findByIdempotencyKey(tenantId, idempotencyKey) {
    await this.#ready;
    return this.#findByIdempotencyKey(this.#pool, tenantId, idempotencyKey);
  }

  async close() {
    await this.#pool.end();
  }
}
