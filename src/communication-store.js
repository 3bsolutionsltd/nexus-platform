import crypto from 'node:crypto';
import pg from 'pg';

export class MemoryCommunicationHistoryStore {
  #messages = [];

  async append(message) {
    this.#messages.push(structuredClone(message));
    return structuredClone(message);
  }

  async list({ tenantId }) {
    return this.#messages
      .filter(message => message.tenantId === tenantId)
      .map(message => structuredClone(message));
  }

  async reconcileDelivery({ tenantId, messageId, status, providerReference, reconciledAt }) {
    const index = this.#messages.findIndex(message => message.tenantId === tenantId && message.messageId === messageId);
    if (index === -1) {
      return null;
    }
    const current = this.#messages[index];
    const updated = {
      ...current,
      status,
      providerReference: providerReference || current.providerReference,
      reconciledAt
    };
    this.#messages[index] = structuredClone(updated);
    return structuredClone(updated);
  }
}

export class MemoryCommunicationRateLimiter {
  #windows = new Map();

  async consume({ tenantId, channel, now, max, windowMs }) {
    const windowStart = Math.floor(now / windowMs) * windowMs;
    const key = `${tenantId}:${channel}`;
    const current = this.#windows.get(key);
    const count = current?.windowStart === windowStart ? current.count : 0;
    if (count >= max) {
      return false;
    }
    this.#windows.set(key, { windowStart, count: count + 1 });
    return true;
  }
}

export class PostgresCommunicationHistoryStore {
  #pool;
  #ready;

  constructor(connectionString = process.env.DATABASE_URL) {
    if (!connectionString) {
      throw new Error('DATABASE_URL is required for PostgresCommunicationHistoryStore');
    }
    this.#pool = new pg.Pool({ connectionString });
    this.#ready = this.#verifySchema();
  }

  async #verifySchema() {
    await this.#pool.query('SELECT 1 FROM nexus_schema_migrations LIMIT 1');
    await this.#pool.query('SELECT 1 FROM nexus_communication_messages LIMIT 1');
  }

  async append(message) {
    await this.#ready;
    const result = await this.#pool.query(
      `INSERT INTO nexus_communication_messages
       (message_id, tenant_id, recipient_id, channel, status, message)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING message`,
      [message.messageId, message.tenantId, message.recipientId, message.channel, message.status, message]
    );
    return structuredClone(result.rows[0].message);
  }

  async list({ tenantId }) {
    await this.#ready;
    const result = await this.#pool.query(
      `SELECT message FROM nexus_communication_messages
       WHERE tenant_id = $1 ORDER BY created_at, message_id`,
      [tenantId]
    );
    return result.rows.map(row => structuredClone(row.message));
  }

  async reconcileDelivery({ tenantId, messageId, status, providerReference, reconciledAt }) {
    await this.#ready;
    const result = await this.#pool.query(
      `UPDATE nexus_communication_messages
       SET status = $3,
           message = message || $4::jsonb
       WHERE tenant_id = $1 AND message_id = $2
       RETURNING message`,
      [
        tenantId,
        messageId,
        status,
        JSON.stringify({ status, providerReference, reconciledAt })
      ]
    );
    return result.rows[0] ? structuredClone(result.rows[0].message) : null;
  }

  async ready() {
    await this.#ready;
    await this.#pool.query('SELECT 1');
  }

  async close() {
    await this.#pool.end();
  }
}

export class PostgresCommunicationWebhookReplayStore {
  #pool;
  #ready;

  constructor(connectionString = process.env.DATABASE_URL) {
    if (!connectionString) {
      throw new Error('DATABASE_URL is required for PostgresCommunicationWebhookReplayStore');
    }
    this.#pool = new pg.Pool({ connectionString });
    this.#ready = this.#verifySchema();
  }

  async #verifySchema() {
    await this.#pool.query('SELECT 1 FROM nexus_communication_webhook_events LIMIT 1');
  }

  async claim({ tenantId, eventId }) {
    if (typeof tenantId !== 'string' || tenantId.length === 0 || typeof eventId !== 'string' || eventId.length === 0) {
      throw new TypeError('tenantId and eventId must be non-empty strings');
    }
    await this.#ready;
    const result = await this.#pool.query(
      `INSERT INTO nexus_communication_webhook_events (tenant_id, event_id)
       VALUES ($1, $2)
       ON CONFLICT (tenant_id, event_id) DO NOTHING`,
      [tenantId, eventId]
    );
    return result.rowCount === 1;
  }

  async close() {
    await this.#pool.end();
  }
}

export class PostgresCommunicationRateLimiter {
  #pool;
  #ready;

  constructor(connectionString = process.env.DATABASE_URL) {
    if (!connectionString) {
      throw new Error('DATABASE_URL is required for PostgresCommunicationRateLimiter');
    }
    this.#pool = new pg.Pool({ connectionString });
    this.#ready = this.#verifySchema();
  }

  async #verifySchema() {
    await this.#pool.query('SELECT 1 FROM nexus_communication_rate_limits LIMIT 1');
  }

  async consume({ tenantId, channel, now, max, windowMs }) {
    await this.#ready;
    const windowStart = new Date(Math.floor(now / windowMs) * windowMs).toISOString();
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || $2, 0))`,
        [tenantId, channel]
      );
      const existing = await client.query(
        `SELECT window_started_at, request_count
         FROM nexus_communication_rate_limits
         WHERE tenant_id = $1 AND channel = $2
         FOR UPDATE`,
        [tenantId, channel]
      );
      const row = existing.rows[0];
      const sameWindow = row && new Date(row.window_started_at).getTime() === Date.parse(windowStart);
      if (sameWindow && row.request_count >= max) {
        await client.query('ROLLBACK');
        return false;
      }
      if (row) {
        await client.query(
          `UPDATE nexus_communication_rate_limits
           SET window_started_at = $3, request_count = $4
           WHERE tenant_id = $1 AND channel = $2`,
          [tenantId, channel, windowStart, sameWindow ? row.request_count + 1 : 1]
        );
      } else {
        await client.query(
          `INSERT INTO nexus_communication_rate_limits
           (tenant_id, channel, window_started_at, request_count)
           VALUES ($1, $2, $3, 1)`,
          [tenantId, channel, windowStart]
        );
      }
      await client.query('COMMIT');
      return true;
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

export function createMessageId() {
  return `MSG-${crypto.randomUUID()}`;
}
