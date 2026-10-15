import pg from 'pg';

export class MemoryMemoryStore {
  #entries = new Map();

  async set({ tenantId, key, value, expiresAt = null }) {
    validateEntry(tenantId, key);
    this.#entries.set(entryKey(tenantId, key), { tenantId, key, value, expiresAt });
  }

  async get({ tenantId, key, now = new Date() }) {
    validateEntry(tenantId, key);
    const entry = this.#entries.get(entryKey(tenantId, key));
    if (!entry) {
      return null;
    }
    if (isExpired(entry.expiresAt, now)) {
      this.#entries.delete(entryKey(tenantId, key));
      return null;
    }
    return structuredClone(entry.value);
  }

  async deleteTenant(tenantId) {
    validateTenant(tenantId);
    for (const [key, entry] of this.#entries) {
      if (entry.tenantId === tenantId) {
        this.#entries.delete(key);
      }
    }
  }

  async purgeExpired(now = new Date()) {
    for (const [key, entry] of this.#entries) {
      if (isExpired(entry.expiresAt, now)) {
        this.#entries.delete(key);
      }
    }
  }
}

export class PostgresMemoryStore {
  #pool;
  #ready;

  constructor(connectionString = process.env.DATABASE_URL) {
    if (!connectionString) {
      throw new Error('DATABASE_URL is required for PostgresMemoryStore');
    }
    this.#pool = new pg.Pool({ connectionString });
    this.#ready = this.#verifySchema();
  }

  async #verifySchema() {
    await this.#pool.query('SELECT 1 FROM nexus_schema_migrations LIMIT 1');
    await this.#pool.query('SELECT 1 FROM nexus_memory LIMIT 1');
  }

  async set({ tenantId, key, value, expiresAt = null }) {
    validateEntry(tenantId, key);
    await this.#ready;
    await this.#pool.query(
      `INSERT INTO nexus_memory (tenant_id, memory_key, value, expires_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (tenant_id, memory_key)
       DO UPDATE SET value = EXCLUDED.value, expires_at = EXCLUDED.expires_at, updated_at = now()`,
      [tenantId, key, value, expiresAt]
    );
  }

  async get({ tenantId, key, now = new Date() }) {
    validateEntry(tenantId, key);
    await this.#ready;
    const result = await this.#pool.query(
      `SELECT value
       FROM nexus_memory
       WHERE tenant_id = $1 AND memory_key = $2
         AND (expires_at IS NULL OR expires_at > $3)`,
      [tenantId, key, now]
    );
    if (result.rowCount === 0) {
      await this.#pool.query(
        'DELETE FROM nexus_memory WHERE tenant_id = $1 AND memory_key = $2 AND expires_at <= $3',
        [tenantId, key, now]
      );
      return null;
    }
    return structuredClone(result.rows[0].value);
  }

  async deleteTenant(tenantId) {
    validateTenant(tenantId);
    await this.#ready;
    await this.#pool.query('DELETE FROM nexus_memory WHERE tenant_id = $1', [tenantId]);
  }

  async purgeExpired(now = new Date()) {
    await this.#ready;
    await this.#pool.query('DELETE FROM nexus_memory WHERE expires_at <= $1', [now]);
  }

  async ready() {
    await this.#ready;
    await this.#pool.query('SELECT 1');
  }

  async close() {
    await this.#pool.end();
  }
}

function validateEntry(tenantId, key) {
  validateTenant(tenantId);
  if (typeof key !== 'string' || key.length === 0) {
    throw new TypeError('key must be a non-empty string');
  }
}

function validateTenant(tenantId) {
  if (typeof tenantId !== 'string' || tenantId.length === 0) {
    throw new TypeError('tenantId must be a non-empty string');
  }
}

function entryKey(tenantId, key) {
  return `${tenantId}:${key}`;
}

function isExpired(expiresAt, now) {
  return expiresAt !== null && new Date(expiresAt) <= now;
}
