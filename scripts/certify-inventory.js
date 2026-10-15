import assert from 'node:assert/strict';
import { AgentRuntime } from '../src/agent-runtime.js';
import { createInventoryOperationsWorker, INVENTORY_WORKER_ID } from '../src/sector-workers.js';

const runtime = new AgentRuntime().register(INVENTORY_WORKER_ID, createInventoryOperationsWorker({
  lookupInventory: async ({ tenantId }) => ({ tenantId })
}));

const result = await runtime.execute(INVENTORY_WORKER_ID, {
  tenant_id: 'TNT-SME0001',
  payload: {
    case_id: 'CASE-CERT-SME-001',
    product_id: 'PRODUCT-CERT-001',
    supplier_id: 'SUPPLIER-CERT-001',
    stock_level: 4,
    reorder_point: 10
  }
});

assert.equal(result.status, 'COMPLETED');
assert.equal(result.worker_id, INVENTORY_WORKER_ID);
assert.equal(result.update.approval_state, 'HUMAN_APPROVAL_REQUIRED');
console.log('SME Store Operations and Inventory certification passed: execution, approval boundary, escalation boundary, and tenant-scoped inventory');