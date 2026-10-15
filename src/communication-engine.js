import { createMessageId, MemoryCommunicationHistoryStore, MemoryCommunicationRateLimiter } from './communication-store.js';
import { MemoryCommunicationCircuitBreaker } from './communication-circuit-breaker.js';

export class CommunicationPolicyError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CommunicationPolicyError';
  }
}

export class CommunicationEngine {
  #adapters = new Map();
  #consents = new Map();
  #historyStore;
  #rateLimit;
  #clock;
  #rateLimiter;
  #circuitBreaker;
  #retry;

  constructor({ historyStore = new MemoryCommunicationHistoryStore(), rateLimit = { max: 60, windowMs: 60_000 }, rateLimiter = null, circuitBreaker = new MemoryCommunicationCircuitBreaker(), retry = { maxAttempts: 1, delayMs: 0 }, clock = () => Date.now() } = {}) {
    this.#historyStore = historyStore;
    this.#rateLimit = validateRateLimit(rateLimit);
    this.#rateLimiter = this.#rateLimit ? rateLimiter || new MemoryCommunicationRateLimiter() : null;
    this.#circuitBreaker = circuitBreaker;
    this.#retry = validateRetry(retry);
    this.#clock = clock;
  }

  registerAdapter(channel, adapter) {
    validateChannel(channel);
    if (typeof adapter !== 'function') {
      throw new TypeError('adapter must be a function');
    }
    if (this.#adapters.has(channel)) {
      throw new Error(`Communication adapter is already registered: ${channel}`);
    }
    this.#adapters.set(channel, adapter);
    return this;
  }

  setConsent({ tenantId, recipientId, channel, granted }) {
    validateRecipient({ tenantId, recipientId, channel });
    if (typeof granted !== 'boolean') {
      throw new TypeError('granted must be a boolean');
    }
    this.#consents.set(consentKey(tenantId, recipientId, channel), granted);
    return { tenantId, recipientId, channel, granted };
  }

  async send({ tenantId, recipientId, channel, message, metadata = {} }) {
    validateRecipient({ tenantId, recipientId, channel });
    if (typeof message !== 'string' || message.trim().length === 0) {
      throw new TypeError('message must be a non-empty string');
    }
    const adapter = this.#adapters.get(channel);
    if (!adapter) {
      throw new CommunicationPolicyError(`Communication channel is not registered: ${channel}`);
    }
    if (this.#consents.get(consentKey(tenantId, recipientId, channel)) !== true) {
      await this.#record({ tenantId, recipientId, channel, message, metadata, status: 'blocked', failure: 'CONSENT_REQUIRED' });
      throw new CommunicationPolicyError('Recipient consent is required for communication');
    }
    await this.#checkRateLimit({ tenantId, channel });
    if (this.#circuitBreaker && !(await this.#circuitBreaker.allow(channel, this.#clock()))) {
      throw new CommunicationPolicyError(`Communication provider circuit is open: ${channel}`);
    }
    const envelope = {
      messageId: createMessageId(),
      tenantId,
      recipientId,
      channel,
      message,
      metadata: structuredClone(metadata),
      sentAt: new Date(this.#clock()).toISOString()
    };
    let lastError;
    for (let attempt = 1; attempt <= this.#retry.maxAttempts; attempt += 1) {
      try {
        const result = await adapter(structuredClone(envelope));
        await this.#circuitBreaker?.recordSuccess(channel);
        return this.#record({ ...envelope, result: structuredClone(result), status: 'delivered', attempts: attempt });
      } catch (error) {
        lastError = error;
        if (attempt < this.#retry.maxAttempts && this.#retry.delayMs > 0) {
          await new Promise(resolve => setTimeout(resolve, this.#retry.delayMs));
        }
      }
    }
    await this.#circuitBreaker?.recordFailure(channel, this.#clock());
    await this.#record({ ...envelope, status: 'dead_letter', failure: lastError.message, attempts: this.#retry.maxAttempts });
    throw lastError;
  }

  async listMessages({ tenantId }) {
    validateTenant(tenantId);
    return this.#historyStore ? this.#historyStore.list({ tenantId }) : [];
  }

  async reconcileDelivery({ tenantId, messageId, status, providerReference }) {
    validateTenant(tenantId);
    if (typeof messageId !== 'string' || messageId.length === 0) {
      throw new TypeError('messageId must be a non-empty string');
    }
    if (status !== 'delivered' && status !== 'failed') {
      throw new TypeError('status must be delivered or failed');
    }
    if (providerReference !== undefined && (typeof providerReference !== 'string' || providerReference.length === 0)) {
      throw new TypeError('providerReference must be a non-empty string when provided');
    }
    return this.#historyStore?.reconcileDelivery({
      tenantId,
      messageId,
      status,
      providerReference,
      reconciledAt: new Date(this.#clock()).toISOString()
    }) || null;
  }

  async close() {
    await this.#historyStore?.close?.();
    await this.#rateLimiter?.close?.();
    await this.#circuitBreaker?.close?.();
  }

  async #record(message) {
    const record = { ...message, messageId: message.messageId || createMessageId() };
    if (this.#historyStore) {
      return this.#historyStore.append(record);
    }
    return structuredClone(record);
  }

  async #checkRateLimit({ tenantId, channel }) {
    if (!this.#rateLimit || !this.#rateLimiter) {
      return;
    }
    const allowed = await this.#rateLimiter.consume({
      tenantId,
      channel,
      now: this.#clock(),
      max: this.#rateLimit.max,
      windowMs: this.#rateLimit.windowMs
    });
    if (!allowed) {
      throw new CommunicationPolicyError('Communication rate limit exceeded');
    }
  }
}

function validateRecipient({ tenantId, recipientId, channel }) {
  validateTenant(tenantId);
  if (typeof recipientId !== 'string' || recipientId.length === 0) {
    throw new TypeError('recipientId must be a non-empty string');
  }
  validateChannel(channel);
}

function validateTenant(tenantId) {
  if (typeof tenantId !== 'string' || tenantId.length === 0) {
    throw new TypeError('tenantId must be a non-empty string');
  }
}

function validateChannel(channel) {
  if (typeof channel !== 'string' || channel.length === 0) {
    throw new TypeError('channel must be a non-empty string');
  }
}

function validateRateLimit(rateLimit) {
  if (rateLimit === null) {
    return null;
  }
  if (!rateLimit || !Number.isInteger(rateLimit.max) || rateLimit.max <= 0 || !Number.isInteger(rateLimit.windowMs) || rateLimit.windowMs <= 0) {
    throw new TypeError('rateLimit must be null or contain positive integer max and windowMs values');
  }
  return { max: rateLimit.max, windowMs: rateLimit.windowMs };
}

function validateRetry(retry) {
  if (!retry || !Number.isInteger(retry.maxAttempts) || retry.maxAttempts <= 0 || !Number.isInteger(retry.delayMs) || retry.delayMs < 0) {
    throw new TypeError('retry must contain a positive integer maxAttempts and a non-negative integer delayMs');
  }
  return { maxAttempts: retry.maxAttempts, delayMs: retry.delayMs };
}

function consentKey(tenantId, recipientId, channel) {
  return `${tenantId}:${recipientId}:${channel}`;
}
