import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { executeProjectCommandCapability } = load('./packages/tool-runtime/project-command-capability');
const { ToolRuntime } = load('./packages/tool-runtime/runtime');
const { projectCommandTool } = load('./lib/tools/command');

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
