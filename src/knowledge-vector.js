import crypto from 'node:crypto';

export function createDeterministicEmbedding(value, dimensions = 32) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError('embedding input must be a non-empty string');
  }
  if (!Number.isInteger(dimensions) || dimensions <= 0) {
    throw new TypeError('embedding dimensions must be a positive integer');
  }

  const vector = Array.from({ length: dimensions }, () => 0);
  for (const token of value.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    for (let index = 0; index < dimensions; index += 1) {
      const digest = crypto.createHash('sha256').update(`${token}:${index}`).digest();
      vector[index] += (digest.readUInt16BE(0) / 65_535) * 2 - 1;
    }
  }
  return normalize(vector);
}

export function createHttpEmbeddingProviderFromEnvironment({ env = process.env, apiKeyProvider = null, fetchImpl = globalThis.fetch, sleepImpl = delayMs => new Promise(resolve => setTimeout(resolve, delayMs)) } = {}) {
  const endpoint = env.NEXUS_KNOWLEDGE_EMBEDDING_ENDPOINT;
  if (typeof endpoint !== 'string' || endpoint.length === 0) {
    throw new TypeError('NEXUS_KNOWLEDGE_EMBEDDING_ENDPOINT is required');
  }
  return createHttpEmbeddingProvider({
    endpoint,
    model: env.NEXUS_KNOWLEDGE_EMBEDDING_MODEL || null,
    apiKeyProvider,
    allowInsecureHttp: env.NEXUS_KNOWLEDGE_EMBEDDING_ALLOW_INSECURE_HTTP === 'true',
    timeoutMs: parseEnvironmentInteger(env.NEXUS_KNOWLEDGE_EMBEDDING_TIMEOUT_MS, 30_000, 'NEXUS_KNOWLEDGE_EMBEDDING_TIMEOUT_MS', 1),
    dimensions: parseOptionalEnvironmentInteger(env.NEXUS_KNOWLEDGE_EMBEDDING_DIMENSIONS, 'NEXUS_KNOWLEDGE_EMBEDDING_DIMENSIONS'),
    maxAttempts: parseEnvironmentInteger(env.NEXUS_KNOWLEDGE_EMBEDDING_MAX_ATTEMPTS, 1, 'NEXUS_KNOWLEDGE_EMBEDDING_MAX_ATTEMPTS', 1),
    retryDelayMs: parseEnvironmentInteger(env.NEXUS_KNOWLEDGE_EMBEDDING_RETRY_DELAY_MS, 0, 'NEXUS_KNOWLEDGE_EMBEDDING_RETRY_DELAY_MS', 0),
    maxRetryDelayMs: parseEnvironmentInteger(env.NEXUS_KNOWLEDGE_EMBEDDING_MAX_RETRY_DELAY_MS, 30_000, 'NEXUS_KNOWLEDGE_EMBEDDING_MAX_RETRY_DELAY_MS', 0),
    fetchImpl,
    sleepImpl
  });
}

