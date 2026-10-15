import pg from 'pg';

export class CapacityRegistryError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CapacityRegistryError';
  }
}

export class MemoryCapacityRegistry {
  #workers = new Map();

  async register({ tenantId, instanceId, workerId, capacity, active = 0, heartbeatAt = new Date().toISOString() }) {
    validateRegistration({ tenantId, instanceId, workerId, capacity, active, heartbeatAt });
    const key = workerKey(tenantId, instanceId, workerId);
    this.#workers.set(key, { tenantId, instanceId, workerId, capacity, active, heartbeatAt });
    return structuredClone(this.#workers.get(key));
  }

  async heartbeat({ tenantId, instanceId, workerId, heartbeatAt = new Date().toISOString() }) {
    validateIdentifiers({ tenantId, instanceId, workerId });
    validateTimestamp(heartbeatAt, 'heartbeatAt');
    const worker = this.#workers.get(workerKey(tenantId, instanceId, workerId));
    if (!worker) {
      return false;
    }
    worker.heartbeatAt = heartbeatAt;
    return true;
  }

  async acquire({ tenantId, workerIds = null }) {
    validateTenant(tenantId);
    const candidates = [...this.#workers.values()]
      .filter(worker => worker.tenantId === tenantId && (workerIds === null || workerIds.includes(worker.workerId)))
      .filter(worker => worker.active < worker.capacity)
      .sort(compareCapacity);
    const selected = candidates[0];
    if (!selected) {
      return null;
    }
    selected.active += 1;
    return structuredClone(selected);
  }

  async release({ tenantId, instanceId, workerId }) {
    validateIdentifiers({ tenantId, instanceId, workerId });
    const worker = this.#workers.get(workerKey(tenantId, instanceId, workerId));
    if (!worker || worker.active === 0) {
      return false;
    }
    worker.active -= 1;
    return true;
  }

  async recoverStale({ tenantId, before }) {
    validateTenant(tenantId);
    validateTimestamp(before, 'before');
    let recovered = 0;
    for (const worker of this.#workers.values()) {
      if (worker.tenantId === tenantId && worker.active > 0 && new Date(worker.heartbeatAt) < new Date(before)) {
        worker.active = 0;
        recovered += 1;
      }
    }
    return recovered;
  }

  async list({ tenantId }) {
    validateTenant(tenantId);
    return [...this.#workers.values()]
      .filter(worker => worker.tenantId === tenantId)
      .sort(compareCapacity)
      .map(worker => structuredClone(worker));
  }
}

export class PostgresCapacityRegistry {
  #pool;
  #ready;

  constructor(connectionString = process.env.DATABASE_URL) {
    if (!connectionString) {
      throw new Error('DATABASE_URL is required for PostgresCapacityRegistry');
    }
    this.#pool = new pg.Pool({ connectionString });
    this.#ready = this.#verifySchema();
  }

  async #verifySchema() {
    await this.#pool.query('SELECT 1 FROM nexus_schema_migrations LIMIT 1');
    await this.#pool.query('SELECT 1 FROM nexus_worker_capacity LIMIT 1');
  }

  async register({ tenantId, instanceId, workerId, capacity, active = 0, heartbeatAt = new Date().toISOString() }) {
    validateRegistration({ tenantId, instanceId, workerId, capacity, active, heartbeatAt });
    await this.#ready;
    const result = await this.#pool.query(
      `INSERT INTO nexus_worker_capacity (tenant_id, instance_id, worker_id, capacity, active, heartbeat_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (tenant_id, instance_id, worker_id)
       DO UPDATE SET capacity = EXCLUDED.capacity, active = EXCLUDED.active, heartbeat_at = EXCLUDED.heartbeat_at
       RETURNING tenant_id, instance_id, worker_id, capacity, active, heartbeat_at`,
      [tenantId, instanceId, workerId, capacity, active, heartbeatAt]
    );
    return normalizeWorker(result.rows[0]);
  }

  async heartbeat({ tenantId, instanceId, workerId, heartbeatAt = new Date().toISOString() }) {
    validateIdentifiers({ tenantId, instanceId, workerId });
    validateTimestamp(heartbeatAt, 'heartbeatAt');
    await this.#ready;
    const result = await this.#pool.query(
      `UPDATE nexus_worker_capacity SET heartbeat_at = $4
       WHERE tenant_id = $1 AND instance_id = $2 AND worker_id = $3`,
      [tenantId, instanceId, workerId, heartbeatAt]
    );
    return result.rowCount === 1;
  }

