import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { executeProjectCommandCapability } = load('./packages/tool-runtime/project-command-capability');
const { executeProjectTerminalCapability } = load('./packages/tool-runtime/project-terminal-capability');
const { ToolRuntime } = load('./packages/tool-runtime/runtime');
const { projectCommandTool } = load('./lib/tools/command');
const { projectTerminalTool } = load('./lib/tools/terminal');

const context = {
  fileGeneration: false,
  deliveryRequest: false,
  skillsEnabled: false,
  imageAllowed: false,
  mcpAdmin: false,
  canvas: false,
  commandExecution: true,
  videoDownload: false,
};

function parseMessage(result) {
  return JSON.parse(result.message.content);
}

function commandPort(overrides = {}) {
  return {
    listAuthorizedRoots: () => ['C:\\authorized'],
    selectDirectory: () => ({ ok: true, directory: 'C:\\authorized\\project' }),
    validateDirectory: (directory) => ({ ok: true, directory }),
    run: async (input) => ({
      commandId: input.commandId,
      directory: input.directory,
      executable: 'npm.cmd',
      args: ['run', input.commandId],
      exitCode: 0,
      stdout: '',
      stderr: '',
      durationMs: 1,
      timedOut: false,
      cancelled: false,
      outputTruncated: false,
      ...overrides,
    }),
  };
}

test('project command capability validates command ids and can infer the current project directory', async () => {
  const selected = commandPort();
  const inferred = await executeProjectCommandCapability({
    call: { id: 'infer-directory', function: { name: 'project_command', arguments: '{}' } },
    args: { commandId: 'test' },
    signal: new AbortController().signal,
    instruction: '请在当前项目运行 test',
    cwd: 'C:\\workspace',
    port: selected,
  });
  const inferredPayload = parseMessage(inferred);
  assert.equal(inferredPayload.ok, true);
  assert.equal(inferredPayload.directory, 'C:\\authorized\\project');

  let called = false;
  const invalid = await executeProjectCommandCapability({
    call: { id: 'invalid-command', function: { name: 'project_command', arguments: '{}' } },
    args: { commandId: 'install' },
    signal: new AbortController().signal,
    port: { ...selected, run: async () => { called = true; throw new Error('must not run'); } },
  });
  const invalidPayload = parseMessage(invalid);
  assert.equal(invalidPayload.ok, false);
  assert.equal(invalidPayload.errorCode, 'INVALID_COMMAND_ID');
  assert.equal(called, false);
});

test('the native project command tool does not require a user-filled directory parameter', () => {
  assert.deepEqual(projectCommandTool.schema.required, ['commandId']);
  assert.equal(projectCommandTool.schema.additionalProperties, false);
});

function runtimeFor(result) {
  const tool = projectCommandTool;
  const policy = { allowed: true, reason: '', name: tool.name, source: tool.source, permissions: tool.permissions, tool };
  return new ToolRuntime({
    context,
    extraTools: [tool],
    resolvePolicy: () => policy,
    execute: async () => ({
      results: [{ role: 'tool', tool_call_id: 'runtime-call', content: JSON.stringify(result) }],
    }),
  });
}

async function executeResult(result) {
  return runtimeFor(result).execute({
    id: 'runtime-call',
    function: { name: 'project_command', arguments: JSON.stringify({ commandId: 'test' }) },
  });
}

test('Tool Runtime classifies project command failures with evidence instead of hiding the cause', async () => {
  const nonZero = await executeResult({ ok: false, error: '项目脚本 test 以退出码 7 结束。', errorCode: 'PROJECT_COMMAND_EXITED_NONZERO' });
  assert.equal(nonZero.failure.category, 'unclassified');
  assert.equal(nonZero.failure.code, 'PROJECT_COMMAND_EXITED_NONZERO');
  assert.equal(nonZero.failure.recovery, 'stop');

  const missingProcess = await executeResult({ ok: false, error: '找不到 npm.cmd。', errorCode: 'PROCESS_NOT_FOUND' });
  assert.equal(missingProcess.failure.category, 'environment');
  assert.equal(missingProcess.failure.recovery, 'stop');
  assert.ok(missingProcess.failure.evidence.some((item) => item.value === 'PROCESS_NOT_FOUND'));

  const ambiguous = await executeResult({ ok: false, error: '有多个符合条件的项目，无法确定要执行哪一个。', errorCode: 'PROJECT_PATH_AMBIGUOUS' });
  assert.equal(ambiguous.failure.category, 'model_misuse');
  assert.equal(ambiguous.failure.recovery, 'repair_arguments');

  const missingCapability = await executeResult({ ok: false, error: '当前没有可用的受控项目命令能力。', errorCode: 'CAPABILITY_MISSING' });
  assert.equal(missingCapability.failure.category, 'capability_missing');
  assert.equal(missingCapability.failure.recovery, 'provide_tool');
});

