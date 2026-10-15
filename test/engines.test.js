import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { AgentRuntime, ExecutionContextLimitError, ExecutionResultLimitError, ExecutionTimeoutError, TokenBudgetExceededError } from '../src/agent-runtime.js';
import { InvalidHandoffError, OrchestrationEngine } from '../src/orchestration-engine.js';
import { DecisionEngine, DECISION_OUTCOMES, DecisionPolicyError } from '../src/decision-engine.js';
import { InvalidWorkflowTransitionError, WorkflowEngine } from '../src/workflow-engine.js';
import { MetricsRegistry } from '../src/metrics.js';
import { MemoryEngine } from '../src/memory-engine.js';
import { MemoryMemoryStore } from '../src/memory-store.js';
import { MemoryTaskQueueStore, QueueCapacityError, TaskQueue } from '../src/task-queue.js';
import { MemoryWorkflowStore, WorkflowVersionConflictError } from '../src/workflow-store.js';
import { MemoryWorkflowTimerStore } from '../src/workflow-timer-store.js';
import { KnowledgeEngine } from '../src/knowledge-engine.js';
import { CommunicationEngine, CommunicationPolicyError } from '../src/communication-engine.js';
import { MemoryCommunicationRateLimiter } from '../src/communication-store.js';
import { MemoryCommunicationCircuitBreaker } from '../src/communication-circuit-breaker.js';
import { IntegrationFabric, IntegrationPolicyError } from '../src/integration-fabric.js';
import { MemoryIntegrationCircuitStore } from '../src/integration-store.js';
import { createAesGcmTransport } from '../src/integration-transport.js';
import { AnalyticsEngine, AnalyticsValidationError } from '../src/analytics-engine.js';
import { CapacityRegistryError, MemoryCapacityRegistry } from '../src/capacity-registry.js';
import { loadCanonManifest } from '../src/canon-release.js';

test('Canon manifest loading requires the configured release pin in production', () => {
  const canonRoot = path.resolve(process.cwd(), '../nexus-canon');
  const manifest = loadCanonManifest({ canonRoot, expectedRelease: '1.3.0', environment: 'production' });

  assert.equal(manifest.version, '1.3.0');
  assert.throws(
    () => loadCanonManifest({ canonRoot, expectedRelease: '9.9.9', environment: 'production' }),
    /Canon release mismatch/
  );
  assert.throws(
    () => loadCanonManifest({ canonRoot, environment: 'production' }),
    /NEXUS_CANON_RELEASE must be a pinned semantic version/
  );
});

test('agent runtime executes a registered worker handler', async () => {
  const runtime = new AgentRuntime();
  runtime.register('worker-1', async context => ({ accepted: true, context }));
  const result = await runtime.execute('worker-1', { request_id: 'REQ-1' });
  assert.equal(result.accepted, true);
  assert.equal(result.context.request_id, 'REQ-1');
  assert.ok(result.context.signal instanceof AbortSignal);
});

test('agent runtime rejects duplicate worker registration', () => {
  const runtime = new AgentRuntime();
  runtime.register('worker-1', () => null);
  assert.throws(() => runtime.register('worker-1', () => null), /already registered/);
});

test('agent runtime validates and supports worker retirement', async () => {
  const runtime = new AgentRuntime();
  assert.throws(() => runtime.register('', () => null), /workerId must be a non-empty string/);
  assert.throws(() => runtime.register('worker-1', null), /handler must be a function/);
  runtime.register('worker-1', async () => ({ retired: false }));
  assert.deepEqual(runtime.listWorkers(), ['worker-1']);
  assert.equal(runtime.unregister('worker-1'), true);
  assert.deepEqual(runtime.listWorkers(), []);
  assert.equal(runtime.unregister('worker-1'), false);
  await assert.rejects(() => runtime.execute('worker-1', {}), /Worker is not registered/);
});

test('orchestration engine returns a governed error for unknown workers', async () => {
  const engine = new OrchestrationEngine({ agentRuntime: new AgentRuntime() });
  const result = await engine.dispatch('unknown-worker', {});
  assert.equal(result.statusCode, 403);
  assert.equal(result.body.error_code, 'PERMISSION_DENIED');
  assert.equal(result.body.message, 'WORKER_NOT_REGISTERED');
});

test('orchestration engine creates a tenant-scoped handoff for a registered worker', async () => {
  const runtime = new AgentRuntime();
  runtime.register('worker-source', () => null);
  runtime.register('worker-target', () => null);
  const engine = new OrchestrationEngine({ agentRuntime: runtime });
  const queue = new MemoryTaskQueueStore();

  const handoff = await engine.handoff({
    tenantId: 'TNT-ONE',
    taskQueue: queue,
    task: { task_id: 'TASK-HANDOFF-1', payload: { case_id: 'CASE-1' } },
    fromWorkerId: 'worker-source',
    toWorkerId: 'worker-target',
    reason: 'SPECIALIST_REQUIRED'
  });

  assert.deepEqual(handoff, {
    task_id: 'TASK-HANDOFF-1',
    payload: { case_id: 'CASE-1' },
    worker_id: 'worker-target',
    handoff: {
      from_worker_id: 'worker-source',
      to_worker_id: 'worker-target',
      reason: 'SPECIALIST_REQUIRED'
    }
  });
  assert.deepEqual(await queue.dequeue({ tenantId: 'TNT-ONE' }), handoff);
  assert.equal(await queue.dequeue({ tenantId: 'TNT-TWO' }), null);
});

test('orchestration engine rejects handoffs to unregistered workers', async () => {
  const runtime = new AgentRuntime();
  runtime.register('worker-source', () => null);
  const engine = new OrchestrationEngine({ agentRuntime: runtime });

  await assert.rejects(
    () => engine.handoff({
      tenantId: 'TNT-ONE',
      taskQueue: new MemoryTaskQueueStore(),
      task: { task_id: 'TASK-HANDOFF-2' },
      fromWorkerId: 'worker-source',
      toWorkerId: 'worker-missing'
    }),
    error => error instanceof InvalidHandoffError && /target worker is not registered/.test(error.message)
  );
});

test('orchestration engine balances dispatches by active worker load', async () => {
  const runtime = new AgentRuntime();
  let releaseFirst;
  const firstStarted = new Promise(resolve => { releaseFirst = resolve; });
  const firstCanFinish = new Promise(resolve => { releaseFirst.finish = resolve; });
  runtime.register('worker-1', async () => {
    releaseFirst();
    await firstCanFinish;
    return { worker_id: 'worker-1' };
  });
  runtime.register('worker-2', async () => ({ worker_id: 'worker-2' }));
  const engine = new OrchestrationEngine({ agentRuntime: runtime });

  const firstDispatch = engine.dispatchBalanced({ task_id: 'TASK-1' });
  await firstStarted;
  const secondResult = await engine.dispatchBalanced({ task_id: 'TASK-2' });
  assert.equal(secondResult.worker_id, 'worker-2');
  releaseFirst.finish();
  assert.equal((await firstDispatch).worker_id, 'worker-1');
});

