export const DECISION_OUTCOMES = Object.freeze({
  proceed: 'PROCEED',
  escalate: 'ESCALATE'
});

export class DecisionPolicyError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DecisionPolicyError';
  }
}

export class DecisionEngine {
  #minimumConfidence;
  #version;
  #policies;

  constructor({ minimumConfidence = 0.9, version = 'enrollment-rules-1.0.0', policies = [] } = {}) {
    if (typeof minimumConfidence !== 'number' || minimumConfidence < 0 || minimumConfidence > 1) {
      throw new TypeError('minimumConfidence must be between 0 and 1');
    }
    if (typeof version !== 'string' || version.length === 0) {
      throw new TypeError('version must be a non-empty string');
    }
    if (!Array.isArray(policies) || policies.some(policy => (
      !policy || typeof policy.id !== 'string' || policy.id.length === 0 || typeof policy.evaluate !== 'function'
    ))) {
      throw new DecisionPolicyError('policies must contain an id and evaluate function');
    }
    this.#minimumConfidence = minimumConfidence;
    this.#version = version;
    this.#policies = policies.map(policy => ({ ...policy }));
  }

  evaluate({ confidenceThreshold, payload = {} }) {
    if (confidenceThreshold < this.#minimumConfidence) {
      return {
        outcome: DECISION_OUTCOMES.escalate,
        ruleVersion: this.#version,
        confidence: confidenceThreshold,
        rationale: 'CONFIDENCE_BREACH',
        failures: ['CONFIDENCE_BREACH']
      };
    }

    const exceptionRequested = payload.special_exemption === true || payload.fee_waiver === true || payload.retroactive_enrollment === true;
    if (exceptionRequested) {
      return {
        outcome: DECISION_OUTCOMES.escalate,
        ruleVersion: this.#version,
        confidence: confidenceThreshold,
        rationale: 'GOVERNANCE_EXCEPTION',
        failures: ['GOVERNANCE_EXCEPTION']
      };
    }

    for (const policy of this.#policies) {
      const result = policy.evaluate({ confidenceThreshold, payload });
      if (!result) {
        continue;
      }
      const failure = typeof result === 'string' ? result : result.failure;
      if (typeof failure !== 'string' || failure.length === 0) {
        throw new DecisionPolicyError(`policy ${policy.id} must return a failure code or a falsy value`);
      }
      return {
        outcome: DECISION_OUTCOMES.escalate,
        ruleVersion: this.#version,
        confidence: confidenceThreshold,
        rationale: typeof result === 'object' && result.rationale ? result.rationale : 'POLICY_BREACH',
        failures: [failure],
        policyId: policy.id
      };
    }

    return {
      outcome: DECISION_OUTCOMES.proceed,
      ruleVersion: this.#version,
      confidence: confidenceThreshold,
      rationale: 'RULES_SATISFIED',
      failures: []
    };
  }
}