test('project terminal sends only redacted diagnostics and classifies only a confirmed nonzero exit as recoverable', async () => {
  const call = { id: 'terminal-nonzero', function: { name: 'project_terminal', arguments: JSON.stringify({ command: 'npm test' }) } };
  const policy = { allowed: true, reason: '', name: projectTerminalTool.name, source: projectTerminalTool.source, permissions: projectTerminalTool.permissions, tool: projectTerminalTool };
  const port = {
    listAuthorizedRoots: () => ['C:\\authorized'],
    validateDirectory: (directory, roots) => roots.includes(directory) ? { ok: true, directory } : { ok: false, reason: 'denied' },
    run: async () => ({ command: 'npm test', directory: 'C:\\authorized', exitCode: 2, stdout: "C:\\authorized\\src\\a.ts(3,2): error TS2304: Cannot find name 'Widget'.\nTOKEN=fixture-private-token\n", stderr: '', durationMs: 5, timedOut: false, cancelled: false, outputTruncated: false }),
  };
  const capability = await executeProjectTerminalCapability({ call, args: { command: 'npm test' }, signal: new AbortController().signal, port, directory: 'C:\\authorized' });
  assert.doesNotMatch(capability.message.content, /fixture-private-token|C:\\\\private/u);
  assert.match(capability.message.content, /TS2304/u);

  const runtime = new ToolRuntime({
    context, extraTools: [projectTerminalTool], resolvePolicy: () => policy,
    execute: async () => ({ results: [capability.message] }),
  });
  const executed = await runtime.execute(call);
  assert.equal(executed.failure.category, 'command');
  assert.equal(executed.failure.code, 'PROJECT_TERMINAL_EXIT_NONZERO');
  assert.equal(executed.failure.projectFailureKind, 'type_error');
  assert.deepEqual(executed.failure.projectRepairTargets, [{ path: 'src/a.ts', line: 3, column: 2 }]);
  assert.ok(executed.failure.evidence.some((item) => item.signal === 'process_exit_code' && item.value === 2));

  const timeout = await executeProjectTerminalCapability({
    call: { ...call, id: 'terminal-timeout' }, args: { command: 'npm test' },
    signal: new AbortController().signal, directory: 'C:\\authorized',
    port: { ...port, run: async () => ({ command: 'npm test', directory: 'C:\\authorized', exitCode: null, stdout: 'TOKEN=fixture-private-token', stderr: '', durationMs: 5, timedOut: true, cancelled: false, outputTruncated: false, error: 'timeout' }) },
  });
  assert.equal(JSON.parse(timeout.message.content).errorCode, 'PROJECT_TERMINAL_TIMEOUT');
  const timeoutRuntime = new ToolRuntime({ context, extraTools: [projectTerminalTool], resolvePolicy: () => policy, execute: async () => ({ results: [timeout.message] }) });
  const timeoutResult = await timeoutRuntime.execute({ ...call, id: 'terminal-timeout' });
  assert.notEqual(timeoutResult.failure.category, 'command');
  assert.ok(!timeoutResult.failure.evidence.some((item) => item.signal === 'process_exit_code'));
  assert.doesNotMatch(timeout.message.content, /fixture-private-token/u);
});

