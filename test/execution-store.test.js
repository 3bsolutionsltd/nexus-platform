import assert from 'node:assert/strict';
import test from 'node:test';
import { MemoryExecutionStore } from '../src/execution-store.js';

test('memory execution store returns an isolated copy', async () => {
  const store = new MemoryExecutionStore();
  const record = { execution_id: 'EXE-1', state: 'completed' };
  store.save(record);
  record.state = 'failed';
  assert.equal((await store.get('EXE-1')).state, 'completed');
});

test('memory execution store returns null for an unknown execution', async () => {
  assert.equal(await new MemoryExecutionStore().get('EXE-unknown'), null);
});

test('memory execution store scopes idempotency keys by tenant', async () => {
  const store = new MemoryExecutionStore();
  store.save({ execution_id: 'EXE-1', tenant_id: 'TNT-ONE0001', idempotency_key: 'idem-1' });
  store.save({ execution_id: 'EXE-2', tenant_id: 'TNT-TWO0002', idempotency_key: 'idem-1' });

  assert.equal((await store.findByIdempotencyKey('TNT-ONE0001', 'idem-1')).execution_id, 'EXE-1');
  assert.equal(await store.findByIdempotencyKey('TNT-UNKNOWN', 'idem-1'), null);
});
