export class InvalidWorkflowTransitionError extends Error {
  constructor(state, event) {
    super(`Workflow event is not allowed from ${state}: ${event}`);
    this.name = 'InvalidWorkflowTransitionError';
    this.state = state;
    this.event = event;
  }
}

export class WorkflowEngine {
  #definitions = new Map();

  register(workflowId, definition) {
    if (this.#definitions.has(workflowId)) {
      throw new Error(`Workflow is already registered: ${workflowId}`);
    }
    if (!definition || typeof definition.initialState !== 'string' || !definition.transitions) {
      throw new TypeError('Workflow definition requires initialState and transitions');
    }
    this.#definitions.set(workflowId, definition);
    return this;
  }

  start(workflowId, context = {}) {
    const definition = this.#definitions.get(workflowId);
    if (!definition) {
      throw new Error(`Workflow is not registered: ${workflowId}`);
    }
    return {
      workflow_id: workflowId,
      state: definition.initialState,
      version: 1,
      context,
      updated_at: new Date().toISOString()
    };
  }

  transition(instance, event, expectedVersion = instance.version) {
    const definition = this.#definitions.get(instance.workflow_id);
    if (!definition) {
      throw new Error(`Workflow is not registered: ${instance.workflow_id}`);
    }
    if (instance.version !== expectedVersion) {
      throw new Error(`Workflow version conflict: expected ${expectedVersion}, received ${instance.version}`);
    }
    const nextState = definition.transitions[instance.state]?.[event];
    if (!nextState) {
      throw new InvalidWorkflowTransitionError(instance.state, event);
    }
    return {
      ...instance,
      state: nextState,
      version: instance.version + 1,
      updated_at: new Date().toISOString()
    };
  }

  async executeEvent({ tenantId, instanceId, event, store, expectedVersion = null }) {
    validateExecutionInput({ tenantId, instanceId, event, store });
    const instance = await store.get({ tenantId, instanceId });
    if (!instance) {
      throw new Error(`Workflow instance is not found: ${instanceId}`);
    }
    const updated = this.transition(instance, event, expectedVersion ?? instance.version);
    return store.save({
      tenantId,
      instanceId,
      workflow: updated,
      expectedVersion: instance.version
    });
  }

  async processDueTimer({ tenantId, timerStore, workflowStore, now = new Date() }) {
    if (typeof tenantId !== 'string' || tenantId.length === 0) {
      throw new TypeError('tenantId must be a non-empty string');
    }
    if (!timerStore || typeof timerStore.claimDue !== 'function' || typeof timerStore.acknowledge !== 'function') {
      throw new TypeError('timerStore must support claimDue and acknowledge');
    }
    const timer = await timerStore.claimDue({ tenantId, now });
    if (!timer) {
      return null;
    }
    const { instanceId, event } = timer.payload ?? {};
    try {
      const workflow = await this.executeEvent({ tenantId, instanceId, event, store: workflowStore });
      await timerStore.acknowledge({ tenantId, timerId: timer.timerId });
      return { timer, workflow };
    } catch (error) {
      if (typeof timerStore.release === 'function') {
        await timerStore.release({ tenantId, timerId: timer.timerId });
      }
      throw error;
    }
  }
}

function validateExecutionInput({ tenantId, instanceId, event, store }) {
  if (typeof tenantId !== 'string' || tenantId.length === 0) {
    throw new TypeError('tenantId must be a non-empty string');
  }
  if (typeof instanceId !== 'string' || instanceId.length === 0) {
    throw new TypeError('instanceId must be a non-empty string');
  }
  if (typeof event !== 'string' || event.length === 0) {
    throw new TypeError('event must be a non-empty string');
  }
  if (!store || typeof store.get !== 'function' || typeof store.save !== 'function') {
    throw new TypeError('store must support get and save');
  }
}