test('orchestration engine acquires and releases distributed capacity leases', async () => {
  const runtime = new AgentRuntime();
  runtime.register('worker-1', async () => ({ worker_id: 'worker-1' }));
  const capacityRegistry = new MemoryCapacityRegistry();
  await capacityRegistry.register({ tenantId: 'TNT-ONE', instanceId: 'INSTANCE-1', workerId: 'worker-1', capacity: 1 });
  const engine = new OrchestrationEngine({ agentRuntime: runtime, capacityRegistry, instanceId: 'INSTANCE-1' });

  const result = await engine.dispatchBalanced({ tenant_id: 'TNT-ONE', task_id: 'TASK-DISTRIBUTED-1' });
  assert.equal(result.worker_id, 'worker-1');
  assert.equal((await capacityRegistry.list({ tenantId: 'TNT-ONE' }))[0].active, 0);
  await assert.rejects(
    () => engine.dispatchBalanced({ task_id: 'TASK-DISTRIBUTED-2' }),
    error => error instanceof InvalidHandoffError && /tenant_id is required/.test(error.message)
  );
});

test('task queue supports FIFO delivery, acknowledgement, and requeue', () => {
  const queue = new TaskQueue({ maxSize: 2 });
  queue.enqueue({ task_id: 'TASK-1', worker_id: 'worker-1' });
  queue.enqueue({ task_id: 'TASK-2', worker_id: 'worker-2' });
  assert.throws(() => queue.enqueue({ task_id: 'TASK-3' }), error => error instanceof QueueCapacityError);
  assert.deepEqual(queue.dequeue(), { task_id: 'TASK-1', worker_id: 'worker-1' });
  assert.equal(queue.requeue('TASK-1'), true);
  assert.equal(queue.acknowledge('TASK-2'), false);
  assert.deepEqual(queue.dequeue(), { task_id: 'TASK-2', worker_id: 'worker-2' });
  assert.equal(queue.acknowledge('TASK-2'), true);
  assert.deepEqual(queue.dequeue(), { task_id: 'TASK-1', worker_id: 'worker-1' });
  assert.equal(queue.acknowledge('TASK-1'), true);
  assert.equal(queue.size, 0);
});

test('agent runtime aborts a worker that exceeds its execution limit', async () => {
  const runtime = new AgentRuntime({ timeoutMs: 5 });
  runtime.register('slow-worker', ({ signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')));
    setTimeout(resolve, 50);
  }));
  await assert.rejects(() => runtime.execute('slow-worker', {}), error => {
    assert.ok(error instanceof ExecutionTimeoutError);
    assert.equal(error.workerId, 'slow-worker');
    return true;
  });
});

test('decision engine returns versioned rationale for confidence escalation', () => {
  const engine = new DecisionEngine({ minimumConfidence: 0.9, version: 'rules-2.0.0' });
  const decision = engine.evaluate({ confidenceThreshold: 0.5, payload: {} });
  assert.equal(decision.outcome, DECISION_OUTCOMES.escalate);
  assert.equal(decision.ruleVersion, 'rules-2.0.0');
  assert.equal(decision.rationale, 'CONFIDENCE_BREACH');
  assert.deepEqual(decision.failures, ['CONFIDENCE_BREACH']);
});

test('decision engine escalates governance exceptions before proceeding', () => {
  const engine = new DecisionEngine();
  const decision = engine.evaluate({ confidenceThreshold: 0.95, payload: { fee_waiver: true } });
  assert.equal(decision.outcome, DECISION_OUTCOMES.escalate);
  assert.equal(decision.rationale, 'GOVERNANCE_EXCEPTION');
});

test('decision engine evaluates an ordered policy catalog with explainable escalation', () => {
  let laterPolicyEvaluated = false;
  const engine = new DecisionEngine({
    policies: [
      {
        id: 'high-risk-value',
        evaluate: ({ payload }) => payload.value > 1_000
          ? { failure: 'HIGH_RISK_VALUE', rationale: 'HUMAN_REVIEW_REQUIRED' }
          : null
      },
      {
        id: 'later-policy',
        evaluate: () => {
          laterPolicyEvaluated = true;
          return 'UNEXPECTED_POLICY_FAILURE';
        }
      }
    ]
  });

  const decision = engine.evaluate({ confidenceThreshold: 0.95, payload: { value: 2_000 } });

  assert.equal(decision.outcome, DECISION_OUTCOMES.escalate);
  assert.equal(decision.policyId, 'high-risk-value');
  assert.equal(decision.rationale, 'HUMAN_REVIEW_REQUIRED');
  assert.deepEqual(decision.failures, ['HIGH_RISK_VALUE']);
  assert.equal(laterPolicyEvaluated, false);
});

test('decision engine validates policy catalog contracts', () => {
  assert.throws(
    () => new DecisionEngine({ policies: [{ id: 'missing-evaluator' }] }),
    error => error instanceof DecisionPolicyError
  );
});

test('workflow engine enforces declared transitions and versions state changes', () => {
  const engine = new WorkflowEngine();
  engine.register('enrollment', {
    initialState: 'RECEIVED',
    transitions: {
      RECEIVED: { approve: 'COMPLETED', reject: 'ESCALATED' }
    }
  });
  const started = engine.start('enrollment', { request_id: 'REQ-WORKFLOW-001' });
  const completed = engine.transition(started, 'approve');
  assert.equal(completed.state, 'COMPLETED');
  assert.equal(completed.version, 2);
  assert.equal(completed.context.request_id, 'REQ-WORKFLOW-001');
});

test('workflow engine rejects undeclared transitions and stale versions', () => {
  const engine = new WorkflowEngine();
  engine.register('enrollment', { initialState: 'RECEIVED', transitions: { RECEIVED: { approve: 'COMPLETED' } } });
  const started = engine.start('enrollment');
  assert.throws(() => engine.transition(started, 'cancel'), error => error instanceof InvalidWorkflowTransitionError);
  assert.throws(() => engine.transition(started, 'approve', 2), /version conflict/);
});

test('workflow engine executes events through a tenant-scoped store', async () => {
  const engine = new WorkflowEngine();
  const store = new MemoryWorkflowStore();
  engine.register('enrollment', { initialState: 'RECEIVED', transitions: { RECEIVED: { approve: 'COMPLETED' } } });
  await store.save({ tenantId: 'TNT-ONE', instanceId: 'WF-1', workflow: engine.start('enrollment') });

  const completed = await engine.executeEvent({
    tenantId: 'TNT-ONE',
    instanceId: 'WF-1',
    event: 'approve',
    store
  });

  assert.equal(completed.state, 'COMPLETED');
  assert.equal(completed.version, 2);
});

