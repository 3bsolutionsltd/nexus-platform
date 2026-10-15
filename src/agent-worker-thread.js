import { parentPort, workerData } from 'node:worker_threads';

const workerModule = await import(workerData.moduleUrl);
const handler = workerModule.default || workerModule.handler;

if (typeof handler !== 'function') {
  throw new TypeError('worker module must export a default function or handler function');
}

const tokenUsage = { consumed: 0 };
const tokenBudget = workerData.tokenBudget === null
  ? null
  : {
    limit: workerData.tokenBudget,
    consume(amount) {
      if (!Number.isInteger(amount) || amount < 0) {
        throw new TypeError('token usage must be a non-negative integer');
      }
      if (tokenUsage.consumed + amount > workerData.tokenBudget) {
        throw new Error('token budget exceeded');
      }
      tokenUsage.consumed += amount;
      return { consumed: tokenUsage.consumed, remaining: workerData.tokenBudget - tokenUsage.consumed };
    },
    getUsage() {
      return { consumed: tokenUsage.consumed, remaining: workerData.tokenBudget - tokenUsage.consumed };
    }
  };

try {
  const result = await handler({
    ...workerData.context,
    signal: { aborted: false },
    tokenBudget
  });
  parentPort.postMessage({ ok: true, result });
} catch (error) {
  parentPort.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) });
}
