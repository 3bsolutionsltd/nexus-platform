import { UnknownWorkerError } from './agent-runtime.js';

export class InvalidHandoffError extends Error {
  constructor(message) {
    super(message);
    this.name = 'InvalidHandoffError';
  }
}

export class OrchestrationEngine {
  #agentRuntime;
  #capacityRegistry;
  #instanceId;
  #activeExecutions = new Map();

  constructor({ agentRuntime, capacityRegistry = null, instanceId = null }) {
    this.#agentRuntime = agentRuntime;
    this.#capacityRegistry = capacityRegistry;
    this.#instanceId = instanceId;
    if (capacityRegistry !== null && (typeof instanceId !== 'string' || instanceId.length === 0)) {
      throw new InvalidHandoffError('instanceId is required when capacityRegistry is configured');
    }
  }

  async dispatch(workerId, context) {
    return this.#executeTracked(workerId, context);
  }

  async dispatchBalanced(context, workerIds = this.#agentRuntime.listWorkers()) {
    if (!Array.isArray(workerIds) || workerIds.length === 0) {
      throw new InvalidHandoffError('workerIds must contain at least one worker');
    }
    const registeredWorkers = new Set(this.#agentRuntime.listWorkers());
    for (const workerId of workerIds) {
      if (typeof workerId !== 'string' || workerId.length === 0 || !registeredWorkers.has(workerId)) {
        throw new InvalidHandoffError(`Balanced dispatch worker is not registered: ${workerId}`);
      }
    }
    if (this.#capacityRegistry !== null) {
      if (!context || typeof context.tenant_id !== 'string' || context.tenant_id.length === 0) {
        throw new InvalidHandoffError('context.tenant_id is required for distributed balancing');
      }
      const lease = await this.#capacityRegistry.acquire({ tenantId: context.tenant_id, workerIds });
      if (!lease) {
        throw new InvalidHandoffError('No worker capacity is available');
      }
      return this.#executeTracked(lease.workerId, context, async () => {
        await this.#capacityRegistry.release({
          tenantId: context.tenant_id,
          instanceId: lease.instanceId,
          workerId: lease.workerId
        });
      });
    }
    const selectedWorker = workerIds.reduce((selected, workerId) => {
      if (selected === null || this.#load(workerId) < this.#load(selected)) {
        return workerId;
      }
      return selected;
    }, null);
    return this.#executeTracked(selectedWorker, context);
  }

  #load(workerId) {
    return this.#activeExecutions.get(workerId) ?? 0;
  }

  async #executeTracked(workerId, context, release = null) {
    this.#activeExecutions.set(workerId, this.#load(workerId) + 1);
    try {
      return await this.#agentRuntime.execute(workerId, context);
    } catch (error) {
      if (error instanceof UnknownWorkerError) {
        return {
          statusCode: 403,
          body: {
            error_code: 'PERMISSION_DENIED',
            message: 'WORKER_NOT_REGISTERED',
            escalation_required: false
          }
        };
      }
      throw error;
    } finally {
      const remaining = this.#load(workerId) - 1;
      if (remaining === 0) {
        this.#activeExecutions.delete(workerId);
      } else {
        this.#activeExecutions.set(workerId, remaining);
      }
      if (release !== null) {
        await release();
      }
    }
  }

  async handoff({ tenantId, taskQueue, task, fromWorkerId, toWorkerId, reason = null }) {
    if (typeof tenantId !== 'string' || tenantId.length === 0) {
      throw new InvalidHandoffError('tenantId must be a non-empty string');
    }
    if (!taskQueue || typeof taskQueue.enqueue !== 'function') {
      throw new InvalidHandoffError('taskQueue must support enqueue');
    }
    if (typeof fromWorkerId !== 'string' || fromWorkerId.length === 0) {
      throw new InvalidHandoffError('fromWorkerId must be a non-empty string');
    }
    if (typeof toWorkerId !== 'string' || toWorkerId.length === 0) {
      throw new InvalidHandoffError('toWorkerId must be a non-empty string');
    }
    const registeredWorkers = this.#agentRuntime.listWorkers();
    if (!registeredWorkers.includes(fromWorkerId)) {
      throw new InvalidHandoffError(`Handoff source worker is not registered: ${fromWorkerId}`);
    }
    if (!registeredWorkers.includes(toWorkerId)) {
      throw new InvalidHandoffError(`Handoff target worker is not registered: ${toWorkerId}`);
    }
    if (!task || typeof task.task_id !== 'string' || task.task_id.length === 0) {
      throw new InvalidHandoffError('task.task_id must be a non-empty string');
    }
    if (reason !== null && typeof reason !== 'string') {
      throw new InvalidHandoffError('reason must be a string or null');
    }
    return taskQueue.enqueue({
      tenantId,
      task: {
        ...task,
        worker_id: toWorkerId,
        handoff: {
          from_worker_id: fromWorkerId,
          to_worker_id: toWorkerId,
          ...(reason === null ? {} : { reason })
        }
      }
    });
  }
}