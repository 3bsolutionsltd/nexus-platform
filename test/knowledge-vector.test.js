import assert from 'node:assert/strict';
import test from 'node:test';
import { createHttpEmbeddingProvider, createHttpEmbeddingProviderFromEnvironment, createHttpVectorIndexProvider, createHttpVectorIndexProviderFromEnvironment, filterVectorCandidates, rankVectorResults } from '../src/knowledge-vector.js';

test('vector index candidates remain tenant- and principal-scoped before ranking', () => {
  const candidates = filterVectorCandidates([
    { document: { tenantId: 'tenant-a', allowedPrincipals: [] }, embedding: [1, 0] },
    { document: { tenantId: 'tenant-a', allowedPrincipals: ['worker-a'] }, embedding: [0, 1] },
    { document: { tenantId: 'tenant-a', allowedPrincipals: ['worker-b'] }, embedding: [1, 1] },
    { document: { tenantId: 'tenant-b', allowedPrincipals: [] }, embedding: [1, 1] }
  ], { tenantId: 'tenant-a', principalId: 'worker-a' });

  assert.equal(candidates.length, 2);
  assert.ok(candidates.every(candidate => candidate.document.tenantId === 'tenant-a'));
  assert.ok(candidates.some(candidate => candidate.document.allowedPrincipals.includes('worker-a')));
});

test('vector index candidates deduplicate stable document identities before ranking', () => {
  const candidates = filterVectorCandidates([
    { document: { tenantId: 'tenant-a', documentId: 'doc-1', allowedPrincipals: [] }, embedding: [1, 0] },
    { document: { tenantId: 'tenant-a', documentId: 'doc-1', allowedPrincipals: [] }, embedding: [0, 1] },
    { document: { tenantId: 'tenant-a', documentId: 'doc-2', allowedPrincipals: [] }, embedding: [1, 1] }
  ], { tenantId: 'tenant-a', principalId: 'worker-a' });

  assert.deepEqual(candidates.map(candidate => candidate.document.documentId), ['doc-1', 'doc-2']);
});

test('vector ranking rejects non-finite in-memory embeddings', () => {
  assert.throws(
    () => rankVectorResults([
      { document: { documentId: 'doc-1' }, embedding: [Number.NaN, 1] }
    ], [1, 0], 1),
    /finite numbers/
  );
});

test('HTTP embedding provider sends input and accepts provider vectors', async () => {
  const calls = [];
  const provider = createHttpEmbeddingProvider({
    endpoint: 'https://embeddings.example.test/v1/embeddings',
    apiKey: 'test-only-key',
    dimensions: 2,
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return { ok: true, status: 200, json: async () => ({ data: [{ embedding: [0.25, 0.75] }] }) };
    }
  });

  assert.deepEqual(await provider('academic policy'), [0.25, 0.75]);
  assert.equal(calls[0].url, 'https://embeddings.example.test/v1/embeddings');
  assert.equal(calls[0].options.headers.authorization, 'Bearer test-only-key');
  assert.deepEqual(JSON.parse(calls[0].options.body), { input: 'academic policy' });
});

test('HTTP embedding provider includes an optional model identifier', async () => {
  let requestBody;
  const provider = createHttpEmbeddingProvider({
    endpoint: 'https://embeddings.example.test/v1/embeddings',
    model: 'managed-embed-v1',
    fetchImpl: async (_url, options) => {
      requestBody = JSON.parse(options.body);
      return { ok: true, status: 200, json: async () => ({ embedding: [0.5, 0.5] }) };
    }
  });

  assert.deepEqual(await provider('academic policy'), [0.5, 0.5]);
  assert.deepEqual(requestBody, { input: 'academic policy', model: 'managed-embed-v1' });
  assert.deepEqual(await provider.healthCheck(), { status: 'ready', dimensions: 2, model: 'managed-embed-v1' });
});

test('HTTP embedding provider rejects a conflicting returned model', async () => {
  const provider = createHttpEmbeddingProvider({
    endpoint: 'https://embeddings.example.test/v1/embeddings',
    model: 'managed-embed-v1',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ model: 'unexpected-model', embedding: [0.5, 0.5] })
    })
  });

  await assert.rejects(
    () => provider('academic policy'),
    /returned model unexpected-model; expected managed-embed-v1/
  );
});