test('project terminal retries once only when the sandbox confirms the command never started', async () => {
  const call = { id: 'terminal-preflight', function: { name: 'project_terminal', arguments: JSON.stringify({ command: 'node --version' }) } };
  const attempts = [];
  let calls = 0;
  const port = {
    listAuthorizedRoots: () => ['C:\\authorized'],
    validateDirectory: (directory, roots) => roots.includes(directory) ? { ok: true, directory } : { ok: false, reason: 'denied' },
    run: async (request, options) => {
      calls += 1;
      attempts.push(options.receipt?.id);
      return calls === 1
        ? { ...request, started: false, sandboxProcessNotStarted: true, exitCode: null, stdout: '', stderr: '', durationMs: 1, timedOut: false, cancelled: false, outputTruncated: false, error: 'sandbox confirmed no process started' }
        : { ...request, started: true, exitCode: 0, stdout: 'v26.0.0', stderr: '', durationMs: 1, timedOut: false, cancelled: false, outputTruncated: false };
    },
  };
  const result = await executeProjectTerminalCapability({
    call, args: { command: 'node --version' }, signal: new AbortController().signal,
    port, directory: 'C:\\authorized', receipt: { id: call.id, onStep: () => {} },
  });
  assert.equal(calls, 2);
  assert.deepEqual(attempts, ['terminal-preflight', 'terminal-preflight:sandbox-not-started-retry']);
  assert.equal(JSON.parse(result.message.content).ok, true);
  assert.equal(JSON.parse(result.message.content).safeStartRetries, 1);

  calls = 0;
  const unknown = await executeProjectTerminalCapability({
    call: { ...call, id: 'terminal-unknown' }, args: { command: 'node --version' }, signal: new AbortController().signal,
    port: { ...port, run: async request => { calls += 1; return { ...request, started: false, exitCode: null, stdout: '', stderr: '', durationMs: 1, timedOut: false, cancelled: false, outputTruncated: false, error: 'process result unknown' }; } },
    directory: 'C:\\authorized',
  });
  assert.equal(calls, 1);
  assert.equal(JSON.parse(unknown.message.content).errorCode, 'PROJECT_TERMINAL_EXECUTION_UNCONFIRMED');

  calls = 0;
  const repeatedStartFailure = await executeProjectTerminalCapability({
    call: { ...call, id: 'terminal-repeated-start-failure' }, args: { command: 'node --version' }, signal: new AbortController().signal,
    port: { ...port, run: async request => {
      calls += 1;
      return { ...request, started: false, sandboxProcessNotStarted: true, exitCode: null, stdout: '', stderr: '', durationMs: 1,
        timedOut: false, cancelled: false, outputTruncated: false, errorCode: 'SUPERVISOR_REJECTED', error: 'sandbox unavailable' };
    } },
    directory: 'C:\\authorized', receipt: { id: 'terminal-repeated-start-failure', onStep: () => {} },
  });
  assert.equal(calls, 2);
  assert.equal(JSON.parse(repeatedStartFailure.message.content).errorCode, 'SUPERVISOR_REJECTED');
  assert.equal(JSON.parse(repeatedStartFailure.message.content).safeStartRetries, 1);
});

test('ordinary project terminal commands use a durable job and return its confirmed exit result', async () => {
  const call = { id: 'durable-terminal-call', function: { name: 'project_terminal', arguments: JSON.stringify({ command: 'node --version' }) } };
  const terminal = {
    listAuthorizedRoots: () => ['C:\\authorized'],
    validateDirectory: (directory, roots) => roots.includes(directory) ? { ok: true, directory } : { ok: false, reason: 'denied' },
    run: async () => { throw new Error('ordinary call must use the durable job runner'); },
  };
  let startInput;
  let waited = false;
  const jobs = {
    async start(input) {
      startInput = input;
      return { id: 'durable-job-1', command: input.command, directory: input.directory, state: 'starting', version: 1,
        createdAt: 1, updatedAt: 1, durable: true };
    },
    async wait(input) {
      waited = true;
      assert.equal(input.jobId, 'durable-job-1');
      return { id: 'durable-job-1', command: 'node --version', directory: 'C:\\authorized', state: 'succeeded', version: 2,
        createdAt: 1, updatedAt: 2, durable: true,
        result: { command: 'node --version', directory: 'C:\\authorized', exitCode: 0, stdout: 'v26.0.0', stderr: '', durationMs: 2,
          timedOut: false, cancelled: false, outputTruncated: false } };
    },
  };
  const result = await executeProjectTerminalCapability({
    call,
    args: { command: 'node --version' },
    signal: new AbortController().signal,
    port: terminal,
    directory: 'C:\\authorized',
    owner: 'run-durable',
    jobs,
  });
  const payload = JSON.parse(result.message.content);
  assert.equal(startInput.executionKey, call.id);
  assert.equal(waited, true);
  assert.equal(payload.ok, true);
  assert.equal(payload.jobId, 'durable-job-1');
  assert.equal(payload.durable, true);
  assert.equal(payload.exitCode, 0);
});