test('workflow engine acknowledges a due timer only after its event succeeds', async () => {
  const engine = new WorkflowEngine();
  const workflowStore = new MemoryWorkflowStore();
  const timerStore = new MemoryWorkflowTimerStore();
  engine.register('enrollment', { initialState: 'RECEIVED', transitions: { RECEIVED: { approve: 'COMPLETED' } } });
  await workflowStore.save({ tenantId: 'TNT-ONE', instanceId: 'WF-1', workflow: engine.start('enrollment') });
  await timerStore.schedule({
    tenantId: 'TNT-ONE',
    timerId: 'TIMER-1',
    dueAt: '2026-01-01T00:00:00.000Z',
    payload: { instanceId: 'WF-1', event: 'approve' }
  });

  const processed = await engine.processDueTimer({
    tenantId: 'TNT-ONE',
    timerStore,
    workflowStore,
    now: new Date('2026-01-02T00:00:00.000Z')
  });

  assert.equal(processed.workflow.state, 'COMPLETED');
  assert.equal(await timerStore.claimDue({ tenantId: 'TNT-ONE', now: new Date('2026-01-02T00:00:00.000Z') }), null);

  await timerStore.schedule({
    tenantId: 'TNT-ONE',
    timerId: 'TIMER-2',
    dueAt: '2026-01-01T00:00:00.000Z',
    payload: { instanceId: 'WF-1', event: 'missing' }
  });
  await assert.rejects(
    () => engine.processDueTimer({ tenantId: 'TNT-ONE', timerStore, workflowStore, now: new Date('2026-01-02T00:00:00.000Z') }),
    InvalidWorkflowTransitionError
  );
  assert.equal((await timerStore.claimDue({ tenantId: 'TNT-ONE', now: new Date('2026-01-02T00:00:00.000Z') })).timerId, 'TIMER-2');
});

test('workflow store persists tenant-scoped state with optimistic versions', async () => {
  const store = new MemoryWorkflowStore();
  const initial = { workflow_id: 'enrollment', state: 'RECEIVED', version: 1 };
  await store.save({ tenantId: 'TNT-ONE', instanceId: 'WF-1', workflow: initial });
  const updated = { ...initial, state: 'COMPLETED', version: 2 };
  await store.save({ tenantId: 'TNT-ONE', instanceId: 'WF-1', workflow: updated, expectedVersion: 1 });
  assert.deepEqual(await store.get({ tenantId: 'TNT-ONE', instanceId: 'WF-1' }), updated);
  assert.equal(await store.get({ tenantId: 'TNT-TWO', instanceId: 'WF-1' }), null);
  await assert.rejects(
    () => store.save({ tenantId: 'TNT-ONE', instanceId: 'WF-1', workflow: { ...updated, version: 3 }, expectedVersion: 1 }),
    error => error instanceof WorkflowVersionConflictError && error.actualVersion === 2
  );
});

test('metrics registry renders counters and duration summaries', () => {
  const metrics = new MetricsRegistry();
  metrics.increment('nexus_http_requests_total', { method: 'GET', status_code: 200 });
  metrics.observe('nexus_http_request_duration_ms', 12, { method: 'GET' });
  const output = metrics.toPrometheus();
  assert.match(output, /nexus_http_requests_total\{method="GET",status_code="200"\} 1/);
  assert.match(output, /nexus_http_request_duration_ms_count\{method="GET"\} 1/);
  assert.match(output, /nexus_http_request_duration_ms_sum\{method="GET"\} 12/);
});

test('memory engine isolates tenants and enforces expiration and deletion', () => {
  const memory = new MemoryEngine();
  memory.set({ tenantId: 'TNT-ONE', key: 'profile', value: { name: 'A' } });
  memory.set({ tenantId: 'TNT-TWO', key: 'profile', value: { name: 'B' }, expiresAt: '2026-01-02T00:00:00.000Z' });
  assert.deepEqual(memory.get({ tenantId: 'TNT-ONE', key: 'profile' }), { name: 'A' });
  assert.equal(memory.get({ tenantId: 'TNT-TWO', key: 'profile', now: new Date('2026-01-03T00:00:00.000Z') }), null);
  memory.deleteTenant('TNT-ONE');
  assert.equal(memory.get({ tenantId: 'TNT-ONE', key: 'profile' }), null);
});

test('memory store persists tenant-scoped values with expiration and deletion', async () => {
  const store = new MemoryMemoryStore();
  await store.set({ tenantId: 'TNT-ONE', key: 'profile', value: { name: 'A' } });
  await store.set({ tenantId: 'TNT-TWO', key: 'profile', value: { name: 'B' }, expiresAt: '2026-01-02T00:00:00.000Z' });
  assert.deepEqual(await store.get({ tenantId: 'TNT-ONE', key: 'profile' }), { name: 'A' });
  assert.equal(await store.get({ tenantId: 'TNT-TWO', key: 'profile', now: new Date('2026-01-03T00:00:00.000Z') }), null);
  await store.deleteTenant('TNT-ONE');
  assert.equal(await store.get({ tenantId: 'TNT-ONE', key: 'profile' }), null);
});

test('task queue store scopes durable queue semantics by tenant', async () => {
  const store = new MemoryTaskQueueStore();
  await store.enqueue({ tenantId: 'TNT-ONE', task: { task_id: 'TASK-1', worker_id: 'worker-1' } });
  await store.enqueue({ tenantId: 'TNT-ONE', task: { task_id: 'TASK-2', worker_id: 'worker-1' } });
  await store.enqueue({ tenantId: 'TNT-TWO', task: { task_id: 'TASK-1', worker_id: 'worker-2' } });
  assert.deepEqual(await store.dequeue({ tenantId: 'TNT-ONE' }), { task_id: 'TASK-1', worker_id: 'worker-1' });
  assert.equal(await store.requeue({ tenantId: 'TNT-ONE', taskId: 'TASK-1' }), true);
  assert.deepEqual(await store.dequeue({ tenantId: 'TNT-ONE' }), { task_id: 'TASK-2', worker_id: 'worker-1' });
  assert.equal(await store.dequeue({ tenantId: 'TNT-TWO' }).then(task => task.worker_id), 'worker-2');
  assert.equal(await store.acknowledge({ tenantId: 'TNT-ONE', taskId: 'TASK-2' }), true);
  assert.deepEqual(await store.dequeue({ tenantId: 'TNT-ONE' }), { task_id: 'TASK-1', worker_id: 'worker-1' });
  assert.equal(await store.acknowledge({ tenantId: 'TNT-ONE', taskId: 'TASK-1' }), true);
  assert.equal(await store.requeue({ tenantId: 'TNT-TWO', taskId: 'TASK-1' }), true);
  assert.deepEqual(await store.dequeue({ tenantId: 'TNT-TWO' }), { task_id: 'TASK-1', worker_id: 'worker-2' });
  assert.equal(await store.acknowledge({ tenantId: 'TNT-TWO', taskId: 'TASK-1' }), true);
});

test('task queue store recovers only stale in-flight tenant work', async () => {
  const store = new MemoryTaskQueueStore();
  const claimedAt = new Date('2026-01-01T00:00:00.000Z');
  const recoveryTime = new Date('2026-01-01T00:10:00.000Z');
  await store.enqueue({ tenantId: 'TNT-ONE', task: { task_id: 'STALE-1', worker_id: 'worker-1' } });
  await store.enqueue({ tenantId: 'TNT-ONE', task: { task_id: 'FRESH-1', worker_id: 'worker-1' } });
  await store.enqueue({ tenantId: 'TNT-TWO', task: { task_id: 'STALE-2', worker_id: 'worker-2' } });
  await store.dequeue({ tenantId: 'TNT-ONE', now: claimedAt });
  await store.dequeue({ tenantId: 'TNT-ONE', now: new Date('2026-01-01T00:09:30.000Z') });
  await store.dequeue({ tenantId: 'TNT-TWO', now: claimedAt });

  assert.equal(await store.recoverStale({ tenantId: 'TNT-ONE', now: recoveryTime, visibilityTimeoutMs: 300_000 }), 1);
  assert.deepEqual(await store.dequeue({ tenantId: 'TNT-ONE', now: recoveryTime }), { task_id: 'STALE-1', worker_id: 'worker-1' });
  assert.equal(await store.recoverStale({ tenantId: 'TNT-ONE', now: recoveryTime, visibilityTimeoutMs: 300_000 }), 0);
  assert.equal(await store.recoverStale({ tenantId: 'TNT-TWO', now: new Date('2026-01-01T00:04:00.000Z'), visibilityTimeoutMs: 300_000 }), 0);
});

