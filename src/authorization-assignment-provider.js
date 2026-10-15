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

  constructor({ resolveAssignments, canonRelease, timeoutMs = 2000 } = {}) {
    if (typeof resolveAssignments !== 'function') {
      throw new TypeError('resolveAssignments must be a function');
    }
    if (typeof canonRelease !== 'string' || !RELEASE_PATTERN.test(canonRelease)) {
      throw new TypeError('canonRelease must be a semantic version');
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
      throw new TypeError('timeoutMs must be a positive integer');
    }
    this.#resolveAssignments = resolveAssignments;
    this.#canonRelease = canonRelease;
    this.#timeoutMs = timeoutMs;
  }

  async authorizeRole({ tenantId, institutionId, principalType, subject, roleId, requestId = randomUUID() }) {
    validateRequest({ tenantId, institutionId, principalType, subject, roleId });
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
        throw error;
      }
      throw providerError('PROVIDER_UNAVAILABLE', 'Assignment provider is unavailable');
    } finally {
      clearTimeout(timeout);
    }
    const validatedResponse = validateResponse(response, this.#canonRelease);
    return validatedResponse.assignments.some(assignment => (
      assignment.role_id === roleId
      && assignment.tenant_id === tenantId
      && (!assignment.institution_id || assignment.institution_id === institutionId)
    ));
  }
}
