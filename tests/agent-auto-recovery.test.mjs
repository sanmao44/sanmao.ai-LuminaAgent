import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const client = createTsRequire(process.cwd())('./lib/agent-client');

async function withFetch(handler, callback) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  try { return await callback(); } finally { globalThis.fetch = original; }
}

const updatedAt = '2026-12-18T12:00:00.000Z';

function safeTextRun(runId, patch = {}) {
  return {
    runId,
    state: 'interrupted',
    completedToolCalls: 1,
    updatedAt,
    recovery: 'safe_to_continue',
    resumeCapability: 'text_only',
    checkpoint: {
      sequence: 1,
      phase: 'after_tool',
      outcome: 'completed',
      replay: 'safe',
      recordedAt: updatedAt,
    },
    ...patch,
  };
}

test('reattaching automatically resumes one safe text checkpoint and returns the same run result', async () => {
  const runId = 'auto-text-resume-01';
  const calls = [];
  const interrupted = safeTextRun(runId);
  const resumed = { ...interrupted, state: 'running', updatedAt: '2026-12-18T12:00:01.000Z' };
  const result = await withFetch(async (url, options = {}) => {
    assert.equal(String(url), '/api/agent/runs/' + runId + '/execution');
    const method = options.method || 'GET';
    calls.push(method);
    if (method === 'POST') {
      assert.deepEqual(JSON.parse(options.body), { action: 'resume_interrupted' });
      return Response.json({ run: resumed }, { status: 202 });
    }
    if (calls.length === 1) return Response.json({ run: interrupted });
    return Response.json({
      run: { ...resumed, state: 'succeeded', updatedAt: '2026-12-18T12:00:02.000Z' },
      result: { ok: true, message: '安全检查点已继续并完成。' },
    });
  }, () => client.waitForAssistantRun(runId, {}, 0));

  assert.deepEqual(calls, ['GET', 'POST', 'GET']);
  assert.deepEqual(result, { ok: true, message: '安全检查点已继续并完成。' });
});

test('a succeeded run waits for a late durable delivery receipt instead of reporting failure', async () => {
  const runId = 'late-result-receipt-01';
  const calls = [];
  await withFetch(async (_url, options = {}) => {
    calls.push(options.method || 'GET');
    if (calls.length === 1) return Response.json({ run: safeTextRun(runId, { state: 'succeeded' }) });
    return Response.json({
      run: safeTextRun(runId, { state: 'succeeded', updatedAt: '2026-12-18T12:00:02.000Z' }),
      result: { ok: true, message: '迟到的交付回执已同步。' },
    });
  }, async () => {
    const result = await client.waitForAssistantRun(runId, {}, 0);
    assert.deepEqual(result, { ok: true, message: '迟到的交付回执已同步。' });
  });
  assert.deepEqual(calls, ['GET', 'GET']);
});

test('project retests are eligible for automatic safe recovery even without text replay capability', async () => {
  const runId = 'auto-project-retest-02';
  const interrupted = safeTextRun(runId, {
    resumeCapability: undefined,
    projectRetestAvailable: true,
    checkpoint: {
      sequence: 2,
      phase: 'after_tool',
      outcome: 'completed',
      replay: 'manual',
      recordedAt: updatedAt,
    },
  });
  assert.equal(client.canControlAssistantRun(interrupted, 'resume_interrupted'), true);
  assert.equal(client.canAutomaticallyResumeAssistantRun(interrupted), true);

  const methods = [];
  await withFetch(async (_url, options = {}) => {
    const method = options.method || 'GET';
    methods.push(method);
    if (method === 'POST') {
      assert.deepEqual(JSON.parse(options.body), { action: 'resume_interrupted' });
      return Response.json({ run: { ...interrupted, state: 'running' } }, { status: 202 });
    }
    if (methods.length === 1) return Response.json({ run: interrupted });
    return Response.json({ run: { ...interrupted, state: 'succeeded' }, result: { message: '只读复测完成。' } });
  }, () => client.waitForAssistantRun(runId, {}, 0));

  assert.deepEqual(methods, ['GET', 'POST', 'GET']);
});

