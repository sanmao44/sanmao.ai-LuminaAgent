import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test as nodeTest } from 'node:test';
import { createTsRequire } from './ts-require.mjs';
import { expireAgentRunLease } from './agent-run-restart-fixture.mjs';

const tempRoot = await realpath(os.tmpdir());
const dataDir = await mkdtemp(path.join(tempRoot, 'sanmao-agent-recovery-'));
const previousDataDir = process.env.SANMAO_DATA_DIR;
process.env.SANMAO_DATA_DIR = dataDir;
const requireTs = createTsRequire(process.cwd());
const {
  startAgentAssistantRun,
  readAgentAssistantRun,
  controlAgentAssistantRun,
  reconcileInterruptedAgentAssistantRuns,
  resumeInterruptedAgentAssistantRun,
  submitAgentAssistantRunGuidance,
} = requireTs('./apps/api/agent-assistant-runs');
const owner = 'recovery-test-session';

// Each case creates isolated module instances that deliberately contend on the
// same durable store. Serialize cases so lock ownership models a restart rather
// than test-runner concurrency.
const test = (name, optionsOrFn, maybeFn) => typeof optionsOrFn === 'function'
  ? nodeTest(name, { concurrency: 1 }, optionsOrFn)
  : nodeTest(name, { ...optionsOrFn, concurrency: 1 }, maybeFn);
test.after = nodeTest.after;

async function restartRunModule(runId) {
  await expireAgentRunLease(dataDir, runId);
  return createTsRequire(process.cwd())('./apps/api/agent-assistant-runs');
}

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

const recoveryCore = requireTs('./packages/agent-core/assistant-run-recovery');
const makeRecoveryReceipt = recoveryCore.createAgentAssistantToolRecoveryReceipt;

test('project recovery receipt classification binds an exact readback and blocks duplicate mutations', () => {
  const mutationDigest = 'b'.repeat(64);
  const write = makeRecoveryReceipt({
    callId: 'write-1', toolName: 'project_files_write', inputDigest: 'a'.repeat(64),
    mutationDigest, outputDigest: 'c'.repeat(64), outcome: 'failed', replay: 'manual',
    projectResult: { kind: 'filesystem', ok: false, operation: 'create_tree', path: 'tools/demo-2', createdFiles: ['package.json', 'src/main.ts'] },
  });
  assert.ok(write);
  assert.equal(recoveryCore.isAgentLocalRecoveryReceipt(write), true, 'partial tree creation is recoverable from the files already created');
  assert.deepEqual(recoveryCore.agentRecoveryMutationFingerprint(write), { toolName: 'project_files_write', inputDigest: mutationDigest });
  const target = recoveryCore.agentRecoveryReadbackTarget(write);
  assert.deepEqual(target, { kind: 'filesystem', path: 'tools/demo-2', operation: 'list', sequence: 1 });

  const exactRead = makeRecoveryReceipt({
    callId: 'read-1', toolName: 'project_files_read', inputDigest: 'd'.repeat(64), outputDigest: 'e'.repeat(64),
    outcome: 'completed', replay: 'safe',
    projectResult: { kind: 'filesystem', ok: true, operation: 'list', path: 'tools/demo-2' },
  });
  assert.ok(exactRead);
  assert.equal(recoveryCore.agentRecoveryReadbackMatches(target, { ...exactRead, sequence: 2 }), true);
  assert.equal(recoveryCore.agentRecoveryReadbackMatches(target, { ...exactRead, sequence: 1 }), false, 'a stale read does not prove post-interruption state');
  assert.equal(recoveryCore.agentRecoveryReadbackMatches(target, { ...exactRead, sequence: 2, projectResult: { ...exactRead.projectResult, path: 'tools/other' } }), false);
  assert.equal(recoveryCore.agentRecoveryReadbackMatches(target, { ...exactRead, sequence: 2, projectResult: { ...exactRead.projectResult, operation: 'search' } }), false);
  const wrongReadback = recoveryCore.agentRecoveryToolBlockReason({
    toolName: 'project_files_read', inputDigest: 'd'.repeat(64), projectFilesReadToolName: 'project_files_read',
    readbackRequired: true, readbackConfirmed: false, readbackTarget: target,
    readbackPath: 'tools/other', readbackOperation: 'list', mutationFingerprints: [],
  });
  assert.match(wrongReadback || '', /必须准确匹配路径/);
  const normalizedReadback = recoveryCore.agentRecoveryToolBlockReason({
    toolName: 'project_files_read', inputDigest: 'd'.repeat(64), projectFilesReadToolName: 'project_files_read',
    readbackRequired: true, readbackConfirmed: false, readbackTarget: target,
    readbackPath: ['tools', 'demo-2'].join(String.fromCharCode(92)), readbackOperation: 'list', mutationFingerprints: [],
  });
  assert.equal(normalizedReadback, undefined, 'Windows separators match the persisted project relative path');
  assert.equal(recoveryCore.agentRecoveryToolBlockReason({
    toolName: 'project_files_write', inputDigest: mutationDigest, projectFilesReadToolName: 'project_files_read',
    readbackRequired: false, readbackConfirmed: false, mutationFingerprints: [recoveryCore.agentRecoveryMutationFingerprint(write)],
  })?.includes('不要重复执行'), true);

  const unknown = makeRecoveryReceipt({
    callId: 'terminal-unknown', toolName: 'project_terminal', inputDigest: 'f'.repeat(64), outputDigest: '1'.repeat(64),
    outcome: 'unknown', replay: 'manual', projectResult: { kind: 'terminal', ok: false, exitCode: null },
  });
  assert.ok(unknown);
  assert.equal(recoveryCore.isAgentLocalRecoveryReceipt(unknown), false, 'unknown command effects cannot be auto-resumed');
  assert.equal(recoveryCore.agentRecoveryReadbackTarget(unknown), undefined);
  assert.equal(recoveryCore.readAgentAssistantProjectReadbackTarget({ kind: 'filesystem', path: '../outside', operation: 'read', sequence: 2 }), undefined);
});