test('workflow timer store claims due timers and isolates tenants', async () => {
  const store = new MemoryWorkflowTimerStore();
  await store.schedule({ tenantId: 'TNT-ONE', timerId: 'TIMER-1', dueAt: '2026-01-02T00:00:00.000Z', payload: { event: 'approve' } });
  await store.schedule({ tenantId: 'TNT-TWO', timerId: 'TIMER-1', dueAt: '2026-01-01T00:00:00.000Z' });
  assert.equal(await store.claimDue({ tenantId: 'TNT-ONE', now: new Date('2026-01-01T00:00:00.000Z') }), null);
  const claimed = await store.claimDue({ tenantId: 'TNT-ONE', now: new Date('2026-01-03T00:00:00.000Z') });
  assert.deepEqual({ ...claimed, claimedAt: undefined }, {
    tenantId: 'TNT-ONE',
    timerId: 'TIMER-1',
    dueAt: '2026-01-02T00:00:00.000Z',
    payload: { event: 'approve' },
    status: 'claimed',
    claimedAt: undefined
  });
  assert.ok(!Number.isNaN(Date.parse(claimed.claimedAt)));
  assert.equal(await store.acknowledge({ tenantId: 'TNT-ONE', timerId: 'TIMER-1' }), true);
  assert.equal(await store.cancel({ tenantId: 'TNT-TWO', timerId: 'TIMER-1' }), true);
  assert.equal(await store.claimDue({ tenantId: 'TNT-TWO', now: new Date('2026-01-03T00:00:00.000Z') }), null);
});

test('knowledge engine versions documents and enforces tenant and principal access', () => {
  const knowledge = new KnowledgeEngine();
  knowledge.addDocument({
    tenantId: 'TNT-ONE',
    documentId: 'academic-policy',
    version: 1,
    title: 'Academic policy',
    content: 'Prerequisites require twelve credits.',
    allowedPrincipals: ['WRK-REGISTRAR']
  });
  knowledge.addDocument({
    tenantId: 'TNT-ONE',
    documentId: 'academic-policy',
    version: 2,
    title: 'Academic policy',
    content: 'Prerequisites require fifteen credits.',
    allowedPrincipals: ['WRK-REGISTRAR']
  });
  assert.equal(knowledge.getDocument({ tenantId: 'TNT-TWO', documentId: 'academic-policy', principalId: 'WRK-REGISTRAR' }), null);
  assert.equal(knowledge.getDocument({ tenantId: 'TNT-ONE', documentId: 'academic-policy', principalId: 'WRK-OTHER' }), null);
  assert.equal(knowledge.getDocument({ tenantId: 'TNT-ONE', documentId: 'academic-policy', principalId: 'WRK-REGISTRAR' }).version, 2);
  assert.equal(knowledge.search({ tenantId: 'TNT-ONE', query: 'fifteen credits', principalId: 'WRK-REGISTRAR' })[0].score, 2);
  assert.equal(knowledge.searchVector({ tenantId: 'TNT-ONE', query: 'fifteen credits', principalId: 'WRK-REGISTRAR' })[0].document.version, 2);
  assert.deepEqual(knowledge.searchVector({ tenantId: 'TNT-ONE', query: 'fifteen credits', principalId: 'WRK-OTHER' }), []);
  const context = knowledge.retrieveContext({ tenantId: 'TNT-ONE', query: 'fifteen credits', principalId: 'WRK-REGISTRAR', maxCharacters: 30 });
  assert.equal(context.passages[0].documentId, 'academic-policy');
  assert.ok(context.context.length <= 30);
  assert.deepEqual(knowledge.retrieveContext({ tenantId: 'TNT-ONE', query: 'fifteen credits', principalId: 'WRK-OTHER' }).passages, []);
  assert.throws(() => knowledge.addDocument({ tenantId: 'TNT-ONE', documentId: 'academic-policy', version: 2, title: 'Duplicate', content: 'Duplicate' }), /already exists/);
});

test('communication engine requires consent and routes through a tenant-scoped adapter', async () => {
  const communication = new CommunicationEngine();
  const delivered = [];
  communication.registerAdapter('sms', async envelope => {
    delivered.push(envelope);
    return { provider_id: 'MSG-1' };
  });

  await assert.rejects(
    () => communication.send({ tenantId: 'TNT-ONE', recipientId: 'USER-1', channel: 'sms', message: 'Welcome' }),
    error => error instanceof CommunicationPolicyError && /consent is required/.test(error.message)
  );
  communication.setConsent({ tenantId: 'TNT-ONE', recipientId: 'USER-1', channel: 'sms', granted: true });
  const sent = await communication.send({
    tenantId: 'TNT-ONE',
    recipientId: 'USER-1',
    channel: 'sms',
    message: 'Welcome',
    metadata: { campaign: 'AMIS-ONBOARDING' }
  });

  assert.equal(sent.result.provider_id, 'MSG-1');
  assert.equal(delivered[0].tenantId, 'TNT-ONE');
  assert.deepEqual(await communication.listMessages({ tenantId: 'TNT-TWO' }), []);
  assert.equal((await communication.listMessages({ tenantId: 'TNT-ONE' })).length, 2);
});

test('communication delivery reconciliation is tenant-scoped and records provider status', async () => {
  const communication = new CommunicationEngine({ clock: () => Date.parse('2026-01-02T03:04:05.000Z') });
  communication.registerAdapter('sms', async () => ({ provider_id: 'PROVIDER-1' }));
  communication.setConsent({ tenantId: 'TNT-ONE', recipientId: 'USER-1', channel: 'sms', granted: true });
  const sent = await communication.send({ tenantId: 'TNT-ONE', recipientId: 'USER-1', channel: 'sms', message: 'Status me' });

  assert.equal(await communication.reconcileDelivery({ tenantId: 'TNT-TWO', messageId: sent.messageId, status: 'failed', providerReference: 'PROVIDER-1' }), null);
  const reconciled = await communication.reconcileDelivery({
    tenantId: 'TNT-ONE',
    messageId: sent.messageId,
    status: 'failed',
    providerReference: 'PROVIDER-1'
  });
  assert.equal(reconciled.status, 'failed');
  assert.equal(reconciled.providerReference, 'PROVIDER-1');
  assert.equal(reconciled.reconciledAt, '2026-01-02T03:04:05.000Z');
  assert.equal((await communication.listMessages({ tenantId: 'TNT-TWO' })).length, 0);
  await assert.rejects(
    () => communication.reconcileDelivery({ tenantId: 'TNT-ONE', messageId: sent.messageId, status: 'queued' }),
    /status must be delivered or failed/
  );
});