export function createHttpEmbeddingProvider({ endpoint, model = null, apiKey = null, apiKeyProvider = null, allowInsecureHttp = false, timeoutMs = 30_000, dimensions = null, maxAttempts = 1, retryDelayMs = 0, maxRetryDelayMs = 30_000, fetchImpl = globalThis.fetch, sleepImpl = delayMs => new Promise(resolve => setTimeout(resolve, delayMs)) } = {}) {
  if (typeof endpoint !== 'string' || endpoint.length === 0) {
    throw new TypeError('embedding endpoint must be a non-empty string');
  }
  const endpointUrl = new URL(endpoint);
  if (endpointUrl.protocol !== 'https:' && !allowInsecureHttp) {
    throw new TypeError('embedding endpoint must use HTTPS unless allowInsecureHttp is true');
  }
  if (model !== null && (typeof model !== 'string' || model.length === 0)) {
    throw new TypeError('embedding model must be a non-empty string when provided');
  }
  if (apiKey !== null && apiKeyProvider !== null) {
    throw new TypeError('configure either apiKey or apiKeyProvider, not both');
  }
  if (apiKeyProvider !== null && typeof apiKeyProvider !== 'function') {
    throw new TypeError('embedding apiKeyProvider must be a function');
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw new TypeError('embedding timeoutMs must be a positive integer');
  }
  if (dimensions !== null && (!Number.isInteger(dimensions) || dimensions <= 0)) {
    throw new TypeError('embedding dimensions must be a positive integer when configured');
  }
  if (!Number.isInteger(maxAttempts) || maxAttempts <= 0) {
    throw new TypeError('embedding maxAttempts must be a positive integer');
  }
  if (!Number.isInteger(retryDelayMs) || retryDelayMs < 0) {
    throw new TypeError('embedding retryDelayMs must be a non-negative integer');
  }
  if (!Number.isInteger(maxRetryDelayMs) || maxRetryDelayMs < 0) {
    throw new TypeError('embedding maxRetryDelayMs must be a non-negative integer');
  }
  if (typeof fetchImpl !== 'function') {
    throw new TypeError('fetchImpl must be a function');
  }
  if (typeof sleepImpl !== 'function') {
    throw new TypeError('embedding sleepImpl must be a function');
  }

  const provider = async input => {
    if (typeof input !== 'string' || input.length === 0) {
      throw new TypeError('embedding input must be a non-empty string');
    }
    const resolvedApiKey = apiKeyProvider ? await apiKeyProvider() : apiKey;
    if (resolvedApiKey !== null && resolvedApiKey !== undefined && (typeof resolvedApiKey !== 'string' || resolvedApiKey.length === 0)) {
      throw new TypeError('embedding API key must be a non-empty string when provided');
    }
    const headers = { 'content-type': 'application/json' };
    if (resolvedApiKey) {
      headers.authorization = `Bearer ${resolvedApiKey}`;
    }
    let response;
    let payload;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      try {
        response = await fetchImpl(endpoint, {
          method: 'POST',
          headers,
          signal: controller.signal,
          body: JSON.stringify(model ? { input, model } : { input })
        });
      } catch (error) {
        if (controller.signal.aborted) {
          throw new Error(`Embedding provider request timed out after ${timeoutMs}ms`, { cause: error });
        }
        if (attempt === maxAttempts) {
          throw error;
        }
        if (retryDelayMs > 0) {
          await sleepImpl(retryDelayMs);
        }
        continue;
      } finally {
        clearTimeout(timeout);
      }
      payload = await response.json().catch(() => null);
      if (response.ok || attempt === maxAttempts || !isRetryableEmbeddingStatus(response.status)) {
        break;
      }
      const retryDelay = getEmbeddingRetryDelay(response, retryDelayMs, maxRetryDelayMs);
      if (retryDelay > 0) {
        await sleepImpl(retryDelay);
      }
    }
    if (!response.ok) {
      throw new Error(`Embedding provider request failed with status ${response.status}`);
    }
    const reportedModel = payload?.model ?? payload?.data?.[0]?.model;
    if (reportedModel !== undefined && (typeof reportedModel !== 'string' || reportedModel.length === 0)) {
      throw new Error('Embedding provider returned an invalid model');
    }
    if (model !== null && reportedModel !== undefined && reportedModel !== model) {
      throw new Error(`Embedding provider returned model ${reportedModel}; expected ${model}`);
    }
    const embedding = payload?.embedding ?? payload?.data?.[0]?.embedding;
    if (!Array.isArray(embedding) || embedding.length === 0 || embedding.some(value => typeof value !== 'number' || !Number.isFinite(value))) {
      throw new Error('Embedding provider returned an invalid vector');
    }
    if (dimensions !== null && embedding.length !== dimensions) {
      throw new Error(`Embedding provider returned ${embedding.length} dimensions; expected ${dimensions}`);
    }
    return embedding;
  };

  provider.healthCheck = async () => {
    const embedding = await provider('nexus-embedding-health-check');
    const result = { status: 'ready', dimensions: embedding.length };
    if (model) {
      result.model = model;
    }
    return result;
  };

  return provider;
}

