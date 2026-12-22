import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

function createWorktreeRecoveryProject(t) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'sanmao-agent-worktree-recovery-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(path.join(directory, 'index.js'), 'export const original = true;\n');
  execFileSync('git', ['init', '--quiet'], { cwd: directory, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'SANMAO Test'], { cwd: directory, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'sanmao-test@example.invalid'], { cwd: directory, stdio: 'ignore' });
  execFileSync('git', ['add', '--', 'index.js'], { cwd: directory, stdio: 'ignore' });
  execFileSync('git', ['commit', '--quiet', '-m', 'fixture'], { cwd: directory, stdio: 'ignore' });
  return directory;
}

function worktreeRecoveryTerminal(projectDirectory, requests) {
  return {
    listAuthorizedRoots: () => [projectDirectory],
    validateDirectory(directory, roots) {
      const resolved = path.resolve(directory);
      const relative = path.relative(projectDirectory, resolved);
      const withinRoot = relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
      return roots.includes(projectDirectory) && withinRoot && existsSync(resolved)
        ? { ok: true, directory: resolved }
        : { ok: false, directory: resolved };
    },
    async snapshotWorkspace(directory) {
      return { version: 1, directoryKey: createHash('sha256').update(path.resolve(directory)).digest('hex'), complete: true, files: [] };
    },
    async run(request, options) {
      requests.push(request);
      const result = spawnSync(request.command, {
        cwd: request.directory, shell: true, encoding: 'utf8', timeout: 20_000,
        maxBuffer: 1024 * 1024, windowsHide: true,
      });
      return {
        command: request.command, directory: request.directory, exitCode: result.status,
        stdout: typeof result.stdout === 'string' ? result.stdout : '',
        stderr: typeof result.stderr === 'string' ? result.stderr : '', durationMs: 1,
        timedOut: result.error?.code === 'ETIMEDOUT', cancelled: options?.signal?.aborted === true,
        outputTruncated: false,
      };
    },
  };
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

async function reconcileAtVirtualTime(timestamp, invoker) {
  const originalNow = Date.now;
  Date.now = () => timestamp;
  try {
    return await reconcileInterruptedAgentAssistantRuns(undefined, invoker);
  } finally {
    Date.now = originalNow;
  }
}

const recoveryCore = requireTs('./packages/agent-core/assistant-run-recovery');
const makeRecoveryReceipt = recoveryCore.createAgentAssistantToolRecoveryReceipt;
const providerRecoveryCore = requireTs('./packages/model-runtime/provider-recovery');
const { createToolExecutionAdapter } = requireTs('./packages/tool-runtime/adapter');
const { executeProjectWorktreeCreateCapability } = requireTs('./packages/tool-runtime/project-worktree-create-capability');
const { projectWorktreeInfrastructure } = requireTs('./lib/agent/project-worktree-infrastructure');
const { projectTerminalTool } = requireTs('./lib/tools/terminal');

test('provider continuation recovery rejects quota errors and bounds Retry-After hints', () => {
  assert.equal(providerRecoveryCore.isSafeTransientModelFailure({
    providerFailureKind: 'http', providerStatus: 429, providerErrorCode: 'insufficient_quota',
    providerPossiblyAccepted: false,
  }), false);
  assert.equal(providerRecoveryCore.safeProviderRetryAfterMs({
    providerFailureKind: 'http', providerStatus: 429, providerRetryAfterMs: 120_000,
  }), 120_000);
  assert.equal(providerRecoveryCore.safeProviderRetryAfterMs({
    providerFailureKind: 'http', providerStatus: 429, providerRetryAfterMs: 8 * 24 * 60 * 60 * 1000,
  }), undefined);
  assert.equal(providerRecoveryCore.isSafeTransientModelFailure({
    providerFailureKind: 'transport', providerPossiblyAccepted: true,
  }), false);
});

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

test('worktree receipt keeps only a validated project-relative identity and supports safe resume classification', () => {
  const identity = {
    relativePath: '.sanmao-agent-worktrees/agent-0123456789abcdef0123',
    branch: 'sanmao/agent-0123456789abcdef0123',
    baseCommit: 'a'.repeat(40),
  };
  const receipt = makeRecoveryReceipt({
    callId: 'worktree-create-1', toolName: 'project_worktree_create', inputDigest: 'a'.repeat(64),
    outputDigest: 'b'.repeat(64), outcome: 'completed', replay: 'manual',
    projectResult: { kind: 'worktree', ok: true, ...identity, directory: 'C:\\private\\project' },
  });
  assert.deepEqual(receipt?.projectResult, { kind: 'worktree', ok: true, ...identity });
  assert.equal(recoveryCore.isAgentLocalRecoveryReceipt(receipt), true);
  assert.equal(makeRecoveryReceipt({
    callId: 'worktree-create-invalid', toolName: 'project_worktree_create', inputDigest: 'c'.repeat(64),
    outputDigest: 'd'.repeat(64), outcome: 'completed', replay: 'manual',
    projectResult: { kind: 'worktree', ok: true, ...identity, baseCommit: 'a'.repeat(12) + '; whoami' },
  }), undefined);
});

test('a successful worktree apply receipt survives recovery validation without replaying the write', () => {
  const identity = {
    relativePath: '.sanmao-agent-worktrees/agent-0123456789abcdef0123',
    branch: 'sanmao/agent-0123456789abcdef0123',
    baseCommit: 'a'.repeat(40),
  };
  const receipt = makeRecoveryReceipt({
    callId: 'worktree-apply-recovery-1', toolName: 'project_worktree_apply',
    inputDigest: '4'.repeat(64), mutationDigest: '5'.repeat(64), outputDigest: '6'.repeat(64),
    outcome: 'completed', replay: 'manual',
    projectResult: { kind: 'worktree-apply', ok: true, applied: true, alreadyApplied: false,
      changedFiles: 3, added: 1, modified: 1, deleted: 1, identity },
  });
  assert.ok(receipt);
  assert.equal(recoveryCore.isAgentLocalRecoveryReceipt(receipt), true);
  assert.deepEqual(receipt.projectResult.identity, identity);
  assert.deepEqual(recoveryCore.agentRecoveryMutationFingerprint(receipt), undefined,
    'a completed apply is retained as a result and is never automatically replayed');
  assert.equal(makeRecoveryReceipt({
    callId: 'worktree-apply-invalid-counts', toolName: 'project_worktree_apply',
    inputDigest: '7'.repeat(64), outputDigest: '8'.repeat(64), outcome: 'completed', replay: 'manual',
    projectResult: { kind: 'worktree-apply', ok: true, applied: true, alreadyApplied: false,
      changedFiles: 3, added: 2, modified: 1, deleted: 1, identity },
  }), undefined, 'inconsistent changed-file counts cannot become recovery evidence');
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

test('AgentRun worktree identity and fail-closed marker survive process restart', async (t) => {
  const runId = 'recovery-worktree-private-01';
  const hold = deferred();
  t.after(() => hold.resolve());
  const identity = {
    relativePath: '.sanmao-agent-worktrees/agent-0123456789abcdef0123',
    branch: 'sanmao/agent-0123456789abcdef0123',
    baseCommit: 'a'.repeat(40),
  };
  const receipt = {
    callId: 'worktree-create-recovery-1', toolName: 'project_worktree_create', inputDigest: '2'.repeat(64),
    outputDigest: '3'.repeat(64), outcome: 'completed', replay: 'manual',
    projectResult: { kind: 'worktree', ok: true, ...identity },
  };
  await startAgentAssistantRun({ body: {
    managedRun: true, runId, interactionMode: 'work', projectDirectory: '/workspace/sanmao-project',
    messages: [{ role: 'user', content: '在独立 worktree 中完成项目修改。' }],
  }, signal: new AbortController().signal }, runId, owner, async (_input, execution) => {
    await execution.checkpoint({ completedToolCall: true, projectWorktreeIdentity: identity, toolReceipt: receipt, checkpoint: {
      phase: 'after_tool', toolCallId: receipt.callId, toolName: receipt.toolName,
      inputDigest: receipt.inputDigest, outputDigest: receipt.outputDigest, outcome: 'completed', replay: 'manual',
    } });
    await hold.promise;
    return { kind: 'json', body: { ok: true } };
  });

  await waitForSnapshot(readAgentAssistantRun, owner, runId, (snapshot) => snapshot?.run?.checkpoint?.toolName === 'project_worktree_create');
  const restartedRuns = await restartRunModule(runId);
  const interrupted = await waitForSnapshot(restartedRuns.readAgentAssistantRun, owner, runId, (snapshot) => snapshot?.run?.state === 'interrupted');
  assert.equal(interrupted.run.recovery, 'safe_to_continue');
  let recoveredContext;
  const resumed = await restartedRuns.resumeInterruptedAgentAssistantRun(owner, runId, async (input) => {
    recoveredContext = input.body.agentRecovery;
    return { kind: 'json', body: { ok: true, resumed: true } };
  });
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  await waitForSnapshot(restartedRuns.readAgentAssistantRun, owner, runId, (snapshot) => snapshot?.run?.state === 'succeeded');
  assert.deepEqual(recoveredContext.projectWorktree, identity);
  assert.equal(recoveredContext.projectWorktreeResumeRequired, true);
  assert.equal(recoveredContext.toolReceipts[0].projectResult.kind, 'worktree');
  hold.resolve();
  await new Promise((resolve) => setTimeout(resolve, 100));
});

test('a restarted AgentRun revalidates the real Git worktree before its terminal write', async (t) => {
  const projectDirectory = createWorktreeRecoveryProject(t);
  const runId = 'recovery-worktree-terminal-e2e-01';
  const requests = [];
  const checkpointPath = path.join(dataDir, `sanmao-${runId}-checkpoint`);
  const readyPath = path.join(dataDir, `sanmao-${runId}-ready`);
  t.after(() => {
    rmSync(checkpointPath, { force: true });
    rmSync(readyPath, { force: true });
  });
  const terminal = worktreeRecoveryTerminal(projectDirectory, requests);
  const created = await executeProjectWorktreeCreateCapability({
    call: { id: 'initial-worktree-create', function: { name: 'project_worktree_create', arguments: '{}' } },
    signal: new AbortController().signal, port: terminal, directory: projectDirectory,
    runId, worktree: projectWorktreeInfrastructure,
  });
  assert.equal(created.result.ok, true, JSON.stringify(created.result));

  const child = spawn(process.execPath, [
    path.join(process.cwd(), 'tests', 'agent-worktree-crash-child.mjs'),
    runId, owner, projectDirectory, JSON.stringify(created.worktreeIdentity), checkpointPath, readyPath,
  ], { cwd: process.cwd(), env: process.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let childOutput = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => { childOutput += chunk; });
  child.stderr.setEncoding('utf8').on('data', (chunk) => { childOutput += chunk; });
  const childExit = new Promise((resolve) => {
    child.once('error', (error) => resolve({ error }));
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  let exitedBeforeCrash;
  const readyDeadline = Date.now() + 20_000;
  while (Date.now() < readyDeadline) {
    if (existsSync(readyPath) && readFileSync(readyPath, 'utf8') === 'child-agentrun-running-after-checkpoint') break;
    const outcome = await Promise.race([
      childExit.then((exit) => ({ exit })),
      new Promise((resolve) => setTimeout(() => resolve(null), 10)),
    ]);
    if (outcome) {
      exitedBeforeCrash = outcome.exit;
      break;
    }
  }
  if (!existsSync(readyPath) || readFileSync(readyPath, 'utf8') !== 'child-agentrun-running-after-checkpoint') {
    if (!exitedBeforeCrash) {
      child.kill();
      exitedBeforeCrash = await childExit;
    }
    assert.fail(`child never reached its persisted in-flight checkpoint (${JSON.stringify(exitedBeforeCrash)}): ${childOutput}`);
  }
  assert.equal(child.kill(), true, 'the independent service process must still be running after checkpoint persistence');
  const forcedExit = await childExit;
  assert.equal(forcedExit.error, undefined, forcedExit.error?.message);
  assert.ok(forcedExit.signal || forcedExit.code !== 0, 'the original AgentRun process must terminate abruptly, not settle successfully');
  assert.equal(readFileSync(checkpointPath, 'utf8'), 'durable-checkpoint-confirmed');
  assert.equal(readFileSync(readyPath, 'utf8'), 'child-agentrun-running-after-checkpoint');

  const restartedRuns = await restartRunModule(runId);
  await waitForSnapshot(restartedRuns.readAgentAssistantRun, owner, runId, (snapshot) => snapshot?.run?.state === 'interrupted');
  let terminalResult;
  const resumed = await restartedRuns.resumeInterruptedAgentAssistantRun(owner, runId, async (input) => {
    const recovery = input.body.agentRecovery;
    assert.equal(recovery.projectWorktreeResumeRequired, true);
    assert.deepEqual(recovery.projectWorktree, created.worktreeIdentity);
    const reservation = projectWorktreeInfrastructure.reserve(runId, projectDirectory);
    const execute = createToolExecutionAdapter({
      state: {
        generatedFiles: [], mcpToolCallCount: 0, mcpTurnBudget: 0, usedMcpTools: [], browserUses: [],
        browserRecoveryNeeded: false, generated: [], browserDownloadCount: 0, stalledMcpReason: '',
        batchItems: [], generations: [], recentPageText: '', skillToolCalls: 0, skillInstalls: 0,
        generatedArtifactCount: 0, usedSkills: [],
      },
      toolExecutionKind: (name) => name === projectTerminalTool.name ? 'command' : null,
      mcpTools: [], reportToolProgress: () => {}, agentToolProgress: () => null,
      requestController: new AbortController(), normalizeGeneratedFile: () => null,
      skillContext: {}, skillInstaller: { kind: 'agent', name: 'test', detail: 'test' },
      parseToolArguments: (raw) => JSON.parse(raw || '{}'), mcpPorts: {}, imagePorts: {}, artifactInfrastructure: {},
      validateCanvasPatch: () => ({ ok: true }), agentRunId: runId, executionPublicState: { settings: {} },
      projectTerminal: terminal, projectWorktree: projectWorktreeInfrastructure,
      projectTerminalDirectory: projectDirectory, projectWorktreeResumeRequired: recovery.projectWorktreeResumeRequired === true,
      projectWorktreeResumeIdentity: recovery.projectWorktree,
      projectWorktreeResumeDirectory: reservation.targetDirectory,
    });
    const command = `node -e "require('fs').writeFileSync('resume-marker.txt', 'resumed')"`;
    const call = { id: 'terminal-after-restart', function: { name: projectTerminalTool.name, arguments: JSON.stringify({ command }) } };
    const policy = { allowed: true, reason: 'integration fixture', name: projectTerminalTool.name,
      source: 'native', permissions: projectTerminalTool.permissions, tool: projectTerminalTool };
    const output = await execute({ call, policy, args: { command } });
    terminalResult = JSON.parse(output.results[0].content);
    return { kind: 'json', body: { ok: terminalResult.ok } };
  });
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  await waitForSnapshot(restartedRuns.readAgentAssistantRun, owner, runId, (snapshot) => snapshot?.run?.state === 'succeeded');

  const resumedDirectory = created.workingDirectory;
  assert.equal(terminalResult.ok, true, JSON.stringify(terminalResult));
  assert.equal(requests.at(-1).directory, resumedDirectory, 'the write command must follow worktree revalidation');
  assert.equal(existsSync(path.join(resumedDirectory, 'resume-marker.txt')), true);
  assert.equal(existsSync(path.join(projectDirectory, 'resume-marker.txt')), false, 'the main checkout must remain untouched');
  assert.ok(requests.some((request) => request.directory === resumedDirectory && request.command.includes('merge-base --is-ancestor')));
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

test('safe tool-budget exhaustion resumes across a persisted AgentRun checkpoint', async () => {
  const runId = 'recovery-tool-budget-continue-01';
  const receipt = makeRecoveryReceipt({
    callId: 'budget-read-01', toolName: 'github__search_repositories', inputDigest: 'a'.repeat(64),
    outputDigest: 'b'.repeat(64), outcome: 'completed', replay: 'safe',
  });
  assert.ok(receipt);
  let invocations = 0;
  let resumedBody;

  await startAgentAssistantRun({
    body: { messages: [{ role: 'user', content: '完成代码核对并给出结果。' }] },
    signal: new AbortController().signal,
  }, runId, owner, async (_input, execution) => {
    invocations += 1;
    await execution.checkpoint({ completedToolCall: true, checkpoint: {
      phase: 'after_tool', toolCallId: receipt.callId, toolName: receipt.toolName,
      inputDigest: receipt.inputDigest, outputDigest: receipt.outputDigest, outcome: 'completed', replay: 'safe',
    }, toolReceipt: receipt });
    assert.equal(await execution.requestSafeContinuationRecovery?.('tool_budget_continuation'), true);
    return { kind: 'json', body: { ok: false, resultState: 'partial', verificationGap: 'tool_incomplete', message: '工具预算已到上限。' } };
  });

  const queued = await waitForSnapshot(readAgentAssistantRun, owner, runId,
    (snapshot) => snapshot?.run?.state === 'interrupted' && snapshot.run.automaticRecoveryPending === true);
  assert.match(queued.run.error, /工具预算已到上限.*自动继续/);
  const restartedRuns = await restartRunModule(runId);
  const reconciled = await reconcileAtVirtualTime(Date.now() + 2_000, async (input) => {
    invocations += 1;
    resumedBody = input.body;
    return { kind: 'json', body: { ok: true, message: '已完成后续核对。' } };
  });

  assert.equal(reconciled.resumed, 1);
  const completed = await waitForSnapshot(restartedRuns.readAgentAssistantRun, owner, runId,
    (snapshot) => snapshot?.run?.state === 'succeeded');
  assert.equal(invocations, 2);
  assert.equal(resumedBody.agentRecovery.resumed, true);
  assert.equal(resumedBody.agentRecovery.toolReceipts.length, 1);
  assert.equal(completed.result.message, '已完成后续核对。');
});

test('safe tool-budget continuation has no fixed cycle cap while new read progress continues', async () => {
  const runId = 'recovery-tool-budget-long-01';
  const makeReceipt = (index) => makeRecoveryReceipt({
    callId: `budget-long-read-${index}`,
    toolName: 'github__search_repositories',
    inputDigest: index.toString(16).padStart(64, '0'),
    outputDigest: (index + 100).toString(16).padStart(64, '0'),
    outcome: 'completed',
    replay: 'safe',
  });
  let invocations = 0;
  const runBudgetSegment = async (execution, index) => {
    const receipt = makeReceipt(index);
    assert.ok(receipt);
    await execution.checkpoint({ completedToolCall: true, checkpoint: {
      phase: 'after_tool', toolCallId: receipt.callId, toolName: receipt.toolName,
      inputDigest: receipt.inputDigest, outputDigest: receipt.outputDigest, outcome: 'completed', replay: 'safe',
    }, toolReceipt: receipt });
    assert.equal(await execution.requestSafeContinuationRecovery?.('tool_budget_continuation'), true);
    invocations += 1;
    return { kind: 'json', body: {
      ok: false, resultState: 'partial', verificationGap: 'tool_incomplete', message: `预算段 ${index} 已保留。`,
    } };
  };

  await startAgentAssistantRun({
    body: { messages: [{ role: 'user', content: '持续检查并完成项目。' }] },
    signal: new AbortController().signal,
  }, runId, owner, (_input, execution) => runBudgetSegment(execution, 1));
  await waitForSnapshot(readAgentAssistantRun, owner, runId,
    (snapshot) => snapshot?.run?.automaticRecoveryPending === true);
  const restartedRuns = await restartRunModule(runId);

  for (let index = 2; index <= 10; index += 1) {
    const reconciled = await reconcileAtVirtualTime(Date.now() + index * 60_000,
      (_input, execution) => runBudgetSegment(execution, index));
    assert.equal(reconciled.resumed, 1, `new verified progress at segment ${index} remains eligible`);
    await waitForSnapshot(restartedRuns.readAgentAssistantRun, owner, runId,
      (snapshot) => snapshot?.run?.state === 'interrupted' && snapshot.run.automaticRecoveryPending === true);
  }

  assert.equal(invocations, 10);
  const cancelled = await restartedRuns.controlAgentAssistantRun(owner, runId, 'cancel');
  assert.equal(cancelled.run.state, 'cancelled');
});
test('tool-budget continuation stops when the same checkpoint evidence repeats', async () => {
  const runId = 'recovery-tool-budget-no-progress-01';
  const receipt = makeRecoveryReceipt({
    callId: 'budget-read-repeat', toolName: 'github__search_repositories', inputDigest: 'c'.repeat(64),
    outputDigest: 'd'.repeat(64), outcome: 'completed', replay: 'safe',
  });
  assert.ok(receipt);
  let invocation = 0;

  await startAgentAssistantRun({
    body: { messages: [{ role: 'user', content: '继续核对代码。' }] },
    signal: new AbortController().signal,
  }, runId, owner, async (_input, execution) => {
    invocation += 1;
    await execution.checkpoint({ completedToolCall: true, checkpoint: {
      phase: 'after_tool', toolCallId: receipt.callId, toolName: receipt.toolName,
      inputDigest: receipt.inputDigest, outputDigest: receipt.outputDigest, outcome: 'completed', replay: 'safe',
    }, toolReceipt: receipt });
    const queued = await execution.requestSafeContinuationRecovery?.('tool_budget_continuation');
    assert.equal(queued, invocation === 1, 'identical read evidence cannot queue the next budget cycle');
    return { kind: 'json', body: { ok: false, resultState: 'partial', verificationGap: 'tool_incomplete', message: '仍未完成。' } };
  });

  await waitForSnapshot(readAgentAssistantRun, owner, runId,
    (snapshot) => snapshot?.run?.automaticRecoveryPending === true);
  const restartedRuns = await restartRunModule(runId);
  const reconciled = await reconcileAtVirtualTime(Date.now() + 2_000, async (_input, execution) => {
    invocation += 1;
    await execution.checkpoint({ completedToolCall: true, checkpoint: {
      phase: 'after_tool', toolCallId: receipt.callId, toolName: receipt.toolName,
      inputDigest: receipt.inputDigest, outputDigest: receipt.outputDigest, outcome: 'completed', replay: 'safe',
    }, toolReceipt: receipt });
    const queued = await execution.requestSafeContinuationRecovery?.('tool_budget_continuation');
    assert.equal(queued, false);
    return { kind: 'json', body: { ok: false, resultState: 'partial', verificationGap: 'tool_incomplete', message: '没有新增进展。' } };
  });

  assert.equal(reconciled.resumed, 1);
  const stopped = await waitForSnapshot(restartedRuns.readAgentAssistantRun, owner, runId,
    (snapshot) => snapshot?.run?.state === 'failed');
  assert.equal(invocation, 2);
  assert.equal(stopped.run.automaticRecoveryPending, undefined);
});

test('tool-budget continuation refuses a checkpoint with an unsafe side effect', async () => {
  const runId = 'recovery-tool-budget-unsafe-01';
  let queued = null;

  await startAgentAssistantRun({
    body: { messages: [{ role: 'user', content: '执行外部写入并完成核对。' }] },
    signal: new AbortController().signal,
  }, runId, owner, async (_input, execution) => {
    await execution.checkpoint({ completedToolCall: true, checkpoint: {
      phase: 'after_tool', toolCallId: 'external-write-01', toolName: 'github__create_issue',
      inputDigest: 'e'.repeat(64), outputDigest: 'f'.repeat(64), outcome: 'completed', replay: 'manual',
    } });
    queued = await execution.requestSafeContinuationRecovery?.('tool_budget_continuation');
    return { kind: 'json', body: { ok: false, resultState: 'partial', verificationGap: 'tool_incomplete', message: '尚未完成。' } };
  });

  const failed = await waitForSnapshot(readAgentAssistantRun, owner, runId,
    (snapshot) => snapshot?.run?.state === 'failed');
  assert.equal(queued, false);
  assert.equal(failed.run.automaticRecoveryPending, undefined);
});
test('a thrown confirmed transient model failure after a safe tool checkpoint queues a durable continuation', async () => {
  const runId = 'recovery-thrown-transient-01';
  let invocationCount = 0;
  let resumedBody;
  const receipt = makeRecoveryReceipt({
    callId: 'thrown-continuation-read-01', toolName: 'project_files_read', inputDigest: 'e'.repeat(64),
    outputDigest: 'f'.repeat(64), outcome: 'completed', replay: 'safe',
    projectResult: { kind: 'filesystem', ok: true, operation: 'read', path: 'src/agent.ts' },
  });
  assert.ok(receipt);

  await startAgentAssistantRun({
    body: { interactionMode: 'work', projectDirectory: '/workspace/recovery-fixture', messages: [{ role: 'user', content: '修复并交付项目。' }] },
    signal: new AbortController().signal,
  }, runId, owner, async (_input, execution) => {
    invocationCount += 1;
    await execution.checkpoint({ completedToolCall: true, checkpoint: {
      phase: 'after_tool', toolCallId: receipt.callId, toolName: receipt.toolName,
      inputDigest: receipt.inputDigest, outputDigest: receipt.outputDigest, outcome: 'completed', replay: 'safe',
    }, toolReceipt: receipt });
    throw Object.assign(new Error('provider connection reset before submission'), {
      providerFailureKind: 'transport', providerPossiblyAccepted: false,
    });
  });

  const queued = await waitForSnapshot(readAgentAssistantRun, owner, runId,
    (snapshot) => snapshot?.run?.state === 'interrupted' && snapshot.run.automaticRecoveryPending === true);
  assert.equal(queued.run.recovery, 'safe_to_continue');
  assert.match(queued.run.error, /系统会自动继续/);

  const restartedRuns = await restartRunModule(runId);
  await new Promise((resolve) => setTimeout(resolve, 1_100));
  const reconciled = await restartedRuns.reconcileInterruptedAgentAssistantRuns(undefined, async (input) => {
    invocationCount += 1;
    resumedBody = input.body;
    return { kind: 'json', body: { ok: true, message: '检查点续接完成。' } };
  });
  assert.equal(reconciled.resumed, 1);
  const completed = await waitForSnapshot(restartedRuns.readAgentAssistantRun, owner, runId,
    (snapshot) => snapshot?.run?.state === 'succeeded');
  assert.equal(invocationCount, 2, 'the completed tool is not replayed as a second tool operation');
  assert.equal(resumedBody.agentRecovery.resumed, true);
  assert.equal(resumedBody.agentRecovery.toolReceipts.length, 1);
  assert.equal(completed.result.message, '检查点续接完成。');
});

test('safe transient failures keep resuming beyond the former three-attempt limit', async () => {
  const runId = 'recovery-transient-unbounded-01';
  let automaticResumeCalls = 0;
  const transientFailure = () => Object.assign(new Error('connection reset before submission'), {
    providerFailureKind: 'transport', providerPossiblyAccepted: false,
  });

  await startAgentAssistantRun({
    body: { messages: [{ role: 'user', content: '完成并验证这个小任务。' }] },
    signal: new AbortController().signal,
  }, runId, owner, async () => { throw transientFailure(); });
  await waitForSnapshot(readAgentAssistantRun, owner, runId,
    (snapshot) => snapshot?.run?.automaticRecoveryPending === true);

  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const reconciled = await reconcileAtVirtualTime(Date.now() + attempt * 24 * 60 * 60 * 1000, async () => {
      automaticResumeCalls += 1;
      throw transientFailure();
    });
    assert.equal(reconciled.resumed, 1, `automatic attempt ${attempt} remains eligible`);
    const queued = await waitForSnapshot(readAgentAssistantRun, owner, runId,
      (snapshot) => snapshot?.run?.state === 'interrupted' && snapshot.run.automaticRecoveryPending === true);
    assert.equal(queued.run.recovery, 'safe_to_continue');
  }

  assert.equal(automaticResumeCalls, 4);
});

test('429 Retry-After is persisted and the reconciler does not resume before it expires', async () => {
  const runId = 'recovery-retry-after-01';
  const startedAt = Date.now();
  const retryAfterFailure = Object.assign(new Error('provider is rate limiting this request'), {
    providerFailureKind: 'http', providerStatus: 429, providerPossiblyAccepted: false,
    providerRetryAfterMs: 120_000,
  });

  await startAgentAssistantRun({
    body: { messages: [{ role: 'user', content: '继续完成任务。' }] },
    signal: new AbortController().signal,
  }, runId, owner, async () => { throw retryAfterFailure; });
  await waitForSnapshot(readAgentAssistantRun, owner, runId,
    (snapshot) => snapshot?.run?.automaticRecoveryPending === true);

  let resumeCalls = 0;
  const early = await reconcileAtVirtualTime(startedAt + 60_000, async () => {
    resumeCalls += 1;
    return { kind: 'json', body: { ok: true, message: '服务恢复。' } };
  });
  assert.equal(early.resumed, 0);
  assert.equal(resumeCalls, 0);

  const due = await reconcileAtVirtualTime(startedAt + 121_000, async () => {
    resumeCalls += 1;
    return { kind: 'json', body: { ok: true, message: '已在限流窗口后恢复。' } };
  });
  assert.equal(due.resumed, 1);
  assert.equal(resumeCalls, 1);
  const completed = await waitForSnapshot(readAgentAssistantRun, owner, runId,
    (snapshot) => snapshot?.run?.state === 'succeeded');
  assert.equal(completed.result.message, '已在限流窗口后恢复。');
});

test('future retry windows do not occupy the reconciler page ahead of ready work', async () => {
  const readyRunId = 'recovery-ready-after-backoff-01';
  const delayedFailure = Object.assign(new Error('provider is rate limiting this request'), {
    providerFailureKind: 'http', providerStatus: 429, providerPossiblyAccepted: false,
    providerRetryAfterMs: 120_000,
  });
  const createQueuedRun = async (runId, failure) => {
    await startAgentAssistantRun({
      body: { messages: [{ role: 'user', content: `完成并验证任务 ${runId}。` }] },
      signal: new AbortController().signal,
    }, runId, owner, async () => { throw failure; });
    await waitForSnapshot(readAgentAssistantRun, owner, runId,
      (snapshot) => snapshot?.run?.state === 'interrupted' && snapshot.run.automaticRecoveryPending === true);
  };

  await createQueuedRun(readyRunId, Object.assign(new Error('connection reset before submission'), {
    providerFailureKind: 'transport', providerPossiblyAccepted: false,
  }));
  for (let index = 0; index < 24; index += 1) {
    await createQueuedRun(`recovery-delayed-page-${index}`, delayedFailure);
  }

  let readyRunInvoked = 0;
  const reconciled = await reconcileAtVirtualTime(Date.now() + 10_000, async (input) => {
    if (input.body.messages?.some((message) => String(message.content).includes(readyRunId))) readyRunInvoked += 1;
    return { kind: 'json', body: { ok: true, message: '后台恢复已继续。' } };
  });
  assert.equal(readyRunInvoked, 1, 'a due run after 24 later delayed runs is selected');
  assert.ok(reconciled.resumed >= 1);
  const completed = await waitForSnapshot(readAgentAssistantRun, owner, readyRunId,
    (snapshot) => snapshot?.run?.state === 'succeeded');
  assert.equal(completed.result.message, '后台恢复已继续。');
});

test('exhausted automatic resume checkpoints do not occupy the reconciler page ahead of ready work', async (t) => {
  const templateRunId = 'recovery-exhausted-page-template-01';
  const readyRunId = 'recovery-ready-after-exhausted-01';
  const hold = deferred();
  t.after(async () => {
    hold.resolve();
    await waitForSnapshot(readAgentAssistantRun, owner, templateRunId, (snapshot) => snapshot?.run?.state === 'succeeded');
  });
  await startAgentAssistantRun({
    body: { messages: [{ role: 'user', content: '保留一个用于恢复页验收的文本任务。' }] },
    signal: new AbortController().signal,
  }, templateRunId, owner, async () => {
    await hold.promise;
    return { kind: 'json', body: { ok: true, message: '模板任务已收尾。' } };
  });
  await waitForSnapshot(readAgentAssistantRun, owner, templateRunId, (snapshot) => snapshot?.run?.state === 'running');

  const sourceRecords = JSON.parse(readFileSync(path.join(dataDir, 'agent-assistant-runs.json'), 'utf8'));
  const template = sourceRecords.find((record) => record.runId === templateRunId);
  assert.ok(template?.inputSnapshot);
  const ownerDigest = createHash('sha256').update(owner).digest('hex');
  const makeInterruptedRecord = (runId, exhausted) => {
    const id = createHash('sha256').update(ownerDigest).update('\0').update(runId).digest('hex');
    return {
      ...structuredClone(template),
      id,
      idempotencyKey: id,
      runId,
      instanceId: `crashed-${runId}`,
      state: 'interrupted',
      executionGeneration: 2,
      leaseExpiresAt: new Date(Date.now() - 120_000).toISOString(),
      backgroundResumeEligible: true,
      recovery: 'safe_to_continue',
      checkpoint: undefined,
      completedToolCalls: 0,
      requestReplaySafe: true,
      automaticResumeCheckpointSequence: exhausted ? 0 : undefined,
      automaticResumeAttempts: exhausted ? 1 : undefined,
      continuationRecovery: undefined,
      savedMcpJob: undefined,
      projectRetest: undefined,
      savedImageDelivery: undefined,
      inputRequest: undefined,
      recoveryInputRequest: undefined,
      result: undefined,
      inputSnapshot: {
        ...structuredClone(template.inputSnapshot),
        messages: [{ role: 'user', content: `从原始文本安全继续 ${runId}` }],
      },
    };
  };
  const exhaustedRecords = Array.from({ length: 24 }, (_, index) =>
    makeInterruptedRecord(`recovery-exhausted-page-${String(index).padStart(2, '0')}`, true));
  const readyRecord = makeInterruptedRecord(readyRunId, false);
  const restartDataDir = await mkdtemp(path.join(os.tmpdir(), 'sanmao-agent-recovery-page-'));
  try {
    writeFileSync(path.join(restartDataDir, 'agent-assistant-runs.json'), `${JSON.stringify([...exhaustedRecords, readyRecord], null, 2)}\n`);
    const previousDataDir = process.env.SANMAO_DATA_DIR;
    process.env.SANMAO_DATA_DIR = restartDataDir;
    let restartedRuns;
    try { restartedRuns = createTsRequire(process.cwd())('./apps/api/agent-assistant-runs'); }
    finally {
      if (previousDataDir === undefined) delete process.env.SANMAO_DATA_DIR;
      else process.env.SANMAO_DATA_DIR = previousDataDir;
    }

    let resumedCalls = 0;
    const reconciled = await restartedRuns.reconcileInterruptedAgentAssistantRuns(undefined, async (input) => {
      resumedCalls += 1;
      assert.match(input.body.messages.at(-1).content, new RegExp(readyRunId));
      return { kind: 'json', body: { ok: true, message: '排在耗尽记录之后的任务已恢复。' } };
    });
    assert.deepEqual(reconciled, { considered: 1, interrupted: 1, resumed: 1, skipped: 0, failed: 0 });
    const completed = await waitForSnapshot(restartedRuns.readAgentAssistantRun, owner, readyRunId,
      (snapshot) => snapshot?.run?.state === 'succeeded');
    assert.equal(resumedCalls, 1);
    assert.equal(completed.result.message, '排在耗尽记录之后的任务已恢复。');
  } finally {
    await rm(restartDataDir, { recursive: true, force: true, maxRetries: 8 });
  }
});

test('quota exhaustion is terminal and does not schedule an automatic retry', async () => {
  const runId = 'recovery-quota-terminal-01';
  await startAgentAssistantRun({
    body: { messages: [{ role: 'user', content: '完成任务。' }] },
    signal: new AbortController().signal,
  }, runId, owner, async () => {
    throw Object.assign(new Error('Insufficient quota for this account'), {
      providerFailureKind: 'http', providerStatus: 429,
      providerErrorCode: 'insufficient_quota', providerPossiblyAccepted: false,
    });
  });

  const failed = await waitForSnapshot(readAgentAssistantRun, owner, runId,
    (snapshot) => snapshot?.run?.state === 'failed');
  assert.equal(failed.run.automaticRecoveryPending, undefined);
  let resumeCalls = 0;
  const reconciled = await reconcileInterruptedAgentAssistantRuns(undefined, async () => {
    resumeCalls += 1;
    return { kind: 'json', body: { ok: true } };
  });
  assert.equal(reconciled.resumed, 0);
  assert.equal(resumeCalls, 0);
});

test('an ambiguous provider acceptance is never converted into an automatic continuation', async () => {
  const runId = 'recovery-ambiguous-provider-01';
  let resumeCalls = 0;
  const receipt = makeRecoveryReceipt({
    callId: 'ambiguous-provider-read-01', toolName: 'project_files_read', inputDigest: '9'.repeat(64),
    outputDigest: '8'.repeat(64), outcome: 'completed', replay: 'safe',
    projectResult: { kind: 'filesystem', ok: true, operation: 'read', path: 'src/index.ts' },
  });
  assert.ok(receipt);

  await startAgentAssistantRun({
    body: { interactionMode: 'work', projectDirectory: '/workspace/recovery-fixture', messages: [{ role: 'user', content: '修复项目。' }] },
    signal: new AbortController().signal,
  }, runId, owner, async (_input, execution) => {
    await execution.checkpoint({ completedToolCall: true, checkpoint: {
      phase: 'after_tool', toolCallId: receipt.callId, toolName: receipt.toolName,
      inputDigest: receipt.inputDigest, outputDigest: receipt.outputDigest, outcome: 'completed', replay: 'safe',
    }, toolReceipt: receipt });
    throw Object.assign(new Error('provider may have accepted the request'), {
      providerFailureKind: 'transport', providerPossiblyAccepted: true,
    });
  });

  const failed = await waitForSnapshot(readAgentAssistantRun, owner, runId,
    (snapshot) => snapshot?.run?.state === 'failed');
  assert.equal(failed.run.automaticRecoveryPending, undefined);
  const reconciled = await reconcileInterruptedAgentAssistantRuns(undefined, async () => {
    resumeCalls += 1;
    return { kind: 'json', body: { ok: true } };
  });
  assert.equal(reconciled.resumed, 0);
  assert.equal(resumeCalls, 0);
});

test('a confirmed transient model rejection before the first tool call resumes from the original text-only request', async () => {
  const runId = 'recovery-no-tool-boundary-01';
  let invocationCount = 0;
  let resumedBody;

  await startAgentAssistantRun({
    body: { messages: [{ role: 'user', content: '解释这个函数的作用。' }] },
    signal: new AbortController().signal,
  }, runId, owner, async () => {
    invocationCount += 1;
    throw Object.assign(new Error('connection refused before request submission'), {
      providerFailureKind: 'transport', providerPossiblyAccepted: false,
    });
  });

  const queued = await waitForSnapshot(readAgentAssistantRun, owner, runId,
    (snapshot) => snapshot?.run?.state === 'interrupted' && snapshot.run.automaticRecoveryPending === true);
  assert.equal(queued.run.checkpoint, undefined, 'the recovery boundary records that no tool call had started');
  assert.equal(queued.run.recovery, 'safe_to_continue');

  const restartedRuns = await restartRunModule(runId);
  await new Promise((resolve) => setTimeout(resolve, 1_100));
  const reconciled = await restartedRuns.reconcileInterruptedAgentAssistantRuns(undefined, async (input) => {
    invocationCount += 1;
    resumedBody = input.body;
    return { kind: 'json', body: { ok: true, message: '已基于原始请求恢复并回答。' } };
  });
  assert.equal(reconciled.resumed, 1);
  const completed = await waitForSnapshot(restartedRuns.readAgentAssistantRun, owner, runId,
    (snapshot) => snapshot?.run?.state === 'succeeded');
  assert.equal(invocationCount, 2);
  assert.equal(resumedBody.agentRecovery.resumed, true);
  assert.equal(resumedBody.agentRecovery.checkpoint, undefined);
  assert.match(resumedBody.agentRecovery.instruction, /尚未启动任何工具/);
  assert.equal(completed.result.message, '已基于原始请求恢复并回答。');
});

test('a process restart before the first tool call automatically resumes one safe text-only run', async (t) => {
  const runId = 'recovery-no-tool-crash-01';
  const hold = deferred();
  t.after(() => hold.resolve());
  let originalInvocations = 0;
  let resumedBody;

  await startAgentAssistantRun({
    body: { messages: [{ role: 'user', content: '用一句话介绍这个项目。' }] },
    signal: new AbortController().signal,
  }, runId, owner, async () => {
    originalInvocations += 1;
    await hold.promise;
    return { kind: 'json', body: { ok: true, message: '旧进程结果。' } };
  });

  const restartedRuns = await restartRunModule(runId);
  const interrupted = await waitForSnapshot(restartedRuns.readAgentAssistantRun, owner, runId,
    (snapshot) => snapshot?.run?.state === 'interrupted');
  assert.equal(interrupted.run.recovery, 'safe_to_continue');
  assert.equal(interrupted.run.automaticRecoveryPending, true,
    'the client remains attached while the server reconciler is scheduled to continue the run');

  const reconciled = await restartedRuns.reconcileInterruptedAgentAssistantRuns(undefined, async (input) => {
    resumedBody = input.body;
    return { kind: 'json', body: { ok: true, message: '服务重启后已恢复。' } };
  });
  assert.equal(reconciled.resumed, 1);
  const completed = await waitForSnapshot(restartedRuns.readAgentAssistantRun, owner, runId,
    (snapshot) => snapshot?.run?.state === 'succeeded');
  assert.equal(originalInvocations, 1);
  assert.equal(resumedBody.agentRecovery.resumed, true);
  assert.equal(resumedBody.agentRecovery.checkpoint, undefined);
  assert.equal(completed.result.message, '服务重启后已恢复。');
  hold.resolve();
  await new Promise((resolve) => setTimeout(resolve, 100));
});

test('a queued no-tool continuation can be cancelled before it is reconciled', async () => {
  const runId = 'recovery-no-tool-cancel-01';
  let invocationCount = 0;
  await startAgentAssistantRun({
    body: { messages: [{ role: 'user', content: '概括当前对话。' }] },
    signal: new AbortController().signal,
  }, runId, owner, async () => {
    invocationCount += 1;
    throw Object.assign(new Error('connection refused before request submission'), {
      providerFailureKind: 'transport', providerPossiblyAccepted: false,
    });
  });

  await waitForSnapshot(readAgentAssistantRun, owner, runId,
    (snapshot) => snapshot?.run?.automaticRecoveryPending === true);
  const cancelled = await controlAgentAssistantRun(owner, runId, 'cancel');
  assert.equal(cancelled.run.state, 'cancelled');
  assert.equal(cancelled.run.automaticRecoveryPending, undefined);
  const reconciled = await reconcileInterruptedAgentAssistantRuns(undefined, async () => {
    invocationCount += 1;
    return { kind: 'json', body: { ok: true } };
  });
  assert.equal(reconciled.resumed, 0);
  assert.equal(invocationCount, 1);
});

test('a process-restart continuation with no tool checkpoint can be stopped through the shared recovery control', async (t) => {
  const runId = 'recovery-no-tool-crash-cancel-01';
  const hold = deferred();
  t.after(() => hold.resolve());
  let originalInvocations = 0;
  await startAgentAssistantRun({
    body: { messages: [{ role: 'user', content: '读取并概括项目说明。' }] },
    signal: new AbortController().signal,
  }, runId, owner, async () => {
    originalInvocations += 1;
    await hold.promise;
    return { kind: 'json', body: { ok: true, message: '旧进程结果。' } };
  });

  const restartedRuns = await restartRunModule(runId);
  const interrupted = await waitForSnapshot(restartedRuns.readAgentAssistantRun, owner, runId,
    (snapshot) => snapshot?.run?.state === 'interrupted' && snapshot.run.automaticRecoveryPending === true);
  assert.equal(interrupted.run.checkpoint, undefined);
  const cancelled = await restartedRuns.controlAgentAssistantRun(owner, runId, 'cancel');
  assert.equal(cancelled.run.state, 'cancelled');
  assert.equal(cancelled.run.automaticRecoveryPending, undefined);

  const reconciled = await restartedRuns.reconcileInterruptedAgentAssistantRuns(undefined, async () => {
    throw new Error('cancelled zero-checkpoint recovery must not invoke the Agent');
  });
  assert.equal(reconciled.resumed, 0);
  assert.equal(originalInvocations, 1);
  hold.resolve();
  await new Promise((resolve) => setTimeout(resolve, 100));
});

test('automatic continuation exposes the saved partial answer while it waits for the server reconciler', async () => {
  const runId = 'recovery-partial-visible-01';
  const partial = '已经检查了项目入口，正在整理修复方案。';
  const encoder = new TextEncoder();
  const receipt = makeRecoveryReceipt({
    callId: 'partial-visible-read-01', toolName: 'project_files_read', inputDigest: '7'.repeat(64),
    outputDigest: '6'.repeat(64), outcome: 'completed', replay: 'safe',
    projectResult: { kind: 'filesystem', ok: true, operation: 'read', path: 'README.md' },
  });
  assert.ok(receipt);

  await startAgentAssistantRun({
    body: { interactionMode: 'work', projectDirectory: '/workspace/recovery-fixture', messages: [{ role: 'user', content: '检查并修复这个项目。' }] },
    signal: new AbortController().signal,
  }, runId, owner, async (_input, execution) => {
    await execution.checkpoint({ completedToolCall: true, checkpoint: {
      phase: 'after_tool', toolCallId: receipt.callId, toolName: receipt.toolName,
      inputDigest: receipt.inputDigest, outputDigest: receipt.outputDigest, outcome: 'completed', replay: 'safe',
    }, toolReceipt: receipt });
    let sentPartial = false;
    return { kind: 'stream', body: new ReadableStream({
      pull(controller) {
        if (!sentPartial) {
          sentPartial = true;
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'delta', text: partial })}\n\n`));
          return;
        }
        controller.error(Object.assign(new Error('connection reset before final response'), {
          providerFailureKind: 'transport', providerPossiblyAccepted: false,
        }));
      },
    }) };
  });

  const queued = await waitForSnapshot(readAgentAssistantRun, owner, runId,
    (snapshot) => snapshot?.run?.automaticRecoveryPending === true);
  assert.equal(queued.partialText, partial);
  assert.equal(queued.run.state, 'interrupted');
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
