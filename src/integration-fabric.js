import { createInvocationId, MemoryIntegrationCircuitStore, MemoryIntegrationInvocationStore } from './integration-store.js';
import { MemoryTaskQueueStore } from './task-queue.js';

export class IntegrationPolicyError extends Error {
  constructor(message) {
    super(message);
    this.name = 'IntegrationPolicyError';
  }
}

export class IntegrationFabric {
  #adapters = new Map();
  #transformers = new Map();
  #invocationStore;
  #retry;
  #circuitBreaker;
  #circuitStore;
  #clock;
  #transportEncryption;
  #queueStore;

  constructor({ invocationStore = new MemoryIntegrationInvocationStore(), queueStore = new MemoryTaskQueueStore(), circuitStore = new MemoryIntegrationCircuitStore(), retry = { maxAttempts: 1, delayMs: 0 }, circuitBreaker = { failureThreshold: 3, resetTimeoutMs: 60_000 }, transportEncryption = null, clock = () => Date.now() } = {}) {
    this.#invocationStore = invocationStore;
    this.#queueStore = queueStore;
    this.#circuitStore = circuitStore;
    this.#retry = validateRetry(retry);
    this.#circuitBreaker = validateCircuitBreaker(circuitBreaker);
    this.#transportEncryption = validateTransportEncryption(transportEncryption);
    this.#clock = clock;
  }

  registerAdapter(adapterId, adapter) {
    validateIdentifier(adapterId, 'adapterId');
    if (typeof adapter !== 'function') {
      throw new TypeError('adapter must be a function');
    }
    if (this.#adapters.has(adapterId)) {
      throw new Error(`Integration adapter is already registered: ${adapterId}`);
    }
    this.#adapters.set(adapterId, adapter);
    return this;
  }

  registerTransformer(transformerId, transformer) {
    validateIdentifier(transformerId, 'transformerId');
    if (typeof transformer !== 'function') {
      throw new TypeError('transformer must be a function');
    }
    if (this.#transformers.has(transformerId)) {
      throw new Error(`Integration transformer is already registered: ${transformerId}`);
    }
    this.#transformers.set(transformerId, transformer);
    return this;
  }

  async invoke({ tenantId, adapterId, payload, transformerId = null, metadata = {}, invocationId = createInvocationId() }) {
    validateTenant(tenantId);
    validateIdentifier(adapterId, 'adapterId');
    if (payload === null || typeof payload !== 'object') {
      throw new TypeError('payload must be an object');
    }
    if (transformerId !== null) {
      validateIdentifier(transformerId, 'transformerId');
    }
    const adapter = this.#adapters.get(adapterId);
    if (!adapter) {
      throw new IntegrationPolicyError(`Integration adapter is not registered: ${adapterId}`);
    }
    const circuitState = await this.#circuitStore.get({ adapterId });
    if (circuitState.openedAt !== null && this.#clock() - circuitState.openedAt < this.#circuitBreaker.resetTimeoutMs) {
      const blocked = {
        invocationId: createInvocationId(),
        tenantId,
        adapterId,
        payload: structuredClone(payload),
        metadata: structuredClone(metadata),
        invokedAt: new Date(this.#clock()).toISOString(),
        status: 'failed',
        failure: 'CIRCUIT_OPEN',
        attempts: 0
      };
      await this.#invocationStore.append(blocked);
      throw new IntegrationPolicyError(`Integration circuit is open: ${adapterId}`);
    }
    const transformer = transformerId === null ? null : this.#transformers.get(transformerId);
    if (transformerId !== null && !transformer) {
      throw new IntegrationPolicyError(`Integration transformer is not registered: ${transformerId}`);
    }
    const transformedPayload = transformer === null
      ? structuredClone(payload)
      : await transformer(structuredClone(payload));
    if (transformedPayload === null || typeof transformedPayload !== 'object') {
      throw new TypeError('transformer must return an object payload');
    }
    const transportPayload = this.#transportEncryption === null
      ? structuredClone(transformedPayload)
      : await this.#transportEncryption.encrypt(structuredClone(transformedPayload));
    const envelope = {
      invocationId,
      tenantId,
      adapterId,
      payload: transportPayload,
      metadata: structuredClone(metadata),
      invokedAt: new Date().toISOString()
    };
    let lastError;
    for (let attempt = 1; attempt <= this.#retry.maxAttempts; attempt += 1) {
      try {
        const result = await adapter(structuredClone(envelope));
        await this.#circuitStore.recordSuccess({ adapterId });
        return this.#invocationStore.append({ ...envelope, result: structuredClone(result), status: 'delivered', attempts: attempt });
      } catch (error) {
        lastError = error;
        if (attempt < this.#retry.maxAttempts && this.#retry.delayMs > 0) {
          await new Promise(resolve => setTimeout(resolve, this.#retry.delayMs));
        }
      }
    }
    await this.#circuitStore.recordFailure({
      adapterId,
      now: this.#clock(),
      failureThreshold: this.#circuitBreaker.failureThreshold
    });
    await this.#invocationStore.append({ ...envelope, status: 'dead_letter', failure: lastError.message, attempts: this.#retry.maxAttempts });
    throw lastError;
  }

  async listInvocations({ tenantId }) {
    validateTenant(tenantId);
    return this.#invocationStore.list({ tenantId });
  }

  async reconcileInvocation({ tenantId, invocationId, status, providerReference }) {
    validateTenant(tenantId);
    validateIdentifier(invocationId, 'invocationId');
    if (status !== 'delivered' && status !== 'failed') {
      throw new TypeError('status must be delivered or failed');
    }
    if (providerReference !== undefined && (typeof providerReference !== 'string' || providerReference.length === 0)) {
      throw new TypeError('providerReference must be a non-empty string when provided');
    }
    return this.#invocationStore.reconcileInvocation({
      tenantId,
      invocationId,
      status,
      providerReference,
      reconciledAt: new Date(this.#clock()).toISOString()
    });
  }