test('communication engine records opt-outs and provider failures and enforces tenant channel limits', async () => {
  let now = 1_000;
  const communication = new CommunicationEngine({ clock: () => now, rateLimit: { max: 1, windowMs: 100 } });
  communication.registerAdapter('email', async () => { throw new Error('PROVIDER_UNAVAILABLE'); });
  communication.setConsent({ tenantId: 'TNT-ONE', recipientId: 'USER-1', channel: 'email', granted: false });
  await assert.rejects(
    () => communication.send({ tenantId: 'TNT-ONE', recipientId: 'USER-1', channel: 'email', message: 'Nope' }),
    error => error instanceof CommunicationPolicyError
  );
  communication.setConsent({ tenantId: 'TNT-ONE', recipientId: 'USER-1', channel: 'email', granted: true });
  await assert.rejects(
    () => communication.send({ tenantId: 'TNT-ONE', recipientId: 'USER-1', channel: 'email', message: 'First' }),
    /PROVIDER_UNAVAILABLE/
  );
  communication.setConsent({ tenantId: 'TNT-ONE', recipientId: 'USER-2', channel: 'email', granted: true });
  await assert.rejects(
    () => communication.send({ tenantId: 'TNT-ONE', recipientId: 'USER-2', channel: 'email', message: 'Second' }),
    error => error instanceof CommunicationPolicyError && /rate limit exceeded/.test(error.message)
  );
  now += 101;
  const history = await communication.listMessages({ tenantId: 'TNT-ONE' });
  assert.deepEqual(history.map(record => record.status), ['blocked', 'dead_letter']);
});

test('communication engine retries transient provider failures before delivery or dead-lettering', async () => {
  let calls = 0;
  const communication = new CommunicationEngine({ retry: { maxAttempts: 2, delayMs: 0 } });
  communication.registerAdapter('sms', async () => {
    calls += 1;
    if (calls === 1) {
      throw new Error('TEMPORARY_FAILURE');
    }
    return { provider_id: 'MSG-RETRY' };
  });
  communication.setConsent({ tenantId: 'TNT-ONE', recipientId: 'USER-1', channel: 'sms', granted: true });
  const delivered = await communication.send({ tenantId: 'TNT-ONE', recipientId: 'USER-1', channel: 'sms', message: 'Retry me' });
  assert.equal(delivered.attempts, 2);
  assert.equal(calls, 2);

  const history = await communication.listMessages({ tenantId: 'TNT-ONE' });
  assert.deepEqual(history.map(record => record.status), ['delivered']);
});

test('communication rate limits are shared across engine instances and isolated by tenant and channel', async () => {
  const rateLimiter = new MemoryCommunicationRateLimiter();
  const first = new CommunicationEngine({ rateLimit: { max: 1, windowMs: 100 }, rateLimiter });
  const second = new CommunicationEngine({ rateLimit: { max: 1, windowMs: 100 }, rateLimiter });
  for (const communication of [first, second]) {
    communication.registerAdapter('sms', async () => ({ provider_id: 'MSG-SHARED' }));
    communication.registerAdapter('email', async () => ({ provider_id: 'MSG-SHARED-EMAIL' }));
  }
  first.setConsent({ tenantId: 'TNT-ONE', recipientId: 'USER-1', channel: 'sms', granted: true });
  second.setConsent({ tenantId: 'TNT-ONE', recipientId: 'USER-2', channel: 'sms', granted: true });
  second.setConsent({ tenantId: 'TNT-TWO', recipientId: 'USER-3', channel: 'sms', granted: true });
  second.setConsent({ tenantId: 'TNT-ONE', recipientId: 'USER-4', channel: 'email', granted: true });

  await first.send({ tenantId: 'TNT-ONE', recipientId: 'USER-1', channel: 'sms', message: 'First' });
  await assert.rejects(
    () => second.send({ tenantId: 'TNT-ONE', recipientId: 'USER-2', channel: 'sms', message: 'Second' }),
    /rate limit exceeded/
  );
  await second.send({ tenantId: 'TNT-TWO', recipientId: 'USER-3', channel: 'sms', message: 'Other tenant' });
  await second.send({ tenantId: 'TNT-ONE', recipientId: 'USER-4', channel: 'email', message: 'Other channel' });
});

test('communication provider circuits fail fast and recover through a half-open probe', async () => {
  let now = 1_000;
  let calls = 0;
  const communication = new CommunicationEngine({
    clock: () => now,
    circuitBreaker: new MemoryCommunicationCircuitBreaker({ failureThreshold: 2, openMs: 100 }),
    rateLimit: null
  });
  communication.registerAdapter('sms', async () => {
    calls += 1;
    if (calls <= 2) {
      throw new Error('PROVIDER_UNAVAILABLE');
    }
    return { provider_id: 'MSG-RECOVERED' };
  });
  communication.setConsent({ tenantId: 'TNT-ONE', recipientId: 'USER-1', channel: 'sms', granted: true });

  await assert.rejects(
    () => communication.send({ tenantId: 'TNT-ONE', recipientId: 'USER-1', channel: 'sms', message: 'Failure one' }),
    /PROVIDER_UNAVAILABLE/
  );
  await assert.rejects(
    () => communication.send({ tenantId: 'TNT-ONE', recipientId: 'USER-1', channel: 'sms', message: 'Failure two' }),
    /PROVIDER_UNAVAILABLE/
  );
  await assert.rejects(
    () => communication.send({ tenantId: 'TNT-ONE', recipientId: 'USER-1', channel: 'sms', message: 'Circuit open' }),
    error => error instanceof CommunicationPolicyError && /provider circuit is open/.test(error.message)
  );
  assert.equal(calls, 2);

  now += 101;
  const recovered = await communication.send({ tenantId: 'TNT-ONE', recipientId: 'USER-1', channel: 'sms', message: 'Probe' });
  assert.equal(recovered.result.provider_id, 'MSG-RECOVERED');
  assert.equal(calls, 3);
});

test('integration fabric records delivery and provider failure history by tenant', async () => {
  const fabric = new IntegrationFabric();
  const delivered = [];
  fabric.registerTransformer('uppercase', payload => ({ ...payload, name: payload.name.toUpperCase() }));
  fabric.registerAdapter('registry', async envelope => {
    delivered.push(envelope);
    return { external_id: 'REG-1', accepted: true };
  });

  const invocation = await fabric.invoke({
    tenantId: 'TNT-ONE',
    adapterId: 'registry',
    transformerId: 'uppercase',
    payload: { name: 'amis' },
    metadata: { request_id: 'REQ-1' }
  });

  assert.deepEqual(delivered[0].payload, { name: 'AMIS' });
  assert.equal(invocation.result.external_id, 'REG-1');
  assert.equal((await fabric.listInvocations({ tenantId: 'TNT-TWO' })).length, 0);
  assert.equal((await fabric.listInvocations({ tenantId: 'TNT-ONE' })).length, 1);
  fabric.registerAdapter('failing', async () => { throw new Error('ADAPTER_UNAVAILABLE'); });
  await assert.rejects(
    () => fabric.invoke({ tenantId: 'TNT-ONE', adapterId: 'failing', payload: {} }),
    /ADAPTER_UNAVAILABLE/
  );
  const history = await fabric.listInvocations({ tenantId: 'TNT-ONE' });
  assert.deepEqual(history.map(record => record.status), ['delivered', 'dead_letter']);
  await assert.rejects(
    () => fabric.invoke({ tenantId: 'TNT-ONE', adapterId: 'missing', payload: {} }),
    error => error instanceof IntegrationPolicyError
  );
});

