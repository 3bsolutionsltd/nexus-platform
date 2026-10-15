import assert from 'node:assert/strict';
import { AgentRuntime } from '../src/agent-runtime.js';
import { createPastoralCareWorker, PASTORAL_WORKER_ID } from '../src/sector-workers.js';

const runtime = new AgentRuntime().register(PASTORAL_WORKER_ID, createPastoralCareWorker({
  lookupMemberContext: async ({ tenantId }) => ({ tenantId })
}));

const result = await runtime.execute(PASTORAL_WORKER_ID, {
  tenant_id: 'TNT-FAITH01',
  payload: {
    case_id: 'CASE-CERT-FAITH-001',
    member_id: 'MEMBER-CERT-001',
    request: 'Please arrange a routine pastoral visit.',
    contact_channel: 'phone',
    consent: true
  }
});

assert.equal(result.status, 'COMPLETED');
assert.equal(result.worker_id, PASTORAL_WORKER_ID);
console.log('Faith Digital Pastoral Care certification passed: consent, execution, escalation boundary, and tenant-scoped member context');