test('managed project receipts survive restart as private continuation context', async (t) => {
  const runId = 'recovery-project-receipt-private-04';
  const hold = deferred();
  t.after(() => hold.resolve());
  const receipt = {
    callId: 'write-private-1', toolName: 'project_files_write', inputDigest: '2'.repeat(64),
    mutationDigest: '3'.repeat(64), outputDigest: '4'.repeat(64), outcome: 'completed', replay: 'manual',
    projectResult: { kind: 'filesystem', ok: true, operation: 'create_tree', path: 'tools/recovery-demo', verified: true, createdFiles: ['package.json', 'src/main.ts'] },
  };
  await startAgentAssistantRun({ body: {
    managedRun: true, runId, interactionMode: 'work', projectDirectory: '/workspace/sanmao-project',
    messages: [{ role: 'user', content: '创建一个可运行的小工具项目。' }],
  }, signal: new AbortController().signal }, runId, owner, async (_input, execution) => {
    await execution.checkpoint({ completedToolCall: true, checkpoint: {
      phase: 'after_tool', toolCallId: receipt.callId, toolName: receipt.toolName,
      inputDigest: receipt.inputDigest, outputDigest: receipt.outputDigest, outcome: 'completed', replay: 'manual',
    }, toolReceipt: receipt });
    await hold.promise;
    return { kind: 'json', body: { ok: true, message: '完成。' } };
  });

  await waitForSnapshot(readAgentAssistantRun, owner, runId, (snapshot) => snapshot?.run?.checkpoint?.phase === 'after_tool');
  const publicStatus = await readAgentAssistantRun(owner, runId);
  assert.equal(JSON.stringify(publicStatus).includes('toolReceipts'), false);
  assert.equal(JSON.stringify(publicStatus).includes('mutationDigest'), false);

  const restartedRuns = await restartRunModule(runId);
  const interrupted = await waitForSnapshot(restartedRuns.readAgentAssistantRun, owner, runId, (snapshot) => snapshot?.run?.state === 'interrupted');
  assert.equal(interrupted.run.recovery, 'safe_to_continue');
  let recoveredBody;
  const resumed = await restartedRuns.resumeInterruptedAgentAssistantRun(owner, runId, async (input) => {
    recoveredBody = input.body;
    return { kind: 'json', body: { ok: true, message: '已续接。' } };
  });
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  await waitForSnapshot(restartedRuns.readAgentAssistantRun, owner, runId, (snapshot) => snapshot?.run?.state === 'succeeded');
  assert.equal(recoveredBody.agentRecovery.projectReadbackRequired, true);
  assert.deepEqual(recoveredBody.agentRecovery.projectReadbackTarget, {
    kind: 'filesystem', path: 'tools/recovery-demo', operation: 'list', sequence: 1,
  });
  assert.equal(recoveredBody.agentRecovery.toolReceipts.length, 1);
  assert.deepEqual(recoveredBody.agentRecovery.projectMutationFingerprints, [{ toolName: 'project_files_write', inputDigest: receipt.mutationDigest }]);

  hold.resolve();
  await new Promise((resolve) => setTimeout(resolve, 100));
});

