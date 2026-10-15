const moduleUrl = process.argv[2];
const workerModule = await import(moduleUrl);
const handler = workerModule.default || workerModule.handler;

if (typeof handler !== 'function') {
  throw new TypeError('worker module must export a default function or handler function');
}

process.on('message', async ({ context, tokenBudget }) => {
  const tokenUsage = { consumed: 0 };
  try {
    const result = await handler({
      ...context,
      signal: { aborted: false },
      tokenBudget: tokenBudget === null
        ? null
        : {
          limit: tokenBudget,
          consume(amount) {
            if (!Number.isInteger(amount) || amount < 0) {
              throw new TypeError('token usage must be a non-negative integer');
            }
            if (tokenUsage.consumed + amount > tokenBudget) {
              throw new Error('token budget exceeded');
            }
            tokenUsage.consumed += amount;
            return { consumed: tokenUsage.consumed, remaining: tokenBudget - tokenUsage.consumed };
          },
          getUsage() {
            return { consumed: tokenUsage.consumed, remaining: tokenBudget - tokenUsage.consumed };
          }
        }
    });
    process.send?.({ ok: true, result });
  } catch (error) {
    process.send?.({ ok: false, error: error instanceof Error ? error.message : String(error) });
  } finally {
    process.disconnect?.();
  }
});
