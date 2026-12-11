import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { FileExecutionStore, MemoryExecutionStore } from '../src/execution-store.js';

test('memory execution store returns an isolated copy', async () => {
  const store = new MemoryExecutionStore();
  const record = { execution_id: 'EXE-1', state: 'completed' };
  await store.save(record);
  record.state = 'failed';
  assert.equal((await store.get('EXE-1')).state, 'completed');
});

test('memory execution store returns null for an unknown execution', async () => {
  assert.equal(await new MemoryExecutionStore().get('EXE-unknown'), null);
});

test('memory execution store scopes idempotency keys by tenant', async () => {
  const store = new MemoryExecutionStore();
  await store.save({ execution_id: 'EXE-1', tenant_id: 'TNT-ONE0001', idempotency_key: 'idem-1' });
  await store.save({ execution_id: 'EXE-2', tenant_id: 'TNT-TWO0002', idempotency_key: 'idem-1' });

  assert.equal((await store.findByIdempotencyKey('TNT-ONE0001', 'idem-1')).execution_id, 'EXE-1');
  assert.equal(await store.findByIdempotencyKey('TNT-UNKNOWN', 'idem-1'), null);
});

test('memory execution store enforces tenant-scoped idempotency uniqueness on concurrent save', async () => {
  const store = new MemoryExecutionStore();
  const [first, second, crossTenant] = await Promise.all([
    store.save({ execution_id: 'EXE-CONC-1', tenant_id: 'TNT-ONE0001', idempotency_key: 'idem-race', state: 'completed' }),
    store.save({ execution_id: 'EXE-CONC-2', tenant_id: 'TNT-ONE0001', idempotency_key: 'idem-race', state: 'completed' }),
    store.save({ execution_id: 'EXE-CONC-3', tenant_id: 'TNT-TWO0002', idempotency_key: 'idem-race', state: 'completed' })
  ]);

  assert.equal(first.execution_id, 'EXE-CONC-1');
  assert.equal(second.execution_id, 'EXE-CONC-1');
  assert.equal(await store.get('EXE-CONC-2'), null);
  assert.equal(crossTenant.execution_id, 'EXE-CONC-3');
});

test('file execution store persists records and enforces tenant-scoped idempotency uniqueness', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-exec-store-'));
  const filePath = path.join(tempDir, 'executions.json');
  try {
    const store = new FileExecutionStore(filePath);
    const saved = await store.save({ execution_id: 'EXE-FILE-1', tenant_id: 'TNT-ONE0001', idempotency_key: 'idem-file-1', state: 'completed' });
    const duplicate = await store.save({ execution_id: 'EXE-FILE-2', tenant_id: 'TNT-ONE0001', idempotency_key: 'idem-file-1', state: 'completed' });
    assert.equal(saved.execution_id, 'EXE-FILE-1');
    assert.equal(duplicate.execution_id, 'EXE-FILE-1');

    const reloaded = new FileExecutionStore(filePath);
    assert.equal((await reloaded.get('EXE-FILE-1')).state, 'completed');
    assert.equal((await reloaded.findByIdempotencyKey('TNT-ONE0001', 'idem-file-1')).execution_id, 'EXE-FILE-1');
    assert.equal(await reloaded.findByIdempotencyKey('TNT-TWO0002', 'idem-file-1'), null);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
