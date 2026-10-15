import assert from 'node:assert/strict';
import test from 'node:test';
import { AgentRuntime } from '../src/agent-runtime.js';
import { AgronomyWorkerValidationError, AGRONOMY_WORKER_ID, createAgronomyAdvisoryWorker, createFleetControllerWorker, createInventoryOperationsWorker, createPastoralCareWorker, FleetWorkerValidationError, FLEET_WORKER_ID, InventoryWorkerValidationError, INVENTORY_WORKER_ID, PastoralWorkerValidationError, PASTORAL_WORKER_ID } from '../src/sector-workers.js';

const payload = {
  case_id: 'CASE-FARM-001',
  crop: 'maize',
  location: 'district-7',
  observations: 'leaf spotting after sustained rainfall'
};

function createRuntime(lookupGuidance) {
  return new AgentRuntime().register(AGRONOMY_WORKER_ID, createAgronomyAdvisoryWorker({ lookupGuidance }));
}

const pastoralPayload = {
  case_id: 'CASE-FAITH-001',
  member_id: 'MEMBER-001',
  request: 'Please arrange a routine pastoral visit.',
  contact_channel: 'phone',
  consent: true
};

function createPastoralRuntime(lookupMemberContext) {
  return new AgentRuntime().register(PASTORAL_WORKER_ID, createPastoralCareWorker({ lookupMemberContext }));
}

const inventoryPayload = {
  case_id: 'CASE-SME-001',
  product_id: 'PRODUCT-001',
  supplier_id: 'SUPPLIER-001',
  stock_level: 4,
  reorder_point: 10
};

function createInventoryRuntime(lookupInventory) {
  return new AgentRuntime().register(INVENTORY_WORKER_ID, createInventoryOperationsWorker({ lookupInventory }));
}

const fleetPayload = {
  case_id: 'CASE-TRANS-001',
  trip_id: 'TRIP-001',
  vehicle_id: 'VEHICLE-001',
  driver_id: 'DRIVER-001',
  route_id: 'ROUTE-001'
};

function createFleetRuntime(lookupFleetContext) {
  return new AgentRuntime().register(FLEET_WORKER_ID, createFleetControllerWorker({ lookupFleetContext }));
}

test('agronomy worker executes approved guidance within the tenant boundary', async () => {
  const calls = [];
  const runtime = createRuntime(async request => {
    calls.push(request);
    return { tenantId: request.tenantId, confidence: 0.92, recommendation: 'Use the approved disease-management guidance.', sourceReferences: ['DOC-AG-001'] };
  });

  const result = await runtime.execute(AGRONOMY_WORKER_ID, { tenant_id: 'TNT-FARM0001', payload });

  assert.equal(result.status, 'COMPLETED');
  assert.equal(result.guidance.confidence, 0.92);
  assert.equal(calls[0].tenantId, 'TNT-FARM0001');
  assert.equal(calls[0].caseData.caseId, payload.case_id);
});

test('agronomy worker escalates low-confidence guidance', async () => {
  const runtime = createRuntime(async ({ tenantId }) => ({
    tenantId,
    confidence: 0.6,
    recommendation: 'Collect more field evidence before selecting an intervention.',
    sourceReferences: ['DOC-AG-002']
  }));

  const result = await runtime.execute(AGRONOMY_WORKER_ID, { tenant_id: 'TNT-FARM0001', payload });

  assert.equal(result.status, 'ESCALATED_TO_HUMAN');
  assert.equal(result.escalation, 'CHIEF_AGRONOMIST_REVIEW_REQUIRED');
});

test('agronomy worker rejects malformed cases before lookup', async () => {
  let lookupCalled = false;
  const runtime = createRuntime(async () => {
    lookupCalled = true;
    return null;
  });

  await assert.rejects(
    () => runtime.execute(AGRONOMY_WORKER_ID, { tenant_id: 'TNT-FARM0001', payload: { ...payload, observations: '' } }),
    error => error instanceof AgronomyWorkerValidationError && /observations is required/.test(error.message)
  );
  assert.equal(lookupCalled, false);
});

