import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

export class UnknownWorkerError extends Error {
  constructor(workerId) {
    super(`Worker is not registered: ${workerId}`);
    this.name = 'UnknownWorkerError';
  }
}

export class ExecutionTimeoutError extends Error {
  constructor(workerId, timeoutMs) {
    super(`Worker execution timed out: ${workerId} after ${timeoutMs}ms`);
    this.name = 'ExecutionTimeoutError';
    this.workerId = workerId;
    this.timeoutMs = timeoutMs;
  }
}

export class TokenBudgetExceededError extends Error {
  constructor(workerId, tokenBudget, consumedTokens, requestedTokens) {
    super(`Worker token budget exceeded: ${workerId} requested ${requestedTokens} tokens with ${consumedTokens} of ${tokenBudget} consumed`);
    this.name = 'TokenBudgetExceededError';
    this.workerId = workerId;
    this.tokenBudget = tokenBudget;
    this.consumedTokens = consumedTokens;
    this.requestedTokens = requestedTokens;
  }
}

export class ExecutionContextLimitError extends Error {
  constructor(workerId, maxContextBytes, contextBytes) {
    super(`Worker execution context exceeded its memory limit: ${workerId} received ${contextBytes} bytes with a ${maxContextBytes}-byte limit`);
    this.name = 'ExecutionContextLimitError';
    this.workerId = workerId;
    this.maxContextBytes = maxContextBytes;
    this.contextBytes = contextBytes;
  }
}

export class ExecutionResultLimitError extends Error {
  constructor(workerId, maxResultBytes, resultBytes) {
    super(`Worker execution result exceeded its memory limit: ${workerId} returned ${resultBytes} bytes with a ${maxResultBytes}-byte limit`);
    this.name = 'ExecutionResultLimitError';
    this.workerId = workerId;
    this.maxResultBytes = maxResultBytes;
    this.resultBytes = resultBytes;
  }
}

export class WorkerThreadExecutionError extends Error {
  constructor(workerId, message) {
    super(`Worker thread execution failed: ${workerId}: ${message}`);
    this.name = 'WorkerThreadExecutionError';
    this.workerId = workerId;
  }
}

export class WorkerProcessExecutionError extends Error {
  constructor(workerId, message) {
    super(`Worker process execution failed: ${workerId}: ${message}`);
    this.name = 'WorkerProcessExecutionError';
    this.workerId = workerId;
  }
}

export class AgentRuntime {
  #workers = new Map();
  #timeoutMs;
  #processTerminationGraceMs;
  #maxContextBytes;
  #maxResultBytes;

