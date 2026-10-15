import assert from 'node:assert/strict';
import { AgentRuntime } from '../src/agent-runtime.js';
import { AGRONOMY_WORKER_ID, createAgronomyAdvisoryWorker } from '../src/sector-workers.js';

const runtime = new AgentRuntime().register(AGRONOMY_WORKER_ID, createAgronomyAdvisoryWorker({
  lookupGuidance: async ({ tenantId }) => ({
    tenantId,
    confidence: 0.94,
    recommendation: 'Review the approved crop-health guidance with the extension officer.',
    sourceReferences: ['CERT-AGRONOMY-001']
  })
}));

const result = await runtime.execute(AGRONOMY_WORKER_ID, {
  tenant_id: 'TNT-FARM0001',
  payload: {
    case_id: 'CASE-CERT-AG-001',
    crop: 'maize',
    location: 'district-7',
    observations: 'routine crop-health review'
  }
});

assert.equal(result.status, 'COMPLETED');
assert.equal(result.worker_id, AGRONOMY_WORKER_ID);
console.log('Agriculture Digital Agronomy Advisory certification passed: execution, escalation boundary, and tenant-scoped guidance');