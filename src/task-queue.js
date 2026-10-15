import pg from 'pg';

export class QueueCapacityError extends Error {
  constructor(maxSize) {
    super(`Task queue capacity exceeded: ${maxSize}`);
    this.name = 'QueueCapacityError';
    this.maxSize = maxSize;
  }
}

export class TaskQueue {
  #pending = [];
  #inFlight = new Map();
  #maxSize;

  constructor({ maxSize = 1000 } = {}) {
    if (!Number.isInteger(maxSize) || maxSize <= 0) {
      throw new TypeError('maxSize must be a positive integer');
    }
    this.#maxSize = maxSize;
  }

  enqueue(task) {
    validateTask(task);
    if (this.#pending.length + this.#inFlight.size >= this.#maxSize) {
      throw new QueueCapacityError(this.#maxSize);
    }
    if (this.#pending.some(candidate => candidate.task_id === task.task_id) || this.#inFlight.has(task.task_id)) {
      throw new Error(`Task is already queued: ${task.task_id}`);
    }
    this.#pending.push(structuredClone(task));
    return structuredClone(task);
  }

  dequeue() {
    const task = this.#pending.shift();
    if (!task) {
      return null;
    }
    this.#inFlight.set(task.task_id, task);
    return structuredClone(task);
  }

  acknowledge(taskId) {
    return this.#inFlight.delete(taskId);
  }

  requeue(taskId) {
    const task = this.#inFlight.get(taskId);
    if (!task) {
      return false;
    }
    this.#inFlight.delete(taskId);
    this.#pending.push(task);
    return true;
  }

  get size() {
    return this.#pending.length + this.#inFlight.size;
  }
}

export class MemoryTaskQueueStore {
  #tasks = new Map();

  async enqueue({ tenantId, task, idempotent = false }) {
    validateTenant(tenantId);
    validateTask(task);
    const key = taskKey(tenantId, task.task_id);
    if (this.#tasks.has(key)) {
      if (idempotent) {
        return structuredClone(this.#tasks.get(key).task);
      }
      throw new Error(`Task is already queued: ${task.task_id}`);
    }
    this.#tasks.set(key, { tenantId, task: structuredClone(task), status: 'pending', claimedAt: null });
    return structuredClone(task);
  }

  async dequeue({ tenantId, now = new Date() }) {
    validateTenant(tenantId);
    const claimedAt = validateDate(now, 'now');
    const entry = [...this.#tasks.values()]
      .find(candidate => candidate.tenantId === tenantId && candidate.status === 'pending');
    if (!entry) {
      return null;
    }
    entry.status = 'in_flight';
    entry.claimedAt = claimedAt.getTime();
    return structuredClone(entry.task);
  }

  async acknowledge({ tenantId, taskId }) {
    validateTenant(tenantId);
    validateTaskId(taskId);
    return this.#tasks.delete(taskKey(tenantId, taskId));
  }

  async requeue({ tenantId, taskId }) {
    validateTenant(tenantId);
    validateTaskId(taskId);
    const entry = this.#tasks.get(taskKey(tenantId, taskId));
    if (!entry || entry.status !== 'in_flight') {
      return false;
    }
    this.#tasks.delete(taskKey(tenantId, taskId));
    entry.status = 'pending';
    entry.claimedAt = null;
    this.#tasks.set(taskKey(tenantId, taskId), entry);
    return true;
  }

  async recoverStale({ tenantId, now = new Date(), visibilityTimeoutMs = 300_000 }) {
    validateTenant(tenantId);
    const recoveredBefore = validateDate(now, 'now').getTime() - validateVisibilityTimeout(visibilityTimeoutMs);
    let recovered = 0;
    for (const entry of this.#tasks.values()) {
      if (entry.tenantId === tenantId && entry.status === 'in_flight' && entry.claimedAt <= recoveredBefore) {
        entry.status = 'pending';
        entry.claimedAt = null;
        recovered += 1;
      }
    }
    return recovered;
  }
}

export class PostgresTaskQueueStore {
  #pool;
  #ready;

  constructor(connectionString = process.env.DATABASE_URL) {
    if (!connectionString) {
      throw new Error('DATABASE_URL is required for PostgresTaskQueueStore');
    }
    this.#pool = new pg.Pool({ connectionString });
    this.#ready = this.#verifySchema();
  }

  async #verifySchema() {
    await this.#pool.query('SELECT 1 FROM nexus_schema_migrations LIMIT 1');
    await this.#pool.query('SELECT 1 FROM nexus_tasks LIMIT 1');
  }

  async enqueue({ tenantId, task, idempotent = false }) {
    validateTenant(tenantId);
    validateTask(task);
    await this.#ready;
    const result = await this.#pool.query(
      `INSERT INTO nexus_tasks (tenant_id, task_id, task)
       VALUES ($1, $2, $3)
       ON CONFLICT (tenant_id, task_id) DO NOTHING
       RETURNING task`,
      [tenantId, task.task_id, task]
    );
    if (result.rowCount === 0) {
      if (!idempotent) {
        throw new Error(`Task is already queued: ${task.task_id}`);
      }
      const existing = await this.#pool.query(
        'SELECT task FROM nexus_tasks WHERE tenant_id = $1 AND task_id = $2',
        [tenantId, task.task_id]
      );
      return structuredClone(existing.rows[0].task);
    }
    return structuredClone(task);
  }