test('HTTP embedding provider resolves credentials per embedding call', async () => {
  const headers = [];
  let resolutions = 0;
  const provider = createHttpEmbeddingProvider({
    endpoint: 'https://embeddings.example.test/v1/embeddings',
    apiKeyProvider: async () => {
      resolutions += 1;
      return `managed-key-${resolutions}`;
    },
    fetchImpl: async (_url, options) => {
      headers.push(options.headers.authorization);
      return { ok: true, status: 200, json: async () => ({ embedding: [0.5, 0.5] }) };
    }
  });

  await provider('first');
  await provider('second');
  assert.deepEqual(headers, ['Bearer managed-key-1', 'Bearer managed-key-2']);
});

test('HTTP embedding provider exposes a health check with vector metadata', async () => {
  const inputs = [];
  const provider = createHttpEmbeddingProvider({
    endpoint: 'https://embeddings.example.test/v1/embeddings',
    dimensions: 2,
    fetchImpl: async (_url, options) => {
      inputs.push(JSON.parse(options.body).input);
      return { ok: true, status: 200, json: async () => ({ embedding: [0.5, 0.5] }) };
    }
  });

  assert.deepEqual(await provider.healthCheck(), { status: 'ready', dimensions: 2 });
  assert.deepEqual(inputs, ['nexus-embedding-health-check']);
});

test('HTTP embedding provider requires HTTPS unless insecure transport is explicit', async () => {
  assert.throws(
    () => createHttpEmbeddingProvider({ endpoint: 'http://embeddings.example.test/v1/embeddings' }),
    /must use HTTPS/
  );
  assert.doesNotThrow(() => createHttpEmbeddingProvider({
    endpoint: 'http://embeddings.example.test/v1/embeddings',
    allowInsecureHttp: true,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ embedding: [0.5, 0.5] }) })
  }));
});

test('HTTP embedding provider rejects failed and malformed responses', async () => {
  const failed = createHttpEmbeddingProvider({
    endpoint: 'https://embeddings.example.test/v1/embeddings',
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) })
  });
  await assert.rejects(() => failed('policy'), /status 503/);

  const malformed = createHttpEmbeddingProvider({
    endpoint: 'https://embeddings.example.test/v1/embeddings',
    dimensions: 2,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ embedding: ['bad'] }) })
  });
  await assert.rejects(() => malformed('policy'), /invalid vector/);

  const wrongDimensions = createHttpEmbeddingProvider({
    endpoint: 'https://embeddings.example.test/v1/embeddings',
    dimensions: 2,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ embedding: [0.5] }) })
  });
  await assert.rejects(() => wrongDimensions('policy'), /expected 2/);
});

test('HTTP embedding provider retries transient upstream failures within its attempt limit', async () => {
  let attempts = 0;
  const provider = createHttpEmbeddingProvider({
    endpoint: 'https://embeddings.example.test/v1/embeddings',
    maxAttempts: 2,
    fetchImpl: async () => {
      attempts += 1;
      return attempts === 1
        ? { ok: false, status: 503, json: async () => ({}) }
        : { ok: true, status: 200, json: async () => ({ embedding: [0.5, 0.5] }) };
    }
  });

  assert.deepEqual(await provider('policy'), [0.5, 0.5]);
  assert.equal(attempts, 2);
});

test('HTTP embedding provider honors a capped Retry-After delay', async () => {
  let attempts = 0;
  const delays = [];
  const provider = createHttpEmbeddingProvider({
    endpoint: 'https://embeddings.example.test/v1/embeddings',
    maxAttempts: 2,
    retryDelayMs: 100,
    maxRetryDelayMs: 250,
    sleepImpl: async delay => delays.push(delay),
    fetchImpl: async () => {
      attempts += 1;
      return attempts === 1
        ? { ok: false, status: 429, headers: { 'retry-after': '1' }, json: async () => ({}) }
        : { ok: true, status: 200, headers: {}, json: async () => ({ embedding: [0.5, 0.5] }) };
    }
  });

  assert.deepEqual(await provider('policy'), [0.5, 0.5]);
  assert.deepEqual(delays, [250]);
});

test('HTTP embedding provider retries transient transport failures', async () => {
  let attempts = 0;
  const provider = createHttpEmbeddingProvider({
    endpoint: 'https://embeddings.example.test/v1/embeddings',
    maxAttempts: 2,
    fetchImpl: async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('connection reset');
      }
      return { ok: true, status: 200, json: async () => ({ embedding: [0.5, 0.5] }) };
    }
  });

  assert.deepEqual(await provider('policy'), [0.5, 0.5]);
  assert.equal(attempts, 2);
});

