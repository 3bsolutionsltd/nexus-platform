import { verifyWebhookSignature } from './webhook-auth.js';

export class CommunicationWebhookAuthenticationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CommunicationWebhookAuthenticationError';
  }
}

export class MemoryCommunicationWebhookReplayStore {
  #events = new Set();

  claim({ tenantId, eventId }) {
    if (typeof tenantId !== 'string' || tenantId.length === 0 || typeof eventId !== 'string' || eventId.length === 0) {
      throw new TypeError('tenantId and eventId must be non-empty strings');
    }
    const key = `${tenantId}:${eventId}`;
    if (this.#events.has(key)) {
      return false;
    }
    this.#events.add(key);
    return true;
  }
}

export async function handleCommunicationWebhook({ engine, rawBody, signature, secret, replayStore = null }) {
  if (!verifyWebhookSignature(rawBody, signature, secret)) {
    throw new CommunicationWebhookAuthenticationError('Invalid communication webhook signature');
  }
  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    throw new Error('Invalid communication webhook JSON');
  }
  if (replayStore) {
    if (typeof payload.tenant_id !== 'string' || payload.tenant_id.length === 0 || typeof payload.event_id !== 'string' || payload.event_id.length === 0) {
      throw new Error('Communication webhook tenant_id and event_id are required for replay protection');
    }
    if (!await replayStore.claim({ tenantId: payload.tenant_id, eventId: payload.event_id })) {
      return { replayed: true, reconciled: false, message: null };
    }
  }
  const reconciled = await engine.reconcileDelivery({
    tenantId: payload.tenant_id,
    messageId: payload.message_id,
    status: payload.status,
    providerReference: payload.provider_reference
  });
  return { replayed: false, reconciled: Boolean(reconciled), message: reconciled };
}