test('confirmed transient model continuation failures resume from the saved read receipt and can be cancelled', async () => {
  const runId = 'recovery-transient-continuation-01';
  let firstToolCalls = 0;
  const receipt = makeRecoveryReceipt({
    callId: 'continuation-read-01', toolName: 'project_files_read', inputDigest: 'a'.repeat(64),
    outputDigest: 'b'.repeat(64), outcome: 'completed', replay: 'safe',
    projectResult: { kind: 'filesystem', ok: true, operation: 'read', path: 'src/main.ts' },
  });
  assert.ok(receipt);

  await startAgentAssistantRun({
    body: { interactionMode: 'work', projectDirectory: '/workspace/recovery-fixture', messages: [{ role: 'user', content: '修复并验证项目。' }] },
    signal: new AbortController().signal,
  }, runId, owner, async (_input, execution) => {
    firstToolCalls += 1;
    await execution.checkpoint({ completedToolCall: true, checkpoint: {
      phase: 'after_tool', toolCallId: receipt.callId, toolName: receipt.toolName,
      inputDigest: receipt.inputDigest, outputDigest: receipt.outputDigest, outcome: 'completed', replay: 'safe',
    }, toolReceipt: receipt });
    await execution.requestSafeContinuationRecovery?.('transient_model_continuation');
    return { kind: 'json', body: {
      ok: false, resultState: 'partial', verificationGap: 'tool_incomplete',
      message: '模型续轮请求暂时失败，尚未得到最终答案。',
    } };
  });

  const queued = await waitForSnapshot(readAgentAssistantRun, owner, runId,
    (snapshot) => snapshot?.run?.state === 'interrupted' && snapshot.run.automaticRecoveryPending === true);
  assert.equal(queued.run.recovery, 'safe_to_continue');
  assert.equal(queued.run.automaticResumeBlocked, true, 'the client must not bypass persisted retry timing');

  const restartedRuns = await restartRunModule(runId);
  const stopped = await restartedRuns.controlAgentAssistantRun(owner, runId, 'cancel');
  assert.equal(stopped.run.state, 'cancelled');
  assert.equal(stopped.run.automaticRecoveryPending, undefined);

  const reconciled = await restartedRuns.reconcileInterruptedAgentAssistantRuns(undefined, async () => {
    throw new Error('cancelled continuation must never be invoked');
  });
  assert.equal(reconciled.resumed, 0);
  assert.equal(firstToolCalls, 1, 'completed work is never replayed to stop an automatic continuation');
});

