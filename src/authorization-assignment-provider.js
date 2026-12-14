import { randomUUID } from 'node:crypto';

const RELEASE_PATTERN = /^\d+\.\d+\.\d+$/;
const ASSIGNMENT_CODES = new Set(['ASSIGNMENT_DENIED', 'PROVIDER_UNAVAILABLE', 'CONTRACT_INVALID']);

export class AuthorizationAssignmentProviderError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'AuthorizationAssignmentProviderError';
    this.code = code;
  }
}

function providerError(code, message) {
  return new AuthorizationAssignmentProviderError(code, message);
}

function validateRequest({ tenantId, institutionId, principalType, subject, roleId }) {
  for (const [name, value] of [['tenantId', tenantId], ['subject', subject], ['roleId', roleId]]) {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw providerError('CONTRACT_INVALID', `${name} must be a non-empty string`);
    }
  }
  if (!['human', 'digital_worker'].includes(principalType)) {
    throw providerError('CONTRACT_INVALID', 'principalType is unsupported');
  }
  if (institutionId !== undefined && (typeof institutionId !== 'string' || institutionId.trim().length === 0)) {
    throw providerError('CONTRACT_INVALID', 'institutionId must be a non-empty string when supplied');
  }
}

function validateResponse(response, canonRelease) {
  if (!response || typeof response !== 'object' || Array.isArray(response)) {
    throw providerError('CONTRACT_INVALID', 'Assignment provider response must be an object');
  }
  if (response.canon_release !== canonRelease) {
    throw providerError('CONTRACT_INVALID', 'Assignment provider Canon release is incompatible');
  }
  if (typeof response.evaluated_at !== 'string' || Number.isNaN(Date.parse(response.evaluated_at))) {
    throw providerError('CONTRACT_INVALID', 'Assignment provider evaluated_at must be an ISO date-time');
  }
  if (typeof response.assignment_version !== 'string' || response.assignment_version.length === 0) {
    throw providerError('CONTRACT_INVALID', 'Assignment provider assignment_version is required');
  }
  if (!Array.isArray(response.assignments)) {
    throw providerError('CONTRACT_INVALID', 'Assignment provider assignments must be an array');
  }
  const assignmentKeys = new Set();
  for (const assignment of response.assignments) {
    if (!assignment || typeof assignment !== 'object' || Array.isArray(assignment)) {
      throw providerError('CONTRACT_INVALID', 'Assignment provider assignment must be an object');
    }
    if (typeof assignment.role_id !== 'string' || typeof assignment.tenant_id !== 'string') {
      throw providerError('CONTRACT_INVALID', 'Assignment provider assignment requires role_id and tenant_id');
    }
    if (assignment.institution_id !== undefined && typeof assignment.institution_id !== 'string') {
      throw providerError('CONTRACT_INVALID', 'Assignment provider institution_id must be a string');
    }
    const assignmentKey = `${assignment.role_id}:${assignment.tenant_id}:${assignment.institution_id || ''}`;
    if (assignmentKeys.has(assignmentKey)) {
      throw providerError('CONTRACT_INVALID', 'Assignment provider returned duplicate assignments');
    }
    assignmentKeys.add(assignmentKey);
  }
  return response;
}

export class CanonAuthorizationAssignmentProvider {
  #resolveAssignments;
  #canonRelease;
  #timeoutMs;
  #failureThreshold;
  #cooldownMs;
  #cacheTtlMs;
  #cacheMaxEntries;
  #now;
  #onCacheHit;
  #onProviderFailure;
  #onCircuitOpen;
  #consecutiveFailures = 0;
  #circuitOpenedAt = null;
  #cache = new Map();

  constructor({ resolveAssignments, canonRelease, timeoutMs = 2000, failureThreshold = 3, cooldownMs = 1000, cacheTtlMs = 0, cacheMaxEntries = 1000, now = () => Date.now(), onCacheHit = () => {}, onProviderFailure = () => {}, onCircuitOpen = () => {} } = {}) {
    if (typeof resolveAssignments !== 'function') {
      throw new TypeError('resolveAssignments must be a function');
    }
    if (typeof canonRelease !== 'string' || !RELEASE_PATTERN.test(canonRelease)) {
      throw new TypeError('canonRelease must be a semantic version');
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
      throw new TypeError('timeoutMs must be a positive integer');
    }
    if (!Number.isInteger(failureThreshold) || failureThreshold <= 0) {
      throw new TypeError('failureThreshold must be a positive integer');
    }
    if (!Number.isInteger(cooldownMs) || cooldownMs < 0) {
      throw new TypeError('cooldownMs must be a non-negative integer');
    }
    if (!Number.isInteger(cacheTtlMs) || cacheTtlMs < 0) {
      throw new TypeError('cacheTtlMs must be a non-negative integer');
    }
    if (!Number.isInteger(cacheMaxEntries) || cacheMaxEntries <= 0) {
      throw new TypeError('cacheMaxEntries must be a positive integer');
    }
    if (typeof now !== 'function') {
      throw new TypeError('now must be a function');
    }
    for (const [name, callback] of [['onCacheHit', onCacheHit], ['onProviderFailure', onProviderFailure], ['onCircuitOpen', onCircuitOpen]]) {
      if (typeof callback !== 'function') {
        throw new TypeError(`${name} must be a function`);
      }
    }
    this.#resolveAssignments = resolveAssignments;
    this.#canonRelease = canonRelease;
    this.#timeoutMs = timeoutMs;
    this.#failureThreshold = failureThreshold;
    this.#cooldownMs = cooldownMs;
    this.#cacheTtlMs = cacheTtlMs;
    this.#cacheMaxEntries = cacheMaxEntries;
    this.#now = now;
    this.#onCacheHit = onCacheHit;
    this.#onProviderFailure = onProviderFailure;
    this.#onCircuitOpen = onCircuitOpen;
  }

