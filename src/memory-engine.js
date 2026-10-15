export class MemoryEngine {
  #entries = new Map();

  set({ tenantId, key, value, expiresAt = null }) {
    validateTenant(tenantId);
    if (typeof key !== 'string' || key.length === 0) {
      throw new TypeError('key must be a non-empty string');
    }
    this.#entries.set(entryKey(tenantId, key), { tenantId, key, value, expiresAt });
  }

  get({ tenantId, key, now = new Date() }) {
    validateTenant(tenantId);
    const entry = this.#entries.get(entryKey(tenantId, key));
    if (!entry) {
      return null;
    }
    if (entry.expiresAt && new Date(entry.expiresAt) <= now) {
      this.#entries.delete(entryKey(tenantId, key));
      return null;
    }
    return structuredClone(entry.value);
  }

  deleteTenant(tenantId) {
    validateTenant(tenantId);
    for (const [key, entry] of this.#entries) {
      if (entry.tenantId === tenantId) {
        this.#entries.delete(key);
      }
    }
  }

  purgeExpired(now = new Date()) {
    for (const [key, entry] of this.#entries) {
      if (entry.expiresAt && new Date(entry.expiresAt) <= now) {
        this.#entries.delete(key);
      }
    }
  }
}

function validateTenant(tenantId) {
  if (typeof tenantId !== 'string' || tenantId.length === 0) {
    throw new TypeError('tenantId must be a non-empty string');
  }
}

function entryKey(tenantId, key) {
  return `${tenantId}:${key}`;
}