test('integration fabric records tenant-scoped inbound webhooks as pending invocations', async () => {
  const fabric = new IntegrationFabric({ clock: () => Date.parse('2026-01-02T03:04:05.000Z') });
  fabric.registerAdapter('registry', async () => ({ accepted: true }));

  const received = await fabric.receiveWebhook({
    tenantId: 'TNT-ONE',
    adapterId: 'registry',
    eventId: 'EVENT-1',
    payload: { external_id: 'EXT-1' },
    metadata: { source: 'registry' }
  });
  assert.equal(received.status, 'pending');
  assert.equal(received.eventId, 'EVENT-1');
  assert.equal(received.invokedAt, '2026-01-02T03:04:05.000Z');
  const replay = await fabric.receiveWebhook({
    tenantId: 'TNT-ONE',
    adapterId: 'registry',
    eventId: 'EVENT-1',
    payload: { external_id: 'CHANGED' }
  });
  assert.equal(replay.invocationId, received.invocationId);
  assert.deepEqual(replay.payload, received.payload);
  assert.deepEqual((await fabric.listInvocations({ tenantId: 'TNT-ONE' }))[0].payload, { external_id: 'EXT-1' });
  assert.equal((await fabric.listInvocations({ tenantId: 'TNT-ONE' })).length, 1);
  const otherTenant = await fabric.receiveWebhook({
    tenantId: 'TNT-TWO',
    adapterId: 'registry',
    eventId: 'EVENT-1',
    payload: { external_id: 'OTHER' }
  });
  assert.equal(otherTenant.tenantId, 'TNT-TWO');
  assert.deepEqual((await fabric.listInvocations({ tenantId: 'TNT-TWO' })).map(invocation => invocation.payload), [{ external_id: 'OTHER' }]);
  await assert.rejects(
    () => fabric.receiveWebhook({ tenantId: 'TNT-ONE', adapterId: 'missing', payload: {} }),
    error => error instanceof IntegrationPolicyError
  );
});

test('integration fabric dispatches inbound webhooks once and reconciles delivery', async () => {
  const fabric = new IntegrationFabric();
  const delivered = [];
  fabric.registerAdapter('registry', async envelope => {
    delivered.push(envelope);
    return { accepted: true };
  });

  const first = await fabric.receiveWebhook({
    tenantId: 'TNT-ONE',
    adapterId: 'registry',
    eventId: 'EVENT-DISPATCH-1',
    payload: { external_id: 'EXT-DISPATCH-1' }
  });
  const replay = await fabric.receiveWebhook({
    tenantId: 'TNT-ONE',
    adapterId: 'registry',
    eventId: 'EVENT-DISPATCH-1',
    payload: { external_id: 'SHOULD-NOT-DISPATCH' }
  });

  assert.equal(replay.invocationId, first.invocationId);
  const result = await fabric.processNext({ tenantId: 'TNT-ONE' });
  assert.equal(result.status, 'delivered');
  assert.deepEqual(delivered[0].payload, { external_id: 'EXT-DISPATCH-1' });
  assert.equal((await fabric.listInvocations({ tenantId: 'TNT-ONE' }))[0].status, 'delivered');
  assert.equal(await fabric.processNext({ tenantId: 'TNT-ONE' }), null);

  const postDeliveryReplay = await fabric.receiveWebhook({
    tenantId: 'TNT-ONE',
    adapterId: 'registry',
    eventId: 'EVENT-DISPATCH-1',
    payload: { external_id: 'SHOULD-STILL-NOT-DISPATCH' }
  });
  assert.equal(postDeliveryReplay.status, 'delivered');
  assert.equal(delivered.length, 1);
});

test('integration webhook dispatch keeps failed inbound work pending for recovery', async () => {
  const fabric = new IntegrationFabric();
  let attempts = 0;
  fabric.registerAdapter('recovering', async () => {
    attempts += 1;
    if (attempts === 1) {
      throw new Error('TEMPORARY_WEBHOOK_FAILURE');
    }
    return { accepted: true };
  });

  const received = await fabric.receiveWebhook({
    tenantId: 'TNT-ONE',
    adapterId: 'recovering',
    eventId: 'EVENT-RECOVERY-1',
    payload: { external_id: 'EXT-RECOVERY-1' }
  });

  await assert.rejects(
    () => fabric.processNext({ tenantId: 'TNT-ONE' }),
    /TEMPORARY_WEBHOOK_FAILURE/
  );
  assert.equal((await fabric.listInvocations({ tenantId: 'TNT-ONE' }))[0].status, 'pending');
  assert.equal(await fabric.processNext({ tenantId: 'TNT-TWO' }), null);

  const recovered = await fabric.processNext({ tenantId: 'TNT-ONE' });
  assert.equal(recovered.invocationId, received.invocationId);
  assert.equal(recovered.status, 'delivered');
  assert.equal((await fabric.listInvocations({ tenantId: 'TNT-ONE' }))[0].status, 'delivered');
  assert.equal(attempts, 2);
});

test('integration fabric reconciles provider status by tenant-scoped invocation id', async () => {
  const fabric = new IntegrationFabric({ clock: () => Date.parse('2026-01-02T03:04:05.000Z') });
  fabric.registerAdapter('registry', async () => ({ accepted: true }));
  const delivered = await fabric.invoke({ tenantId: 'TNT-ONE', adapterId: 'registry', payload: { id: 1 } });

  const missing = await fabric.reconcileInvocation({
    tenantId: 'TNT-TWO',
    invocationId: delivered.invocationId,
    status: 'failed',
    providerReference: 'PROVIDER-1'
  });
  assert.equal(missing, null);
  const reconciled = await fabric.reconcileInvocation({
    tenantId: 'TNT-ONE',
    invocationId: delivered.invocationId,
    status: 'failed',
    providerReference: 'PROVIDER-1'
  });
  assert.equal(reconciled.status, 'failed');
  assert.equal(reconciled.providerReference, 'PROVIDER-1');
  assert.equal(reconciled.reconciledAt, '2026-01-02T03:04:05.000Z');
});

test('integration fabric encrypts configured adapter payloads and preserves tenant history', async () => {
  const transport = createAesGcmTransport('integration-test-secret');
  const fabric = new IntegrationFabric({ transportEncryption: transport });
  let delivered;
  fabric.registerAdapter('registry', async envelope => {
    delivered = envelope;
    return { accepted: true };
  });

  const invocation = await fabric.invoke({
    tenantId: 'TNT-ONE',
    adapterId: 'registry',
    payload: { name: 'private' }
  });

  assert.equal(delivered.payload.algorithm, 'aes-256-gcm');
  assert.notEqual(delivered.payload.ciphertext, undefined);
  assert.deepEqual(transport.decrypt(delivered.payload), { name: 'private' });
  assert.deepEqual((await fabric.listInvocations({ tenantId: 'TNT-ONE' }))[0].payload, delivered.payload);
  assert.equal(invocation.status, 'delivered');
  assert.throws(() => createAesGcmTransport('integration-test-secret').decrypt({ ...delivered.payload, auth_tag: 'tampered' }));
});