test('saved image recovery resumes only delivery of the original verified image', async () => {
  const runId = 'auto-image-delivery-03';
  const interrupted = safeTextRun(runId, {
    resumeCapability: undefined,
    savedImageDeliveryAvailable: true,
    checkpoint: { sequence: 2, phase: 'after_tool', toolName: 'image_generate', outcome: 'completed',
      replay: 'safe', outputDigest: 'a'.repeat(64), recordedAt: updatedAt },
  });
  assert.equal(client.canAutomaticallyResumeAssistantRun(interrupted), true);
  const methods = [];
  await withFetch(async (_url, options = {}) => {
    const method = options.method || 'GET';
    methods.push(method);
    if (method === 'POST') {
      assert.deepEqual(JSON.parse(options.body), { action: 'resume_interrupted' });
      return Response.json({ run: { ...interrupted, state: 'running' } }, { status: 202 });
    }
    if (methods.length === 1) return Response.json({ run: interrupted });
    return Response.json({ run: { ...interrupted, state: 'succeeded' }, result: { message: '原图片已交付。' } });
  }, () => client.waitForAssistantRun(runId, {}, 0));
  assert.deepEqual(methods, ['GET', 'POST', 'GET']);
});

test('recovery never bypasses a waiting question or an unconfirmed plan', async () => {
  const waiting = safeTextRun('waiting-input-03', {
    recoveryInputRequest: { questionId: 'directory', prompt: '请提供项目目录。', askedAt: updatedAt },
    checkpoint: {
      sequence: 2,
      phase: 'waiting',
      outcome: 'deferred',
      replay: 'safe',
      recordedAt: updatedAt,
    },
  });
  const unconfirmedPlan = safeTextRun('waiting-plan-04', {
    executionPlan: {
      revision: 1,
      status: 'ready',
      objective: '完成用户要求的修改',
      acceptanceCriteria: [],
      steps: [],
    },
  });
  assert.equal(client.canAutomaticallyResumeAssistantRun(waiting), false);
  assert.equal(client.canAutomaticallyResumeAssistantRun(unconfirmedPlan), false);
  assert.equal(client.canControlAssistantRun(waiting, 'resume_interrupted'), false);
  assert.equal(client.canControlAssistantRun(unconfirmedPlan, 'resume_interrupted'), false);

  for (const run of [waiting, unconfirmedPlan]) {
    const methods = [];
    await withFetch(async (_url, options = {}) => {
      methods.push(options.method || 'GET');
      return Response.json({ run });
    }, async () => {
      await assert.rejects(
        client.waitForAssistantRun(run.runId, {}, 0),
        (error) => error.terminalState === 'interrupted',
      );
    });
    assert.deepEqual(methods, ['GET']);
  }
});

test('a concurrent recovery conflict re-reads the run without retrying or reporting a disconnect', async () => {
  const runId = 'auto-recovery-race-05';
  const interrupted = safeTextRun(runId);
  const running = { ...interrupted, state: 'running', updatedAt: '2026-12-18T12:00:01.000Z' };
  const calls = [];
  const connectionIssues = [];
  await withFetch(async (_url, options = {}) => {
    const method = options.method || 'GET';
    calls.push(method);
    if (method === 'POST') return Response.json({ error: 'another tab claimed the checkpoint' }, { status: 409 });
    if (calls.length === 1) return Response.json({ run: interrupted });
    if (calls.length === 3) return Response.json({ run: running });
    return Response.json({
      run: { ...running, state: 'succeeded', updatedAt: '2026-12-18T12:00:02.000Z' },
      result: { ok: true, message: '并发恢复任务已完成。' },
    });
  }, () => client.waitForAssistantRun(runId, {
    onRunConnectionIssue: (issue) => connectionIssues.push(issue),
  }, 0));

  assert.deepEqual(calls, ['GET', 'POST', 'GET', 'GET']);
  assert.deepEqual(connectionIssues, []);
});

test('an already-used external job read is not retried through generic text recovery', () => {
  const exhaustedJobRead = safeTextRun('used-job-read-07', {
    mcpJobAvailable: true,
    mcpJobAutoResumeAvailable: undefined,
    checkpoint: {
      sequence: 2,
      phase: 'after_tool',
      outcome: 'completed',
      replay: 'safe',
      recordedAt: updatedAt,
    },
  });
  assert.equal(client.canControlAssistantRun(exhaustedJobRead, 'resume_interrupted'), true);
  assert.equal(client.canAutomaticallyResumeAssistantRun(exhaustedJobRead), false);
});

test('unsafe recovery remains ineligible for automatic replay', () => {
  const unsafe = safeTextRun('unsafe-recovery-06', {
    recovery: 'needs_review',
    checkpoint: {
      sequence: 1,
      phase: 'after_tool',
      outcome: 'unknown',
      replay: 'unsafe',
      recordedAt: updatedAt,
    },
  });
  assert.equal(client.canAutomaticallyResumeAssistantRun(unsafe), false);
});