  async dequeue({ tenantId }) {
    validateTenant(tenantId);
    await this.#ready;
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `SELECT task_id, task
         FROM nexus_tasks
         WHERE tenant_id = $1 AND status = 'pending'
         ORDER BY enqueued_at, task_id
         FOR UPDATE SKIP LOCKED
         LIMIT 1`,
        [tenantId]
      );
      if (result.rowCount === 0) {
        await client.query('COMMIT');
        return null;
      }
      const task = result.rows[0];
      await client.query(
        `UPDATE nexus_tasks
         SET status = 'in_flight', claimed_at = now()
         WHERE tenant_id = $1 AND task_id = $2`,
        [tenantId, task.task_id]
      );
      await client.query('COMMIT');
      return structuredClone(task.task);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async acknowledge({ tenantId, taskId }) {
    validateTenant(tenantId);
    validateTaskId(taskId);
    await this.#ready;
    const result = await this.#pool.query(
      `DELETE FROM nexus_tasks
       WHERE tenant_id = $1 AND task_id = $2 AND status = 'in_flight'`,
      [tenantId, taskId]
    );
    return result.rowCount === 1;
  }

  async requeue({ tenantId, taskId }) {
    validateTenant(tenantId);
    validateTaskId(taskId);
    await this.#ready;
    const result = await this.#pool.query(
      `UPDATE nexus_tasks
      SET status = 'pending', claimed_at = NULL, enqueued_at = now()
       WHERE tenant_id = $1 AND task_id = $2 AND status = 'in_flight'`,
      [tenantId, taskId]
    );
    return result.rowCount === 1;
  }

  async recoverStale({ tenantId, now = new Date(), visibilityTimeoutMs = 300_000 }) {
    validateTenant(tenantId);
    const recoveredBefore = validateDate(now, 'now').getTime() - validateVisibilityTimeout(visibilityTimeoutMs);
    await this.#ready;
    const result = await this.#pool.query(
      `UPDATE nexus_tasks
       SET status = 'pending', claimed_at = NULL, enqueued_at = now()
       WHERE tenant_id = $1 AND status = 'in_flight' AND claimed_at <= $2`,
      [tenantId, new Date(recoveredBefore).toISOString()]
    );
    return result.rowCount;
  }

  async ready() {
    await this.#ready;
    await this.#pool.query('SELECT 1');
  }

  async close() {
    await this.#pool.end();
  }
}

function validateTask(task) {
  if (!task || typeof task.task_id !== 'string' || task.task_id.length === 0) {
    throw new TypeError('task.task_id must be a non-empty string');
  }
}

function validateTenant(tenantId) {
  if (typeof tenantId !== 'string' || tenantId.length === 0) {
    throw new TypeError('tenantId must be a non-empty string');
  }
}

function validateTaskId(taskId) {
  if (typeof taskId !== 'string' || taskId.length === 0) {
    throw new TypeError('taskId must be a non-empty string');
  }
}

function validateDate(value, name) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new TypeError(`${name} must be a valid date`);
  }
  return date;
}

function validateVisibilityTimeout(value) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new TypeError('visibilityTimeoutMs must be a positive integer');
  }
  return value;
}

function taskKey(tenantId, taskId) {
  return `${tenantId}:${taskId}`;
}
