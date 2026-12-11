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
const executionRecordPath = path.join(canonRoot, '04-blueprint', 'schemas', 'execution-record.schema.json');
const revocationRequestPath = path.join(canonRoot, '04-blueprint', 'schemas', 'token-revocation-request.schema.json');
const failures = [];

if (!fs.existsSync(openApiPath)) {
  failures.push(`Canon OpenAPI contract is missing: ${openApiPath}`);
} else {
  try {
    const document = await SwaggerParser.validate(openApiPath);
    const requiredOperations = [
      ['/v1/identity/authenticate', 'post'],
      ['/v1/identity/token-revocations', 'post'],
      ['/v1/orchestration/dispatch', 'post'],
      ['/v1/executions/{execution_id}', 'get'],
      ['/health', 'get'],
      ['/ready', 'get']
    ];
    for (const [routePath, method] of requiredOperations) {
      if (!document.paths?.[routePath]?.[method]) {
        failures.push(`Canon OpenAPI contract is missing ${method.toUpperCase()} ${routePath}`);
      }
    }

    const revocationOperation = document.paths?.['/v1/identity/token-revocations']?.post;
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

const ajv = new Ajv({ allErrors: true });
addFormats(ajv);

if (!fs.existsSync(errorPayloadPath)) {
  failures.push(`Canon error payload schema is missing: ${errorPayloadPath}`);
} else {
  try {
    const errorSchema = JSON.parse(fs.readFileSync(errorPayloadPath, 'utf8'));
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

if (!fs.existsSync(executionRecordPath)) {
  failures.push(`Canon execution record schema is missing: ${executionRecordPath}`);
} else {
  try {
    const executionSchema = JSON.parse(fs.readFileSync(executionRecordPath, 'utf8'));
    const validateExecutionRecord = ajv.compile(executionSchema);
    const validRecord = {
      execution_id: 'EXE-00000001',
      worker_id: 'DW-AMIS-REGISTRAR-01',
      worker_version: '1.3.0',
      tenant_id: 'TNT-AMIS0001',
      idempotency_key: 'idem-contract-001',
      state: 'completed',
      started_at: '2026-10-01T00:00:00.000Z',
      completed_at: '2026-10-01T00:00:01.000Z',
      input_references: ['REQ-001'],
      validation_results: ['verified'],
      process_version: 'enrollment-rules-1.0.0',
      output_references: ['ENR-001'],
      delivery_status: 'delivered',
      accountable_human_role: 'Academic Registrar',
      approvals: [],
      warnings: [],
      escalations: [],
      failures: [],
      retry_of: null
    };
    if (!validateExecutionRecord(validRecord)) {
      failures.push(`Canon execution record sample is invalid: ${ajv.errorsText(validateExecutionRecord.errors)}`);
    }
    if (validateExecutionRecord({ ...validRecord, tenant_id: 'bad-tenant' })) {
      failures.push('Canon execution record schema accepts malformed tenant_id');
    }
  } catch (error) {
    failures.push(`Canon execution record schema is invalid: ${error.message}`);
  }
}

if (!fs.existsSync(revocationRequestPath)) {
  failures.push(`Canon revocation request schema is missing: ${revocationRequestPath}`);
} else {
  try {
    const revocationSchema = JSON.parse(fs.readFileSync(revocationRequestPath, 'utf8'));
    const validateRevocationRequest = ajv.compile(revocationSchema);
    if (!validateRevocationRequest({ token_id: 'tok-001', reason: 'rotation', expires_at: '2026-12-31T00:00:00.000Z' })) {
      failures.push(`Canon revocation request sample is invalid: ${ajv.errorsText(validateRevocationRequest.errors)}`);
    }
    if (validateRevocationRequest({ token_id: 'tok-001', reason: 'rotation', revoked_by: 'spoofed-admin' })) {
      failures.push('Canon revocation request schema accepts unexpected revoked_by property');
    }
  } catch (error) {
    failures.push(`Canon revocation request schema is invalid: ${error.message}`);
  }
}

if (failures.length > 0) {
  console.error('Runtime contract validation failed');
  failures.forEach(failure => console.error(`- ${failure}`));
  process.exit(1);
}

console.log('Runtime contract validation passed: Canon OpenAPI is valid and the revocation operation is authorized.');
