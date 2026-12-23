import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createTsRequire } from './ts-require.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const task = { id: 'existing', createdAt: '2026-01-01T00:00:00Z', idempotencyKey: 'one' };

async function fixture(t, readFile = fs.readFile) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sanmao-task-read-failures-'));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const fileName = 'tasks.json';
  const taskPath = path.join(dataDir, fileName);
  const { createTaskStore } = createTsRequire(root, {
    './data-paths': { resolveLocalDataDir: () => dataDir },
    'node:fs/promises': { ...fs, readFile },
  })('./lib/task-store');
  return { dataDir, fileName, taskPath, store: createTaskStore({ fileName }) };
}

async function assertFailurePreservesFile(context, expected, original) {
  const { store, taskPath, dataDir, fileName } = context;
  let mutationCalled = false;
  const operations = [
    () => store.readAll(),
    () => store.find(task.id),
    () => store.findByKey(task.idempotencyKey),
    () => store.list(),
    () => store.page(),
    () => store.mutate((tasks) => { mutationCalled = true; tasks.length = 0; }),
    () => store.insert({ ...task, id: 'new' }),
    () => store.update(task.id, { createdAt: 'changed' }),
    () => store.remove(task.id),
  ];
  for (const operation of operations) {
    await assert.rejects(operation, expected);
    assert.equal(await fs.readFile(taskPath, 'utf8'), original);
    assert.deepEqual(await fs.readdir(dataDir), [fileName], 'no pending lock or temporary write remains');
  }
  assert.equal(mutationCalled, false, 'failed reads must not reach the mutation callback');
}

test('a missing task file is an empty store and can be initialized normally', async (t) => {
  const { store, taskPath } = await fixture(t);
  assert.deepEqual(await store.readAll(), []);
  assert.equal(await store.find(task.id), null);
  assert.equal(await store.findByKey(task.idempotencyKey), null);
  assert.deepEqual(await store.list(), []);
  assert.equal((await store.page()).total, 0);
  await assert.rejects(fs.stat(taskPath), { code: 'ENOENT' });
  assert.deepEqual(await store.insert(task), { task, created: true });
  assert.deepEqual(JSON.parse(await fs.readFile(taskPath, 'utf8')), [task]);
  assert.deepEqual(await store.readAll(), [task]);
});

for (const original of ['', '[{"id":"truncated"', 'not JSON']) {
  test(`invalid task JSON rejects reads and mutations without overwriting: ${JSON.stringify(original)}`, async (t) => {
    const context = await fixture(t);
    await fs.writeFile(context.taskPath, original);
    await assertFailurePreservesFile(context, SyntaxError, original);
  });
}

for (const original of ['null', '{}', '"text"', '42']) {
  test(`a non-array task document is rejected without overwriting: ${original}`, async (t) => {
    const context = await fixture(t);
    await fs.writeFile(context.taskPath, original);
    await assertFailurePreservesFile(context, /JSON 数组/, original);
  });
}

for (const code of ['EACCES', 'EPERM', 'EIO', undefined]) {
  test(`task read errors propagate unchanged and preserve data: ${code ?? 'no error code'}`, async (t) => {
    const failure = Object.assign(new Error('simulated read failure'), code ? { code } : {});
    const original = `${JSON.stringify([task], null, 2)}\n`;
    let blocked = true;
    const context = await fixture(t, async (...args) => {
      if (blocked) throw failure;
      return fs.readFile(...args);
    });
    await fs.writeFile(context.taskPath, original);
    await assertFailurePreservesFile(context, (error) => error === failure, original);

    blocked = false;
    const updated = await context.store.update(task.id, { createdAt: 'recovered' });
    assert.equal(updated.createdAt, 'recovered', 'a failed mutation must not poison the write queue');
    assert.deepEqual(await context.store.readAll(), [{ ...task, createdAt: 'recovered' }]);
  });
}

test('repairing a corrupt task file allows the same store to mutate again', async (t) => {
  const { store, taskPath } = await fixture(t);
  await fs.writeFile(taskPath, '[');
  await assert.rejects(store.insert(task), SyntaxError);
  await fs.writeFile(taskPath, JSON.stringify([task]));
  assert.deepEqual(await store.insert({ ...task, id: 'duplicate' }), { task, created: false });
  assert.deepEqual(await store.readAll(), [task]);
});