export function createHttpVectorIndexProvider({ endpoint, apiKey = null, apiKeyProvider = null, allowInsecureHttp = false, timeoutMs = 30_000, dimensions = null, maxAttempts = 1, retryDelayMs = 0, maxRetryDelayMs = 30_000, fetchImpl = globalThis.fetch, sleepImpl = delayMs => new Promise(resolve => setTimeout(resolve, delayMs)) } = {}) {
  if (typeof endpoint !== 'string' || endpoint.length === 0) {
    throw new TypeError('vector index endpoint must be a non-empty string');
  }
  const endpointUrl = new URL(endpoint);
  if (endpointUrl.protocol !== 'https:' && !allowInsecureHttp) {
    throw new TypeError('vector index endpoint must use HTTPS unless allowInsecureHttp is true');
  }
  if (apiKey !== null && apiKeyProvider !== null) {
    throw new TypeError('configure either apiKey or apiKeyProvider, not both');
  }
  if (apiKeyProvider !== null && typeof apiKeyProvider !== 'function') {
    throw new TypeError('vector index apiKeyProvider must be a function');
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw new TypeError('vector index timeoutMs must be a positive integer');
  }
  if (dimensions !== null && (!Number.isInteger(dimensions) || dimensions <= 0)) {
    throw new TypeError('vector index dimensions must be a positive integer when configured');
  }
  if (!Number.isInteger(maxAttempts) || maxAttempts <= 0) {
    throw new TypeError('vector index maxAttempts must be a positive integer');
  }
  if (!Number.isInteger(retryDelayMs) || retryDelayMs < 0) {
    throw new TypeError('vector index retryDelayMs must be a non-negative integer');
  }
  if (!Number.isInteger(maxRetryDelayMs) || maxRetryDelayMs < 0) {
    throw new TypeError('vector index maxRetryDelayMs must be a non-negative integer');
  }
  if (typeof fetchImpl !== 'function') {
    throw new TypeError('fetchImpl must be a function');
  }
  if (typeof sleepImpl !== 'function') {
    throw new TypeError('vector index sleepImpl must be a function');
  }

  const healthCheck = async () => {
    const resolvedApiKey = apiKeyProvider ? await apiKeyProvider() : apiKey;
    if (resolvedApiKey !== null && resolvedApiKey !== undefined && (typeof resolvedApiKey !== 'string' || resolvedApiKey.length === 0)) {
      throw new TypeError('vector index API key must be a non-empty string when provided');
    }
    const headers = {};
    if (resolvedApiKey) {
      headers.authorization = `Bearer ${resolvedApiKey}`;
    }
    let response;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      try {
        response = await fetchImpl(endpoint, { method: 'GET', headers, signal: controller.signal });
      } catch (error) {
        if (controller.signal.aborted) {
          throw new Error(`Vector index health check timed out after ${timeoutMs}ms`, { cause: error });
        }
        if (attempt === maxAttempts) {
          throw error;
        }
        if (retryDelayMs > 0) {
          await sleepImpl(retryDelayMs);
        }
        continue;
      } finally {
        clearTimeout(timeout);
      }
      if (response.ok || attempt === maxAttempts || !isRetryableEmbeddingStatus(response.status)) {
        break;
      }
      const retryDelay = getEmbeddingRetryDelay(response, retryDelayMs, maxRetryDelayMs);
      if (retryDelay > 0) {
        await sleepImpl(retryDelay);
      }
    }
    if (!response?.ok) {
      throw new Error(`Vector index health check failed with status ${response.status}`);
    }
    const payload = typeof response.json === 'function'
      ? await response.json().catch(() => null)
      : null;
    const reportedDimensions = payload?.dimensions;
    if (reportedDimensions !== undefined && (!Number.isInteger(reportedDimensions) || reportedDimensions <= 0)) {
      throw new Error('Vector index health check returned invalid dimensions');
    }
    if (dimensions !== null && reportedDimensions !== undefined && reportedDimensions !== dimensions) {
      throw new Error(`Vector index health check returned ${reportedDimensions} dimensions; expected ${dimensions}`);
    }
    return { status: 'ready', dimensions: dimensions ?? reportedDimensions ?? null };
  };

  const provider = async ({ tenantId, principalId, queryEmbedding, limit }) => {
    validateVectorIndexRequest({ tenantId, principalId, queryEmbedding, limit, dimensions });
    const resolvedApiKey = apiKeyProvider ? await apiKeyProvider() : apiKey;
    if (resolvedApiKey !== null && resolvedApiKey !== undefined && (typeof resolvedApiKey !== 'string' || resolvedApiKey.length === 0)) {
      throw new TypeError('vector index API key must be a non-empty string when provided');
    }
    const headers = { 'content-type': 'application/json' };
    if (resolvedApiKey) {
      headers.authorization = `Bearer ${resolvedApiKey}`;
    }
    let response;
    let payload;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      try {
        response = await fetchImpl(endpoint, {
          method: 'POST',
          headers,
          signal: controller.signal,
          body: JSON.stringify({ tenant_id: tenantId, principal_id: principalId, query_embedding: queryEmbedding, limit })
        });
      } catch (error) {
        if (controller.signal.aborted) {
          throw new Error(`Vector index request timed out after ${timeoutMs}ms`, { cause: error });
        }
        if (attempt === maxAttempts) {
          throw error;
        }
        if (retryDelayMs > 0) {
          await sleepImpl(retryDelayMs);
        }
        continue;
      } finally {
        clearTimeout(timeout);
      }
      payload = await response.json().catch(() => null);
      if (response.ok || attempt === maxAttempts || !isRetryableEmbeddingStatus(response.status)) {
        break;
      }
      const retryDelay = getEmbeddingRetryDelay(response, retryDelayMs, maxRetryDelayMs);
      if (retryDelay > 0) {
        await sleepImpl(retryDelay);
      }
    }
    if (!response.ok) {
      throw new Error(`Vector index request failed with status ${response.status}`);
    }
    const candidates = payload?.data ?? payload?.results;
    if (!Array.isArray(candidates)) {
      throw new Error('Vector index returned an invalid result set');
    }
    validateVectorIndexCandidates(candidates, queryEmbedding, limit);
    return candidates;
  };

  provider.healthCheck = healthCheck;
  return provider;
}