test('HTTP embedding provider aborts requests that exceed its timeout', async () => {
  const provider = createHttpEmbeddingProvider({
    endpoint: 'https://embeddings.example.test/v1/embeddings',
    timeoutMs: 5,
    fetchImpl: async (_url, options) => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    })
  });

  await assert.rejects(() => provider('policy'), /timed out after 5ms/);
});

test('HTTP embedding provider can be configured from environment without reading credentials', async () => {
  const requests = [];
  const provider = createHttpEmbeddingProviderFromEnvironment({
    env: {
      NEXUS_KNOWLEDGE_EMBEDDING_ENDPOINT: 'http://embeddings.example.test/v1/embeddings',
      NEXUS_KNOWLEDGE_EMBEDDING_MODEL: 'managed-embed-v1',
      NEXUS_KNOWLEDGE_EMBEDDING_ALLOW_INSECURE_HTTP: 'true',
      NEXUS_KNOWLEDGE_EMBEDDING_DIMENSIONS: '2',
      NEXUS_KNOWLEDGE_EMBEDDING_TIMEOUT_MS: '25',
      NEXUS_KNOWLEDGE_EMBEDDING_MAX_ATTEMPTS: '2'
    },
    apiKeyProvider: async () => 'managed-key',
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return { ok: true, status: 200, json: async () => ({ embedding: [0.5, 0.5] }) };
    }
  });

  assert.deepEqual(await provider('policy'), [0.5, 0.5]);
  assert.equal(requests[0].options.headers.authorization, 'Bearer managed-key');
  assert.equal(JSON.parse(requests[0].options.body).model, 'managed-embed-v1');
});

test('HTTP embedding provider environment configuration requires an endpoint and valid integers', () => {
  assert.throws(() => createHttpEmbeddingProviderFromEnvironment({ env: {} }), /ENDPOINT is required/);
  assert.throws(() => createHttpEmbeddingProviderFromEnvironment({
    env: { NEXUS_KNOWLEDGE_EMBEDDING_ENDPOINT: 'https://embeddings.example.test', NEXUS_KNOWLEDGE_EMBEDDING_MAX_ATTEMPTS: 'zero' }
  }), /MAX_ATTEMPTS must be an integer/);
});

test('HTTP vector index provider sends tenant-scoped search requests with resolved credentials', async () => {
  let request;
  let resolutions = 0;
  const provider = createHttpVectorIndexProvider({
    endpoint: 'https://vectors.example.test/query',
    apiKeyProvider: async () => `vector-key-${++resolutions}`,
    fetchImpl: async (_url, options) => {
      request = { options, body: JSON.parse(options.body) };
      return { ok: true, status: 200, json: async () => ({ data: [{ document: { tenantId: 'tenant-a', documentId: 'indexed', allowedPrincipals: [] }, embedding: [1, 0] }] }) };
    }
  });

  const results = await provider({ tenantId: 'tenant-a', principalId: 'worker-a', queryEmbedding: [1, 0], limit: 3 });

  assert.equal(resolutions, 1);
  assert.equal(request.options.headers.authorization, 'Bearer vector-key-1');
  assert.deepEqual(request.body, {
    tenant_id: 'tenant-a',
    principal_id: 'worker-a',
    query_embedding: [1, 0],
    limit: 3
  });
  assert.equal(results.length, 1);
});

test('HTTP vector index provider exposes an authenticated health check', async () => {
  const requests = [];
  const provider = createHttpVectorIndexProvider({
    endpoint: 'https://vectors.example.test/query',
    apiKeyProvider: async () => 'health-key',
    dimensions: 2,
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return { ok: true, status: 200, json: async () => ({ dimensions: 2 }) };
    }
  });

  assert.deepEqual(await provider.healthCheck(), { status: 'ready', dimensions: 2 });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].options.method, 'GET');
  assert.equal(requests[0].options.headers.authorization, 'Bearer health-key');
});

test('HTTP vector index provider rejects incompatible health dimensions', async () => {
  const provider = createHttpVectorIndexProvider({
    endpoint: 'https://vectors.example.test/query',
    dimensions: 2,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ dimensions: 3 }) })
  });

  await assert.rejects(
    () => provider.healthCheck(),
    /returned 3 dimensions; expected 2/
  );
});

test('HTTP vector index provider health check fails closed on upstream errors', async () => {
  const provider = createHttpVectorIndexProvider({
    endpoint: 'https://vectors.example.test/query',
    fetchImpl: async () => ({ ok: false, status: 503 })
  });

  await assert.rejects(() => provider.healthCheck(), /health check failed with status 503/);
});

