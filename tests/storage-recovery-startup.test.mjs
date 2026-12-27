import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

async function profile(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-storage-startup-'));
  const oldDir = process.env.SANMAO_DATA_DIR;
  const oldPhase = process.env.NEXT_PHASE;
  process.env.SANMAO_DATA_DIR = root;
  delete process.env.NEXT_PHASE;
  t.after(async () => {
    if (oldDir === undefined) delete process.env.SANMAO_DATA_DIR;
    else process.env.SANMAO_DATA_DIR = oldDir;
    if (oldPhase === undefined) delete process.env.NEXT_PHASE;
    else process.env.NEXT_PHASE = oldPhase;
    await rm(root, { recursive: true, force: true });
  });
  return root;
}

test('interrupted restore is recovered before worker startup; the build phase does not recover live state', async (t) => {
  const root = await profile(t);
  const current = path.join(root, 'sanmao.sqlite');
  const pending = path.join(root, '.restore-rollback-startup');
  const backup = path.join(pending, 'original.sqlite');
  const original = Buffer.from('original database fixture');
  await mkdir(pending);
  await writeFile(backup, original);
  await writeFile(current, 'incomplete install fixture');
  await writeFile(path.join(pending, 'journal.json'), JSON.stringify({
    version: 1, phase: 'active', entries: [{
      target: current, backup, existed: true, captured: true,
      sha256: createHash('sha256').update(original).digest('hex'),
    }],
  }));
  let started = 0;
  let agentRunsStarted = 0;
  let schedulesStarted = 0;
  const load = createTsRequire(process.cwd(), {
    './apps/api/agent-assistant-run-reconciler': { startAgentAssistantRunReconciler() {
      agentRunsStarted += 1;
      assert.deepEqual(readFileSync(current), original);
    } },
    './apps/api/agent-schedule-composition': { reconcileAgentSchedules: async () => ({ started: 0, skipped: 0, failed: 0 }) },
    './apps/worker/agent-schedule-reconciler': { startAgentScheduleReconciler() {
      schedulesStarted += 1;
      assert.deepEqual(readFileSync(current), original);
    } },
    './apps/worker/task-reconciler': { startTaskReconciler() { started += 1; assert.deepEqual(readFileSync(current), original); } },
  });
  const { register } = load('./instrumentation.node');
  process.env.NEXT_PHASE = 'phase-production-build';
  await register();
  assert.equal(started, 0);
  assert.equal(agentRunsStarted, 0);
  assert.equal(schedulesStarted, 0);
  assert.equal(readFileSync(current, 'utf8'), 'incomplete install fixture');
  delete process.env.NEXT_PHASE;
  await register();
  assert.equal(started, 1);
  assert.equal(agentRunsStarted, 1);
  assert.equal(schedulesStarted, 1);
  await assert.rejects(stat(pending), { code: 'ENOENT' });
});

test('server instrumentation starts Node recovery in development and production, but not Edge', async (t) => {
  const oldRuntime = process.env.NEXT_RUNTIME;
  const oldEnvironment = process.env.NODE_ENV;
  t.after(() => {
    if (oldRuntime === undefined) delete process.env.NEXT_RUNTIME;
    else process.env.NEXT_RUNTIME = oldRuntime;
    if (oldEnvironment === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = oldEnvironment;
  });

  let nodeStarts = 0;
  const load = createTsRequire(process.cwd(), {
    './instrumentation.node': { register() { nodeStarts += 1; } },
  });
  const { register } = load('./instrumentation');

  process.env.NEXT_RUNTIME = 'nodejs';
  process.env.NODE_ENV = 'development';
  await register();
  assert.equal(nodeStarts, 1, 'development server recovery must be active');

  process.env.NEXT_RUNTIME = 'edge';
  process.env.NODE_ENV = 'production';
  await register();
  assert.equal(nodeStarts, 1, 'Node recovery must not load in Edge');

  process.env.NEXT_RUNTIME = 'nodejs';
  await register();
  assert.equal(nodeStarts, 2, 'production server recovery must remain active');
});
test('running task reconciliation is tracked and a drain prevents a new reconciliation pass', async (t) => {
  await profile(t);
  const began = Promise.withResolvers();
  const finish = Promise.withResolvers();
  let refreshed = 0;
  const load = createTsRequire(process.cwd(), {
    '../../lib/upscale-task-store': { listRunnableUpscaleTasks: async () => [] },
    '../../lib/video-task-store': { listRunnableVideoTasks: async () => [{ id: 'fixture' }] },
    './upscale-task': { refreshUpscaleTask: async () => {} },
    './video-task': { async refreshVideoTask() { refreshed += 1; began.resolve(); await finish.promise; } },
  });
  const runtime = load('./lib/runtime-operation');
  load('./apps/worker/task-reconciler').startTaskReconciler();
  const worker = globalThis.__SANMAO_TASK_RECONCILER__;
  try {
    await began.promise;
    const draining = await runtime.beginRuntimeDrain('storage-test');
    assert.equal(draining.draining, true);
    assert.equal(draining.activeRequests, 1);
    await assert.rejects(worker.reconcileOnce(), runtime.RuntimeDrainingError);
    assert.equal(refreshed, 1);
    finish.resolve();
    assert.equal((await runtime.waitForRuntimeIdle(3000)).activeRequests, 0);
  } finally {
    worker.stop();
    finish.resolve();
    await runtime.waitForRuntimeIdle(3000);
    await runtime.cancelRuntimeDrain('storage-test');
    delete globalThis.__SANMAO_TASK_RECONCILER__;
  }
});
