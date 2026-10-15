import pg from 'pg';

export class MemoryCommunicationCircuitBreaker {
  #failureThreshold;
  #openMs;
  #states = new Map();

  constructor({ failureThreshold = 3, openMs = 30_000 } = {}) {
    if (!Number.isInteger(failureThreshold) || failureThreshold <= 0) {
      throw new TypeError('failureThreshold must be a positive integer');
    }
    if (!Number.isInteger(openMs) || openMs <= 0) {
      throw new TypeError('openMs must be a positive integer');
    }
    this.#failureThreshold = failureThreshold;
    this.#openMs = openMs;
  }

  allow(key, now) {
    const state = this.#states.get(key);
    if (!state || state.status === 'closed') {
      return true;
    }
    if (state.status === 'open' && now - state.openedAt >= this.#openMs) {
      this.#states.set(key, { status: 'half_open', probeInFlight: true });
      return true;
    }
    return false;
  }

  recordSuccess(key) {
    this.#states.set(key, { status: 'closed', failures: 0 });
  }

  recordFailure(key, now) {
    const state = this.#states.get(key);
    if (state?.status === 'half_open' || (state?.failures || 0) + 1 >= this.#failureThreshold) {
      this.#states.set(key, { status: 'open', openedAt: now });
      return;
    }
    this.#states.set(key, { status: 'closed', failures: (state?.failures || 0) + 1 });
  }
}

export class PostgresCommunicationCircuitBreaker {
  #pool;
  #ready;
  #failureThreshold;
  #openMs;

  constructor({ connectionString = process.env.DATABASE_URL, failureThreshold = 3, openMs = 30_000 } = {}) {
    if (!connectionString) {
      throw new Error('DATABASE_URL is required for PostgresCommunicationCircuitBreaker');
    }
    if (!Number.isInteger(failureThreshold) || failureThreshold <= 0) {
      throw new TypeError('failureThreshold must be a positive integer');
    }
    if (!Number.isInteger(openMs) || openMs <= 0) {
      throw new TypeError('openMs must be a positive integer');
    }
    this.#failureThreshold = failureThreshold;
    this.#openMs = openMs;
    this.#pool = new pg.Pool({ connectionString });
    this.#ready = this.#verifySchema();
  }

  async #verifySchema() {
    await this.#pool.query('SELECT 1 FROM nexus_schema_migrations LIMIT 1');
    await this.#pool.query('SELECT 1 FROM nexus_communication_circuit_states LIMIT 1');
  }

  async allow(channel, now) {
    await this.#ready;
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [channel]);
      const result = await client.query(
        `SELECT failure_count, opened_at, probe_in_flight
         FROM nexus_communication_circuit_states
         WHERE channel = $1 FOR UPDATE`,
        [channel]
      );
      const row = result.rows[0];
      if (!row || !row.opened_at) {
        await client.query('COMMIT');
        return true;
      }
      const openAt = new Date(row.opened_at).getTime();
      if (now - openAt < this.#openMs || row.probe_in_flight) {
        await client.query('ROLLBACK');
        return false;
      }
      await client.query(
        'UPDATE nexus_communication_circuit_states SET probe_in_flight = true, updated_at = now() WHERE channel = $1',
        [channel]
      );
      await client.query('COMMIT');
      return true;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async recordSuccess(channel) {
    await this.#ready;
    await this.#pool.query(
      `INSERT INTO nexus_communication_circuit_states (channel, failure_count, opened_at, probe_in_flight)
       VALUES ($1, 0, NULL, false)
       ON CONFLICT (channel) DO UPDATE
       SET failure_count = 0, opened_at = NULL, probe_in_flight = false, updated_at = now()`,
      [channel]
    );
  }

  async recordFailure(channel, now) {
    await this.#ready;
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [channel]);
      const current = await client.query(
        'SELECT failure_count FROM nexus_communication_circuit_states WHERE channel = $1 FOR UPDATE',
        [channel]
      );
      const failures = (current.rows[0]?.failure_count || 0) + 1;
      await client.query(
        `INSERT INTO nexus_communication_circuit_states (channel, failure_count, opened_at, probe_in_flight)
         VALUES ($1, $2, $3, false)
         ON CONFLICT (channel) DO UPDATE
         SET failure_count = EXCLUDED.failure_count,
             opened_at = EXCLUDED.opened_at,
             probe_in_flight = false,
             updated_at = now()`,
        [channel, failures, failures >= this.#failureThreshold ? new Date(now).toISOString() : null]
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
    await this.#ready;
    await this.#pool.end();
  }
}