test('HTTP vector index provider retries transient health failures within its attempt limit', async () => {
  let attempts = 0;
  const provider = createHttpVectorIndexProvider({
    endpoint: 'https://vectors.example.test/query',
    maxAttempts: 2,
    retryDelayMs: 25,
    sleepImpl: async () => {},
    fetchImpl: async () => {
      attempts += 1;
      return attempts === 1
        ? { ok: false, status: 503 }
        : { ok: true, status: 200 };
    }
  });

  assert.deepEqual(await provider.healthCheck(), { status: 'ready', dimensions: null });
  assert.equal(attempts, 2);
});

test('HTTP vector index provider retries transient health transport failures', async () => {
  let attempts = 0;
  const provider = createHttpVectorIndexProvider({
    endpoint: 'https://vectors.example.test/query',
    maxAttempts: 2,
    fetchImpl: async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('connection reset');
      }
      return { ok: true, status: 200 };
    }
  });

  assert.deepEqual(await provider.healthCheck(), { status: 'ready', dimensions: null });
  assert.equal(attempts, 2);
});

test('HTTP vector index provider caps health Retry-After delays', async () => {
  let attempts = 0;
  const delays = [];
  const provider = createHttpVectorIndexProvider({
    endpoint: 'https://vectors.example.test/query',
    maxAttempts: 2,
    retryDelayMs: 100,
    maxRetryDelayMs: 250,
    sleepImpl: async delay => delays.push(delay),
    fetchImpl: async () => {
      attempts += 1;
      return attempts === 1
        ? { ok: false, status: 429, headers: { 'retry-after': '1' } }
        : { ok: true, status: 200 };
    }
  });

  assert.deepEqual(await provider.healthCheck(), { status: 'ready', dimensions: null });
  assert.deepEqual(delays, [250]);
});

test('HTTP vector index provider rejects malformed search requests before transport', async () => {
  let calls = 0;
  const provider = createHttpVectorIndexProvider({
    endpoint: 'https://vectors.example.test/query',
    fetchImpl: async () => {
      calls += 1;
      return { ok: true, status: 200, json: async () => ({ results: [] }) };
    }
  });

  await assert.rejects(
    () => provider({ tenantId: '', principalId: 'worker-a', queryEmbedding: [1, 0], limit: 1 }),
    /tenantId must be a non-empty string/
  );
  await assert.rejects(
    () => provider({ tenantId: 'tenant-a', principalId: '', queryEmbedding: [1, 0], limit: 1 }),
    /principalId must be a non-empty string/
  );
  await assert.rejects(
    () => provider({ tenantId: 'tenant-a', principalId: 'worker-a', queryEmbedding: [1, Number.NaN], limit: 1 }),
    /queryEmbedding must be a non-empty array of finite numbers/
  );
  await assert.rejects(
    () => provider({ tenantId: 'tenant-a', principalId: 'worker-a', queryEmbedding: [1, 0], limit: 0 }),
    /limit must be a positive integer/
  );
  assert.equal(calls, 0);
});

test('HTTP vector index provider enforces a configured embedding dimension', async () => {
  let calls = 0;
  const provider = createHttpVectorIndexProvider({
    endpoint: 'https://vectors.example.test/query',
    dimensions: 2,
    fetchImpl: async () => {
      calls += 1;
      return { ok: true, status: 200, json: async () => ({ results: [] }) };
    }
  });

  await assert.rejects(
    () => provider({ tenantId: 'tenant-a', principalId: 'worker-a', queryEmbedding: [1], limit: 1 }),
    /queryEmbedding has 1 dimensions; expected 2/
  );
  assert.equal(calls, 0);
});

test('HTTP vector index provider enforces HTTPS, response shape, and timeout', async () => {
  assert.throws(
    () => createHttpVectorIndexProvider({ endpoint: 'http://vectors.example.test/query' }),
    /must use HTTPS/
  );
  const malformed = createHttpVectorIndexProvider({
    endpoint: 'https://vectors.example.test/query',
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ data: {} }) })
  });
  await assert.rejects(() => malformed({ tenantId: 'tenant-a', principalId: 'worker-a', queryEmbedding: [1], limit: 1 }), /invalid result set/);

  const timedOut = createHttpVectorIndexProvider({
    endpoint: 'https://vectors.example.test/query',
    timeoutMs: 5,
    fetchImpl: async (_url, options) => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    })
  });
  await assert.rejects(() => timedOut({ tenantId: 'tenant-a', principalId: 'worker-a', queryEmbedding: [1], limit: 1 }), /timed out after 5ms/);
});

