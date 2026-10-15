import { verifyWebhookSignature } from './webhook-auth.js';

export class IntegrationWebhookAuthenticationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'IntegrationWebhookAuthenticationError';
  }
}

export class IntegrationWebhookDependencyError extends Error {
  constructor(message, cause) {
    super(message, { cause });
    this.name = 'IntegrationWebhookDependencyError';
  }
}

export async function handleIntegrationWebhook({ fabric, adapterId, rawBody, signature, secret, decryptPayload = null }) {
  if (!verifyWebhookSignature(rawBody, signature, secret)) {
    throw new IntegrationWebhookAuthenticationError('Invalid integration webhook signature');
  }
  let payloadBody = rawBody;
  if (decryptPayload) {
    try {
      payloadBody = await decryptPayload(rawBody);
    } catch (error) {
      throw new IntegrationWebhookDependencyError('Integration webhook payload decryption failed.', error);
    }
  }
  let payload;
  try {
    payload = JSON.parse(payloadBody);
  } catch {
    throw new Error('Invalid integration webhook JSON');
  }
  if (payload.invocation_id && payload.status) {
    validateReconciliationPayload(payload);
    const invocation = await fabric.reconcileInvocation({
      tenantId: payload.tenant_id,
      invocationId: payload.invocation_id,
      status: payload.status,
      providerReference: payload.provider_reference
    });
    return { received: true, reconciled: invocation !== null, invocation };
  }
  validateInboundPayload(payload);
  const invocation = await fabric.receiveWebhook({
    tenantId: payload.tenant_id,
    adapterId,
    payload: payload.payload,
    eventId: payload.event_id,
    metadata: payload.metadata
  });
  return { received: true, invocation };
}

function validateInboundPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new TypeError('Integration webhook payload must be an object');
  }
  validateNonEmptyString(payload.tenant_id, 'tenant_id');
  if (!payload.payload || typeof payload.payload !== 'object' || Array.isArray(payload.payload)) {
    throw new TypeError('Integration webhook payload.payload must be an object');
  }
}

function validateReconciliationPayload(payload) {
  validateNonEmptyString(payload.tenant_id, 'tenant_id');
  validateNonEmptyString(payload.invocation_id, 'invocation_id');
  if (payload.status !== 'delivered' && payload.status !== 'failed') {
    throw new TypeError('Integration webhook status must be delivered or failed');
  }
}

function validateNonEmptyString(value, name) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`Integration webhook ${name} must be a non-empty string`);
  }
}