  async enqueue({ tenantId, adapterId, payload, transformerId = null, metadata = {} }) {
    validateTenant(tenantId);
    validateIdentifier(adapterId, 'adapterId');
    if (!this.#adapters.has(adapterId)) {
      throw new IntegrationPolicyError(`Integration adapter is not registered: ${adapterId}`);
    }
    if (payload === null || typeof payload !== 'object') {
      throw new TypeError('payload must be an object');
    }
    if (transformerId !== null) {
      validateIdentifier(transformerId, 'transformerId');
    }
    const task = {
      task_id: createInvocationId(),
      type: 'integration.invoke',
      adapter_id: adapterId,
      payload: structuredClone(payload),
      transformer_id: transformerId,
      metadata: structuredClone(metadata)
    };
    await this.#queueStore.enqueue({ tenantId, task });
    return { tenantId, ...task };
  }

  async processNext({ tenantId }) {
    validateTenant(tenantId);
    const task = await this.#queueStore.dequeue({ tenantId });
    if (!task) {
      return null;
    }
    try {
      const invocation = await this.invoke({
        tenantId,
        adapterId: task.adapter_id,
        payload: task.payload,
        transformerId: task.transformer_id,
        metadata: task.metadata,
        invocationId: task.task_id
      });
      if (task.metadata?.webhook_invocation_id) {
        await this.#invocationStore.reconcileInvocation({
          tenantId,
          invocationId: task.metadata.webhook_invocation_id,
          status: 'delivered',
          providerReference: invocation.invocationId,
          reconciledAt: new Date(this.#clock()).toISOString()
        });
      }
      await this.#queueStore.acknowledge({ tenantId, taskId: task.task_id });
      return invocation;
    } catch (error) {
      await this.#queueStore.requeue({ tenantId, taskId: task.task_id });
      throw error;
    }
  }

  async receiveWebhook({ tenantId, adapterId, payload, eventId = null, metadata = {} }) {
    validateTenant(tenantId);
    validateIdentifier(adapterId, 'adapterId');
    if (!this.#adapters.has(adapterId)) {
      throw new IntegrationPolicyError(`Integration adapter is not registered: ${adapterId}`);
    }
    if (payload === null || typeof payload !== 'object') {
      throw new TypeError('payload must be an object');
    }
    if (eventId !== null) {
      validateIdentifier(eventId, 'eventId');
    }
    const invocation = {
      invocationId: createInvocationId(),
      tenantId,
      adapterId,
      payload: structuredClone(payload),
      metadata: structuredClone(metadata),
      eventId,
      invokedAt: new Date(this.#clock()).toISOString(),
      status: 'pending',
      attempts: 0
    };
    const received = await this.#invocationStore.appendWebhook(invocation);
    if (received.status === 'pending') {
      await this.#queueStore.enqueue({
        tenantId,
        idempotent: true,
        task: {
          task_id: received.invocationId,
          type: 'integration.webhook',
          adapter_id: adapterId,
          payload: received.payload,
          transformer_id: null,
          metadata: {
            ...received.metadata,
            event_id: received.eventId,
            webhook_invocation_id: received.invocationId
          }
        }
      });
    }
    return received;
  }

  async close() {
    await this.#invocationStore?.close?.();
    if (this.#queueStore !== this.#invocationStore && this.#queueStore !== this.#circuitStore) {
      await this.#queueStore?.close?.();
    }
    if (this.#circuitStore !== this.#invocationStore) {
      await this.#circuitStore?.close?.();
    }
  }
}

function validateTenant(tenantId) {
  validateIdentifier(tenantId, 'tenantId');
}

function validateIdentifier(value, name) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`${name} must be a non-empty string`);
  }
}

function validateRetry(retry) {
  if (!retry || !Number.isInteger(retry.maxAttempts) || retry.maxAttempts <= 0 || !Number.isInteger(retry.delayMs) || retry.delayMs < 0) {
    throw new TypeError('retry must contain a positive integer maxAttempts and a non-negative integer delayMs');
  }
  return { maxAttempts: retry.maxAttempts, delayMs: retry.delayMs };
}

function validateCircuitBreaker(circuitBreaker) {
  if (!circuitBreaker || !Number.isInteger(circuitBreaker.failureThreshold) || circuitBreaker.failureThreshold <= 0 || !Number.isInteger(circuitBreaker.resetTimeoutMs) || circuitBreaker.resetTimeoutMs <= 0) {
    throw new TypeError('circuitBreaker must contain positive integer failureThreshold and resetTimeoutMs values');
  }
  return { failureThreshold: circuitBreaker.failureThreshold, resetTimeoutMs: circuitBreaker.resetTimeoutMs };
}

function validateTransportEncryption(transportEncryption) {
  if (transportEncryption === null) {
    return null;
  }
  if (!transportEncryption || typeof transportEncryption.encrypt !== 'function' || typeof transportEncryption.decrypt !== 'function') {
    throw new TypeError('transportEncryption must provide encrypt and decrypt functions');
  }
  return transportEncryption;
}
