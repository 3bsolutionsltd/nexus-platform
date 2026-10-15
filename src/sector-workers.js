export const AGRONOMY_WORKER_ID = 'DW-FARM-AGRONOMY-01';
export const PASTORAL_WORKER_ID = 'DW-FAITH-PASTORAL-01';
export const INVENTORY_WORKER_ID = 'DW-SME-INVENTORY-01';
export const FLEET_WORKER_ID = 'DW-TRANS-FLEET-01';

export class AgronomyWorkerValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AgronomyWorkerValidationError';
  }
}

function requireText(value, field) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new AgronomyWorkerValidationError(`${field} is required.`);
  }
  return value.trim();
}

export function createAgronomyAdvisoryWorker({ lookupGuidance = async ({ tenantId }) => ({
  tenantId,
  confidence: 0.9,
  recommendation: 'Review approved agronomy guidance for the submitted case.',
  sourceReferences: ['approved-agronomy-guidance']
}) } = {}) {
  if (typeof lookupGuidance !== 'function') {
    throw new TypeError('lookupGuidance must be a function');
  }

  return async ({ tenant_id: tenantId, payload }) => {
    requireText(tenantId, 'tenant_id');
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new AgronomyWorkerValidationError('payload is required.');
    }
    const caseId = requireText(payload.case_id, 'case_id');
    const crop = requireText(payload.crop, 'crop');
    const location = requireText(payload.location, 'location');
    const observations = requireText(payload.observations, 'observations');
    const guidance = await lookupGuidance({
      tenantId,
      caseData: { caseId, crop, location, observations }
    });

    if (!guidance || guidance.tenantId !== tenantId) {
      throw new AgronomyWorkerValidationError('GUIDANCE_TENANT_MISMATCH');
    }
    if (!Number.isFinite(guidance.confidence) || guidance.confidence < 0 || guidance.confidence > 1) {
      throw new AgronomyWorkerValidationError('guidance confidence must be between 0 and 1.');
    }
    requireText(guidance.recommendation, 'guidance recommendation');
    if (!Array.isArray(guidance.sourceReferences) || guidance.sourceReferences.length === 0 || guidance.sourceReferences.some(reference => typeof reference !== 'string' || reference.trim().length === 0)) {
      throw new AgronomyWorkerValidationError('guidance source references are required.');
    }

    const escalationRequired = guidance.escalationRequired === true || guidance.confidence < 0.75;
    return {
      worker_id: AGRONOMY_WORKER_ID,
      status: escalationRequired ? 'ESCALATED_TO_HUMAN' : 'COMPLETED',
      guidance: {
        case_id: caseId,
        crop,
        location,
        recommendation: guidance.recommendation,
        confidence: guidance.confidence,
        source_references: guidance.sourceReferences
      },
      escalation: escalationRequired ? 'CHIEF_AGRONOMIST_REVIEW_REQUIRED' : null
    };
  };
}

export class PastoralWorkerValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PastoralWorkerValidationError';
  }
}

export function createPastoralCareWorker({ lookupMemberContext = async ({ tenantId }) => ({ tenantId }) } = {}) {
  if (typeof lookupMemberContext !== 'function') {
    throw new TypeError('lookupMemberContext must be a function');
  }

  return async ({ tenant_id: tenantId, payload }) => {
    if (typeof tenantId !== 'string' || tenantId.trim().length === 0) {
      throw new PastoralWorkerValidationError('tenant_id is required.');
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new PastoralWorkerValidationError('payload is required.');
    }
    const caseId = requireText(payload.case_id, 'case_id');
    const memberId = requireText(payload.member_id, 'member_id');
    const request = requireText(payload.request, 'request');
    const channel = requireText(payload.contact_channel, 'contact_channel');
    if (payload.consent !== true) {
      throw new PastoralWorkerValidationError('CONSENT_REQUIRED');
    }
    const memberContext = await lookupMemberContext({
      tenantId,
      memberId,
      caseData: { caseId, request, channel }
    });
    if (!memberContext || memberContext.tenantId !== tenantId) {
      throw new PastoralWorkerValidationError('MEMBER_CONTEXT_TENANT_MISMATCH');
    }

    const escalationRequired = payload.sensitive === true || payload.crisis === true;
    return {
      worker_id: PASTORAL_WORKER_ID,
      status: escalationRequired ? 'ESCALATED_TO_HUMAN' : 'COMPLETED',
      update: {
        case_id: caseId,
        member_id: memberId,
        contact_channel: channel,
        consent_recorded: true,
        request
      },
      escalation: escalationRequired ? 'PASTORAL_CARE_DIRECTOR_REVIEW_REQUIRED' : null
    };
  };
}

export class InventoryWorkerValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'InventoryWorkerValidationError';
  }
}