export function createHttpVectorIndexProviderFromEnvironment({ env = process.env, apiKeyProvider = null, fetchImpl = globalThis.fetch, sleepImpl = delayMs => new Promise(resolve => setTimeout(resolve, delayMs)) } = {}) {
  const endpoint = env.NEXUS_KNOWLEDGE_VECTOR_INDEX_ENDPOINT;
  if (typeof endpoint !== 'string' || endpoint.length === 0) {
    throw new TypeError('NEXUS_KNOWLEDGE_VECTOR_INDEX_ENDPOINT is required');
  }
  return createHttpVectorIndexProvider({
    endpoint,
    apiKeyProvider,
    allowInsecureHttp: env.NEXUS_KNOWLEDGE_VECTOR_INDEX_ALLOW_INSECURE_HTTP === 'true',
    timeoutMs: parseEnvironmentInteger(env.NEXUS_KNOWLEDGE_VECTOR_INDEX_TIMEOUT_MS, 30_000, 'NEXUS_KNOWLEDGE_VECTOR_INDEX_TIMEOUT_MS', 1),
    dimensions: parseOptionalEnvironmentInteger(env.NEXUS_KNOWLEDGE_VECTOR_INDEX_DIMENSIONS, 'NEXUS_KNOWLEDGE_VECTOR_INDEX_DIMENSIONS'),
    maxAttempts: parseEnvironmentInteger(env.NEXUS_KNOWLEDGE_VECTOR_INDEX_MAX_ATTEMPTS, 1, 'NEXUS_KNOWLEDGE_VECTOR_INDEX_MAX_ATTEMPTS', 1),
    retryDelayMs: parseEnvironmentInteger(env.NEXUS_KNOWLEDGE_VECTOR_INDEX_RETRY_DELAY_MS, 0, 'NEXUS_KNOWLEDGE_VECTOR_INDEX_RETRY_DELAY_MS', 0),
    maxRetryDelayMs: parseEnvironmentInteger(env.NEXUS_KNOWLEDGE_VECTOR_INDEX_MAX_RETRY_DELAY_MS, 30_000, 'NEXUS_KNOWLEDGE_VECTOR_INDEX_MAX_RETRY_DELAY_MS', 0),
    fetchImpl,
    sleepImpl
  });
}


function isRetryableEmbeddingStatus(status) {
  return status === 408 || status === 429 || status >= 500;
}

function getEmbeddingRetryDelay(response, retryDelayMs, maxRetryDelayMs) {
  const retryAfter = response.headers?.get?.('retry-after') ?? response.headers?.['retry-after'];
  let serverDelay = 0;
  if (typeof retryAfter === 'string' && retryAfter.trim().length > 0) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) {
      serverDelay = seconds * 1_000;
    } else {
      const retryAt = Date.parse(retryAfter);
      if (Number.isFinite(retryAt)) {
        serverDelay = Math.max(0, retryAt - Date.now());
      }
    }
  }
  return Math.min(Math.max(retryDelayMs, serverDelay), maxRetryDelayMs);
}