test('a queued transient continuation survives restart and resumes once the persisted backoff expires', async (t) => {
  const runId = 'recovery-transient-continuation-02';
  let resumedInput;
  let calls = 0;
  const receipt = makeRecoveryReceipt({
    callId: 'continuation-read-02', toolName: 'project_files_read', inputDigest: 'c'.repeat(64),
    outputDigest: 'd'.repeat(64), outcome: 'completed', replay: 'safe',
    projectResult: { kind: 'filesystem', ok: true, operation: 'read', path: 'src/app.ts' },
  });
  assert.ok(receipt);

  await startAgentAssistantRun({
    body: { interactionMode: 'work', projectDirectory: '/workspace/recovery-fixture', messages: [{ role: 'user', content: '完成代码修复并验证。' }] },
    signal: new AbortController().signal,
  }, runId, owner, async (_input, execution) => {
    calls += 1;
    await execution.checkpoint({ completedToolCall: true, checkpoint: {
      phase: 'after_tool', toolCallId: receipt.callId, toolName: receipt.toolName,
      inputDigest: receipt.inputDigest, outputDigest: receipt.outputDigest, outcome: 'completed', replay: 'safe',
    }, toolReceipt: receipt });
    await execution.requestSafeContinuationRecovery?.('transient_model_continuation');
    return { kind: 'json', body: { ok: false, resultState: 'partial', verificationGap: 'tool_incomplete', message: '续轮暂时失败。' } };
  });

  await waitForSnapshot(readAgentAssistantRun, owner, runId,
    (snapshot) => snapshot?.run?.state === 'interrupted' && snapshot.run.automaticRecoveryPending === true);
  const restartedRuns = await restartRunModule(runId);
  await new Promise((resolve) => setTimeout(resolve, 1_100));
  const reconciled = await restartedRuns.reconcileInterruptedAgentAssistantRuns(undefined, async (input) => {
    calls += 1;
    resumedInput = input.body;
    return { kind: 'json', body: { ok: true, message: '已从检查点继续并完成验证。' } };
  });
  assert.equal(reconciled.resumed, 1);
  const completed = await waitForSnapshot(restartedRuns.readAgentAssistantRun, owner, runId,
    (snapshot) => snapshot?.run?.state === 'succeeded');
  assert.equal(calls, 2);
  assert.equal(resumedInput.agentRecovery.resumed, true);
  assert.equal(resumedInput.agentRecovery.checkpoint.toolCallId, receipt.callId);
  assert.equal(resumedInput.agentRecovery.toolReceipts.length, 1);
  assert.equal(completed.result.message, '已从检查点继续并完成验证。');
  t.after(() => undefined);
});

