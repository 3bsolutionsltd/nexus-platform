import pg from 'pg';
import { createRetrievalContext } from './knowledge-retrieval.js';
import { createDeterministicEmbedding, createHttpEmbeddingProviderFromEnvironment, createHttpVectorIndexProviderFromEnvironment, filterVectorCandidates, rankVectorResults } from './knowledge-vector.js';

export class PostgresKnowledgeStore {
  #pool;
  #ready;

  constructor(connectionString = process.env.DATABASE_URL, { env = process.env, embeddingProvider = null, embeddingApiKeyProvider = null, vectorIndexApiKeyProvider = null, fetchImpl = globalThis.fetch, sleepImpl = delayMs => new Promise(resolve => setTimeout(resolve, delayMs)), expectedEmbeddingDimensions = parseOptionalEnvironmentInteger(env.NEXUS_KNOWLEDGE_EMBEDDING_DIMENSIONS), vectorIndex = null, vectorIndexOverfetch = parseEnvironmentInteger(env.NEXUS_KNOWLEDGE_VECTOR_INDEX_OVERFETCH, 2, 'NEXUS_KNOWLEDGE_VECTOR_INDEX_OVERFETCH') } = {}) {
    if (!connectionString) {
      throw new Error('DATABASE_URL is required for PostgresKnowledgeStore');
    }
    const resolvedEmbeddingProvider = embeddingProvider ?? (env.NEXUS_KNOWLEDGE_EMBEDDING_ENDPOINT
      ? createHttpEmbeddingProviderFromEnvironment({ env, apiKeyProvider: embeddingApiKeyProvider, fetchImpl, sleepImpl })
      : createDeterministicEmbedding);
    validateDimensions(expectedEmbeddingDimensions);
    if (env.NODE_ENV === 'production' && resolvedEmbeddingProvider === createDeterministicEmbedding) {
      throw new Error('production Knowledge stores require an explicit embeddingProvider');
    }
    const resolvedVectorIndex = vectorIndex ?? (env.NEXUS_KNOWLEDGE_VECTOR_INDEX_ENDPOINT
      ? { search: createHttpVectorIndexProviderFromEnvironment({ env, apiKeyProvider: vectorIndexApiKeyProvider, fetchImpl, sleepImpl }) }
      : null);
    if (resolvedVectorIndex !== null && typeof resolvedVectorIndex.search !== 'function') {
      throw new TypeError('vectorIndex must expose search');
    }
    if (!Number.isInteger(vectorIndexOverfetch) || vectorIndexOverfetch < 1 || vectorIndexOverfetch > 10) {
      throw new TypeError('vectorIndexOverfetch must be an integer between 1 and 10');
    }
    this.#pool = new pg.Pool({ connectionString });
    this.#embeddingProvider = resolvedEmbeddingProvider;
    this.#expectedEmbeddingDimensions = expectedEmbeddingDimensions;
    this.#vectorIndex = resolvedVectorIndex;
    this.#vectorIndexOverfetch = vectorIndexOverfetch;
    this.#ready = this.#verifySchema();
  }

  #embeddingProvider;
  #expectedEmbeddingDimensions;
  #vectorIndex;
  #vectorIndexOverfetch;