export function createInventoryOperationsWorker({ lookupInventory = async ({ tenantId }) => ({ tenantId }) } = {}) {
  if (typeof lookupInventory !== 'function') {
    throw new TypeError('lookupInventory must be a function');
  }

  return async ({ tenant_id: tenantId, payload }) => {
    if (typeof tenantId !== 'string' || tenantId.trim().length === 0) {
      throw new InventoryWorkerValidationError('tenant_id is required.');
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new InventoryWorkerValidationError('payload is required.');
    }
    const caseId = requireText(payload.case_id, 'case_id');
    const productId = requireText(payload.product_id, 'product_id');
    const supplierId = requireText(payload.supplier_id, 'supplier_id');
    if (!Number.isFinite(payload.stock_level) || !Number.isFinite(payload.reorder_point)) {
      throw new InventoryWorkerValidationError('stock_level and reorder_point must be numbers.');
    }
    const inventory = await lookupInventory({
      tenantId,
      productId,
      supplierId,
      caseData: { caseId, stockLevel: payload.stock_level, reorderPoint: payload.reorder_point }
    });
    if (!inventory || inventory.tenantId !== tenantId) {
      throw new InventoryWorkerValidationError('INVENTORY_TENANT_MISMATCH');
    }

    const riskRequiresReview = inventory.highValueVariance === true || inventory.supplierPriceIncrease === true;
    const lowStock = payload.stock_level <= payload.reorder_point;
    return {
      worker_id: INVENTORY_WORKER_ID,
      status: riskRequiresReview ? 'ESCALATED_TO_HUMAN' : 'COMPLETED',
      update: {
        case_id: caseId,
        product_id: productId,
        supplier_id: supplierId,
        low_stock: lowStock,
        action: lowStock ? 'DRAFT_PURCHASE_ORDER' : 'MONITOR_STOCK',
        approval_state: 'HUMAN_APPROVAL_REQUIRED'
      },
      escalation: riskRequiresReview ? 'STORE_MANAGER_REVIEW_REQUIRED' : null
    };
  };
}

export class FleetWorkerValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'FleetWorkerValidationError';
  }
}

function requireFleetText(value, field) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new FleetWorkerValidationError(`${field} is required.`);
  }
  return value.trim();
}

export function createFleetControllerWorker({ lookupFleetContext = async ({ tenantId }) => ({
  tenantId,
  vehicleEligible: true,
  driverEligible: true,
  routeAuthorized: true
}) } = {}) {
  if (typeof lookupFleetContext !== 'function') {
    throw new TypeError('lookupFleetContext must be a function');
  }

  return async ({ tenant_id: tenantId, payload }) => {
    const verifiedTenantId = requireFleetText(tenantId, 'tenant_id');
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new FleetWorkerValidationError('payload is required.');
    }
    const caseId = requireFleetText(payload.case_id, 'case_id');
    const tripId = requireFleetText(payload.trip_id, 'trip_id');
    const vehicleId = requireFleetText(payload.vehicle_id, 'vehicle_id');
    const driverId = requireFleetText(payload.driver_id, 'driver_id');
    const routeId = requireFleetText(payload.route_id, 'route_id');
    const fleetContext = await lookupFleetContext({
      tenantId: verifiedTenantId,
      vehicleId,
      driverId,
      routeId,
      caseData: { caseId, tripId }
    });

    if (!fleetContext || fleetContext.tenantId !== verifiedTenantId) {
      throw new FleetWorkerValidationError('FLEET_CONTEXT_TENANT_MISMATCH');
    }
    if (fleetContext.vehicleEligible !== true || fleetContext.driverEligible !== true || fleetContext.routeAuthorized !== true) {
      throw new FleetWorkerValidationError('DISPATCH_ELIGIBILITY_FAILED');
    }

    const disruptionRequiresReview = fleetContext.severeTrafficBlockage === true
      || fleetContext.vehicleBreakdown === true
      || fleetContext.unauthorizedRouteDeviation === true
      || fleetContext.ambiguousTelemetry === true;
    const rerouteRequested = payload.request_reroute === true;
    const highImpactReroute = rerouteRequested && payload.route_change_impact === 'HIGH';
    const escalationRequired = disruptionRequiresReview || highImpactReroute;

    return {
      worker_id: FLEET_WORKER_ID,
      status: escalationRequired ? 'ESCALATED_TO_HUMAN' : 'COMPLETED',
      update: {
        case_id: caseId,
        trip_id: tripId,
        vehicle_id: vehicleId,
        driver_id: driverId,
        route_id: routeId,
        action: rerouteRequested ? 'RECOMMEND_REROUTE' : 'ASSIGN_ROUTINE_TRIP',
        approval_state: rerouteRequested ? 'HUMAN_APPROVAL_REQUIRED' : 'NOT_REQUIRED'
      },
      escalation: escalationRequired ? 'OPERATIONS_MANAGER_REVIEW_REQUIRED' : null
    };
  };
}