test.after(async () => {
  try {
    const resolved = await realpath(dataDir);
    assert.equal(path.dirname(resolved), tempRoot);
    assert.ok(path.basename(resolved).startsWith('sanmao-agent-recovery-'));
    // A fenced worker can still close or replace a test store file during teardown on Windows.
    await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } finally {
    if (previousDataDir === undefined) delete process.env.SANMAO_DATA_DIR;
    else process.env.SANMAO_DATA_DIR = previousDataDir;
  }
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
  const isolatedRuns = await restartRunModule(runId);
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
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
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

test('interrupted text run reconstructs an explicit reasoning effort with the selected model', async (t) => {
  const runId = 'recovery-reasoning-01';
  const hold = deferred();
  t.after(() => hold.resolve());
  const started = await startAgentAssistantRun({
    body: { model: 'selected-model', reasoningEffort: 'high', messages: [{ role: 'user', content: '继续整理资料。' }] },
    signal: new AbortController().signal,
  }, runId, owner, async (_input, execution) => {
    await execution.checkpoint({ completedToolCall: true, checkpoint: {
      phase: 'after_tool', toolCallId: 'read-reasoning', toolName: 'read_text_file', outcome: 'completed', replay: 'safe',
    } });
    await hold.promise;
    return { kind: 'json', body: { ok: true, message: '初次运行。' } };
  });
  assert.equal(started.run.resumeCapability, 'text_only');
  await waitForSnapshot(readAgentAssistantRun, owner, runId, (snapshot) => snapshot?.run?.checkpoint?.phase === 'after_tool');
  const isolatedRuns = await restartRunModule(runId);
  await waitForSnapshot(isolatedRuns.readAgentAssistantRun, owner, runId, (snapshot) => snapshot?.run?.state === 'interrupted');
  let resumedBody;
  const resumed = await isolatedRuns.resumeInterruptedAgentAssistantRun(owner, runId, async (input) => {
    resumedBody = input.body;
    return { kind: 'json', body: { ok: true, message: '已继续。' } };
  });
  assert.equal(resumed.ok, true);
  await waitForSnapshot(isolatedRuns.readAgentAssistantRun, owner, runId, (snapshot) => snapshot?.run?.state === 'succeeded');
  assert.equal(resumedBody.model, 'selected-model');
  assert.equal(resumedBody.reasoningEffort, 'high');
});

test('restart recovery preserves bounded project scope, acceptance criteria, and decision context without restoring permissions', async () => {
  const runId = 'recovery-execution-context-02';
  const hold = deferred();
  const executionContext = {
    version: 1,
    runId,
    objective: '检查项目素材并交付结果',
    acceptanceCriteria: ['比例必须是 4:5', '不得覆盖源目录 [local-path]'],
    surface: 'agent',
    executionTarget: 'local-workspace',
    project: {
      kind: 'creative',
      projectId: 'creative-project-recovery',
      chatId: 'chat-recovery',
      canvasId: 'canvas-recovery',
      brief: { intent: '产品海报', constraints: '禁止出现人物' },
    },
    intent: { mode: 'execute', deliverable: 'IMAGE', confidence: 'medium', route: 'filesystem' },
    inputs: { imageReferences: 0, videoReferences: 0, textReferences: 0, files: 0, hasPriorConversation: true, hasCanvasTarget: false },
    routeCandidates: ['filesystem', 'image-generation'],
    decision: { depth: 'deep', maxOutputTokens: 256 },
    authorization: {
      enforcement: 'tool-runtime',
      routeCandidatesAreGrants: false,
      modelMayExpandPermissions: false,
      filesystemPathsIncluded: false,
      filesystem: 'tool-runtime-gated',
      externalServices: 'not-requested',
      shell: 'unavailable',
    },
    model: { id: 'planner-recovery', contextWindow: 131072, maxOutputTokens: 65536 },
  };
  let resumedInput;

  await startAgentAssistantRun(
    {
      body: {
        model: 'planner-recovery',
        context: {
          schemaVersion: 1,
          creativeProjectId: 'creative-project-recovery',
          chatId: 'chat-recovery',
          canvasId: 'canvas-recovery',
          selectedNodeIds: ['image-node'],
          assetIds: ['asset-a'],
        },
        projectBrief: { intent: '产品海报', style: '写实', audience: '客户', constraints: '禁止出现人物；不得读取 C:\\Users\\wc103\\private', deliverable: 'image' },
        acceptanceCriteria: ['比例必须是 4:5', '不得写入 C:\\Users\\wc103\\Desktop\\project\\source'],
        messages: [{ role: 'user', content: '检查项目素材并交付结果。' }],
      },
      signal: new AbortController().signal,
    },
    runId,
    owner,
    async (_input, execution) => {
      await execution.checkpoint({
        executionContext,
        checkpoint: {
          phase: 'after_tool',
          toolCallId: 'read-assets',
          toolName: 'read_media_file',
          idempotencyKey: 'recovery-execution-context-02:read-assets',
          outcome: 'completed',
          replay: 'safe',
        },
        completedToolCall: true,
      });
      await hold.promise;
      return { kind: 'json', body: { ok: true, message: '旧执行完成。' } };
    },
  );

  await waitForSnapshot(
    readAgentAssistantRun,
    owner,
    runId,
    (snapshot) => snapshot?.run?.checkpoint?.phase === 'after_tool',
  );
  const restartedRuns = await restartRunModule(runId);
  const interrupted = await waitForSnapshot(
    restartedRuns.readAgentAssistantRun,
    owner,
    runId,
    (snapshot) => snapshot?.run?.state === 'interrupted',
  );
  assert.equal(interrupted.run.recovery, 'safe_to_continue');

  const resumed = await restartedRuns.resumeInterruptedAgentAssistantRun(owner, runId, async (input) => {
    resumedInput = input;
    return { kind: 'json', body: { ok: true, message: '恢复执行完成。' } };
  });
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  await waitForSnapshot(
    restartedRuns.readAgentAssistantRun,
    owner,
    runId,
    (snapshot) => snapshot?.run?.state === 'succeeded',
  );

  assert.deepEqual(resumedInput.body.context, {
    schemaVersion: 1,
    creativeProjectId: 'creative-project-recovery',
    chatId: 'chat-recovery',
    canvasId: 'canvas-recovery',
    selectedNodeIds: ['image-node'],
    assetIds: ['asset-a'],
  });
  assert.equal(resumedInput.body.projectBrief.constraints, '禁止出现人物；不得读取 [local-path]');
  assert.deepEqual(resumedInput.body.acceptanceCriteria, ['比例必须是 4:5', '不得写入 [local-path]']);
  assert.deepEqual(resumedInput.body.agentRecovery.executionContext, executionContext);
  assert.equal(resumedInput.body.agentRecovery.executionContext.authorization.routeCandidatesAreGrants, false);
  assert.equal(resumedInput.body.agentRecovery.executionContext.authorization.modelMayExpandPermissions, false);
  assert.equal(JSON.stringify(resumedInput.body).includes('C:\\Users\\wc103'), false);

  hold.resolve();
  await new Promise((resolve) => setTimeout(resolve, 100));
});

test('transport controls do not disable recovery and bounded text context survives reconstruction', async () => {
  const runId = 'recovery-transport-context-01';
  const hold = deferred();
  let resumedInput;

  const started = await startAgentAssistantRun(
    {
      body: {
        managedRun: true,
        runId,
        stream: false,
        memory: '用户偏好：简洁、直接。',
        persona: '你是执行型创作助手。',
        model: 'auto',
        messages: [{ role: 'user', content: '继续处理这项文本任务。' }],
      },
      signal: new AbortController().signal,
    },
    runId,
    owner,
    async (_input, execution) => {
      await execution.checkpoint({ completedToolCall: true, checkpoint: {
        phase: 'after_tool',
        toolCallId: 'read-transport-context',
        toolName: 'read_text_file',
        outcome: 'completed',
        replay: 'safe',
      } });
      await hold.promise;
      return { kind: 'json', body: { ok: true, message: '完成。' } };
    },
  );
  assert.equal(started.run.resumeCapability, 'text_only');

  await waitForSnapshot(readAgentAssistantRun, owner, runId, (snapshot) => snapshot?.run?.checkpoint?.phase === 'after_tool');
  const isolatedRuns = await restartRunModule(runId);
  const interrupted = await waitForSnapshot(isolatedRuns.readAgentAssistantRun, owner, runId, (snapshot) => snapshot?.run?.state === 'interrupted');
  assert.equal(interrupted.run.recovery, 'safe_to_continue', JSON.stringify(interrupted));
  const resumed = await isolatedRuns.resumeInterruptedAgentAssistantRun(owner, runId, async (input) => {
    resumedInput = input.body;
    return { kind: 'json', body: { ok: true, message: '恢复完成。' } };
  });
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  await waitForSnapshot(isolatedRuns.readAgentAssistantRun, owner, runId, (snapshot) => snapshot?.run?.state === 'succeeded');
  assert.equal(resumedInput.stream, undefined, 'transport control must not be replayed');
  assert.equal(resumedInput.memory, '用户偏好：简洁、直接。');
  assert.equal(resumedInput.persona, '你是执行型创作助手。');
  hold.resolve();
  await new Promise((resolve) => setTimeout(resolve, 100));
});

test('guidance updates the durable recovery snapshot before the resumed run continues', async () => {
  const runId = 'recovery-guidance-snapshot-02';
  const hold = deferred();
  let invocation = 0;
  let guidanceInput;
  let recoveryInput;

  await startAgentAssistantRun(
    {
      body: { stream: false, memory: '保留原始上下文。', messages: [{ role: 'user', content: '先询问我缺什么。' }] },
      signal: new AbortController().signal,
    },
    runId,
    owner,
    async (input, execution) => {
      invocation += 1;
      if (invocation === 1) return { kind: 'json', body: { needsInput: true, inputRequest: { prompt: '请告诉我输出目录。' } } };
      guidanceInput = input.body;
      await execution.checkpoint({ completedToolCall: true, checkpoint: {
        phase: 'after_tool',
        toolCallId: 'guidance-read',
        toolName: 'read_text_file',
        outcome: 'completed',
        replay: 'safe',
      } });
      await hold.promise;
      return { kind: 'json', body: { ok: true, message: '完成。' } };
    },
  );
  const waiting = await waitForSnapshot(readAgentAssistantRun, owner, runId, (snapshot) => snapshot?.run?.state === 'waiting_for_input');
  const questionId = waiting.run.inputRequest.questionId;
  const accepted = await submitAgentAssistantRunGuidance(owner, runId, questionId, '输出目录是 C:/deliverables');
  assert.equal(accepted.ok, true);
  await waitForSnapshot(readAgentAssistantRun, owner, runId, () => Boolean(guidanceInput));
  await waitForSnapshot(readAgentAssistantRun, owner, runId, (snapshot) => snapshot?.run?.checkpoint?.phase === 'after_tool');

  const isolatedRuns = await restartRunModule(runId);
  const resumedStatus = await waitForSnapshot(isolatedRuns.readAgentAssistantRun, owner, runId, (snapshot) => snapshot?.run?.state === 'interrupted');
  assert.equal(resumedStatus.run.resumeCapability, 'text_only');
  const resumed = await isolatedRuns.resumeInterruptedAgentAssistantRun(owner, runId, async (input) => {
    recoveryInput = input.body;
    return { kind: 'json', body: { ok: true, message: '恢复完成。' } };
  });
  assert.equal(resumed.ok, true);
  await waitForSnapshot(isolatedRuns.readAgentAssistantRun, owner, runId, (snapshot) => snapshot?.run?.state === 'succeeded');
  assert.match(recoveryInput.intentText, /输出目录是 C:\/deliverables/);
  assert.deepEqual(recoveryInput.messages.at(-1), { role: 'user', content: '输出目录是 C:/deliverables' });
  assert.equal(recoveryInput.memory, '保留原始上下文。');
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
  const isolatedRuns = await restartRunModule(runId);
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
  const isolatedRuns = await restartRunModule(runId);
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

test('a clarification interrupted by restart keeps its question and accepts an answer on the same run', async () => {
  const runId = 'recovery-waiting-answer-04';
  let resumedCalls = 0;
  let resumedInput;

  await startAgentAssistantRun(
    {
      body: { messages: [{ role: 'user', content: '帮我检查项目，但我还没说目录。' }] },
      signal: new AbortController().signal,
    },
    runId,
    owner,
    async () => ({ kind: 'json', body: { ok: true, needsInput: true, message: '请告诉我要检查的目录。' } }),
  );

  const waiting = await waitForSnapshot(
    readAgentAssistantRun,
    owner,
    runId,
    (snapshot) => snapshot?.run?.state === 'waiting_for_input',
  );
  const questionId = waiting.run.inputRequest.questionId;
  const restartedRuns = await restartRunModule(runId);
  const interrupted = await restartedRuns.readAgentAssistantRun(owner, runId);
  assert.equal(interrupted.run.state, 'interrupted');
  assert.equal(interrupted.run.recovery, 'safe_to_continue');
  assert.equal(interrupted.run.checkpoint.phase, 'waiting');
  assert.equal(interrupted.run.inputRequest, undefined);
  assert.equal(interrupted.run.recoveryInputRequest.questionId, questionId);

  const accepted = await restartedRuns.submitAgentAssistantRunGuidance(
    owner,
    runId,
    questionId,
    '目录是 C:/projects/sanmao',
    async (input) => {
      resumedCalls += 1;
      resumedInput = input.body;
      return { kind: 'json', body: { ok: true, message: '已检查原目录。' } };
    },
  );
  assert.equal(accepted.ok, true);
  const completed = await waitForSnapshot(
    restartedRuns.readAgentAssistantRun,
    owner,
    runId,
    (snapshot) => snapshot?.run?.state === 'succeeded',
  );
  assert.equal(resumedCalls, 1);
  assert.match(resumedInput.intentText, /目录是 C:\/projects\/sanmao/);
  assert.deepEqual(resumedInput.messages.slice(-2), [
    { role: 'assistant', content: '请告诉我要检查的目录。' },
    { role: 'user', content: '目录是 C:/projects/sanmao' },
  ]);
  assert.equal(completed.run.runId, runId);
});

test('a clarification cannot hide a tool checkpoint with an unconfirmed side effect', async () => {
  const runId = 'recovery-waiting-unknown-effect-05';
  let toolEffects = 0;
  let recoveryCalls = 0;

  await startAgentAssistantRun(
    {
      body: { messages: [{ role: 'user', content: '生成并检查结果。' }] },
      signal: new AbortController().signal,
    },
    runId,
    owner,
    async (_input, execution) => {
      await execution.checkpoint({ checkpoint: {
        phase: 'before_tool',
        toolCallId: 'generate-before-clarification',
        toolName: 'image_generate',
        outcome: 'unknown',
        replay: 'manual',
      } });
      toolEffects += 1;
      return { kind: 'json', body: { ok: true, needsInput: true, message: '请告诉我图片比例。' } };
    },
  );

  const waiting = await waitForSnapshot(
    readAgentAssistantRun,
    owner,
    runId,
    (snapshot) => snapshot?.run?.state === 'waiting_for_input',
  );
  assert.equal(waiting.run.completedToolCalls, 0);
  assert.equal(waiting.run.checkpoint.phase, 'waiting');
  assert.equal(waiting.run.checkpoint.replay, 'manual');

  const restartedRuns = await restartRunModule(runId);
  const interrupted = await restartedRuns.readAgentAssistantRun(owner, runId);
  assert.equal(interrupted.run.recovery, 'needs_review');
  assert.equal(interrupted.run.inputRequest, undefined);
  const rejected = await restartedRuns.resumeInterruptedAgentAssistantRun(owner, runId, async () => {
    recoveryCalls += 1;
    return { kind: 'json', body: { ok: true } };
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.status, 409);
  assert.equal(toolEffects, 1);
  assert.equal(recoveryCalls, 0);
});


test('interrupted parallel review checkpoints cannot submit a second paid group', async () => {
  const hold = deferred();
  try {
    for (const phase of ['before_tool', 'after_tool']) {
      const runId = 'parallel-review-' + phase;
      const initial = await startAgentAssistantRun({
        body: { model: 'test-chat', reasoningEffort: 'max', parallelReview: true, messages: [{ role: 'user', content: '策划冬季活动。' }] },
        signal: new AbortController().signal,
      }, runId, owner, async (_input, execution) => {
        await execution.checkpoint({ completedToolCall: phase === 'after_tool', checkpoint: {
          phase, toolName: 'agent_parallel_review', replay: 'manual', outcome: phase === 'after_tool' ? 'completed' : 'unknown',
        } });
        await hold.promise;
        return { kind: 'json', body: { ok: true } };
      });
      assert.equal(initial.run.resumeCapability, 'text_only');
      await waitForSnapshot(readAgentAssistantRun, owner, runId, (snapshot) => snapshot?.run?.checkpoint?.phase === phase);
      const isolated = await restartRunModule(runId);
      const interrupted = await waitForSnapshot(isolated.readAgentAssistantRun, owner, runId, (snapshot) => snapshot?.run.state === 'interrupted');
      assert.equal(interrupted.run.recovery, 'needs_review');
      let duplicates = 0;
      const attempt = await isolated.resumeInterruptedAgentAssistantRun(owner, runId, async () => { duplicates += 1; });
      assert.equal(attempt.status, 409);
      assert.equal(duplicates, 0);
    }
  } finally {
    hold.resolve();
    // Let the fenced old instances finish their asynchronous store attempts before teardown.
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
});