  async #verifySchema() {
    await this.#pool.query('SELECT 1 FROM nexus_schema_migrations LIMIT 1');
    await this.#pool.query('SELECT 1 FROM nexus_knowledge_documents LIMIT 1');
  }

  async addDocument(document) {
    validateDocument(document);
    await this.#ready;
    const embedding = validateEmbedding(await this.#embeddingProvider(`${document.title}\n${document.content}`), this.#expectedEmbeddingDimensions);
    const result = await this.#pool.query(
      `INSERT INTO nexus_knowledge_documents
         (tenant_id, document_id, version, title, content, allowed_principals, embedding)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING tenant_id, document_id, version, title, content, allowed_principals`,
      [document.tenantId, document.documentId, document.version, document.title, document.content, document.allowedPrincipals, embedding]
    );
    return mapDocument(result.rows[0]);
  }

  async getDocument({ tenantId, documentId, principalId, version = null }) {
    validateAccess(tenantId, documentId, principalId);
    await this.#ready;
    const result = await this.#pool.query(
      `SELECT tenant_id, document_id, version, title, content, allowed_principals
       FROM nexus_knowledge_documents
       WHERE tenant_id = $1
         AND document_id = $2
         AND ($4::integer IS NULL OR version = $4)
         AND ($3 = ANY(allowed_principals) OR cardinality(allowed_principals) = 0)
       ORDER BY version DESC
       LIMIT 1`,
      [tenantId, documentId, principalId, version]
    );
    return result.rowCount === 0 ? null : mapDocument(result.rows[0]);
  }

  async search({ tenantId, query, principalId, limit = 10 }) {
    validateTenant(tenantId);
    validatePrincipal(principalId);
    if (typeof query !== 'string' || query.trim().length === 0) {
      throw new TypeError('query must be a non-empty string');
    }
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new TypeError('limit must be a positive integer');
    }
    await this.#ready;
    const result = await this.#pool.query(
      `WITH latest AS (
         SELECT DISTINCT ON (document_id)
           tenant_id, document_id, version, title, content, allowed_principals, search_vector
         FROM nexus_knowledge_documents
         WHERE tenant_id = $1
         ORDER BY document_id, version DESC
       )
       SELECT tenant_id, document_id, version, title, content, allowed_principals,
              ts_rank(search_vector, plainto_tsquery('simple', $2)) AS score
       FROM latest
       WHERE search_vector @@ plainto_tsquery('simple', $2)
         AND ($3 = ANY(allowed_principals) OR cardinality(allowed_principals) = 0)
       ORDER BY score DESC, document_id
       LIMIT $4`,
      [tenantId, query, principalId, limit]
    );
    return result.rows.map(row => ({ document: mapDocument(row), score: Number(row.score) }));
  }

  async searchVector({ tenantId, query, principalId, limit = 10 }) {
    validateTenant(tenantId);
    validatePrincipal(principalId);
    if (typeof query !== 'string' || query.trim().length === 0) {
      throw new TypeError('query must be a non-empty string');
    }
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new TypeError('limit must be a positive integer');
    }
    await this.#ready;
    const queryEmbedding = validateEmbedding(await this.#embeddingProvider(query), this.#expectedEmbeddingDimensions);
    if (this.#vectorIndex) {
      const candidates = await this.#vectorIndex.search({
        tenantId,
        principalId,
        queryEmbedding,
        limit: limit * this.#vectorIndexOverfetch
      });
      return rankVectorResults(
        filterVectorCandidates(candidates, { tenantId, principalId }),
        queryEmbedding,
        limit
      );
    }
    const result = await this.#pool.query(
      `SELECT DISTINCT ON (document_id)
         tenant_id, document_id, version, title, content, allowed_principals, embedding
       FROM nexus_knowledge_documents
       WHERE tenant_id = $1 AND embedding IS NOT NULL
       ORDER BY document_id, version DESC`,
      [tenantId]
    );
    const rows = result.rows
      .filter(row => row.allowed_principals.length === 0 || row.allowed_principals.includes(principalId))
      .map(row => ({ document: mapDocument(row), embedding: validateEmbedding(row.embedding, this.#expectedEmbeddingDimensions) }));
    return rankVectorResults(rows, queryEmbedding, limit);
  }

  async retrieveContext({ tenantId, query, principalId, limit = 5, maxCharacters = 12_000 }) {
    return createRetrievalContext({
      query,
      results: await this.search({ tenantId, query, principalId, limit }),
      maxCharacters
    });
  }

  async ready() {
    await this.#ready;
    await this.#pool.query('SELECT 1');
  }

  async close() {
    await this.#pool.end();
  }
}

function mapDocument(row) {
  return {
    tenantId: row.tenant_id,
    documentId: row.document_id,
    version: row.version,
    title: row.title,
    content: row.content,
    allowedPrincipals: [...row.allowed_principals]
  };
}

function validateEmbedding(embedding, expectedDimensions = null) {
  if (!Array.isArray(embedding) || embedding.length === 0 || embedding.some(value => typeof value !== 'number' || !Number.isFinite(value))) {
    throw new TypeError('embedding must be a non-empty array of finite numbers');
  }
  if (expectedDimensions !== null && embedding.length !== expectedDimensions) {
    throw new TypeError(`embedding has ${embedding.length} dimensions; expected ${expectedDimensions}`);
  }
  return embedding;
}

function validateDimensions(dimensions) {
  if (dimensions !== null && (!Number.isInteger(dimensions) || dimensions <= 0)) {
    throw new TypeError('expectedEmbeddingDimensions must be a positive integer when configured');
  }
}

function parseEnvironmentInteger(value, fallback, name) {
  if (value === undefined || value === '') {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new TypeError(`${name} must be a positive integer`);
  }
  return parsed;
}

function parseOptionalEnvironmentInteger(value) {
  if (value === undefined || value === '') {
    return null;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new TypeError('NEXUS_KNOWLEDGE_EMBEDDING_DIMENSIONS must be a positive integer');
  }
  return parsed;
}

function validateDocument(document) {
  validateTenant(document.tenantId);
  if (typeof document.documentId !== 'string' || document.documentId.length === 0) {
    throw new TypeError('documentId must be a non-empty string');
  }
  if (!Number.isInteger(document.version) || document.version <= 0) {
    throw new TypeError('version must be a positive integer');
  }
  if (typeof document.title !== 'string' || document.title.length === 0) {
    throw new TypeError('title must be a non-empty string');
  }
  if (typeof document.content !== 'string' || document.content.length === 0) {
    throw new TypeError('content must be a non-empty string');
  }
  if (!Array.isArray(document.allowedPrincipals) || document.allowedPrincipals.some(principal => typeof principal !== 'string' || principal.length === 0)) {
    throw new TypeError('allowedPrincipals must contain non-empty strings');
  }
}

function validateAccess(tenantId, documentId, principalId) {
  validateTenant(tenantId);
  if (typeof documentId !== 'string' || documentId.length === 0) {
    throw new TypeError('documentId must be a non-empty string');
  }
  validatePrincipal(principalId);
}

function validateTenant(tenantId) {
  if (typeof tenantId !== 'string' || tenantId.length === 0) {
    throw new TypeError('tenantId must be a non-empty string');
  }
}

function validatePrincipal(principalId) {
  if (typeof principalId !== 'string' || principalId.length === 0) {
    throw new TypeError('principalId must be a non-empty string');
  }
}