test('integration fabric queues tenant work and acknowledges processed tasks', async () => {
  const fabric = new IntegrationFabric();
  const delivered = [];
  fabric.registerAdapter('registry', async envelope => {
    delivered.push(envelope);
    return { accepted: true };
  });

  const queued = await fabric.enqueue({ tenantId: 'TNT-ONE', adapterId: 'registry', payload: { id: 1 } });
  assert.equal(queued.type, 'integration.invoke');
  assert.equal(await fabric.processNext({ tenantId: 'TNT-TWO' }), null);
  const invocation = await fabric.processNext({ tenantId: 'TNT-ONE' });
  assert.equal(invocation.invocationId, queued.task_id);
  assert.deepEqual(delivered[0].payload, { id: 1 });
  assert.equal(await fabric.processNext({ tenantId: 'TNT-ONE' }), null);
  assert.deepEqual(await fabric.listInvocations({ tenantId: 'TNT-TWO' }), []);
});

test('integration fabric requeues failed tenant work for recovery', async () => {
  const fabric = new IntegrationFabric();
  let calls = 0;
  fabric.registerAdapter('recovering', async () => {
    calls += 1;
    if (calls === 1) {
      throw new Error('TEMPORARY_UPSTREAM_FAILURE');
    }
    return { accepted: true };
  });

  const queued = await fabric.enqueue({ tenantId: 'TNT-ONE', adapterId: 'recovering', payload: { id: 2 } });
  await assert.rejects(
    () => fabric.processNext({ tenantId: 'TNT-ONE' }),
    /TEMPORARY_UPSTREAM_FAILURE/
  );
  assert.equal(await fabric.processNext({ tenantId: 'TNT-TWO' }), null);

  const recovered = await fabric.processNext({ tenantId: 'TNT-ONE' });
  assert.equal(recovered.invocationId, queued.task_id);
  assert.equal(recovered.status, 'delivered');
  assert.equal(calls, 2);
  assert.equal(await fabric.processNext({ tenantId: 'TNT-ONE' }), null);
});

test('integration fabric retries failures, dead-letters exhausted calls, and opens circuits', async () => {
  let now = 1_000;
  let calls = 0;
  const fabric = new IntegrationFabric({
    clock: () => now,
    retry: { maxAttempts: 2, delayMs: 0 },
    circuitBreaker: { failureThreshold: 1, resetTimeoutMs: 100 }
  });
  fabric.registerAdapter('unstable', async () => {
    calls += 1;
    throw new Error('UPSTREAM_DOWN');
  });

  await assert.rejects(
    () => fabric.invoke({ tenantId: 'TNT-ONE', adapterId: 'unstable', payload: { id: 1 } }),
    /UPSTREAM_DOWN/
  );
  assert.equal(calls, 2);
  assert.deepEqual((await fabric.listInvocations({ tenantId: 'TNT-ONE' })).map(record => ({ status: record.status, attempts: record.attempts })), [
    { status: 'dead_letter', attempts: 2 }
  ]);
  await assert.rejects(
    () => fabric.invoke({ tenantId: 'TNT-ONE', adapterId: 'unstable', payload: { id: 2 } }),
    error => error instanceof IntegrationPolicyError && /circuit is open/.test(error.message)
  );
  assert.equal(calls, 2);
  now += 101;
  await assert.rejects(() => fabric.invoke({ tenantId: 'TNT-ONE', adapterId: 'unstable', payload: { id: 3 } }), /UPSTREAM_DOWN/);
  assert.equal(calls, 4);
});

test('integration circuit state is shared across fabric instances', async () => {
  const circuitStore = new MemoryIntegrationCircuitStore();
  let calls = 0;
  const options = {
    circuitStore,
    clock: () => 1_000,
    circuitBreaker: { failureThreshold: 1, resetTimeoutMs: 100 }
  };
  const first = new IntegrationFabric(options);
  const second = new IntegrationFabric(options);
  const failingAdapter = async () => {
    calls += 1;
    throw new Error('UPSTREAM_DOWN');
  };
  first.registerAdapter('registry', failingAdapter);
  second.registerAdapter('registry', failingAdapter);

  await assert.rejects(
    () => first.invoke({ tenantId: 'TNT-ONE', adapterId: 'registry', payload: { id: 1 } }),
    /UPSTREAM_DOWN/
  );
  await assert.rejects(
    () => second.invoke({ tenantId: 'TNT-TWO', adapterId: 'registry', payload: { id: 2 } }),
    error => error instanceof IntegrationPolicyError && /circuit is open/.test(error.message)
  );
  assert.equal(calls, 1);
});

test('analytics engine summarizes anonymized outcomes and isolates tenants', () => {
  const analytics = new AnalyticsEngine();
  analytics.record({
    tenantId: 'TNT-ONE',
    executionId: 'EXE-1',
    workerId: 'worker-1',
    outcome: 'COMPLETED',
    durationMs: 100,
    confidence: 0.98,
    recordedAt: '2026-01-01T00:00:00.000Z'
  });
  analytics.record({
    tenantId: 'TNT-ONE',
    executionId: 'EXE-2',
    workerId: 'worker-1',
    outcome: 'ESCALATED',
    durationMs: 300,
    confidence: 0.7,
    escalated: true,
    recordedAt: '2026-01-01T01:00:00.000Z'
  });
  analytics.record({
    tenantId: 'TNT-TWO',
    executionId: 'EXE-3',
    workerId: 'worker-2',
    outcome: 'COMPLETED',
    durationMs: 50,
    recordedAt: '2026-01-01T00:30:00.000Z'
  });

  const summary = analytics.summarize({
    tenantId: 'TNT-ONE',
    since: '2026-01-01T00:00:00.000Z',
    until: '2026-01-01T02:00:00.000Z'
  });
  assert.equal(summary.execution_count, 2);
  assert.deepEqual(summary.outcome_counts, { COMPLETED: 1, ESCALATED: 1 });
  assert.equal(summary.escalation_rate, 0.5);
  assert.equal(summary.average_duration_ms, 200);
  assert.equal(summary.capacity_velocity_per_hour, 1);
  assert.equal(analytics.listEvents({ tenantId: 'TNT-TWO' }).length, 1);
  assert.throws(
    () => analytics.record({ tenantId: 'TNT-ONE', executionId: 'EXE-4', workerId: 'worker-1', outcome: 'FAILED', durationMs: -1 }),
    error => error instanceof AnalyticsValidationError
  );
});

