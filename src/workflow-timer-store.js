import pg from 'pg';

export class MemoryWorkflowTimerStore {
  #timers = new Map();

  async schedule({ tenantId, timerId, dueAt, payload = {} }) {
    validateTimer(tenantId, timerId, dueAt);
    const key = timerKey(tenantId, timerId);
    if (this.#timers.has(key)) {
      throw new Error(`Workflow timer is already scheduled: ${timerId}`);
    }
    const timer = { tenantId, timerId, dueAt: new Date(dueAt).toISOString(), payload: structuredClone(payload), status: 'pending' };
    this.#timers.set(key, timer);
    return structuredClone(timer);
  }

  async claimDue({ tenantId, now = new Date() }) {
    validateTenant(tenantId);
    const timer = [...this.#timers.values()]
      .filter(candidate => candidate.tenantId === tenantId && candidate.status === 'pending' && new Date(candidate.dueAt) <= now)
      .sort((left, right) => left.dueAt.localeCompare(right.dueAt))[0];
    if (!timer) {
      return null;
    }
    timer.status = 'claimed';
    timer.claimedAt = new Date().toISOString();
    return structuredClone(timer);
  }

  async acknowledge({ tenantId, timerId }) {
    validateTenant(tenantId);
    validateTimerId(timerId);
    const timer = this.#timers.get(timerKey(tenantId, timerId));
    if (!timer || timer.status !== 'claimed') {
      return false;
    }
    return this.#timers.delete(timerKey(tenantId, timerId));
  }

  async release({ tenantId, timerId }) {
    validateTenant(tenantId);
    validateTimerId(timerId);
    const timer = this.#timers.get(timerKey(tenantId, timerId));
    if (!timer || timer.status !== 'claimed') {
      return false;
    }
    timer.status = 'pending';
    delete timer.claimedAt;
    return true;
  }

  async cancel({ tenantId, timerId }) {
    validateTenant(tenantId);
    validateTimerId(timerId);
    return this.#timers.delete(timerKey(tenantId, timerId));
  }
}

export class PostgresWorkflowTimerStore {
  #pool;
  #ready;

  constructor(connectionString = process.env.DATABASE_URL) {
    if (!connectionString) {
      throw new Error('DATABASE_URL is required for PostgresWorkflowTimerStore');
    }
    this.#pool = new pg.Pool({ connectionString });
    this.#ready = this.#verifySchema();
  }

  async #verifySchema() {
    await this.#pool.query('SELECT 1 FROM nexus_schema_migrations LIMIT 1');
    await this.#pool.query('SELECT 1 FROM nexus_workflow_timers LIMIT 1');
  }

  async schedule({ tenantId, timerId, dueAt, payload = {} }) {
    validateTimer(tenantId, timerId, dueAt);
    await this.#ready;
    const result = await this.#pool.query(
      `INSERT INTO nexus_workflow_timers (tenant_id, timer_id, due_at, payload)
       VALUES ($1, $2, $3, $4)
       RETURNING timer_id, due_at, payload, status, claimed_at`,
      [tenantId, timerId, dueAt, payload]
    );
    return toTimer(tenantId, result.rows[0]);
  }

  async claimDue({ tenantId, now = new Date() }) {
    validateTenant(tenantId);
    await this.#ready;
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `SELECT timer_id, due_at, payload, status, claimed_at
         FROM nexus_workflow_timers
         WHERE tenant_id = $1 AND status = 'pending' AND due_at <= $2
         ORDER BY due_at, timer_id
         FOR UPDATE SKIP LOCKED
         LIMIT 1`,
        [tenantId, now]
      );
      if (result.rowCount === 0) {
        await client.query('COMMIT');
        return null;
      }
      const row = result.rows[0];
      const claimed = await client.query(
        `UPDATE nexus_workflow_timers
         SET status = 'claimed', claimed_at = now()
         WHERE tenant_id = $1 AND timer_id = $2
         RETURNING timer_id, due_at, payload, status, claimed_at`,
        [tenantId, row.timer_id]
      );
      await client.query('COMMIT');
      return toTimer(tenantId, claimed.rows[0]);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async acknowledge({ tenantId, timerId }) {
    validateTenant(tenantId);
    validateTimerId(timerId);
    await this.#ready;
    const result = await this.#pool.query(
      `DELETE FROM nexus_workflow_timers
       WHERE tenant_id = $1 AND timer_id = $2 AND status = 'claimed'`,
      [tenantId, timerId]
    );
    return result.rowCount === 1;
  }

  async release({ tenantId, timerId }) {
    validateTenant(tenantId);
    validateTimerId(timerId);
    await this.#ready;
    const result = await this.#pool.query(
      `UPDATE nexus_workflow_timers
       SET status = 'pending', claimed_at = NULL
       WHERE tenant_id = $1 AND timer_id = $2 AND status = 'claimed'`,
      [tenantId, timerId]
    );
    return result.rowCount === 1;
  }

  async cancel({ tenantId, timerId }) {
    validateTenant(tenantId);
    validateTimerId(timerId);
    await this.#ready;
    const result = await this.#pool.query(
      'DELETE FROM nexus_workflow_timers WHERE tenant_id = $1 AND timer_id = $2',
      [tenantId, timerId]
    );
    return result.rowCount === 1;
  }

  async ready() {
    await this.#ready;
    await this.#pool.query('SELECT 1');
  }

  async close() {
    await this.#pool.end();
  }
}

function toTimer(tenantId, row) {
  return {
    tenantId,
    timerId: row.timer_id,
    dueAt: new Date(row.due_at).toISOString(),
    payload: structuredClone(row.payload),
    status: row.status,
    ...(row.claimed_at ? { claimedAt: new Date(row.claimed_at).toISOString() } : {})
  };
}

function validateTimer(tenantId, timerId, dueAt) {
  validateTenant(tenantId);
  validateTimerId(timerId);
  if (Number.isNaN(new Date(dueAt).getTime())) {
    throw new TypeError('dueAt must be a valid date');
  }
}

function validateTenant(tenantId) {
  if (typeof tenantId !== 'string' || tenantId.length === 0) {
    throw new TypeError('tenantId must be a non-empty string');
  }
}

function validateTimerId(timerId) {
  if (typeof timerId !== 'string' || timerId.length === 0) {
    throw new TypeError('timerId must be a non-empty string');
  }
}

function timerKey(tenantId, timerId) {
  return `${tenantId}:${timerId}`;
}