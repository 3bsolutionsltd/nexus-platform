import pg from 'pg';

export class TokenRevocationRetentionScheduler {
  #store;
  #intervalMs;
  #batchSize;
  #now;
  #setInterval;
  #clearInterval;
  #onError;
  #onLeaseSkipped;
  #onCleanup;
  #timer = null;
  #running = false;

  constructor({ store, intervalMs = 15 * 60 * 1000, batchSize = 1000, now = () => new Date(), setIntervalImpl = setInterval, clearIntervalImpl = clearInterval, onError = () => {}, onLeaseSkipped = () => {}, onCleanup = () => {} } = {}) {
    if (!store || typeof store.purgeExpired !== 'function') {
      throw new TypeError('store.purgeExpired is required');
    }
    if (!Number.isInteger(intervalMs) || intervalMs <= 0) {
      throw new TypeError('intervalMs must be a positive integer');
    }
    if (!Number.isInteger(batchSize) || batchSize <= 0 || batchSize > 10_000) {
      throw new TypeError('batchSize must be an integer between 1 and 10000');
    }
    this.#store = store;
    this.#intervalMs = intervalMs;
    this.#batchSize = batchSize;
    this.#now = now;
    this.#setInterval = setIntervalImpl;
    this.#clearInterval = clearIntervalImpl;
    this.#onError = onError;
    this.#onLeaseSkipped = onLeaseSkipped;
    this.#onCleanup = onCleanup;
  }

  async runOnce() {
    if (this.#running) {
      return 0;
    }
    this.#running = true;
    try {
      const cleanup = purgeExpired => purgeExpired({ before: this.#now(), limit: this.#batchSize });
      const reportCleanup = result => {
        try {
          this.#onCleanup(result);
        } catch (error) {
          this.#onError(error);
        }
        return result;
      };
      if (typeof this.#store.withRetentionLease === 'function') {
        const result = await this.#store.withRetentionLease(cleanup);
        if (result === null) {
          try {
            this.#onLeaseSkipped();
          } catch (error) {
            this.#onError(error);
          }
          return 0;
        }
        return reportCleanup(result);
      }
      return reportCleanup(await cleanup(this.#store.purgeExpired.bind(this.#store)));
    } finally {
      this.#running = false;
    }
  }

  start() {
    if (this.#timer !== null) {
      return false;
    }
    this.#timer = this.#setInterval(() => {
      this.runOnce().catch(error => this.#onError(error));
    }, this.#intervalMs);
    this.#timer.unref?.();
    return true;
  }

  stop() {
    if (this.#timer === null) {
      return false;
    }
    this.#clearInterval(this.#timer);
    this.#timer = null;
    return true;
  }
}

export class PostgresTokenRevocationStore {
  #pool;
  #ready;

  constructor(connectionString = process.env.DATABASE_URL) {
    if (!connectionString) {
      throw new Error('DATABASE_URL is required for PostgresTokenRevocationStore');
    }
    this.#pool = new pg.Pool({ connectionString });
    this.#ready = this.#verifySchema();
  }

  async #verifySchema() {
    await this.#pool.query('SELECT 1 FROM nexus_schema_migrations LIMIT 1');
    await this.#pool.query('SELECT 1 FROM nexus_token_revocations LIMIT 1');
  }

  async revoke({ tokenId, expiresAt = null, revokedBy, reason }) {
    if (typeof tokenId !== 'string' || tokenId.length === 0) {
      throw new TypeError('tokenId must be a non-empty string');
    }
    if (typeof revokedBy !== 'string' || revokedBy.trim().length === 0) {
      throw new TypeError('revokedBy must be a non-empty string');
    }
    if (typeof reason !== 'string' || reason.trim().length === 0) {
      throw new TypeError('reason must be a non-empty string');
    }
    await this.#ready;
    await this.#pool.query(
      `INSERT INTO nexus_token_revocations (token_id, expires_at, revoked_by, reason)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (token_id) DO UPDATE SET revoked_at = now(), expires_at = EXCLUDED.expires_at, revoked_by = EXCLUDED.revoked_by, reason = EXCLUDED.reason`,
      [tokenId, expiresAt, revokedBy.trim(), reason.trim()]
    );
  }

  async isRevoked(tokenId, now = new Date()) {
    if (typeof tokenId !== 'string' || tokenId.length === 0) {
      return false;
    }
    await this.#ready;
    const result = await this.#pool.query(
      `SELECT 1 FROM nexus_token_revocations
       WHERE token_id = $1 AND (expires_at IS NULL OR expires_at > $2)
       LIMIT 1`,
      [tokenId, now]
    );
    return result.rowCount > 0;
  }

  async purgeExpired({ before = new Date(), limit = 1000 } = {}) {
    await this.#ready;
    return this.#purgeExpired(this.#pool, { before, limit });
  }

  async withRetentionLease(cleanup) {
    if (typeof cleanup !== 'function') {
      throw new TypeError('cleanup must be a function');
    }
    await this.#ready;
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');
      const lease = await client.query("SELECT pg_try_advisory_xact_lock(hashtextextended('nexus.token-revocation-retention', 0)) AS acquired");
      if (!lease.rows[0].acquired) {
        await client.query('ROLLBACK');
        return null;
      }
      const result = await cleanup(input => this.#purgeExpired(client, input));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async #purgeExpired(queryable, { before = new Date(), limit = 1000 } = {}) {
    if (!(before instanceof Date) || Number.isNaN(before.getTime())) {
      throw new TypeError('before must be a valid Date');
    }
    if (!Number.isInteger(limit) || limit <= 0 || limit > 10_000) {
      throw new TypeError('limit must be an integer between 1 and 10000');
    }
    const result = await queryable.query(
      `WITH expired AS (
         SELECT token_id
         FROM nexus_token_revocations
         WHERE expires_at IS NOT NULL AND expires_at <= $1
         ORDER BY expires_at, token_id
         FOR UPDATE SKIP LOCKED
         LIMIT $2
       )
       DELETE FROM nexus_token_revocations AS revocations
       USING expired
       WHERE revocations.token_id = expired.token_id`,
      [before, limit]
    );
    return result.rowCount;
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