test('capacity registry acquires the least-utilized worker and isolates tenants', async () => {
  const registry = new MemoryCapacityRegistry();
  await registry.register({ tenantId: 'TNT-ONE', instanceId: 'INSTANCE-1', workerId: 'worker-b', capacity: 2, active: 1 });
  await registry.register({ tenantId: 'TNT-ONE', instanceId: 'INSTANCE-2', workerId: 'worker-a', capacity: 4 });
  await registry.register({ tenantId: 'TNT-TWO', instanceId: 'INSTANCE-3', workerId: 'worker-c', capacity: 4 });

  const lease = await registry.acquire({ tenantId: 'TNT-ONE' });
  assert.equal(lease.workerId, 'worker-a');
  assert.equal(lease.active, 1);
  assert.equal((await registry.list({ tenantId: 'TNT-TWO' })).length, 1);
  assert.equal(await registry.heartbeat({ tenantId: 'TNT-ONE', instanceId: 'INSTANCE-2', workerId: 'worker-a' }), true);
  assert.equal(await registry.release({ tenantId: 'TNT-ONE', instanceId: 'INSTANCE-2', workerId: 'worker-a' }), true);
  assert.equal(await registry.release({ tenantId: 'TNT-ONE', instanceId: 'INSTANCE-2', workerId: 'worker-a' }), false);
  await registry.register({ tenantId: 'TNT-ONE', instanceId: 'INSTANCE-4', workerId: 'worker-d', capacity: 1, active: 1, heartbeatAt: '2026-01-01T00:00:00.000Z' });
  assert.equal(await registry.recoverStale({ tenantId: 'TNT-ONE', before: '2026-01-02T00:00:00.000Z' }), 1);
  assert.equal((await registry.list({ tenantId: 'TNT-ONE' })).find(worker => worker.workerId === 'worker-d').active, 0);
  await assert.rejects(
    () => registry.register({ tenantId: 'TNT-ONE', instanceId: 'INSTANCE-1', workerId: 'worker-z', capacity: 0 }),
    error => error instanceof CapacityRegistryError
  );
});

test('agent runtime enforces a deterministic per-execution token budget', async () => {
  const runtime = new AgentRuntime();
  runtime.register('budgeted-worker', async ({ tokenBudget }) => {
    assert.deepEqual(tokenBudget.consume(3), { consumed: 3, remaining: 2 });
    assert.deepEqual(tokenBudget.getUsage(), { consumed: 3, remaining: 2 });
    await assert.rejects(
      async () => tokenBudget.consume(3),
      error => {
        assert.ok(error instanceof TokenBudgetExceededError);
        assert.equal(error.workerId, 'budgeted-worker');
        assert.equal(error.tokenBudget, 5);
        assert.equal(error.consumedTokens, 3);
        return true;
      }
    );
    return tokenBudget.consume(2);
  });

  assert.deepEqual(await runtime.execute('budgeted-worker', {}, { tokenBudget: 5 }), { consumed: 5, remaining: 0 });
});

test('agent runtime enforces a bounded execution context size', async () => {
  const runtime = new AgentRuntime({ maxContextBytes: 32 });
  let executions = 0;
  runtime.register('bounded-worker', async () => {
    executions += 1;
    return { accepted: true };
  });

  assert.deepEqual(await runtime.execute('bounded-worker', { request: 'ok' }), { accepted: true });
  await assert.rejects(
    () => runtime.execute('bounded-worker', { request: 'x'.repeat(64) }),
    error => {
      assert.ok(error instanceof ExecutionContextLimitError);
      assert.equal(error.workerId, 'bounded-worker');
      assert.equal(error.maxContextBytes, 32);
      assert.ok(error.contextBytes > 32);
      return true;
    }
  );
  assert.equal(executions, 1);
});

test('agent runtime enforces a bounded execution result size', async () => {
  const runtime = new AgentRuntime({ maxResultBytes: 32 });
  runtime.register('result-bounded-worker', async ({ compact }) => compact
    ? { accepted: true }
    : { output: 'x'.repeat(64) });

  assert.deepEqual(await runtime.execute('result-bounded-worker', { compact: true }), { accepted: true });
  await assert.rejects(
    () => runtime.execute('result-bounded-worker', { compact: false }),
    error => {
      assert.ok(error instanceof ExecutionResultLimitError);
      assert.equal(error.workerId, 'result-bounded-worker');
      assert.equal(error.maxResultBytes, 32);
      assert.ok(error.resultBytes > 32);
      return true;
    }
  );
});

test('agent runtime isolates nested execution context references', async () => {
  const runtime = new AgentRuntime();
  runtime.register('isolated-worker', async context => {
    context.payload.status = 'worker-updated';
    return context.payload.status;
  });
  const context = { payload: { status: 'caller-owned' } };

  assert.equal(await runtime.execute('isolated-worker', context), 'worker-updated');
  assert.equal(context.payload.status, 'caller-owned');
});

test('agent runtime can execute a module worker in an isolated worker thread', async () => {
  const runtime = new AgentRuntime({ timeoutMs: 5_000 });
  runtime.registerWorkerThread(
    'thread-worker',
    new URL('./fixtures/agent-worker.js', import.meta.url).href,
    { maxOldGenerationSizeMb: 32 }
  );
  const context = { payload: { status: 'caller-owned' } };

  const result = await runtime.execute('thread-worker', context);

  assert.equal(result.isMainThread, false);
  assert.equal(result.status, 'worker-updated');
  assert.equal(context.payload.status, 'caller-owned');
});

test('agent runtime can execute a module worker in an isolated child process', async () => {
  const runtime = new AgentRuntime({ timeoutMs: 5_000 });
  runtime.registerWorkerProcess(
    'process-worker',
    new URL('./fixtures/process-agent-worker.js', import.meta.url).href,
    { maxOldGenerationSizeMb: 32 }
  );
  const context = { payload: { status: 'caller-owned' } };

  const result = await runtime.execute('process-worker', context);

  assert.notEqual(result.pid, process.pid);
  assert.equal(result.status, 'process-updated');
  assert.equal(context.payload.status, 'caller-owned');
});

test('agent runtime terminates an isolated worker thread on timeout', async () => {
  const runtime = new AgentRuntime({ timeoutMs: 10 });
  runtime.registerWorkerThread('slow-thread-worker', new URL('./fixtures/slow-agent-worker.js', import.meta.url).href);

  await assert.rejects(
    () => runtime.execute('slow-thread-worker', {}),
    error => error instanceof ExecutionTimeoutError && error.workerId === 'slow-thread-worker'
  );
});

test('agent runtime terminates an isolated child process on timeout', async () => {
  const runtime = new AgentRuntime({ timeoutMs: 10 });
  runtime.registerWorkerProcess('slow-process-worker', new URL('./fixtures/slow-agent-worker.js', import.meta.url).href);

  await assert.rejects(
    () => runtime.execute('slow-process-worker', {}),
    error => error instanceof ExecutionTimeoutError && error.workerId === 'slow-process-worker'
  );
});

test('agent runtime force-kills a non-cooperative child process after timeout grace', async () => {
  const runtime = new AgentRuntime({ timeoutMs: 10, processTerminationGraceMs: 20 });
  runtime.registerWorkerProcess('stubborn-process-worker', new URL('./fixtures/stubborn-process-agent-worker.js', import.meta.url).href);

  await assert.rejects(
    () => runtime.execute('stubborn-process-worker', {}),
    error => error instanceof ExecutionTimeoutError && error.workerId === 'stubborn-process-worker'
  );
});