test('agronomy worker rejects guidance returned for another tenant', async () => {
  const runtime = createRuntime(async () => ({
    tenantId: 'TNT-OTHER01',
    confidence: 0.95,
    recommendation: 'This guidance is not tenant scoped.',
    sourceReferences: ['DOC-AG-003']
  }));

  await assert.rejects(
    () => runtime.execute(AGRONOMY_WORKER_ID, { tenant_id: 'TNT-FARM0001', payload }),
    error => error instanceof AgronomyWorkerValidationError && error.message === 'GUIDANCE_TENANT_MISMATCH'
  );
});

test('pastoral worker coordinates consented care within the tenant boundary', async () => {
  const calls = [];
  const runtime = createPastoralRuntime(async request => {
    calls.push(request);
    return { tenantId: request.tenantId };
  });

  const result = await runtime.execute(PASTORAL_WORKER_ID, { tenant_id: 'TNT-FAITH01', payload: pastoralPayload });

  assert.equal(result.status, 'COMPLETED');
  assert.equal(result.update.consent_recorded, true);
  assert.equal(calls[0].memberId, pastoralPayload.member_id);
});

test('pastoral worker escalates sensitive care requests', async () => {
  const runtime = createPastoralRuntime(async ({ tenantId }) => ({ tenantId }));

  const result = await runtime.execute(PASTORAL_WORKER_ID, {
    tenant_id: 'TNT-FAITH01',
    payload: { ...pastoralPayload, crisis: true }
  });

  assert.equal(result.status, 'ESCALATED_TO_HUMAN');
  assert.equal(result.escalation, 'PASTORAL_CARE_DIRECTOR_REVIEW_REQUIRED');
});

test('pastoral worker rejects missing consent before member lookup', async () => {
  let lookupCalled = false;
  const runtime = createPastoralRuntime(async () => {
    lookupCalled = true;
    return { tenantId: 'TNT-FAITH01' };
  });

  await assert.rejects(
    () => runtime.execute(PASTORAL_WORKER_ID, { tenant_id: 'TNT-FAITH01', payload: { ...pastoralPayload, consent: false } }),
    error => error instanceof PastoralWorkerValidationError && error.message === 'CONSENT_REQUIRED'
  );
  assert.equal(lookupCalled, false);
});

test('pastoral worker rejects member context returned for another tenant', async () => {
  const runtime = createPastoralRuntime(async () => ({ tenantId: 'TNT-OTHER01' }));

  await assert.rejects(
    () => runtime.execute(PASTORAL_WORKER_ID, { tenant_id: 'TNT-FAITH01', payload: pastoralPayload }),
    error => error instanceof PastoralWorkerValidationError && error.message === 'MEMBER_CONTEXT_TENANT_MISMATCH'
  );
});

test('inventory worker creates a human-approved low-stock draft within the tenant boundary', async () => {
  const calls = [];
  const runtime = createInventoryRuntime(async request => {
    calls.push(request);
    return { tenantId: request.tenantId };
  });

  const result = await runtime.execute(INVENTORY_WORKER_ID, { tenant_id: 'TNT-SME0001', payload: inventoryPayload });

  assert.equal(result.status, 'COMPLETED');
  assert.equal(result.update.action, 'DRAFT_PURCHASE_ORDER');
  assert.equal(result.update.approval_state, 'HUMAN_APPROVAL_REQUIRED');
  assert.equal(calls[0].productId, inventoryPayload.product_id);
});

test('inventory worker escalates material supplier or variance risk', async () => {
  const runtime = createInventoryRuntime(async ({ tenantId }) => ({ tenantId, supplierPriceIncrease: true }));

  const result = await runtime.execute(INVENTORY_WORKER_ID, { tenant_id: 'TNT-SME0001', payload: inventoryPayload });

  assert.equal(result.status, 'ESCALATED_TO_HUMAN');
  assert.equal(result.escalation, 'STORE_MANAGER_REVIEW_REQUIRED');
});

test('inventory worker rejects malformed stock data before lookup', async () => {
  let lookupCalled = false;
  const runtime = createInventoryRuntime(async () => {
    lookupCalled = true;
    return { tenantId: 'TNT-SME0001' };
  });

  await assert.rejects(
    () => runtime.execute(INVENTORY_WORKER_ID, { tenant_id: 'TNT-SME0001', payload: { ...inventoryPayload, stock_level: '4' } }),
    error => error instanceof InventoryWorkerValidationError && /stock_level and reorder_point must be numbers/.test(error.message)
  );
  assert.equal(lookupCalled, false);
});

