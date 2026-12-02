import assert from 'node:assert/strict';
import test from 'node:test';
import ts from 'typescript';
import { readFile } from 'node:fs/promises';

async function loadRuntime() {
  const source = await readFile(new URL('../packages/task-runtime/runtime.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText.replace("from '../contracts'", "from '../contracts/task.ts'");
  return import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
}

const { TaskRuntime } = await loadRuntime();

async function loadTaskAdapter(fileName) {
  const source = await readFile(new URL(`../lib/${fileName}.ts`, import.meta.url), 'utf8');
  const runtimeSource = await readFile(new URL('../packages/task-runtime/runtime.ts', import.meta.url), 'utf8');
  const runtime = ts.transpileModule(runtimeSource, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText
    .replace("from '@/packages/task-runtime/runtime'", `from 'data:text/javascript;base64,${Buffer.from(runtime).toString('base64')}'`)
    .replace("from '../../packages/task-runtime/runtime'", `from 'data:text/javascript;base64,${Buffer.from(runtime).toString('base64')}'`);
  return import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
}

const videoAdapter = await loadTaskAdapter('video-task-runtime');
const upscaleAdapter = await loadTaskAdapter('upscale-task-runtime');
const cloneAdapter = await loadTaskAdapter('clone/task-runtime');

test('TaskRuntime normalizes legacy statuses and applies lifecycle policy', () => {
  const runtime = new TaskRuntime((status) => status === 'done' ? 'succeeded' : status);
  assert.equal(runtime.state('done'), 'succeeded');
  assert.equal(runtime.isActive('running'), true);
  assert.equal(runtime.isActive('done'), false);
  assert.equal(runtime.canCancel('queued'), true);
  assert.equal(runtime.canRetry('failed'), true);
  assert.equal(runtime.canRetry('done'), false);
  assert.equal(runtime.canTransition('running', 'succeeded'), true);
  assert.equal(runtime.canTransition('succeeded', 'running'), false);
});

test('video and upscale adapters preserve legacy cancel and retry decisions', () => {
  for (const [runtime, completedStatus, activeStatus] of [
    [videoAdapter.videoTaskRuntime, 'done', 'pending'],
    [upscaleAdapter.upscaleTaskRuntime, 'succeeded', 'queued'],
  ]) {
    assert.equal(runtime.canCancel(activeStatus), true);
    assert.equal(runtime.canCancel(completedStatus), false);
    assert.equal(runtime.canRetry('failed'), true);
    assert.equal(runtime.canRetry('cancelled'), true);
  }

  assert.equal(videoAdapter.canRetryVideoTask('done'), true);
  assert.equal(upscaleAdapter.canRetryUpscaleTask('succeeded'), true);
  assert.equal(videoAdapter.canRetryVideoTask('running'), false);
  assert.equal(upscaleAdapter.canRetryUpscaleTask('processing'), false);
});

test('video task timeout only closes accepted provider tasks after the orphan threshold', () => {
  const { isStaleVideoTask, VIDEO_TASK_STALE_AFTER_MS } = videoAdapter;
  const now = Date.parse('2026-10-11T12:00:00.000Z');
  const createdAt = new Date(now - VIDEO_TASK_STALE_AFTER_MS - 1).toISOString();

  assert.equal(isStaleVideoTask({ createdAt, providerTaskId: 'remote-1' }, now), true);
  assert.equal(isStaleVideoTask({ createdAt, startedAt: new Date(now - 60_000).toISOString(), providerTaskId: 'remote-just-accepted' }, now), false);
  assert.equal(isStaleVideoTask({ createdAt, providerTaskId: '  ' }, now), false, 'submission retry without a provider id must stay active');
  assert.equal(isStaleVideoTask({ createdAt: new Date(now).toISOString(), providerTaskId: 'remote-2' }, now), false);
  assert.equal(isStaleVideoTask({ createdAt: 'invalid', providerTaskId: 'remote-3' }, now), false);
  assert.equal(isStaleVideoTask({ createdAt, providerTaskId: 'remote-recovery', resultRecoveryStartedAt: now }, now), false);
  assert.equal(isStaleVideoTask({ createdAt, providerTaskId: 'remote-recovery', resultRecoveryStartedAt: now - VIDEO_TASK_STALE_AFTER_MS - 1 }, now), true);
});

test('Clone adapter preserves stage, cancellation, recovery, and idempotency behavior', () => {
  const { cloneTaskRuntime, canResumeCloneJob, reusesCloneJobIdempotencyKey, isCloneJobExecutionActive } = cloneAdapter;

  assert.equal(cloneTaskRuntime.state('planned'), 'waiting');
  assert.equal(cloneTaskRuntime.state('done'), 'succeeded');
  for (const stage of ['analyzing', 'scripting', 'voicing', 'imaging', 'rendering', 'assembling']) {
    assert.equal(cloneTaskRuntime.state(stage), 'running');
    assert.equal(isCloneJobExecutionActive(stage), true);
  }

  assert.equal(cloneTaskRuntime.canCancel('queued'), true);
  assert.equal(cloneTaskRuntime.canCancel('planned'), true);
  assert.equal(cloneTaskRuntime.canCancel('failed'), false);
  assert.equal(cloneTaskRuntime.canCancel('done'), false);
  assert.equal(cloneTaskRuntime.canCancel('cancelled'), false);

  for (const stage of ['queued', 'analyzing', 'planned', 'failed']) {
    assert.equal(canResumeCloneJob(stage), true);
    assert.equal(reusesCloneJobIdempotencyKey(stage), true);
  }
  for (const stage of ['done', 'cancelled']) {
    assert.equal(canResumeCloneJob(stage), false);
    assert.equal(reusesCloneJobIdempotencyKey(stage), false);
    assert.equal(isCloneJobExecutionActive(stage), false);
  }
  assert.equal(isCloneJobExecutionActive('planned'), false);
  assert.equal(isCloneJobExecutionActive('failed'), false);
});
