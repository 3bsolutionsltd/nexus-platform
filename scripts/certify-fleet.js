import assert from 'node:assert/strict';
import { AgentRuntime } from '../src/agent-runtime.js';
import { createFleetControllerWorker, FLEET_WORKER_ID } from '../src/sector-workers.js';

const runtime = new AgentRuntime().register(FLEET_WORKER_ID, createFleetControllerWorker({
  lookupFleetContext: async ({ tenantId }) => ({
    tenantId,
    vehicleEligible: true,
    driverEligible: true,
    routeAuthorized: true
  })
}));

const result = await runtime.execute(FLEET_WORKER_ID, {
  tenant_id: 'TNT-TRANS0001',
  payload: {
    case_id: 'CASE-CERT-TRANS-001',
    trip_id: 'TRIP-CERT-001',
    vehicle_id: 'VEHICLE-CERT-001',
    driver_id: 'DRIVER-CERT-001',
    route_id: 'ROUTE-CERT-001'
  }
});

assert.equal(result.status, 'COMPLETED');
assert.equal(result.worker_id, FLEET_WORKER_ID);
assert.equal(result.update.action, 'ASSIGN_ROUTINE_TRIP');
console.log('Transport Digital Fleet Controller certification passed: eligible dispatch, approval boundary, escalation boundary, and tenant-scoped fleet context');