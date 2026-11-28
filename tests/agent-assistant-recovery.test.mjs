import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sanmao-agent-recovery-'));
const previousDataDir = process.env.SANMAO_DATA_DIR;
process.env.SANMAO_DATA_DIR = dataDir;
const requireTs = createTsRequire(process.cwd());
const {
  startAgentAssistantRun,
  readAgentAssistantRun,
  resumeInterruptedAgentAssistantRun,
} = requireTs('./apps/api/agent-assistant-runs');
const owner = 'recovery-test-session';

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

async function waitForSnapshot(reader, ownerId, runId, predicate, timeoutMs = 3_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const snapshot = await reader(ownerId, runId);
    if (predicate(snapshot)) return snapshot;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const latest = await reader(ownerId, runId);
  assert.equal(predicate(latest), true, `unexpected run snapshot: ${JSON.stringify(latest)}`);
  return latest;
}

test.after(async () => {
  if (previousDataDir === undefined) delete process.env.SANMAO_DATA_DIR;
  else process.env.SANMAO_DATA_DIR = previousDataDir;
  await rm(dataDir, { recursive: true, force: true });
});

test('text-only interrupted runs can be explicitly reconstructed from the redacted request snapshot', async () => {
  const runId = 'recovery-text-only-01';
  const hold = deferred();
  let initialCalls = 0;
  let resumedInput;

  const started = await startAgentAssistantRun(
    {
      body: { model: 'auto', messages: [{ role: 'user', content: '读取项目并报告真实结果。' }] },
      signal: new AbortController().signal,
    },
    runId,
    owner,
    async (input, execution) => {
      initialCalls += 1;
      if (initialCalls === 1) {
        await execution.checkpoint({ checkpoint: {
          phase: 'before_tool',
          toolCallId: 'read-1',
          toolName: 'read_text_file',
          idempotencyKey: 'recovery-text-only-01:0:read-1',
          outcome: 'unknown',
          replay: 'manual',
        } });
        await execution.checkpoint({ completedToolCall: true, checkpoint: {
          phase: 'after_tool',
          toolCallId: 'read-1',
          toolName: 'read_text_file',
          idempotencyKey: 'recovery-text-only-01:0:read-1',
          outcome: 'completed',
          replay: 'safe',
        } });
        await hold.promise;
        return { kind: 'json', body: { ok: true, message: '旧执行完成。' } };
      }
      resumedInput = input.body;
      return { kind: 'json', body: { ok: true, message: '恢复执行完成。' } };
    },
  );
  assert.equal(started.run.resumeCapability, 'text_only');

  await waitForSnapshot(
    readAgentAssistantRun,
    owner,
    runId,
    (snapshot) => snapshot?.run?.checkpoint?.phase === 'after_tool',
  );
  const isolatedRuns = createTsRequire(process.cwd())('./apps/api/agent-assistant-runs');
  const interrupted = await waitForSnapshot(
    isolatedRuns.readAgentAssistantRun,
    owner,
    runId,
    (snapshot) => snapshot?.run?.state === 'interrupted',
  );
  assert.equal(interrupted.run.recovery, 'safe_to_continue');
  assert.equal(interrupted.run.resumeCapability, 'text_only');

  const resumed = await isolatedRuns.resumeInterruptedAgentAssistantRun(
    owner,
    runId,
    async (input) => {
      resumedInput = input.body;
      return { kind: 'json', body: { ok: true, message: '恢复执行完成。' } };
    },
  );
  assert.equal(resumed.ok, true);
  await waitForSnapshot(
    isolatedRuns.readAgentAssistantRun,
    owner,
    runId,
    (snapshot) => snapshot?.run?.state === 'succeeded',
  );
  assert.deepEqual(resumedInput.messages, [{ role: 'user', content: '读取项目并报告真实结果。' }]);
  assert.equal(resumedInput.model, 'auto');
  assert.equal(resumedInput.managedRun, true);
  assert.equal(resumedInput.runId, runId);

  hold.resolve();
  await new Promise((resolve) => setTimeout(resolve, 100));
});

test('attachments disable automatic interrupted recovery even after a completed checkpoint', async () => {
  const runId = 'recovery-attachment-02';
  const hold = deferred();
  let recoveryCalls = 0;

  const started = await startAgentAssistantRun(
    {
      body: {
        messages: [{ role: 'user', content: '读取参考图并继续。', files: [{ name: 'reference.png', artifactId: 'artifact-1' }] }],
      },
      signal: new AbortController().signal,
    },
    runId,
    owner,
    async (_input, execution) => {
      await execution.checkpoint({ completedToolCall: true, checkpoint: {
        phase: 'after_tool',
        toolCallId: 'read-attachment',
        toolName: 'read_media_file',
        outcome: 'completed',
        replay: 'safe',
      } });
      await hold.promise;
      return { kind: 'json', body: { ok: true } };
    },
  );
  assert.equal(started.run.resumeCapability, 'none');

  await waitForSnapshot(
    readAgentAssistantRun,
    owner,
    runId,
    (snapshot) => snapshot?.run?.checkpoint?.phase === 'after_tool',
  );
  const isolatedRuns = createTsRequire(process.cwd())('./apps/api/agent-assistant-runs');
  const interrupted = await waitForSnapshot(
    isolatedRuns.readAgentAssistantRun,
    owner,
    runId,
    (snapshot) => snapshot?.run?.state === 'interrupted',
  );
  assert.equal(interrupted.run.recovery, 'cannot_resume');
  assert.equal(interrupted.run.resumeCapability, 'none');

  const rejected = await isolatedRuns.resumeInterruptedAgentAssistantRun(owner, runId, async () => {
    recoveryCalls += 1;
    return { kind: 'json', body: { ok: true } };
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.status, 409);
  assert.equal(recoveryCalls, 0);
  hold.resolve();
  await new Promise((resolve) => setTimeout(resolve, 100));
});

test('an interrupted run with an unconfirmed tool effect requires review and cannot be replayed', async () => {
  const runId = 'recovery-unknown-effect-03';
  const hold = deferred();
  let recoveryCalls = 0;

  await startAgentAssistantRun(
    {
      body: { messages: [{ role: 'user', content: '生成并保存结果。' }] },
      signal: new AbortController().signal,
    },
    runId,
    owner,
    async (_input, execution) => {
      await execution.checkpoint({ checkpoint: {
        phase: 'before_tool',
        toolCallId: 'generate-1',
        toolName: 'image_generate',
        idempotencyKey: 'recovery-unknown-effect-03:0:generate-1',
        outcome: 'unknown',
        replay: 'manual',
      } });
      await hold.promise;
      return { kind: 'json', body: { ok: true } };
    },
  );

  await waitForSnapshot(
    readAgentAssistantRun,
    owner,
    runId,
    (snapshot) => snapshot?.run?.checkpoint?.phase === 'before_tool',
  );
  const isolatedRuns = createTsRequire(process.cwd())('./apps/api/agent-assistant-runs');
  const interrupted = await waitForSnapshot(
    isolatedRuns.readAgentAssistantRun,
    owner,
    runId,
    (snapshot) => snapshot?.run?.state === 'interrupted',
  );
  assert.equal(interrupted.run.recovery, 'needs_review');

  const rejected = await isolatedRuns.resumeInterruptedAgentAssistantRun(owner, runId, async () => {
    recoveryCalls += 1;
    return { kind: 'json', body: { ok: true } };
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.status, 409);
  assert.equal(recoveryCalls, 0);
  hold.resolve();
  await new Promise((resolve) => setTimeout(resolve, 100));
});
