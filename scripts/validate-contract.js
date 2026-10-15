import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import SwaggerParser from '@apidevtools/swagger-parser';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const canonRoot = process.env.NEXUS_CANON_PATH || path.resolve(repositoryRoot, '../nexus-canon');
const openApiPath = path.join(canonRoot, '04-blueprint', 'schemas', 'core-engines-openapi.yaml');
const errorPayloadPath = path.join(canonRoot, '04-blueprint', 'schemas', 'error-payload.json');
const failures = [];

if (!fs.existsSync(openApiPath)) {
  failures.push(`Canon OpenAPI contract is missing: ${openApiPath}`);
} else {
  try {
    const document = await SwaggerParser.validate(openApiPath);
    const revocationOperation = document.paths?.['/v1/identity/token-revocations']?.post;
    if (!revocationOperation) {
      failures.push('Canon OpenAPI contract is missing POST /v1/identity/token-revocations');
    }
    if (revocationOperation?.['x-required-permission'] !== 'nexus:token-revocation:admin') {
      failures.push('Token revocation operation is missing its canonical admin permission');
    }
    const expectedRevocationErrors = {
      400: ['INVALID_REQUEST'],
      401: ['AUTHENTICATION_REQUIRED'],
      403: ['PERMISSION_DENIED'],
      422: ['ONTOLOGY_VIOLATION'],
      503: ['REVOCATION_UNAVAILABLE']
    };
    for (const [statusCode, errorCodes] of Object.entries(expectedRevocationErrors)) {
      const response = revocationOperation?.responses?.[statusCode];
      if (!response || JSON.stringify(response['x-error-codes']) !== JSON.stringify(errorCodes)) {
        failures.push(`Token revocation response ${statusCode} is missing its canonical error codes`);
      }
    }
  } catch (error) {
    failures.push(`Canon OpenAPI contract is invalid: ${error.message}`);
  }
}

if (!fs.existsSync(errorPayloadPath)) {
  failures.push(`Canon error payload schema is missing: ${errorPayloadPath}`);
} else {
  try {
    const errorSchema = JSON.parse(fs.readFileSync(errorPayloadPath, 'utf8'));
    const ajv = new Ajv({ allErrors: true });
    addFormats(ajv);
    const validateErrorPayload = ajv.compile(errorSchema);
    const validPayload = {
      error_code: 'INVALID_REQUEST',
      message: 'The request body is invalid',
      trace_id: 'trace-contract-001',
      timestamp: '2026-10-01T00:00:00.000Z',
      escalation_required: false
    };
    if (!validateErrorPayload(validPayload)) {
      failures.push(`Canon error payload sample is invalid: ${ajv.errorsText(validateErrorPayload.errors)}`);
    }
    const incompletePayload = { error_code: 'INVALID_REQUEST', message: 'The request body is invalid' };
    if (validateErrorPayload(incompletePayload)) {
      failures.push('Canon error payload schema accepts a payload without required metadata');
    }
  } catch (error) {
    failures.push(`Canon error payload schema is invalid: ${error.message}`);
  }
}

if (failures.length > 0) {
  console.error('Runtime contract validation failed');
  failures.forEach(failure => console.error(`- ${failure}`));
  process.exit(1);
}

console.log('Runtime contract validation passed: Canon OpenAPI is valid and the revocation operation is authorized.');