test('HTTP vector index provider rejects malformed or dimension-mismatched candidates', async () => {
  const malformed = createHttpVectorIndexProvider({
    endpoint: 'https://vectors.example.test/query',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ results: [{ document: { tenantId: 'tenant-a', allowedPrincipals: [] }, embedding: ['bad'] }] })
    })
  });
  await assert.rejects(
    () => malformed({ tenantId: 'tenant-a', principalId: 'worker-a', queryEmbedding: [1], limit: 1 }),
    /invalid candidate/
  );

  const mismatched = createHttpVectorIndexProvider({
    endpoint: 'https://vectors.example.test/query',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ results: [{ document: { tenantId: 'tenant-a', allowedPrincipals: [] }, embedding: [1, 0] }] })
    })
  });
  await assert.rejects(
    () => mismatched({ tenantId: 'tenant-a', principalId: 'worker-a', queryEmbedding: [1], limit: 1 }),
    /invalid candidate/
  );

  const missingDocumentId = createHttpVectorIndexProvider({
    endpoint: 'https://vectors.example.test/query',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ results: [{ document: { tenantId: 'tenant-a', allowedPrincipals: [] }, embedding: [1] }] })
    })
  });
  await assert.rejects(
    () => missingDocumentId({ tenantId: 'tenant-a', principalId: 'worker-a', queryEmbedding: [1], limit: 1 }),
    /invalid candidate/
  );
});

test('HTTP vector index provider rejects malformed allowed principals', async () => {
  const provider = createHttpVectorIndexProvider({
    endpoint: 'https://vectors.example.test/query',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ results: [{ document: { tenantId: 'tenant-a', documentId: 'indexed', allowedPrincipals: [''] }, embedding: [1] }] })
    })
  });

  await assert.rejects(
    () => provider({ tenantId: 'tenant-a', principalId: 'worker-a', queryEmbedding: [1], limit: 1 }),
    /invalid candidate/
  );
});

test('HTTP vector index provider rejects responses larger than the requested limit', async () => {
  const provider = createHttpVectorIndexProvider({
    endpoint: 'https://vectors.example.test/query',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ results: [
        { document: { tenantId: 'tenant-a', documentId: 'first', allowedPrincipals: [] }, embedding: [1] },
        { document: { tenantId: 'tenant-a', documentId: 'second', allowedPrincipals: [] }, embedding: [1] }
      ] })
    })
  });

  await assert.rejects(
    () => provider({ tenantId: 'tenant-a', principalId: 'worker-a', queryEmbedding: [1], limit: 1 }),
    /returned 2 candidates; expected at most 1/
  );
});

test('HTTP vector index provider supports environment configuration without reading credentials', async () => {
  let request;
  const provider = createHttpVectorIndexProviderFromEnvironment({
    env: {
      NEXUS_KNOWLEDGE_VECTOR_INDEX_ENDPOINT: 'http://vectors.example.test/query',
      NEXUS_KNOWLEDGE_VECTOR_INDEX_ALLOW_INSECURE_HTTP: 'true',
      NEXUS_KNOWLEDGE_VECTOR_INDEX_DIMENSIONS: '1',
      NEXUS_KNOWLEDGE_VECTOR_INDEX_TIMEOUT_MS: '25'
    },
    apiKeyProvider: async () => 'managed-vector-key',
    fetchImpl: async (_url, options) => {
      request = options;
      return { ok: true, status: 200, json: async () => ({ results: [] }) };
    }
  });

  assert.deepEqual(await provider({ tenantId: 'tenant-a', principalId: 'worker-a', queryEmbedding: [1], limit: 1 }), []);
  assert.equal(request.headers.authorization, 'Bearer managed-vector-key');
});

test('HTTP vector index provider retries transient failures with capped Retry-After delays', async () => {
  let attempts = 0;
  const delays = [];
  const provider = createHttpVectorIndexProvider({
    endpoint: 'https://vectors.example.test/query',
    maxAttempts: 2,
    retryDelayMs: 100,
    maxRetryDelayMs: 250,
    sleepImpl: async delay => delays.push(delay),
    fetchImpl: async () => {
      attempts += 1;
      return attempts === 1
        ? { ok: false, status: 429, headers: { 'retry-after': '1' }, json: async () => ({}) }
        : { ok: true, status: 200, headers: {}, json: async () => ({ results: [] }) };
    }
  });

  assert.deepEqual(await provider({ tenantId: 'tenant-a', principalId: 'worker-a', queryEmbedding: [1], limit: 1 }), []);
  assert.equal(attempts, 2);
  assert.deepEqual(delays, [250]);
});