test('inventory worker rejects inventory returned for another tenant', async () => {
  const runtime = createInventoryRuntime(async () => ({ tenantId: 'TNT-OTHER01' }));

  await assert.rejects(
    () => runtime.execute(INVENTORY_WORKER_ID, { tenant_id: 'TNT-SME0001', payload: inventoryPayload }),
    error => error instanceof InventoryWorkerValidationError && error.message === 'INVENTORY_TENANT_MISMATCH'
  );
});

test('fleet worker assigns an eligible routine trip within the tenant boundary', async () => {
  const calls = [];
  const runtime = createFleetRuntime(async request => {
    calls.push(request);
    return { tenantId: request.tenantId, vehicleEligible: true, driverEligible: true, routeAuthorized: true };
  });

  const result = await runtime.execute(FLEET_WORKER_ID, { tenant_id: 'TNT-TRANS0001', payload: fleetPayload });

  assert.equal(result.status, 'COMPLETED');
  assert.equal(result.update.action, 'ASSIGN_ROUTINE_TRIP');
  assert.equal(result.update.approval_state, 'NOT_REQUIRED');
  assert.equal(calls[0].routeId, fleetPayload.route_id);
});

test('fleet worker makes high-impact rerouting recommendation require human approval', async () => {
  const runtime = createFleetRuntime(async ({ tenantId }) => ({
    tenantId,
    vehicleEligible: true,
    driverEligible: true,
    routeAuthorized: true
  }));

  const result = await runtime.execute(FLEET_WORKER_ID, {
    tenant_id: 'TNT-TRANS0001',
    payload: { ...fleetPayload, request_reroute: true, route_change_impact: 'HIGH' }
  });

  assert.equal(result.status, 'ESCALATED_TO_HUMAN');
  assert.equal(result.update.action, 'RECOMMEND_REROUTE');
  assert.equal(result.update.approval_state, 'HUMAN_APPROVAL_REQUIRED');
  assert.equal(result.escalation, 'OPERATIONS_MANAGER_REVIEW_REQUIRED');
});

test('fleet worker escalates safety or service disruptions', async () => {
  const runtime = createFleetRuntime(async ({ tenantId }) => ({
    tenantId,
    vehicleEligible: true,
    driverEligible: true,
    routeAuthorized: true,
    vehicleBreakdown: true
  }));

  const result = await runtime.execute(FLEET_WORKER_ID, { tenant_id: 'TNT-TRANS0001', payload: fleetPayload });

  assert.equal(result.status, 'ESCALATED_TO_HUMAN');
  assert.equal(result.escalation, 'OPERATIONS_MANAGER_REVIEW_REQUIRED');
});

test('fleet worker rejects an ineligible vehicle before dispatch', async () => {
  const runtime = createFleetRuntime(async ({ tenantId }) => ({
    tenantId,
    vehicleEligible: false,
    driverEligible: true,
    routeAuthorized: true
  }));

  await assert.rejects(
    () => runtime.execute(FLEET_WORKER_ID, { tenant_id: 'TNT-TRANS0001', payload: fleetPayload }),
    error => error instanceof FleetWorkerValidationError && error.message === 'DISPATCH_ELIGIBILITY_FAILED'
  );
});

test('fleet worker rejects ineligible dispatch context and cross-tenant context', async () => {
  let lookupCalled = false;
  const runtime = createFleetRuntime(async () => {
    lookupCalled = true;
    return { tenantId: 'TNT-OTHER01', vehicleEligible: false, driverEligible: true, routeAuthorized: true };
  });

  await assert.rejects(
    () => runtime.execute(FLEET_WORKER_ID, { tenant_id: 'TNT-TRANS0001', payload: fleetPayload }),
    error => error instanceof FleetWorkerValidationError && error.message === 'FLEET_CONTEXT_TENANT_MISMATCH'
  );
  assert.equal(lookupCalled, true);
});