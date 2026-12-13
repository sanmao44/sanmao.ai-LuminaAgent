import assert from 'node:assert/strict';
import { access, copyFile, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sanmao-agent-assistant-runs-'));
const previousDataDir = process.env.SANMAO_DATA_DIR;
process.env.SANMAO_DATA_DIR = dataDir;
const requireTs = createTsRequire(process.cwd());
const { startAgentAssistantRun, readAgentAssistantRun, controlAgentAssistantRun, submitAgentAssistantRunGuidance, steerAgentAssistantRun } = requireTs('./apps/api/agent-assistant-runs');
const { runAgentOfficePdfExport } = requireTs('./apps/api/agent-office-pdf');
const { applicationJson, publicModelInputError } = requireTs('./apps/api/agent-application-contract');
const { createAgentStream } = requireTs('./apps/api/agent-stream');
const { beginAgentRun, reportAgentProgress } = requireTs('./lib/agent/progress');
const owner = 'local-desktop-session';

async function waitForRun(runId, state, timeoutMs = 3_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const reply = await readAgentAssistantRun(owner, runId);
    if (reply?.run?.state === state) return reply;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const latest = await readAgentAssistantRun(owner, runId);
  assert.equal(latest?.run?.state, state, `expected ${state}; latest: ${JSON.stringify(latest?.run)}`);
  return latest;
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

async function createRestartedRunStore() {
  const restartDataDir = await mkdtemp(path.join(os.tmpdir(), 'sanmao-agent-assistant-restart-'));
  try {
    await copyFile(path.join(dataDir, 'agent-assistant-runs.json'), path.join(restartDataDir, 'agent-assistant-runs.json'));
    const previous = process.env.SANMAO_DATA_DIR;
    process.env.SANMAO_DATA_DIR = restartDataDir;
    let isolated;
    try { isolated = createTsRequire(process.cwd())('./apps/api/agent-assistant-runs'); }
    finally {
      if (previous === undefined) delete process.env.SANMAO_DATA_DIR;
      else process.env.SANMAO_DATA_DIR = previous;
    }
    return { isolated, cleanup: () => rm(restartDataDir, { recursive: true, force: true, maxRetries: 8 }) };
  } catch (error) {
    await rm(restartDataDir, { recursive: true, force: true, maxRetries: 8 });
    throw error;
  }
}
async function removeTestDataDirAfterLateWrites() {
  let quietAbsenceChecks = 0;
  for (let attempt = 0; attempt < 20 && quietAbsenceChecks < 4; attempt += 1) {
    try {
      await rm(dataDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 25 });
    } catch (error) {
      if (!['EACCES', 'EBUSY', 'ENOTEMPTY', 'EPERM'].includes(error?.code)) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
    try {
      await access(dataDir);
      quietAbsenceChecks = 0;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      quietAbsenceChecks += 1;
    }
  }
  await rm(dataDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 25 });
}

test.after(async () => {
  if (previousDataDir === undefined) delete process.env.SANMAO_DATA_DIR;
  else process.env.SANMAO_DATA_DIR = previousDataDir;
  await removeTestDataDirAfterLateWrites();
});

test('managed assistant run does not mark an accepted but unconfirmed result as succeeded', async () => {
  for (const [runId, output] of [
    ['assistant-unconfirmed-202', { kind: 'json', status: 202, body: { pending: true, taskId: 'remote-1' } }],
    ['assistant-unconfirmed-pending', { kind: 'json', body: { pending: true, taskId: 'remote-2' } }],
  ]) {
    await startAgentAssistantRun(
      { body: { messages: [{ role: 'user', content: '生成一张图片' }] }, signal: new AbortController().signal },
      runId,
      owner,
      async () => output,
    );
    const failed = await waitForRun(runId, 'failed');
    assert.equal(failed.result.pending, true);
    assert.match(failed.run.error, /没有收到可核验的最终结果/);
  }
});

test('a streamed background reply is visible to its owner and stops at the last accepted text', async () => {
  const runId = 'managed-stream-stop';
  const first = '已显示的回复片段。';
  const release = deferred();
  let upstream;
  const encoder = new TextEncoder();
  await startAgentAssistantRun({ body: {}, signal: new AbortController().signal }, runId, owner, async (_input, execution) => ({
    kind: 'stream',
    body: new ReadableStream({
      start(controller) {
        upstream = execution.signal;
        const frame = (event) => encoder.encode(`data: ${JSON.stringify(event)}\n\n`);
        const initial = frame({ type: 'delta', text: first });
        controller.enqueue(initial.slice(0, 31));
        controller.enqueue(initial.slice(31));
        execution.signal.addEventListener('abort', () => release.resolve(), { once: true });
        void release.promise.then(() => {
          controller.enqueue(frame({ type: 'delta', text: '迟到的回复' }));
          controller.enqueue(frame({ type: 'final', message: '迟到的完整回复' }));
          controller.close();
        });
      },
    }),
  }));
  let visible;
  for (let i = 0; i < 50; i += 1) {
    visible = await readAgentAssistantRun(owner, runId);
    if (visible.partialText) break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(visible.run.state, 'running');
  assert.equal(visible.partialText, first);
  assert.equal(await readAgentAssistantRun('different-owner', runId), null);
  await controlAgentAssistantRun(owner, runId, 'cancel');
  assert.equal(upstream.aborted, true);
  const stopped = await waitForRun(runId, 'cancelled');
  assert.equal(stopped.partialText, first);
  assert.equal(stopped.result, undefined);
});

test('managed chat keeps recorded execution steps with the terminal reply', async () => {
  const runId = 'managed-public-progress';
  await startAgentAssistantRun({ body: {}, signal: new AbortController().signal }, runId, owner, async () => {
    await beginAgentRun(runId);
    await reportAgentProgress(runId, { stage: 'web_search', message: 'Searching', toolCalls: 1, rawOutput: 'private provider body' });
    await reportAgentProgress(runId, { stage: 'answering', message: 'Preparing the reply' });
    return { kind: 'json', body: { ok: true, message: 'Done' } };
  });
  const settled = await waitForRun(runId, 'succeeded');
  assert.deepEqual(settled.result.progressSteps.slice(-2), [
    { stage: 'web_search', message: 'Searching', status: 'completed' },
    { stage: 'answering', message: 'Preparing the reply', status: 'completed' },
  ]);
  assert.deepEqual((await createTsRequire(process.cwd())('./apps/api/agent-assistant-runs').readAgentAssistantRun(owner, runId)).result, settled.result);
  assert.doesNotMatch(JSON.stringify(settled), /private provider body/);
});

test('steering joins the original run once at its next model call, with owner and terminal guards', async () => {
  const runId = 'managed-steering-boundary';
  let startModel, finish;
  const boundary = new Promise((resolve) => { startModel = resolve; });
  const done = new Promise((resolve) => { finish = resolve; });
  let seen, invocations = 0;
  await startAgentAssistantRun({ body: { messages: [{ role: 'user', content: 'Original request' }] } }, runId, owner, async (_input, execution) => {
    invocations += 1;
    await boundary;
    for (let i = 0; i < 100; i += 1) {
      seen = execution.readSteering();
      if (seen.length) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await done;
    return { kind: 'json', body: { ok: true, message: 'Initial turn completed' } };
  });
  await waitForRun(runId, 'running');
  try {
    assert.equal((await steerAgentAssistantRun('other-owner', runId, 'queued-turn-1', 'Foreign request')).status, 404);
    const accepted = await steerAgentAssistantRun(owner, runId, 'queued-turn-1', 'Add a concise conclusion');
    assert.equal(accepted.ok, true, 'guidance is accepted before the next model call starts');
    startModel();
    for (let attempt = 0; attempt < 100 && !seen?.length; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.deepEqual(seen, ['Add a concise conclusion']);
    assert.equal((await steerAgentAssistantRun(owner, runId, 'queued-turn-1', 'Add a concise conclusion')).ok, true);
    assert.equal(invocations, 1);
  } finally {
    startModel();
    finish();
  }
  await waitForRun(runId, 'succeeded');
  assert.equal((await steerAgentAssistantRun(owner, runId, 'queued-turn-2', 'Too late')).status, 409);
});

test('multiple live guidance messages join one in-progress run before its next model call', async () => {
  const runId = 'managed-multi-steering';
  const allowModelCall = deferred();
  const allowFinish = deferred();
  let seen;
  let invocations = 0;
  await startAgentAssistantRun(
    { body: { messages: [{ role: 'user', content: '生成一个图' }] } },
    runId,
    owner,
    async (_input, execution) => {
      invocations += 1;
      await allowModelCall.promise;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        seen = execution.readSteering();
        if (seen.length === 3) break;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      await allowFinish.promise;
      return { kind: 'json', body: { ok: true, message: '按修正后的要求完成。' } };
    },
  );
  await waitForRun(runId, 'running');

  try {
    const submissions = [
      steerAgentAssistantRun(owner, runId, 'queue-guidance-1', '背景改成蓝色'),
      steerAgentAssistantRun(owner, runId, 'queue-guidance-2', '主体放大一点'),
      steerAgentAssistantRun(owner, runId, 'queue-guidance-3', '保留原来的构图'),
    ];
    let timeout;
    const acceptedBeforeModelCall = await Promise.race([
      Promise.all(submissions),
      new Promise((resolve) => { timeout = setTimeout(() => resolve(null), 1_000); }),
    ]);
    clearTimeout(timeout);
    assert.ok(acceptedBeforeModelCall, 'all guidance should be accepted while context preparation still blocks the next model call');
    assert.ok(acceptedBeforeModelCall.every((result) => result.ok));

    allowModelCall.resolve();
    for (let attempt = 0; attempt < 100 && seen?.length !== 3; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.deepEqual([...seen].sort(), ['主体放大一点', '保留原来的构图', '背景改成蓝色'].sort());
    assert.equal(invocations, 1);
    allowFinish.resolve();
  } finally {
    allowModelCall.resolve();
    allowFinish.resolve();
  }
  await waitForRun(runId, 'succeeded');
  assert.equal(invocations, 1);
});

test('steering after the run settles is rejected and never starts a new run', async () => {
  const runId = 'managed-steering-late';
  const lastModelCall = deferred();
  const completion = deferred();
  let invocations = 0;
  await startAgentAssistantRun({ body: {} }, runId, owner, async (_input, execution) => {
    invocations += 1;
    assert.deepEqual(execution.readSteering(), []);
    lastModelCall.resolve();
    await completion.promise;
    return { kind: 'json', body: { ok: true, message: 'Done' } };
  });
  await lastModelCall.promise;
  completion.resolve();
  await waitForRun(runId, 'succeeded');
  const steering = await steerAgentAssistantRun(owner, runId, 'queued-late', 'For the next call');
  assert.deepEqual({ ok: steering.ok, status: steering.status }, { ok: false, status: 409 });
  assert.equal(invocations, 1);
  assert.equal(await readAgentAssistantRun(owner, 'queued-late'), null);
});

test('managed assistant run pauses at the next tool boundary and resumes its existing work exactly once', async () => {
  const firstCallStarted = deferred();
  const allowFirstCallToFinish = deferred();
  const secondCallStarted = deferred();
  let firstCalls = 0;
  let secondCalls = 0;
  const runId = 'assistant-pause-resume-01';

  const started = await startAgentAssistantRun(
    { body: { messages: [{ role: 'user', content: 'Read both configured test files and report their actual contents.' }] }, signal: new AbortController().signal },
    runId,
    owner,
    async (_input, execution) => {
      await execution.checkpoint();
      firstCalls += 1;
      firstCallStarted.resolve();
      await allowFirstCallToFinish.promise;
      await execution.checkpoint({ completedToolCall: true });

      await execution.checkpoint();
      secondCalls += 1;
      secondCallStarted.resolve();
      await execution.checkpoint({ completedToolCall: true });
      return { kind: 'json', body: { ok: true, message: 'Both reads completed.', evidence: ['first actual read', 'second actual read'] } };
    },
  );

  assert.equal(started?.run?.state, 'running');
  await firstCallStarted.promise;
  const pausing = await controlAgentAssistantRun(owner, runId, 'pause');
  assert.equal(pausing?.run?.state, 'pausing');
  assert.equal(await controlAgentAssistantRun('other-session', runId, 'cancel'), null, 'another local session must not control this task');
  assert.equal(secondCalls, 0);

  allowFirstCallToFinish.resolve();
  const paused = await waitForRun(runId, 'paused');
  assert.equal(paused.run.completedToolCalls, 1);
  assert.equal(firstCalls, 1);
  assert.equal(secondCalls, 0);

  assert.equal((await controlAgentAssistantRun(owner, runId, 'resume'))?.run?.state, 'running');
  assert.equal((await controlAgentAssistantRun(owner, runId, 'resume'))?.run?.state, 'running', 'repeated resume must be idempotent');
  await secondCallStarted.promise;
  const completed = await waitForRun(runId, 'succeeded');
  assert.deepEqual(completed.result, { ok: true, message: 'Both reads completed.', evidence: ['first actual read', 'second actual read'] });
  assert.equal(firstCalls, 1);
  assert.equal(secondCalls, 1);
});

test('a plain provider reply honors pause before publishing and resumes without another invocation', async () => {
  const runId = 'assistant-pause-before-publication';
  const entered = deferred();
  const releaseResult = deferred();
  let calls = 0;
  await startAgentAssistantRun(
    { body: { messages: [{ role: 'user', content: 'A plain text answer' }] }, signal: new AbortController().signal },
    runId,
    owner,
    async () => {
      calls += 1;
      entered.resolve();
      await releaseResult.promise;
      return { kind: 'json', body: { ok: true, message: 'The original provider response' } };
    },
  );
  await entered.promise;
  assert.equal((await controlAgentAssistantRun(owner, runId, 'pause'))?.run.state, 'pausing');
  releaseResult.resolve();
  const paused = await waitForRun(runId, 'paused');
  assert.equal(paused.run.runId, runId);
  assert.equal(paused.result?.message, undefined);
  await controlAgentAssistantRun(owner, runId, 'resume');
  const finished = await waitForRun(runId, 'succeeded');
  assert.equal(finished.result.message, 'The original provider response');
  assert.equal(calls, 1);
});

test('managed assistant run persists a redacted tool checkpoint and exposes recovery classification', async () => {
  const runId = 'assistant-checkpoint-15';
  const hold = deferred();
  await startAgentAssistantRun(
    { body: { messages: [{ role: 'user', content: '执行一个检查步骤' }] }, signal: new AbortController().signal },
    runId,
    owner,
    async (_input, execution) => {
      await execution.checkpoint({ checkpoint: {
        phase: 'before_tool',
        toolCallId: 'call-15',
        toolName: 'read_text_file',
        inputDigest: 'input-digest',
        outcome: 'unknown',
        replay: 'manual',
      } });
      await execution.checkpoint({ completedToolCall: true, checkpoint: {
        phase: 'after_tool',
        toolCallId: 'call-15',
        toolName: 'read_text_file',
        inputDigest: 'input-digest',
        outputDigest: 'output-digest',
        outcome: 'completed',
        replay: 'safe',
      } });
      await hold.promise;
      return { kind: 'json', body: { ok: true, message: '完成。' } };
    },
  );
  const checkpointDeadline = Date.now() + 3_000;
  let checkpointed = false;
  while (Date.now() < checkpointDeadline) {
    const snapshot = await readAgentAssistantRun(owner, runId);
    if (snapshot?.run?.completedToolCalls === 1 && snapshot.run.checkpoint?.phase === 'after_tool') {
      checkpointed = true;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(checkpointed, true, 'after_tool checkpoint was not durably observed before restart simulation');
  const isolatedRuns = createTsRequire(process.cwd())('./apps/api/agent-assistant-runs');
  const interrupted = await isolatedRuns.readAgentAssistantRun(owner, runId);
  assert.equal(interrupted.run.state, 'interrupted');
  assert.equal(interrupted.run.recovery, 'safe_to_continue');
  assert.equal(interrupted.run.checkpoint?.toolName, 'read_text_file');
  assert.equal(interrupted.run.completedToolCalls, 1);
  assert.equal('inputDigest' in (interrupted.run.checkpoint || {}), true);
  assert.equal('outputDigest' in (interrupted.run.checkpoint || {}), true);
  assert.equal('prompt' in (interrupted.run.checkpoint || {}), false);
  // The old in-memory execution is fenced after the restart observation; its
  // late result must not replace the durable interrupted state.
  hold.resolve();
  const afterLateResult = await waitForRun(runId, 'interrupted');
  assert.equal(afterLateResult?.result, undefined);
});

test('waiting-for-input guidance continues the same run once and rejects stale or duplicate answers', async () => {
  let invocations = 0;
  const receivedBodies = [];
  const runId = 'assistant-guidance-08';
  await startAgentAssistantRun(
    { body: { messages: [{ role: 'user', content: '帮我检查项目，但我还没说目录。' }] }, signal: new AbortController().signal },
    runId,
    owner,
    async (input, execution) => {
      invocations += 1;
      receivedBodies.push(input.body);
      if (invocations === 1) {
        return { kind: 'json', body: { ok: true, message: '请告诉我要检查的目录。', needsInput: true } };
      }
      return { kind: 'json', body: { ok: true, message: '已检查目录。', deliverable: 'TEXT' } };
    },
  );

  const waiting = await waitForRun(runId, 'waiting_for_input');
  const questionId = waiting.run.inputRequest?.questionId;
  assert.equal(typeof questionId, 'string');
  assert.equal(waiting.run.completedToolCalls, 0);

  const accepted = await submitAgentAssistantRunGuidance(owner, runId, questionId, '目录是 C:/projects/sanmao');
  assert.equal(accepted.ok, true);
  assert.equal(accepted.reply.run.state, 'running');
  const completed = await waitForRun(runId, 'succeeded');
  assert.equal(invocations, 2);
  assert.equal(completed.run.completedToolCalls, 0);
  assert.deepEqual(receivedBodies[1].messages.slice(-2), [
    { role: 'assistant', content: '请告诉我要检查的目录。' },
    { role: 'user', content: '目录是 C:/projects/sanmao' },
  ]);

  const duplicate = await submitAgentAssistantRunGuidance(owner, runId, questionId, '再试一次');
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.status, 409);
  const foreign = await submitAgentAssistantRunGuidance('other-session', runId, questionId, '越权');
  assert.equal(foreign.ok, false);
  assert.equal(foreign.status, 404);
});

test('guidance keeps the original intent and attachments while rotating question IDs', async () => {
  const receivedBodies = [];
  const prompts = ['请告诉我要检查哪个目录。', '还需要知道输出格式。'];
  let invocations = 0;
  const runId = 'assistant-guidance-chain-09';
  const references = [{ id: 'reference-1', kind: 'image', url: 'data:image/png;base64,AAAA' }];
  const files = [{ name: 'brief.txt', content: '原始 brief' }];

  await startAgentAssistantRun(
    {
      body: {
        intentText: '原始意图',
        deliverable: 'IMAGE',
        intentReason: '客户端旧分类',
        creativeRoute: { lane: 'image' },
        messages: [{ role: 'user', content: '原始任务', references, files }],
      },
      signal: new AbortController().signal,
    },
    runId,
    owner,
    async (input) => {
      invocations += 1;
      receivedBodies.push(input.body);
      if (invocations <= prompts.length) {
        return { kind: 'json', body: { ok: true, message: prompts[invocations - 1], needsInput: true } };
      }
      return { kind: 'json', body: { ok: true, message: '已完成。' } };
    },
  );

  const firstWaiting = await waitForRun(runId, 'waiting_for_input');
  const firstQuestionId = firstWaiting.run.inputRequest.questionId;
  const firstAnswer = await submitAgentAssistantRunGuidance(owner, runId, firstQuestionId, '目录是 C:/projects/sanmao');
  assert.equal(firstAnswer.ok, true);
  const secondWaiting = await waitForRun(runId, 'waiting_for_input');
  const secondQuestionId = secondWaiting.run.inputRequest.questionId;
  assert.notEqual(secondQuestionId, firstQuestionId);

  const stale = await submitAgentAssistantRunGuidance(owner, runId, firstQuestionId, '过期回答');
  assert.equal(stale.ok, false);
  assert.equal(stale.status, 409);

  const secondAnswer = await submitAgentAssistantRunGuidance(owner, runId, secondQuestionId, '输出 Markdown');
  assert.equal(secondAnswer.ok, true);
  await waitForRun(runId, 'succeeded');
  assert.equal(invocations, 3);

  assert.equal(receivedBodies[0].intentText, '原始意图');
  assert.equal(receivedBodies[1].intentText, '原始意图\n\n目录是 C:/projects/sanmao');
  assert.equal(receivedBodies[2].intentText, '原始意图\n\n目录是 C:/projects/sanmao\n\n输出 Markdown');
  assert.ok(!receivedBodies[1].intentText.includes(prompts[0]));
  assert.ok(!receivedBodies[2].intentText.includes(prompts[1]));
  for (const body of receivedBodies.slice(1)) {
    const latestMessage = body.messages[body.messages.length - 1];
    assert.deepEqual(latestMessage.references, references);
    assert.deepEqual(latestMessage.files, files);
    assert.equal('deliverable' in body, false);
    assert.equal('intentReason' in body, false);
    assert.equal('creativeRoute' in body, false);
  }
});

test('an unmarked CLARIFY result completes normally instead of entering input wait', async () => {
  const runId = 'assistant-clarify-without-marker-10';
  await startAgentAssistantRun(
    { body: { messages: [{ role: 'user', content: '继续处理' }] }, signal: new AbortController().signal },
    runId,
    owner,
    async () => ({ kind: 'json', body: { ok: true, message: '请补充信息，但这是普通文本。', deliverable: 'CLARIFY' } }),
  );
  const completed = await waitForRun(runId, 'succeeded');
  assert.equal('inputRequest' in completed.run, false);
});

test('an explicit input request after a completed tool call does not replay the run', async () => {
  const runId = 'assistant-input-after-tool-11';
  let invocations = 0;
  await startAgentAssistantRun(
    { body: { messages: [{ role: 'user', content: '读取文件并继续' }] }, signal: new AbortController().signal },
    runId,
    owner,
    async (_input, execution) => {
      invocations += 1;
      await execution.checkpoint({ completedToolCall: true });
      return { kind: 'json', body: { ok: true, needsInput: true, message: '工具已经执行，但模型又提出问题。' } };
    },
  );
  const completed = await waitForRun(runId, 'succeeded');
  assert.equal(invocations, 1);
  assert.equal(completed.run.completedToolCalls, 1);
  assert.equal('inputRequest' in completed.run, false);
});

test('only one concurrent guidance submission can continue a waiting run', async () => {
  const runId = 'assistant-guidance-concurrent-12';
  let invocations = 0;
  await startAgentAssistantRun(
    { body: { messages: [{ role: 'user', content: '需要补充后执行' }] }, signal: new AbortController().signal },
    runId,
    owner,
    async () => {
      invocations += 1;
      return invocations === 1
        ? { kind: 'json', body: { needsInput: true, message: '请补充目录。' } }
        : { kind: 'json', body: { ok: true, message: '完成。' } };
    },
  );
  const waiting = await waitForRun(runId, 'waiting_for_input');
  const questionId = waiting.run.inputRequest.questionId;
  const outcomes = await Promise.all([
    submitAgentAssistantRunGuidance(owner, runId, questionId, 'C:/one'),
    submitAgentAssistantRunGuidance(owner, runId, questionId, 'C:/two'),
  ]);
  assert.equal(outcomes.filter((outcome) => outcome.ok).length, 1);
  assert.equal(outcomes.filter((outcome) => !outcome.ok && outcome.status === 409).length, 1);
  await waitForRun(runId, 'succeeded');
  assert.equal(invocations, 2);
});

test('cancelling while guidance is being submitted wins over the continuation', async () => {
  const runId = 'assistant-guidance-cancel-race-13';
  const secondStarted = deferred();
  const allowSecond = deferred();
  let invocations = 0;
  await startAgentAssistantRun(
    { body: { messages: [{ role: 'user', content: '等待补充后执行' }] }, signal: new AbortController().signal },
    runId,
    owner,
    async (_input, execution) => {
      invocations += 1;
      if (invocations === 1) return { kind: 'json', body: { needsInput: true, message: '请补充目录。' } };
      secondStarted.resolve();
      await allowSecond.promise;
      await execution.checkpoint();
      return { kind: 'json', body: { ok: true, message: '不应覆盖取消状态。' } };
    },
  );
  const waiting = await waitForRun(runId, 'waiting_for_input');
  const questionId = waiting.run.inputRequest.questionId;
  const guidancePromise = submitAgentAssistantRunGuidance(owner, runId, questionId, 'C:/cancel-me');
  const cancelPromise = controlAgentAssistantRun(owner, runId, 'cancel');
  const [guidance, cancelled] = await Promise.all([guidancePromise, cancelPromise]);
  assert.ok(guidance.ok || (!guidance.ok && guidance.status === 409));
  assert.ok(cancelled?.run?.state === 'cancelled' || cancelled?.run?.state === 'cancelling');
  if (guidance.ok) await secondStarted.promise;
  allowSecond.resolve();
  const final = await waitForRun(runId, 'cancelled');
  assert.equal('inputRequest' in final.run, false);
  assert.equal(final.run.state, 'cancelled');
});

test('a non-live process marks active runs interrupted and removes pending questions', async () => {
  const runId = 'assistant-interrupted-cleans-question-14';
  await startAgentAssistantRun(
    { body: { messages: [{ role: 'user', content: '等待目录' }] }, signal: new AbortController().signal },
    runId,
    owner,
    async () => ({ kind: 'json', body: { needsInput: true, message: '请补充目录。' } }),
  );
  const waiting = await waitForRun(runId, 'waiting_for_input');
  assert.equal(typeof waiting.run.inputRequest?.questionId, 'string');
  const isolatedRuns = createTsRequire(process.cwd())('./apps/api/agent-assistant-runs');
  const interrupted = await isolatedRuns.readAgentAssistantRun(owner, runId);
  assert.equal(interrupted.run.state, 'interrupted');
  assert.equal('inputRequest' in interrupted.run, false);
});

test('a waiting text-only run accepts its answer after a process restart without replaying a tool', async () => {
  const runId = 'assistant-interrupted-guidance-resume-15';
  let invocations = 0;
  let resumedInput;

  await startAgentAssistantRun(
    { body: { messages: [{ role: 'user', content: '帮我检查项目，但还没说目录。' }] }, signal: new AbortController().signal },
    runId,
    owner,
    async (input) => {
      invocations += 1;
      if (invocations === 1) return { kind: 'json', body: { needsInput: true, message: '请补充要检查的目录。' } };
      resumedInput = input.body;
      return { kind: 'json', body: { ok: true, message: '已检查目录。' } };
    },
  );

  const waiting = await waitForRun(runId, 'waiting_for_input');
  const questionId = waiting.run.inputRequest.questionId;
  const isolatedRuns = createTsRequire(process.cwd())('./apps/api/agent-assistant-runs');
  const interrupted = await isolatedRuns.readAgentAssistantRun(owner, runId);
  assert.equal(interrupted.run.state, 'interrupted');
  assert.equal(interrupted.run.recovery, 'safe_to_continue');
  assert.equal(interrupted.run.resumeCapability, 'text_only');
  assert.equal('contextCompaction' in interrupted, false, 'private summary is not exposed in the public run reply');
  assert.equal(interrupted.run.checkpoint?.phase, 'waiting');
  assert.equal(interrupted.run.checkpoint?.outcome, 'deferred');
  assert.equal(interrupted.run.checkpoint?.replay, 'safe');
  assert.equal('inputRequest' in interrupted.run, false);

  const accepted = await isolatedRuns.submitAgentAssistantRunGuidance(
    owner,
    runId,
    questionId,
    '目录是 C:/projects/sanmao',
    async (input, execution) => {
      invocations += 1;
      resumedInput = input.body;
      return { kind: 'json', body: { ok: true, message: '已检查目录。' } };
    },
  );
  assert.equal(accepted.ok, true, JSON.stringify(accepted));
  assert.equal(accepted.reply.run.state, 'running');

  const deadline = Date.now() + 3_000;
  let completed = await isolatedRuns.readAgentAssistantRun(owner, runId);
  while (completed?.run?.state !== 'succeeded' && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    completed = await isolatedRuns.readAgentAssistantRun(owner, runId);
  }
  assert.equal(completed?.run?.state, 'succeeded', JSON.stringify(completed));
  assert.equal(invocations, 2);
  assert.deepEqual(resumedInput.messages.slice(-2), [
    { role: 'assistant', content: '请补充要检查的目录。' },
    { role: 'user', content: '目录是 C:/projects/sanmao' },
  ]);
  assert.equal(resumedInput.agentRecovery.resumed, true);
  assert.equal(resumedInput.agentRecovery.checkpoint.phase, 'waiting');
  assert.match(resumedInput.agentRecovery.instruction, /最后一条用户消息/);
});

test('a text-only interrupted run can be explicitly resumed once from its redacted snapshot', async () => {
  const checkpointed = deferred();
  const holdOriginal = deferred();
  const resumedStarted = deferred();
  const allowResumed = deferred();
  const runId = 'assistant-interrupted-resume-16';
  const verification = { passed: ['test'], pending: ['build'], verifiedReadbacks: 0, pendingReadbacks: 0, pendingRetests: 0, unconfirmed: false };
  let resumedInvocations = 0;

  await startAgentAssistantRun(
    { body: { source: 'agent', model: 'chat-model', messages: [{ role: 'user', content: '读取配置并给出结论' }] }, signal: new AbortController().signal },
    runId,
    owner,
    async (_input, execution) => {
      await execution.saveContextCompaction?.({ version: 1, historyDigest: 'a'.repeat(64), summary: '先前已确认：报告主题为蓝色。' });
      await execution.checkpoint({ checkpoint: {
        phase: 'after_tool', toolCallId: 'read-1', toolName: 'read_text_file', idempotencyKey: 'step-1', outputDigest: 'digest-1',
        outcome: 'completed', replay: 'safe',
      }, completedToolCall: true });
      await execution.saveVerificationSummary({ ...verification, rawArgs: 'must not persist', checkpointSequence: 99 }, 'read-1');
      await execution.saveVerificationSummary({ ...verification, passed: ['secret'] }, 'read-1');
      await execution.saveVerificationSummary({ ...verification, unconfirmed: true }, 'other-call');
      checkpointed.resolve();
      await holdOriginal.promise;
      return { kind: 'json', body: { ok: true, message: '原进程不应覆盖恢复结果。' } };
    },
  );
  await checkpointed.promise;

  const isolatedRuns = createTsRequire(process.cwd())('./apps/api/agent-assistant-runs');
  const interrupted = await isolatedRuns.readAgentAssistantRun(owner, runId);
  assert.equal(interrupted.run.state, 'interrupted');
  assert.equal(interrupted.run.recovery, 'safe_to_continue');
  assert.equal(interrupted.run.resumeCapability, 'text_only');
  assert.equal('contextCompaction' in interrupted, false, 'private summary is not exposed in the public run reply');

  assert.deepEqual(interrupted.run.verificationSummary, { ...verification, checkpointSequence: 1 });
  const invoke = async (input, execution) => {
    resumedInvocations += 1;
    assert.deepEqual(input.body.messages, [{ role: 'user', content: '读取配置并给出结论' }]);
    assert.equal(input.body.managedRun, true);
    assert.equal(input.body.runId, runId);
    assert.equal(input.body.agentRecovery.resumed, true);
    assert.equal(input.body.agentRecovery.completedToolCalls, 1);
    assert.equal(input.body.agentRecovery.toolName, 'read_text_file');
    assert.equal(input.body.agentRecovery.idempotencyKey, 'step-1');
    assert.equal(input.body.agentRecovery.outputDigest, 'digest-1');
    assert.equal(input.body.agentRecovery.checkpoint.sequence, 1);
    assert.equal(input.body.agentRecovery.verificationSummary, undefined);
    assert.deepEqual(execution.readContextCompaction(), { version: 1, historyDigest: 'a'.repeat(64), summary: '先前已确认：报告主题为蓝色。', checkpointSequence: 0 });
    resumedStarted.resolve();
    await allowResumed.promise;
    return { kind: 'json', body: { ok: true, resumed: true } };
  };
  const firstResume = isolatedRuns.resumeInterruptedAgentAssistantRun(owner, runId, invoke);
  await resumedStarted.promise;
  const secondResume = isolatedRuns.resumeInterruptedAgentAssistantRun(owner, runId, invoke);
  const [first, second] = await Promise.all([firstResume, secondResume]);
  assert.equal(first.ok, true);
  assert.equal(first.reply.run.verificationSummary, undefined);
  assert.equal(second.ok, false);
  assert.equal(second.status, 409);
  allowResumed.resolve();
  const completedDeadline = Date.now() + 3_000;
  let completed = await isolatedRuns.readAgentAssistantRun(owner, runId);
  while (completed?.run?.state !== 'succeeded' && Date.now() < completedDeadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    completed = await isolatedRuns.readAgentAssistantRun(owner, runId);
  }
  assert.equal(completed?.run?.state, 'succeeded');
  assert.deepEqual(completed.result, { ok: true, resumed: true });
  assert.equal(resumedInvocations, 1);
  assert.equal(completed.run.verificationSummary, undefined);

  // The original process may finish after the recovery claim. Its late
  // terminal write must be fenced out instead of replacing the resumed result.
  holdOriginal.resolve();
  await new Promise((resolve) => setTimeout(resolve, 40));
  const afterLateOriginal = await isolatedRuns.readAgentAssistantRun(owner, runId);
  assert.equal(afterLateOriginal?.run?.state, 'succeeded');
  assert.deepEqual(afterLateOriginal.result, { ok: true, resumed: true });
});

test('an interrupted run with attachments is classified as non-resumable', async () => {
  const hold = deferred();
  const runId = 'assistant-interrupted-attachment-17';
  await startAgentAssistantRun(
    { body: { messages: [{ role: 'user', content: '处理这张图', references: [{ id: 'image-1' }] }] }, signal: new AbortController().signal },
    runId,
    owner,
    async (_input, execution) => {
      await execution.checkpoint({ checkpoint: {
        phase: 'after_tool', toolCallId: 'image-1', toolName: 'image_edit',
        outcome: 'completed', replay: 'safe',
      }, completedToolCall: true });
      await hold.promise;
      return { kind: 'json', body: { ok: true } };
    },
  );
  const isolatedRuns = createTsRequire(process.cwd())('./apps/api/agent-assistant-runs');
  const interrupted = await isolatedRuns.readAgentAssistantRun(owner, runId);
  assert.equal(interrupted.run.recovery, 'cannot_resume');
  assert.equal(interrupted.run.resumeCapability, 'none');
  const resumed = await isolatedRuns.resumeInterruptedAgentAssistantRun(owner, runId, async () => ({ kind: 'json', body: { ok: true } }));
  assert.equal(resumed.ok, false);
  assert.equal(resumed.status, 409);
  hold.resolve();
});

test('an interrupted checkpoint with an unknown replay outcome requires review', async () => {
  const checkpointed = deferred();
  const hold = deferred();
  const runId = 'assistant-interrupted-unknown-replay-18';
  await startAgentAssistantRun(
    { body: { messages: [{ role: 'user', content: '执行一个可能有副作用的步骤' }] }, signal: new AbortController().signal },
    runId,
    owner,
    async (_input, execution) => {
      await execution.checkpoint({ checkpoint: {
        phase: 'after_tool', toolCallId: 'write-1', toolName: 'write_file',
        outcome: 'completed', replay: 'manual',
      }, completedToolCall: true });
      checkpointed.resolve();
      await hold.promise;
      return { kind: 'json', body: { ok: true } };
    },
  );
  await checkpointed.promise;
  const isolatedRuns = createTsRequire(process.cwd())('./apps/api/agent-assistant-runs');
  const interrupted = await isolatedRuns.readAgentAssistantRun(owner, runId);
  assert.equal(interrupted.run.recovery, 'needs_review');
  const resumed = await isolatedRuns.resumeInterruptedAgentAssistantRun(owner, runId, async () => ({ kind: 'json', body: { ok: true } }));
  assert.equal(resumed.ok, false);
  assert.equal(resumed.status, 409);
  hold.resolve();
});

test('resume during the pausing window restores the running state before the next checkpoint', async () => {
  const invocationStarted = deferred();
  const allowCheckpoint = deferred();
  const runId = 'assistant-pause-fast-resume-06';

  await startAgentAssistantRun(
    { body: { messages: [{ role: 'user', content: 'Check a read-only detail.' }] }, signal: new AbortController().signal },
    runId,
    owner,
    async (_input, execution) => {
      invocationStarted.resolve();
      await allowCheckpoint.promise;
      await execution.checkpoint();
      return { kind: 'json', body: { ok: true } };
    },
  );

  await invocationStarted.promise;
  assert.equal((await controlAgentAssistantRun(owner, runId, 'pause'))?.run?.state, 'pausing');
  assert.equal((await controlAgentAssistantRun(owner, runId, 'resume'))?.run?.state, 'running');
  allowCheckpoint.resolve();
  await waitForRun(runId, 'succeeded');
});

test('non-success HTTP application outputs settle as failed assistant runs', async () => {
  const runId = 'assistant-http-failure-07';
  await startAgentAssistantRun(
    { body: { messages: [{ role: 'user', content: 'Run a request that fails.' }] }, signal: new AbortController().signal },
    runId,
    owner,
    async () => ({ kind: 'json', status: 502, body: { error: 'provider unavailable' } }),
  );
  const failed = await waitForRun(runId, 'failed');
  assert.equal(failed.run.error, '助手执行失败，请检查模型或工具连接后重试。');
  assert.deepEqual(failed.result, { error: 'provider unavailable' });
});

test('unsupported image input keeps its actionable application copy in the managed run and after reload', async () => {
  const runId = 'assistant-model-image-unsupported';
  const failure = Object.assign(new Error('private adapter diagnostic with request material'), {
    providerFailureKind: 'input', providerResponse: false, providerInputErrorCode: 'image_input_unsupported',
  });
  const publicInputError = publicModelInputError(failure);
  assert.ok(publicInputError);
  await startAgentAssistantRun(
    { body: { messages: [{ role: 'user', content: '请分析图片' }] }, signal: new AbortController().signal },
    runId,
    owner,
    async () => applicationJson({ error: publicInputError.message, errorCode: publicInputError.errorCode }, {
      status: 422, publicError: publicInputError.message,
    }),
  );
  const failed = await waitForRun(runId, 'failed');
  assert.equal(failed.run.error, publicInputError.message);
  assert.equal(failed.result.error, publicInputError.message);
  assert.equal(failed.result.errorCode, 'image_input_unsupported');
  assert.doesNotMatch(JSON.stringify(failed), /private adapter diagnostic|request material/);
  const reloaded = createTsRequire(process.cwd())('./apps/api/agent-assistant-runs');
  assert.equal((await reloaded.readAgentAssistantRun(owner, runId)).run.error, publicInputError.message);
});

test('a rejected image model stream thunk preserves actionable input guidance through the managed run', async () => {
  const runId = 'assistant-stream-image-unsupported';
  const failure = Object.assign(new Error('private stream adapter diagnostic with request material'), {
    providerFailureKind: 'input', providerResponse: false, providerInputErrorCode: 'image_input_unsupported',
  });
  await startAgentAssistantRun(
    { body: { messages: [{ role: 'user', content: '请分析图片' }] }, signal: new AbortController().signal },
    runId,
    owner,
    async (_input, execution) => ({ kind: 'stream', body: createAgentStream(
      async () => { throw failure; },
      { images: [], files: [], generations: [], model: 'DeepSeek Pro', deliverable: 'TEXT' },
      execution.signal,
    ) }),
  );
  const failed = await waitForRun(runId, 'failed');
  const message = publicModelInputError(failure).message;
  assert.equal(failed.run.error, message);
  assert.deepEqual(failed.result, { error: message, errorCode: 'image_input_unsupported' });
  assert.doesNotMatch(JSON.stringify(failed), /private stream adapter|request material/);
  const reloaded = createTsRequire(process.cwd())('./apps/api/agent-assistant-runs');
  assert.equal((await reloaded.readAgentAssistantRun(owner, runId)).run.error, message);
});

test('a failed managed text stream retains its last verified partial answer for review', async () => {
  const runId = 'assistant-stream-partial-failure';
  const partial = 'received answer prefix '.repeat(24);
  const encoder = new TextEncoder();
  await startAgentAssistantRun({ body: {}, signal: new AbortController().signal }, runId, owner, async (_input, execution) => ({
    kind: 'stream',
    body: createAgentStream({ body: new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: partial }, finish_reason: null }] })}\n\n`));
        controller.close();
      },
    }) }, { images: [], files: [], generations: [], model: 'Test', deliverable: 'TEXT' }, execution.signal),
  }));

  const failed = await waitForRun(runId, 'failed');
  assert.ok(failed.partialText?.length > 0);
  assert.ok(partial.startsWith(failed.partialText));
  assert.equal(failed.result, undefined);
});

test('managed stream input guidance is resolved from its known code without copying the event message', async () => {
  const runId = 'assistant-stream-code-only';
  const errorEvent = { type: 'error', errorCode: 'image_input_unsupported', message: 'private diagnostic in event.message' };
  await startAgentAssistantRun({ body: {}, signal: new AbortController().signal }, runId, owner, async () => ({
    kind: 'stream',
    body: new Response(`data: ${JSON.stringify(errorEvent)}\n\n`).body,
  }));
  const failed = await waitForRun(runId, 'failed');
  assert.equal(failed.run.error, '当前选择的模型不支持图片输入。请切换到支持图片理解的模型（例如 DeepSeek Flash）后重试。');
  assert.equal(failed.result.errorCode, 'image_input_unsupported');
  assert.doesNotMatch(JSON.stringify(failed), /private diagnostic/);
});

test('unknown model stream failures remain generic in managed run history', async () => {
  const runId = 'assistant-stream-unknown-input';
  await startAgentAssistantRun({ body: {}, signal: new AbortController().signal }, runId, owner, async (_input, execution) => ({
    kind: 'stream',
    body: createAgentStream(
      async () => { throw Object.assign(new Error('private unknown stream diagnostic'), {
        providerFailureKind: 'input', providerResponse: false, providerInputErrorCode: 'unrecognized_input',
      }); },
      { images: [], files: [], generations: [], model: 'Test', deliverable: 'TEXT' },
      execution.signal,
    ),
  }));
  const failed = await waitForRun(runId, 'failed');
  assert.equal(failed.run.error, '助手执行失败，请检查模型或工具连接后重试。');
  assert.doesNotMatch(JSON.stringify(failed), /private unknown stream diagnostic|unrecognized_input/);
});

test('managed command receipts show the running process and preserve a real failure across reload', async () => {
  const runId = 'assistant-command-receipt';
  const started = deferred();
  const finish = deferred();
  const running = { id: runId + ':script', label: 'Project test', executable: 'npm', args: ['run', 'test'],
    directory: '/fixture', state: 'running', stdout: '', stderr: '', exitCode: null, durationMs: 0, outputTruncated: false };
  const failedStep = { ...running, state: 'failed', stdout: '# fail 1', exitCode: 7, durationMs: 42 };
  await startAgentAssistantRun({ body: {}, signal: new AbortController().signal }, runId, owner, async (_input, execution) => {
    execution.recordCommandStep(running);
    started.resolve();
    await finish.promise;
    execution.recordCommandStep(failedStep);
    return { kind: 'json', body: { ok: false, message: 'Exit code 7' } };
  });
  await started.promise;
  try {
    assert.deepEqual((await readAgentAssistantRun(owner, runId)).commandSteps, [running]);
    const paused = await controlAgentAssistantRun(owner, runId, 'pause');
    assert.equal(paused.run.runId, runId);
    assert.equal(paused.run.state, 'pausing');
    assert.deepEqual(paused.commandSteps, [running]);
    const resumed = await controlAgentAssistantRun(owner, runId, 'resume');
    assert.equal(resumed.run.state, 'running');
  } finally { finish.resolve(); }
  const failed = await waitForRun(runId, 'failed');
  assert.deepEqual(failed.commandSteps, [failedStep]);
  const reloaded = createTsRequire(process.cwd())('./apps/api/agent-assistant-runs');
  assert.deepEqual((await reloaded.readAgentAssistantRun(owner, runId)).commandSteps, [failedStep]);
});

test('missing LibreOffice settles as failed with the Office install hint in the chat-facing status', async () => {
  const runId = 'assistant-office-engine-missing';
  const artifactId = '716b1af5-20fd-4bdb-a2b2-407439662af1';
  await startAgentAssistantRun(
    { body: { messages: [{ role: 'user', content: '把《材料.docx》转成 PDF' }] }, signal: new AbortController().signal },
    runId,
    owner,
    async (_input, execution) => runAgentOfficePdfExport({
      target: '材料.docx',
      submittedSources: [{ artifactId, name: '材料.docx' }],
      messages: [],
      exportPdf: async () => ({ ok: false, errorCode: 'CAPABILITY_MISSING', error: 'private adapter diagnostic', durationMs: 1 }),
      signal: execution.signal,
      observer: { emit() {} },
      runId,
      onProgress() {},
    }),
  );
  const failed = await waitForRun(runId, 'failed');
  assert.match(failed.run.error, /运行 SANMAO.AI 的电脑未找到 LibreOffice/);
  assert.match(failed.run.error, /SANMAO_LIBREOFFICE_PATH/);
  assert.equal(failed.result.error, failed.run.error);
  assert.equal(failed.result.errorCode, 'CAPABILITY_MISSING');
  assert.deepEqual(failed.result.files, []);
  assert.doesNotMatch(JSON.stringify(failed), /private adapter diagnostic/);
});

test('unconfirmed provider results remain visible in the durable assistant task status', async () => {
  const runId = 'assistant-provider-unconfirmed-11';
  const result = {
    ok: false,
    resultState: 'unconfirmed',
    errorCode: 'provider_result_unconfirmed',
    error: '本轮没有收到可核验的服务商响应。',
  };
  await startAgentAssistantRun(
    { body: { messages: [{ role: 'user', content: 'Generate a large HTML file.' }] }, signal: new AbortController().signal },
    runId,
    owner,
    async () => ({ kind: 'json', status: 502, body: result }),
  );

  const failed = await waitForRun(runId, 'failed');
  assert.match(failed.run.error, /可能已被服务商接收/);
  assert.match(failed.run.error, /未自动重试以避免重复计费/);
  assert.deepEqual(failed.result, result);
});

test('HTTP 200 with an explicit application failure settles as failed', async () => {
  const runId = 'assistant-http-ok-false-08';
  await startAgentAssistantRun(
    { body: { messages: [{ role: 'user', content: 'Run a request that reports an application failure.' }] }, signal: new AbortController().signal },
    runId,
    owner,
    async () => ({ kind: 'json', status: 200, body: { ok: false, error: 'validation failed' } }),
  );

  const failed = await waitForRun(runId, 'failed');
  assert.equal(failed.run.error, '助手执行失败，请检查模型或工具连接后重试。');
  assert.deepEqual(failed.result, { ok: false, error: 'validation failed' });
});

test('an executor AbortError without a user cancellation settles as failed', async () => {
  const runId = 'assistant-executor-abort-09';
  await startAgentAssistantRun(
    { body: { messages: [{ role: 'user', content: 'Run a request whose executor aborts itself.' }] }, signal: new AbortController().signal },
    runId,
    owner,
    async () => {
      const error = new Error('executor stopped unexpectedly');
      error.name = 'AbortError';
      throw error;
    },
  );

  const failed = await waitForRun(runId, 'failed');
  assert.equal(failed.run.error, '助手执行失败，请检查模型或工具连接后重试。');
});

test('cancelling a paused assistant task prevents the next tool call', async () => {
  const firstCallStarted = deferred();
  const allowFirstCallToFinish = deferred();
  let secondCalls = 0;
  let executionSignal;
  const runId = 'assistant-pause-cancel-02';

  await startAgentAssistantRun(
    { body: { messages: [{ role: 'user', content: 'Do two read-only checks.' }] }, signal: new AbortController().signal },
    runId,
    owner,
    async (_input, execution) => {
      executionSignal = execution.signal;
      assert.ok(executionSignal instanceof AbortSignal, 'managed execution provides the owned abort signal');
      await execution.checkpoint();
      firstCallStarted.resolve();
      await allowFirstCallToFinish.promise;
      await execution.checkpoint({ completedToolCall: true });
      await execution.checkpoint();
      secondCalls += 1;
      return { kind: 'json', body: { ok: true } };
    },
  );

  await firstCallStarted.promise;
  assert.equal((await controlAgentAssistantRun(owner, runId, 'pause'))?.run?.state, 'pausing');
  allowFirstCallToFinish.resolve();
  await waitForRun(runId, 'paused');
  assert.equal((await controlAgentAssistantRun(owner, runId, 'cancel'))?.run?.state, 'cancelling');
  await waitForRun(runId, 'cancelled');
  assert.equal(executionSignal.aborted, true, 'cancel reaches the active application signal');
  assert.equal(secondCalls, 0);
});

test('unresponsive assistant cancellation settles and ignores a late successful result', async () => {
  const invocationStarted = deferred();
  const allowInvocationToFinish = deferred();
  const runId = 'assistant-cancel-timeout-01';

  await startAgentAssistantRun(
    { body: { messages: [{ role: 'user', content: 'Run a slow external task.' }] }, signal: new AbortController().signal },
    runId,
    owner,
    async () => {
      invocationStarted.resolve();
      await allowInvocationToFinish.promise;
      return { kind: 'json', body: { ok: true, message: 'Late success must not replace cancellation.' } };
    },
  );

  await invocationStarted.promise;
  assert.equal((await controlAgentAssistantRun(owner, runId, 'cancel'))?.run?.state, 'cancelling');
  const cancelled = await waitForRun(runId, 'cancelled');
  assert.match(cancelled.run.error, /外部服务是否停止尚未确认/);
  assert.equal(cancelled.result, undefined);

  allowInvocationToFinish.resolve();
  await new Promise((resolve) => setTimeout(resolve, 30));
  const stillCancelled = await readAgentAssistantRun(owner, runId);
  assert.equal(stillCancelled.run.state, 'cancelled');
  assert.equal(stillCancelled.run.error, cancelled.run.error);
  assert.equal(stillCancelled.result, undefined);
});

// The browser client treats the initial POST as a launch, then attaches to the
// same run ID. Keep that wire behavior independent of component rendering.
const agentClient = requireTs('./lib/agent-client');

async function withFetch(handler, callback) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  try { return await callback(); } finally { globalThis.fetch = original; }
}

test('managed requests launch once and return the persisted task result', async () => {
  const calls = [];
  const runId = 'agent-client-managed-01';
  const response = await withFetch(async (input, options = {}) => {
    const url = String(input);
    calls.push({ url, method: options.method || 'GET', body: options.body });
    if (url === '/api/agent') return new Response(JSON.stringify({ runControl: {
      runId, state: 'running', completedToolCalls: 0, updatedAt: new Date().toISOString(),
    } }), { headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify({ run: {
      runId, state: 'succeeded', completedToolCalls: 2, updatedAt: new Date().toISOString(),
    }, result: { ok: true, message: '来自实际任务的结果。' } }), { headers: { 'content-type': 'application/json' } });
  }, () => agentClient.requestAgent({
    managedRun: true,
    runId,
    source: 'canvas',
    executionMode: 'agent-dock',
    intentText: '检查两个实际文件',
    messages: [{ role: 'user', content: '检查两个实际文件' }],
  }));

  assert.deepEqual(calls.map(({ method }) => method), ['POST', 'GET']);
  assert.equal(calls.filter(({ url }) => url === '/api/agent').length, 1, 'a status poll must not resubmit the task');
  const requestBody = JSON.parse(calls[0].body);
  assert.equal(requestBody.stream, false);
  assert.equal(requestBody.managedRun, true);
  assert.equal(requestBody.runId, runId);
  assert.deepEqual(response, { ok: true, message: '来自实际任务的结果。' });
});

test('a lost launch response reattaches to the run ID rather than starting it again', async () => {
  const methods = [];
  const runId = 'agent-client-reconnect-02';
  const response = await withFetch(async (input, options = {}) => {
    methods.push(options.method || 'GET');
    if (methods.length === 1) throw new TypeError('connection dropped after the launch was accepted');
    return new Response(JSON.stringify({ run: {
      runId, state: 'succeeded', completedToolCalls: 1, updatedAt: new Date().toISOString(),
    }, result: { ok: true, message: '同一轮任务完成。' } }), { headers: { 'content-type': 'application/json' } });
  }, () => agentClient.requestAgent({
    managedRun: true,
    runId,
    messages: [{ role: 'user', content: '读取并总结文件' }],
  }));
  assert.deepEqual(methods, ['POST', 'GET']);
  assert.deepEqual(response, { ok: true, message: '同一轮任务完成。' });
});

test('pause and resume controls preserve the selected run ID and explicit action', async () => {
  let request;
  const runId = 'agent-client-control-03';
  await withFetch(async (input, options = {}) => {
    request = { url: String(input), method: options.method, body: options.body };
    return new Response(JSON.stringify({ run: {
      runId, state: 'paused', completedToolCalls: 1, updatedAt: new Date().toISOString(),
    } }), { headers: { 'content-type': 'application/json' } });
  }, async () => {
    const run = await agentClient.controlAssistantRun(runId, 'pause');
    assert.equal(run.state, 'paused');
  });
  assert.equal(request.url, `/api/agent/runs/${runId}/execution`);
  assert.equal(request.method, 'POST');
  assert.deepEqual(JSON.parse(request.body), { action: 'pause' });
});


const transportInvocations = [];
const transportRunState = { runId: '', owner: '', state: 'running', completedToolCalls: 0, updatedAt: new Date().toISOString() };
const transport = createTsRequire(process.cwd(), {
  '@/apps/api/agent-entrypoint': {
    runComposedAgentApplication: async (input) => {
      transportInvocations.push({ kind: 'invoke', input });
      return { kind: 'json', body: { ok: true, message: 'wrapped' } };
    },
    startAgentAssistantRun: async (input, runId, ownerHash, invoke) => {
      transportInvocations.push({ kind: 'start', input, runId, ownerHash, invoke });
      transportRunState.runId = runId;
      transportRunState.owner = ownerHash;
      return { run: { ...transportRunState } };
    },
    readAgentAssistantRun: async (ownerHash, runId) => {
      transportInvocations.push({ kind: 'read', ownerHash, runId });
      return ownerHash === transportRunState.owner && runId === transportRunState.runId
        ? { run: { ...transportRunState } }
        : null;
    },
    controlAgentAssistantRun: async (ownerHash, runId, action) => {
      transportInvocations.push({ kind: 'control', ownerHash, runId, action });
      if (ownerHash !== transportRunState.owner || runId !== transportRunState.runId) return null;
      transportRunState.state = action === 'pause' ? 'paused' : action === 'resume' ? 'running' : 'cancelled';
      transportRunState.updatedAt = new Date().toISOString();
      return { run: { ...transportRunState } };
    },
    submitAgentAssistantRunGuidance: async (ownerHash, runId, questionId, text) => {
      transportInvocations.push({ kind: 'guidance', ownerHash, runId, questionId, text });
      if (ownerHash !== transportRunState.owner || runId !== transportRunState.runId) return { ok: false, status: 404, error: 'not found' };
      transportRunState.state = 'running';
      transportRunState.updatedAt = new Date().toISOString();
      return { ok: true, reply: { run: { ...transportRunState } } };
    },
  },
  '@/lib/agent/progress': {
    normalizeAgentRunId(value) { return typeof value === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(value) ? value : null; },
  },
  '@/apps/api/agent-http-contract': {
    async readAgentHttpInput(request) { return { body: await request.json(), signal: request.signal }; },
  },
})('./apps/api/agent-transport');

function trustedRequest(url, { method = 'GET', body, cookie = 'admin=test', origin } = {}) {
  return new Request(url, {
    method,
    headers: {
      cookie,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(origin ? { origin } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test('HTTP launch exposes an owned run; polling and controls address that run without resubmitting its prompt', async () => {
  transportInvocations.length = 0;
  const runId = 'assistant-http-control-04';
  const launched = await transport.handleAgentHttpRequest(trustedRequest('http://127.0.0.1:3210/api/agent', {
    method: 'POST', body: { managedRun: true, runId, messages: [{ role: 'user', content: 'Run the requested task' }] },
  }));
  assert.equal(launched.status, 202);
  assert.equal((await launched.json()).run.runId, runId);
  assert.deepEqual(transportInvocations.filter((item) => item.kind === 'start').map((item) => item.runId), [runId]);
  assert.equal(transportInvocations.filter((item) => item.kind === 'invoke').length, 0, 'launch request is scheduled, not run twice by the transport');

  const status = await transport.handleAgentAssistantRunExecutionRequest(
    trustedRequest(`http://127.0.0.1:3210/api/agent/runs/${runId}/execution`), runId,
  );
  assert.equal(status.status, 200);
  assert.equal((await status.json()).run.state, 'running');

  const paused = await transport.handleAgentAssistantRunExecutionRequest(trustedRequest(
    `http://127.0.0.1:3210/api/agent/runs/${runId}/execution`, { method: 'POST', body: { action: 'pause' } },
  ), runId);
  assert.equal((await paused.json()).run.state, 'paused');
  assert.deepEqual(transportInvocations.filter((item) => item.kind === 'control').map((item) => item.action), ['pause']);
  assert.equal(transportInvocations.filter((item) => item.kind === 'invoke').length, 0, 'pause controls the existing run; it never replays the user message');
});

test('managed-run transport rejects foreign browser origins and binds status to the original browser session', async () => {
  transportInvocations.length = 0;
  const runId = 'assistant-http-owner-05';
  const cookie = 'admin=one-session';
  const launched = await transport.handleAgentHttpRequest(trustedRequest('http://127.0.0.1:3210/api/agent', {
    method: 'POST', cookie,
    body: { managedRun: true, runId, messages: [{ role: 'user', content: 'Private user prompt' }] },
  }));
  assert.equal(launched.status, 202);

  const foreign = await transport.handleAgentAssistantRunExecutionRequest(trustedRequest(
    `http://127.0.0.1:3210/api/agent/runs/${runId}/execution`, { cookie: 'admin=another-session' },
  ), runId);
  assert.equal(foreign.status, 404);

  const crossSite = await transport.handleAgentAssistantRunExecutionRequest(trustedRequest(
    `http://127.0.0.1:3210/api/agent/runs/${runId}/execution`, { origin: 'https://attacker.example' },
  ), runId);
  assert.equal(crossSite.status, 401);
  assert.equal(transportInvocations.filter((item) => item.kind === 'read').length, 1, 'foreign sessions do not reach the run reader');
});

test('HTTP guidance enforces origin, session, and JSON body boundaries', async () => {
  transportInvocations.length = 0;
  const runId = 'assistant-http-guidance-06';
  const cookie = 'admin=guidance-session';
  const launched = await transport.handleAgentHttpRequest(trustedRequest('http://127.0.0.1:3210/api/agent', {
    method: 'POST', cookie,
    body: { managedRun: true, runId, messages: [{ role: 'user', content: '等待补充' }] },
  }));
  assert.equal(launched.status, 202);

  const crossSite = await transport.handleAgentAssistantRunGuidanceRequest(trustedRequest(
    `http://127.0.0.1:3210/api/agent/runs/${runId}/guidance`, {
      method: 'POST', cookie, origin: 'https://attacker.example',
      body: { questionId: 'q-1', text: '越权' },
    },
  ), runId);
  assert.equal(crossSite.status, 401);

  const foreign = await transport.handleAgentAssistantRunGuidanceRequest(trustedRequest(
    `http://127.0.0.1:3210/api/agent/runs/${runId}/guidance`, {
      method: 'POST', cookie: 'admin=other-session',
      body: { questionId: 'q-1', text: '越权' },
    },
  ), runId);
  assert.equal(foreign.status, 404);

  const nullBody = await transport.handleAgentAssistantRunGuidanceRequest(new Request(
    `http://127.0.0.1:3210/api/agent/runs/${runId}/guidance`, {
      method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: 'null',
    },
  ), runId);
  assert.equal(nullBody.status, 400);

  const accepted = await transport.handleAgentAssistantRunGuidanceRequest(trustedRequest(
    `http://127.0.0.1:3210/api/agent/runs/${runId}/guidance`, {
      method: 'POST', cookie,
      body: { questionId: 'q-1', text: '补充内容' },
    },
  ), runId);
  assert.equal(accepted.status, 202);
  assert.equal(transportInvocations.filter((item) => item.kind === 'guidance').at(-1)?.text, '补充内容');
});

test('HTTP execution control rejects a JSON null body without throwing', async () => {
  const runId = 'assistant-http-null-control-07';
  const response = await transport.handleAgentAssistantRunExecutionRequest(new Request(
    `http://127.0.0.1:3210/api/agent/runs/${runId}/execution`, {
      method: 'POST', headers: { cookie: 'admin=test', 'content-type': 'application/json' }, body: 'null',
    },
  ), runId);
  assert.equal(response.status, 400);
});


test('a later read cannot re-enable replay of a prior write or uncertain operation after restart', async () => {
  for (const first of ['write', 'unknown', 'read']) {
    const runId = `assistant-history-barrier-${first}`;
    const ready = deferred();
    const hold = deferred();
    await startAgentAssistantRun({ body: { source: 'agent', messages: [{ role: 'user', content: '执行并检查' }] }, signal: new AbortController().signal }, runId, owner, async (_input, execution) => {
      for (const [index, kind] of [first, 'read', 'read'].entries()) {
        const tool = { toolCallId: `tool-${index}`, toolName: kind };
        await execution.checkpoint({ checkpoint: { ...tool, phase: 'before_tool', outcome: 'unknown', replay: 'manual' } });
        await execution.checkpoint({ completedToolCall: kind !== 'unknown', checkpoint: {
          ...tool, phase: 'after_tool', outcome: kind === 'unknown' ? 'unknown' : 'completed', replay: kind === 'read' ? 'safe' : 'manual',
        } });
      }
      ready.resolve();
      await hold.promise;
      return applicationJson({ ok: true });
    });
    await ready.promise;
    const restarted = await createRestartedRunStore();
    try {
      const { run } = await restarted.isolated.readAgentAssistantRun(owner, runId);
      assert.equal(run.recovery, first === 'read' ? 'safe_to_continue' : 'needs_review');
      assert.equal(run.checkpoint.replay, first === 'read' ? 'safe' : 'manual');
      assert.equal('requestReplaySafe' in run, false);
      if (first !== 'read') {
        let invoked = false;
        const resumed = await restarted.isolated.resumeInterruptedAgentAssistantRun(owner, runId, async () => { invoked = true; });
        assert.equal(resumed.status, 409);
        assert.equal(invoked, false);
      }
    } finally {
      await restarted.cleanup();
      hold.resolve();
      await waitForRun(runId, 'succeeded');
    }
  }
});
test('managed runs do not mark a verification gap as successful, even when transport succeeded', async () => {
  const runId = 'assistant-unverified-completion';
  await startAgentAssistantRun({ body: { messages: [{ role: 'user', content: '修复并测试' }] }, signal: new AbortController().signal },
    runId, owner, async () => applicationJson({ ok: true, message: '验收未通过', resultState: 'partial', verificationGap: 'retest' }));
  const reply = await waitForRun(runId, 'failed');
  assert.match(reply.run.error, /复测/u);
  assert.equal(reply.result.verificationGap, 'retest');
  assert.equal(reply.run.verificationGap, 'retest');
});

test('a streamed failed verification remains failed on reload and keeps the final explanation', async () => {
  const runId = 'assistant-unverified-stream';
  await startAgentAssistantRun({ body: { messages: [{ role: 'user', content: '点击后检查结果' }] }, signal: new AbortController().signal },
    runId, owner, async (_input, execution) => ({ kind: 'stream', body: createAgentStream(null, {
      images: [], files: [], generations: [], model: 'fixture', deliverable: 'TEXT', fallback: '等待页面核验，请勿重复操作。',
      resultState: 'partial', verificationGap: 'browser_incomplete',
    }, execution.signal) }));
  const failed = await waitForRun(runId, 'failed');
  assert.equal(failed.run.verificationGap, 'browser_incomplete');
  assert.match(failed.run.error, /浏览器操作/);
  assert.equal(failed.result.resultState, 'partial');
  const reloaded = await createTsRequire(process.cwd())('./apps/api/agent-assistant-runs').readAgentAssistantRun(owner, runId);
  assert.equal(reloaded.run.state, 'failed');
  assert.equal(reloaded.result.message, '等待页面核验，请勿重复操作。');
  assert.equal(reloaded.run.verificationGap, failed.run.verificationGap);
});

test('a new tool attempt retires the previous summary and a restart shows it only as history', async () => {
  const runId = 'assistant-summary-in-flight';
  const ready = deferred();
  const hold = deferred();
  await startAgentAssistantRun({ body: { messages: [{ role: 'user', content: '执行并检查' }] }, signal: new AbortController().signal },
    runId, owner, async (_input, execution) => {
      await execution.checkpoint({ completedToolCall: true, checkpoint: {
        toolCallId: 'test', phase: 'after_tool', outcome: 'completed', replay: 'manual',
      } });
      await execution.saveVerificationSummary({ passed: ['test'], pending: [], verifiedReadbacks: 0,
        pendingReadbacks: 0, pendingRetests: 0, unconfirmed: false }, 'test');
      await execution.checkpoint({ checkpoint: { toolCallId: 'edit', phase: 'before_tool', outcome: 'unknown', replay: 'manual' } });
      ready.resolve();
      await hold.promise;
      return applicationJson({ ok: true });
    });
  await ready.promise;
  const restarted = await createRestartedRunStore();
  try {
    assert.equal((await readAgentAssistantRun(owner, runId)).run.verificationSummary, undefined);
    const { run } = await restarted.isolated.readAgentAssistantRun(owner, runId);
    assert.equal(run.recovery, 'needs_review');
    assert.equal(run.checkpoint.sequence, 2);
    assert.equal(run.verificationSummary.checkpointSequence, 1);
    assert.deepEqual(run.verificationSummary.passed, ['test']);
  } finally {
    await restarted.cleanup();
    hold.resolve();
    await waitForRun(runId, 'succeeded');
  }
});
test('补充授权后在同一任务继续，保留最近一次指令和附件，排除历史任务和旧预览', async () => {
  const runId = 'connector-reauthorize-same-run';
  const text = '用星云插件生成短片';
  const files = [{ name: 'current.txt', content: 'current' }];
  const captured = [];
  await startAgentAssistantRun({ body: { messages: [
    { role: 'user', content: '旧任务', files: [{ name: 'old.txt', content: 'old' }] },
    { role: 'assistant', content: '旧回答' }, { role: 'user', content: text, files },
  ] }, signal: new AbortController().signal }, runId, owner, async (input, execution) => {
    captured.push([execution.runId, input.body.intentText, execution.readClarifiedInstruction(), input.body.messages.at(-1).files]);
    return applicationJson(captured.length === 1 ? { ok: true, needsInput: true, message: '请检查授权' } : { ok: true, message: '已恢复' });
  });
  const waiting = await waitForRun(runId, 'waiting_for_input');
  const questionId = waiting.run.inputRequest.questionId;
  assert.equal((await submitAgentAssistantRunGuidance(owner, runId, questionId, '继续')).ok, true);
  await waitForRun(runId, 'succeeded');
  assert.deepEqual(captured, [[runId, undefined, undefined, files], [runId, text + '\n\n继续', text + '\n\n继续', files]]);
  assert.equal((await submitAgentAssistantRunGuidance(owner, runId, questionId, '继续')).ok, false);
});