export function cosineSimilarity(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length || left.length === 0
    || left.some(value => typeof value !== 'number' || !Number.isFinite(value))
    || right.some(value => typeof value !== 'number' || !Number.isFinite(value))) {
    throw new TypeError('embedding vectors must be non-empty arrays of finite numbers with equal length');
  }
  const leftMagnitude = Math.sqrt(left.reduce((sum, value) => sum + value ** 2, 0));
  const rightMagnitude = Math.sqrt(right.reduce((sum, value) => sum + value ** 2, 0));
  if (leftMagnitude === 0 || rightMagnitude === 0) {
    return 0;
  }
  return left.reduce((sum, value, index) => sum + value * right[index], 0) / (leftMagnitude * rightMagnitude);
}

export function rankVectorResults(rows, queryEmbedding, limit) {
  return rows
    .filter(row => Array.isArray(row.embedding))
    .map(row => ({
      document: row.document,
      score: cosineSimilarity(queryEmbedding, row.embedding)
    }))
    .sort((left, right) => right.score - left.score || left.document.documentId.localeCompare(right.document.documentId))
    .slice(0, limit);
}

export function filterVectorCandidates(rows, { tenantId, principalId }) {
  if (!Array.isArray(rows)) {
    throw new TypeError('vector index results must be an array');
  }
  const documentIds = new Set();
  return rows.filter(row => {
    const document = row?.document;
    const allowed = document?.tenantId === tenantId
      && Array.isArray(document.allowedPrincipals)
      && (document.allowedPrincipals.length === 0 || document.allowedPrincipals.includes(principalId));
    if (!allowed || (document.documentId !== undefined && documentIds.has(document.documentId))) {
      return false;
    }
    if (document.documentId !== undefined) {
      documentIds.add(document.documentId);
    }
    return true;
  });
}

function validateVectorIndexCandidates(candidates, queryEmbedding, limit) {
  if (candidates.length > limit) {
    throw new Error(`Vector index returned ${candidates.length} candidates; expected at most ${limit}`);
  }
  for (const candidate of candidates) {
    const document = candidate?.document;
    if (document === null || typeof document !== 'object'
      || typeof document.tenantId !== 'string'
      || typeof document.documentId !== 'string'
      || document.documentId.length === 0
      || !Array.isArray(document.allowedPrincipals)
      || document.allowedPrincipals.some(principal => typeof principal !== 'string' || principal.length === 0)
      || !Array.isArray(candidate.embedding)
      || candidate.embedding.length !== queryEmbedding.length
      || candidate.embedding.length === 0
      || candidate.embedding.some(value => typeof value !== 'number' || !Number.isFinite(value))) {
      throw new Error('Vector index returned an invalid candidate');
    }
  }
}

function validateVectorIndexRequest({ tenantId, principalId, queryEmbedding, limit, dimensions }) {
  if (typeof tenantId !== 'string' || tenantId.length === 0) {
    throw new TypeError('vector index tenantId must be a non-empty string');
  }
  if (typeof principalId !== 'string' || principalId.length === 0) {
    throw new TypeError('vector index principalId must be a non-empty string');
  }
  if (!Array.isArray(queryEmbedding) || queryEmbedding.length === 0 || queryEmbedding.some(value => typeof value !== 'number' || !Number.isFinite(value))) {
    throw new TypeError('vector index queryEmbedding must be a non-empty array of finite numbers');
  }
  if (dimensions !== null && queryEmbedding.length !== dimensions) {
    throw new TypeError(`vector index queryEmbedding has ${queryEmbedding.length} dimensions; expected ${dimensions}`);
  }
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new TypeError('vector index limit must be a positive integer');
  }
}

function normalize(vector) {
  const magnitude = Math.sqrt(vector.reduce((sum, value) => sum + value ** 2, 0));
  return magnitude === 0 ? vector : vector.map(value => value / magnitude);
}

function parseOptionalEnvironmentInteger(value, name) {
  return value === undefined || value === '' ? null : parseEnvironmentInteger(value, null, name, 1);
}

function parseEnvironmentInteger(value, fallback, name, minimum) {
  if (value === undefined || value === '') {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < minimum) {
    throw new TypeError(`${name} must be an integer greater than or equal to ${minimum}`);
  }
  return parsed;
}
