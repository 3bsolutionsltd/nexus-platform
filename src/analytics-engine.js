export class AnalyticsValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AnalyticsValidationError';
  }
}

export class AnalyticsEngine {
  #events = [];

  record({ tenantId, executionId, workerId, outcome, durationMs, confidence = null, escalated = false, recordedAt = new Date().toISOString() }) {
    validateIdentifier(tenantId, 'tenantId');
    validateIdentifier(executionId, 'executionId');
    validateIdentifier(workerId, 'workerId');
    validateIdentifier(outcome, 'outcome');
    if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0) {
      throw new AnalyticsValidationError('durationMs must be a finite non-negative number');
    }
    if (confidence !== null && (typeof confidence !== 'number' || confidence < 0 || confidence > 1)) {
      throw new AnalyticsValidationError('confidence must be null or a number between 0 and 1');
    }
    if (typeof escalated !== 'boolean') {
      throw new AnalyticsValidationError('escalated must be a boolean');
    }
    if (Number.isNaN(Date.parse(recordedAt))) {
      throw new AnalyticsValidationError('recordedAt must be a valid date');
    }
    const event = { tenantId, executionId, workerId, outcome, durationMs, confidence, escalated, recordedAt };
    this.#events.push(event);
    return structuredClone(event);
  }

  listEvents({ tenantId }) {
    validateIdentifier(tenantId, 'tenantId');
    return this.#events
      .filter(event => event.tenantId === tenantId)
      .map(event => structuredClone(event));
  }

  summarize({ tenantId, since = null, until = null }) {
    validateIdentifier(tenantId, 'tenantId');
    const start = since === null ? null : parseDate(since, 'since');
    const end = until === null ? new Date() : parseDate(until, 'until');
    if (start !== null && start > end) {
      throw new AnalyticsValidationError('since must be before or equal to until');
    }
    const events = this.#events.filter(event => {
      if (event.tenantId !== tenantId) {
        return false;
      }
      const recordedAt = new Date(event.recordedAt);
      return (start === null || recordedAt >= start) && recordedAt <= end;
    });
    const outcomeCounts = {};
    let durationTotal = 0;
    let escalationCount = 0;
    for (const event of events) {
      outcomeCounts[event.outcome] = (outcomeCounts[event.outcome] || 0) + 1;
      durationTotal += event.durationMs;
      if (event.escalated) {
        escalationCount += 1;
      }
    }
    const durationHours = Math.max((end.getTime() - (start ?? (events.length === 0 ? end : new Date(events[0].recordedAt))).getTime()) / 3600000, 0);
    return {
      tenantId,
      execution_count: events.length,
      outcome_counts: outcomeCounts,
      escalation_rate: events.length === 0 ? 0 : escalationCount / events.length,
      average_duration_ms: events.length === 0 ? 0 : durationTotal / events.length,
      capacity_velocity_per_hour: durationHours === 0 ? events.length : events.length / durationHours,
      window: { since: start?.toISOString() ?? null, until: end.toISOString() }
    };
  }
}

function parseDate(value, name) {
  if (Number.isNaN(Date.parse(value))) {
    throw new AnalyticsValidationError(`${name} must be a valid date`);
  }
  return new Date(value);
}

function validateIdentifier(value, name) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new AnalyticsValidationError(`${name} must be a non-empty string`);
  }
}