  constructor({ timeoutMs = 30_000, processTerminationGraceMs = 100, maxContextBytes = null, maxResultBytes = null } = {}) {
    if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
      throw new TypeError('timeoutMs must be a positive integer');
    }
    if (!Number.isInteger(processTerminationGraceMs) || processTerminationGraceMs < 0) {
      throw new TypeError('processTerminationGraceMs must be a non-negative integer');
    }
    if (maxContextBytes !== null && (!Number.isInteger(maxContextBytes) || maxContextBytes <= 0)) {
      throw new TypeError('maxContextBytes must be a positive integer when provided');
    }
    if (maxResultBytes !== null && (!Number.isInteger(maxResultBytes) || maxResultBytes <= 0)) {
      throw new TypeError('maxResultBytes must be a positive integer when provided');
    }
    this.#timeoutMs = timeoutMs;
    this.#processTerminationGraceMs = processTerminationGraceMs;
    this.#maxContextBytes = maxContextBytes;
    this.#maxResultBytes = maxResultBytes;
  }

  register(workerId, handler) {
    if (typeof workerId !== 'string' || workerId.length === 0) {
      throw new TypeError('workerId must be a non-empty string');
    }
    if (typeof handler !== 'function') {
      throw new TypeError('handler must be a function');
    }
    if (this.#workers.has(workerId)) {
      throw new Error(`Worker is already registered: ${workerId}`);
    }
    this.#workers.set(workerId, { handler });
    return this;
  }

  registerWorkerThread(workerId, moduleUrl, { maxOldGenerationSizeMb = null } = {}) {
    if (typeof workerId !== 'string' || workerId.length === 0) {
      throw new TypeError('workerId must be a non-empty string');
    }
    if (typeof moduleUrl !== 'string' || moduleUrl.length === 0) {
      throw new TypeError('moduleUrl must be a non-empty string');
    }
    if (maxOldGenerationSizeMb !== null && (!Number.isInteger(maxOldGenerationSizeMb) || maxOldGenerationSizeMb <= 0)) {
      throw new TypeError('maxOldGenerationSizeMb must be a positive integer when provided');
    }
    if (this.#workers.has(workerId)) {
      throw new Error(`Worker is already registered: ${workerId}`);
    }
    this.#workers.set(workerId, { moduleUrl, maxOldGenerationSizeMb });
    return this;
  }

  registerWorkerProcess(workerId, moduleUrl, { maxOldGenerationSizeMb = null } = {}) {
    if (typeof workerId !== 'string' || workerId.length === 0) {
      throw new TypeError('workerId must be a non-empty string');
    }
    if (typeof moduleUrl !== 'string' || moduleUrl.length === 0) {
      throw new TypeError('moduleUrl must be a non-empty string');
    }
    if (maxOldGenerationSizeMb !== null && (!Number.isInteger(maxOldGenerationSizeMb) || maxOldGenerationSizeMb <= 0)) {
      throw new TypeError('maxOldGenerationSizeMb must be a positive integer when provided');
    }
    if (this.#workers.has(workerId)) {
      throw new Error(`Worker is already registered: ${workerId}`);
    }
    this.#workers.set(workerId, { processModuleUrl: moduleUrl, maxOldGenerationSizeMb });
    return this;
  }

  unregister(workerId) {
    return this.#workers.delete(workerId);
  }

  listWorkers() {
    return [...this.#workers.keys()];
  }

  async execute(workerId, context, { tokenBudget = null } = {}) {
    const worker = this.#workers.get(workerId);
    if (!worker) {
      throw new UnknownWorkerError(workerId);
    }
    const isolatedContext = structuredClone(context ?? {});
    const contextBytes = Buffer.byteLength(JSON.stringify(isolatedContext), 'utf8');
    if (this.#maxContextBytes !== null && contextBytes > this.#maxContextBytes) {
      throw new ExecutionContextLimitError(workerId, this.#maxContextBytes, contextBytes);
    }
    if (tokenBudget !== null && (!Number.isInteger(tokenBudget) || tokenBudget < 0)) {
      throw new TypeError('tokenBudget must be a non-negative integer when provided');
    }
    const controller = new AbortController();
    let consumedTokens = 0;
    const consumeTokens = amount => {
      if (!Number.isInteger(amount) || amount < 0) {
        throw new TypeError('token usage must be a non-negative integer');
      }
      if (tokenBudget !== null && consumedTokens + amount > tokenBudget) {
        throw new TokenBudgetExceededError(workerId, tokenBudget, consumedTokens, amount);
      }
      consumedTokens += amount;
      return { consumed: consumedTokens, remaining: tokenBudget === null ? null : tokenBudget - consumedTokens };
    };
    const executionContext = {
      ...isolatedContext,
      signal: controller.signal,
      tokenBudget: tokenBudget === null ? null : {
        limit: tokenBudget,
        consume: consumeTokens,
        getUsage: () => ({ consumed: consumedTokens, remaining: tokenBudget - consumedTokens })
      }
    };
    let workerThread;
    let workerProcess;
    let processTerminationTimer;
    let timedOut = false;
    const execution = worker.moduleUrl
      ? (() => {
        const started = this.#startWorkerThread(workerId, worker, isolatedContext, tokenBudget);
        workerThread = started.worker;
        return started.promise;
      })()
      : worker.processModuleUrl
        ? (() => {
          const started = this.#startWorkerProcess(workerId, worker, isolatedContext, tokenBudget);
          workerProcess = started.process;
          return started.promise;
        })()
        : worker.handler(executionContext);
    let timeout;
    try {
      const result = await Promise.race([
        execution,
        new Promise((_, reject) => {
          timeout = setTimeout(() => {
            timedOut = true;
            reject(new ExecutionTimeoutError(workerId, this.#timeoutMs));
            controller.abort();
            workerThread?.terminate();
            workerProcess?.kill('SIGTERM');
            if (workerProcess) {
              processTerminationTimer = setTimeout(() => workerProcess.kill('SIGKILL'), this.#processTerminationGraceMs);
            }
          }, this.#timeoutMs);
        })
      ]);
        const resultBytes = Buffer.byteLength(JSON.stringify(result ?? null), 'utf8');
        if (this.#maxResultBytes !== null && resultBytes > this.#maxResultBytes) {
          throw new ExecutionResultLimitError(workerId, this.#maxResultBytes, resultBytes);
        }
        return result;
    } finally {
      clearTimeout(timeout);
      workerThread?.terminate();
      workerProcess?.kill('SIGTERM');
      if (!timedOut) {
        clearTimeout(processTerminationTimer);
      }
    }
  }

  #startWorkerThread(workerId, worker, context, tokenBudget) {
    const thread = new Worker(new URL('./agent-worker-thread.js', import.meta.url), {
      workerData: {
        moduleUrl: worker.moduleUrl,
        context,
        tokenBudget
      },
      resourceLimits: worker.maxOldGenerationSizeMb === null
        ? undefined
        : { maxOldGenerationSizeMb: worker.maxOldGenerationSizeMb }
    });
    const promise = new Promise((resolve, reject) => {
      thread.once('message', message => {
        if (message.ok) {
          resolve(message.result);
          return;
        }
        reject(new WorkerThreadExecutionError(workerId, message.error));
      });
      thread.once('error', error => reject(new WorkerThreadExecutionError(workerId, error.message)));
      thread.once('exit', code => {
        if (code !== 0) {
          reject(new WorkerThreadExecutionError(workerId, `exited with code ${code}`));
        }
      });
    });
    return { worker: thread, promise };
  }

  #startWorkerProcess(workerId, worker, context, tokenBudget) {
    const child = fork(fileURLToPath(new URL('./agent-worker-process.js', import.meta.url)), [worker.processModuleUrl], {
      serialization: 'advanced',
      execArgv: worker.maxOldGenerationSizeMb === null
        ? []
        : [`--max-old-space-size=${worker.maxOldGenerationSizeMb}`]
    });
    const promise = new Promise((resolve, reject) => {
      child.once('message', message => {
        if (message.ok) {
          resolve(message.result);
          return;
        }
        reject(new WorkerProcessExecutionError(workerId, message.error));
      });
      child.once('error', error => reject(new WorkerProcessExecutionError(workerId, error.message)));
      child.once('exit', code => {
        if (code !== 0) {
          reject(new WorkerProcessExecutionError(workerId, `exited with code ${code}`));
        }
      });
    });
    child.send({ context, tokenBudget });
    return { process: child, promise };
  }
}