test('terminal job status errors preserve the durable job id and never claim the command did not start', async () => {
  const call = { id: 'durable-terminal-status-call', function: { name: 'project_terminal', arguments: JSON.stringify({ command: 'node --version' }) } };
  const terminal = {
    listAuthorizedRoots: () => ['C:\\authorized'],
    validateDirectory: (directory, roots) => roots.includes(directory) ? { ok: true, directory } : { ok: false, reason: 'denied' },
  };
  const jobs = {
    async start(input) { return { id: 'durable-job-2', command: input.command, directory: input.directory, state: 'running', version: 1,
      createdAt: 1, updatedAt: 1, durable: true }; },
    async wait() { throw new Error('temporary status outage'); },
  };
  const result = await executeProjectTerminalCapability({
    call,
    args: { command: 'node --version' },
    signal: new AbortController().signal,
    port: terminal,
    directory: 'C:\\authorized',
    owner: 'run-durable',
    jobs,
  });
  const payload = JSON.parse(result.message.content);
  assert.equal(payload.errorCode, 'PROJECT_JOB_STATUS_UNAVAILABLE');
  assert.equal(payload.jobId, 'durable-job-2');
  assert.equal(payload.background, true);
  assert.doesNotMatch(payload.error, /命令没有启动/u);
});

test('Tool Runtime adapter routes background project terminals into durable jobs', async () => {
  const { createToolExecutionAdapter } = load('./packages/tool-runtime/adapter');
  const directory = 'C:\\authorized';
  let started;
  let foreground = false;
  const terminal = {
    listAuthorizedRoots: () => [directory],
    validateDirectory: (candidate, roots) => roots.includes(candidate)
      ? { ok: true, directory: candidate }
      : { ok: false, reason: 'denied' },
    run: async () => { foreground = true; throw new Error('background call used foreground execution'); },
  };
  const state = {
    generatedFiles: [], mcpToolCallCount: 0, mcpTurnBudget: 0, usedMcpTools: [], browserUses: [],
    browserRecoveryNeeded: false, generated: [], browserDownloadCount: 0, stalledMcpReason: '',
    batchItems: [], generations: [], recentPageText: '', skillToolCalls: 0, skillInstalls: 0,
    generatedArtifactCount: 0, usedSkills: [],
  };
  const execute = createToolExecutionAdapter({
    state,
    toolExecutionKind: () => 'command',
    mcpTools: [],
    reportToolProgress: () => {},
    agentToolProgress: () => null,
    requestController: new AbortController(),
    normalizeGeneratedFile: () => null,
    skillContext: {},
    skillInstaller: { kind: 'agent', name: 'test', detail: 'test' },
    parseToolArguments: (raw) => JSON.parse(raw || '{}'),
    mcpPorts: {}, imagePorts: {}, artifactInfrastructure: {},
    validateCanvasPatch: () => ({ ok: true }),
    agentRunId: 'run-background-test',
    executionPublicState: { settings: {} },
    projectTerminal: terminal,
    projectTerminalJobs: {
      start: async (input) => {
        started = input;
        return { id: 'job-1', command: input.command, directory: input.directory, state: 'running', version: 1,
          createdAt: 1, updatedAt: 1, durable: true };
      },
    },
    projectTerminalDirectory: directory,
  });
  const call = { id: 'background-call', function: { name: projectTerminalTool.name, arguments: JSON.stringify({ command: 'node --version', background: true }) } };
  const policy = { allowed: true, reason: '', name: projectTerminalTool.name, source: 'native', permissions: projectTerminalTool.permissions, tool: projectTerminalTool };
  const output = await execute({ call, policy, args: { command: 'node --version', background: true } });
  assert.equal(foreground, false);
  assert.equal(started?.owner, 'run-background-test');
  assert.equal(started?.command, 'node --version');
  assert.equal(started?.executionKey, 'background-call');
  assert.equal(JSON.parse(output.results[0].content).background, true);
});
