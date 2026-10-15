import { createRetrievalContext } from './knowledge-retrieval.js';
import { createDeterministicEmbedding, rankVectorResults } from './knowledge-vector.js';

export class KnowledgeEngine {
  #documents = new Map();

  addDocument({ tenantId, documentId, version, title, content, allowedPrincipals = [] }) {
    validateDocument({ tenantId, documentId, version, title, content, allowedPrincipals });
    const key = documentKey(tenantId, documentId);
    const versions = this.#documents.get(key) ?? new Map();
    if (versions.has(version)) {
      throw new Error(`Knowledge document version already exists: ${documentId}@${version}`);
    }
    versions.set(version, {
      tenantId,
      documentId,
      version,
      title,
      content,
      allowedPrincipals: [...allowedPrincipals]
    });
    this.#documents.set(key, versions);
    return structuredClone(versions.get(version));
  }

  getDocument({ tenantId, documentId, principalId, version = null }) {
    validateAccess(tenantId, documentId, principalId);
    const versions = this.#documents.get(documentKey(tenantId, documentId));
    const document = version === null
      ? latestVersion(versions)
      : versions?.get(version);
    if (!document || !isAuthorized(document, principalId)) {
      return null;
    }
    return structuredClone(document);
  }

  search({ tenantId, query, principalId, limit = 10 }) {
    validateTenant(tenantId);
    validatePrincipal(principalId);
    if (typeof query !== 'string' || query.trim().length === 0) {
      throw new TypeError('query must be a non-empty string');
    }
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new TypeError('limit must be a positive integer');
    }
    const terms = tokenize(query);
    const results = [];
    for (const versions of this.#documents.values()) {
      const document = latestVersion(versions);
      if (!document || document.tenantId !== tenantId || !isAuthorized(document, principalId)) {
        continue;
      }
      const haystack = tokenize(`${document.title} ${document.content}`);
      const score = terms.reduce((total, term) => total + (haystack.includes(term) ? 1 : 0), 0);
      if (score > 0) {
        results.push({ document: structuredClone(document), score });
      }
    }
    return results
      .sort((left, right) => right.score - left.score || left.document.documentId.localeCompare(right.document.documentId))
      .slice(0, limit);
  }

  searchVector({ tenantId, query, principalId, limit = 10 }) {
    validateTenant(tenantId);
    validatePrincipal(principalId);
    if (typeof query !== 'string' || query.trim().length === 0) {
      throw new TypeError('query must be a non-empty string');
    }
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new TypeError('limit must be a positive integer');
    }
    const rows = [];
    for (const versions of this.#documents.values()) {
      const document = latestVersion(versions);
      if (document?.tenantId === tenantId && isAuthorized(document, principalId)) {
        rows.push({ document, embedding: createDeterministicEmbedding(`${document.title}\n${document.content}`) });
      }
    }
    return rankVectorResults(rows, createDeterministicEmbedding(query), limit);
  }

  retrieveContext({ tenantId, query, principalId, limit = 5, maxCharacters = 12_000 }) {
    return createRetrievalContext({
      query,
      results: this.search({ tenantId, query, principalId, limit }),
      maxCharacters
    });
  }
}

function latestVersion(versions) {
  if (!versions || versions.size === 0) {
    return null;
  }
  return [...versions.values()].sort((left, right) => right.version - left.version)[0];
}

function isAuthorized(document, principalId) {
  return document.allowedPrincipals.length === 0 || document.allowedPrincipals.includes(principalId);
}

function tokenize(value) {
  return value.toLowerCase().match(/[a-z0-9]+/g) ?? [];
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

function documentKey(tenantId, documentId) {
  return `${tenantId}:${documentId}`;
}