  #cacheKey({ tenantId, institutionId, principalType, subject }) {
    return JSON.stringify([tenantId, institutionId || null, principalType, subject]);
  }

  #readCache(key) {
    if (this.#cacheTtlMs === 0) {
      return null;
    }
    const cached = this.#cache.get(key);
    if (!cached) {
      return null;
    }
    if (this.#now() - cached.cachedAt >= this.#cacheTtlMs) {
      this.#cache.delete(key);
      return null;
    }
    return cached.response;
  }

  #writeCache(key, response) {
    if (this.#cacheTtlMs === 0) {
      return;
    }
    if (this.#cache.size >= this.#cacheMaxEntries && !this.#cache.has(key)) {
      this.#cache.delete(this.#cache.keys().next().value);
    }
    this.#cache.set(key, { cachedAt: this.#now(), response });
  }

  #checkCircuit() {
    if (this.#circuitOpenedAt === null) {
      return;
    }
    if (this.#now() - this.#circuitOpenedAt < this.#cooldownMs) {
      throw providerError('PROVIDER_UNAVAILABLE', 'Assignment provider circuit is open');
    }
    this.#circuitOpenedAt = null;
    this.#consecutiveFailures = 0;
  }

  #recordProviderFailure() {
    this.#consecutiveFailures += 1;
    this.#onProviderFailure();
    if (this.#consecutiveFailures >= this.#failureThreshold) {
      const wasOpen = this.#circuitOpenedAt !== null;
      this.#circuitOpenedAt = this.#now();
      if (!wasOpen) {
        this.#onCircuitOpen();
      }
    }
  }

  #recordProviderSuccess() {
    this.#consecutiveFailures = 0;
    this.#circuitOpenedAt = null;
  }

  async authorizeRole({ tenantId, institutionId, principalType, subject, roleId, requestId = randomUUID() }) {
    validateRequest({ tenantId, institutionId, principalType, subject, roleId });
    this.#checkCircuit();
    const cacheKey = this.#cacheKey({ tenantId, institutionId, principalType, subject });
    const cachedResponse = this.#readCache(cacheKey);
    if (cachedResponse) {
      this.#onCacheHit();
      return cachedResponse.assignments.some(assignment => (
        assignment.role_id === roleId
        && assignment.tenant_id === tenantId
        && (!assignment.institution_id || assignment.institution_id === institutionId)
      ));
    }
    const request = {
      subject,
      principal_type: principalType,
      tenant_id: tenantId,
      ...(institutionId ? { institution_id: institutionId } : {}),
      canon_release: this.#canonRelease,
      request_id: requestId
    };
    let response;
    let timeout;
    try {
      response = await Promise.race([
        this.#resolveAssignments(request),
        new Promise((_, reject) => {
          timeout = setTimeout(() => reject(providerError('PROVIDER_UNAVAILABLE', 'Assignment provider timed out')), this.#timeoutMs);
        })
      ]);
    } catch (error) {
      if (error instanceof AuthorizationAssignmentProviderError && ASSIGNMENT_CODES.has(error.code)) {
        if (error.code === 'PROVIDER_UNAVAILABLE') {
          this.#recordProviderFailure();
        }
        throw error;
      }
      this.#recordProviderFailure();
      throw providerError('PROVIDER_UNAVAILABLE', 'Assignment provider is unavailable');
    } finally {
      clearTimeout(timeout);
    }
    const validatedResponse = validateResponse(response, this.#canonRelease);
    this.#recordProviderSuccess();
    this.#writeCache(cacheKey, validatedResponse);
    return validatedResponse.assignments.some(assignment => (
      assignment.role_id === roleId
      && assignment.tenant_id === tenantId
      && (!assignment.institution_id || assignment.institution_id === institutionId)
    ));
  }
}