  async acquire({ tenantId, workerIds = null }) {
    validateTenant(tenantId);
    if (workerIds !== null && (!Array.isArray(workerIds) || workerIds.some(workerId => typeof workerId !== 'string' || workerId.length === 0))) {
      throw new CapacityRegistryError('workerIds must be null or an array of non-empty strings');
    }
    await this.#ready;
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `SELECT tenant_id, instance_id, worker_id, capacity, active, heartbeat_at
         FROM nexus_worker_capacity
         WHERE tenant_id = $1 AND active < capacity
           AND ($2::text[] IS NULL OR worker_id = ANY($2::text[]))
         ORDER BY active::decimal / capacity, active, worker_id, instance_id
         FOR UPDATE SKIP LOCKED LIMIT 1`,
        [tenantId, workerIds]
      );
      if (result.rowCount === 0) {
        await client.query('COMMIT');
        return null;
      }
      const worker = result.rows[0];
      const updated = await client.query(
        `UPDATE nexus_worker_capacity SET active = active + 1
         WHERE tenant_id = $1 AND instance_id = $2 AND worker_id = $3
         RETURNING tenant_id, instance_id, worker_id, capacity, active, heartbeat_at`,
        [tenantId, worker.instance_id, worker.worker_id]
      );
      await client.query('COMMIT');
      return normalizeWorker(updated.rows[0]);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async release({ tenantId, instanceId, workerId }) {
    validateIdentifiers({ tenantId, instanceId, workerId });
    await this.#ready;
    const result = await this.#pool.query(
      `UPDATE nexus_worker_capacity SET active = active - 1
       WHERE tenant_id = $1 AND instance_id = $2 AND worker_id = $3 AND active > 0`,
      [tenantId, instanceId, workerId]
    );
    return result.rowCount === 1;
  }

  async recoverStale({ tenantId, before }) {
    validateTenant(tenantId);
    validateTimestamp(before, 'before');
    await this.#ready;
    const result = await this.#pool.query(
      `UPDATE nexus_worker_capacity SET active = 0
       WHERE tenant_id = $1 AND heartbeat_at < $2 AND active > 0`,
      [tenantId, before]
    );
    return result.rowCount;
  }

  async list({ tenantId }) {
    validateTenant(tenantId);
    await this.#ready;
    const result = await this.#pool.query(
      `SELECT tenant_id, instance_id, worker_id, capacity, active, heartbeat_at
       FROM nexus_worker_capacity WHERE tenant_id = $1
       ORDER BY active::decimal / capacity, active, worker_id, instance_id`,
      [tenantId]
    );
    return result.rows.map(normalizeWorker);
  }

  async ready() {
    await this.#ready;
    await this.#pool.query('SELECT 1');
  }

  async close() {
    await this.#pool.end();
  }
}

function compareCapacity(left, right) {
  return (left.active / left.capacity) - (right.active / right.capacity)
    || left.active - right.active
    || left.workerId.localeCompare(right.workerId)
    || left.instanceId.localeCompare(right.instanceId);
}

function normalizeWorker(worker) {
  return {
    tenantId: worker.tenant_id,
    instanceId: worker.instance_id,
    workerId: worker.worker_id,
    capacity: Number(worker.capacity),
    active: Number(worker.active),
    heartbeatAt: new Date(worker.heartbeat_at).toISOString()
  };
}

function validateRegistration(registration) {
  validateIdentifiers(registration);
  if (!Number.isInteger(registration.capacity) || registration.capacity <= 0) {
    throw new CapacityRegistryError('capacity must be a positive integer');
  }
  if (!Number.isInteger(registration.active) || registration.active < 0 || registration.active > registration.capacity) {
    throw new CapacityRegistryError('active must be an integer between 0 and capacity');
  }
  validateTimestamp(registration.heartbeatAt, 'heartbeatAt');
}

function validateIdentifiers({ tenantId, instanceId, workerId }) {
  validateTenant(tenantId);
  if (typeof instanceId !== 'string' || instanceId.length === 0) {
    throw new CapacityRegistryError('instanceId must be a non-empty string');
  }
  if (typeof workerId !== 'string' || workerId.length === 0) {
    throw new CapacityRegistryError('workerId must be a non-empty string');
  }
}

function validateTenant(tenantId) {
  if (typeof tenantId !== 'string' || tenantId.length === 0) {
    throw new CapacityRegistryError('tenantId must be a non-empty string');
  }
}

function validateTimestamp(value, name) {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    throw new CapacityRegistryError(`${name} must be a valid date`);
  }
}

function workerKey(tenantId, instanceId, workerId) {
  return `${tenantId}:${instanceId}:${workerId}`;
}
