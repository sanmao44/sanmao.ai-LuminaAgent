import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { createProjectTerminalJobsPort } = load('./lib/agent/project-terminal-jobs');

const directory = 'C:\\SANMAO\\workspace';

function memoryRepository(records = new Map()) {
  return {
    async mutate(change) {
      const rows = [...records.values()].map((record) => structuredClone(record));
      const result = await change(rows);
      records.clear();
      for (const row of rows) records.set(row.id, row);
      return result;
    },
    async insert(record) {
      const existing = [...records.values()].find((item) => item.idempotencyKey === record.idempotencyKey);
      if (existing) return { task: existing, created: false };
      records.set(record.id, structuredClone(record));
      return { task: record, created: true };
    },
    async update(id, patch) {
      const current = records.get(id);
      if (!current) return null;
      const updated = { ...current, ...structuredClone(patch) };
      records.set(id, updated);
      return updated;
    },
    async list(limit = 100) {
      return [...records.values()].slice(0, limit).map((record) => structuredClone(record));
    },
    async remove(id) {
      const current = records.get(id) || null;
      records.delete(id);
      return current;
    },
  };
}

function fakeTerminal(run) {
  return {
    listAuthorizedRoots: () => [directory],
    validateDirectory: (candidate, roots) => roots.includes(candidate)
      ? { ok: true, directory: candidate }
      : { ok: false, reason: 'unauthorized' },
    run,
  };
}

function terminalResult(overrides = {}) {
  return {
    command: 'npm test',
    directory,
    exitCode: 0,
    stdout: '',
    stderr: '',
    durationMs: 12,
    timedOut: false,
    cancelled: false,
    outputTruncated: false,
    ...overrides,
  };
}

test('background terminal jobs can be awaited and are isolated by AgentRun owner', async () => {
  const jobs = createProjectTerminalJobsPort({ repository: memoryRepository() });
  let finish;
  const terminal = fakeTerminal((_input, options) => {
    options.receipt.onStep({
      id: options.receipt.id,
      label: '沙箱终端命令',
      executable: 'sandbox',
      args: ['npm test'],
      directory,
      state: 'running',
      exitCode: null,
      durationMs: 5,
      stdout: 'TAP version 13',
      stderr: '',
      outputTruncated: false,
    });
    return new Promise((resolve) => { finish = resolve; });
  });

  const job = await jobs.start({ owner: 'run-a', command: 'npm test', directory, terminal });
  assert.equal(job.state, 'running');
  assert.equal(await jobs.read({ owner: 'run-b', jobId: job.id, directory }), null);

  const waiting = jobs.wait({
    owner: 'run-a',
    jobId: job.id,
    directory,
    afterVersion: job.version,
    timeoutMs: 1_000,
  });
  finish(terminalResult({ stdout: 'TAP version 13\\n# tests 1\\n# pass 1' }));
  const completed = await waiting;
  assert.equal(completed?.state, 'succeeded');
  assert.equal(completed?.result?.exitCode, 0);
});

test('a repeated AgentRun tool call resumes the same durable command job without rerunning it', async () => {
  const records = new Map();
  const repository = memoryRepository(records);
  const jobs = createProjectTerminalJobsPort({ repository });
  let commandRuns = 0;
  const terminal = fakeTerminal(() => {
    commandRuns += 1;
    return new Promise(() => {});
  });
  const input = { owner: 'run-idempotent', command: 'npm test', directory, terminal, executionKey: 'tool-call-1' };

  const [started, replayed] = await Promise.all([jobs.start(input), jobs.start(input)]);
  assert.equal(replayed.id, started.id);
  assert.equal(commandRuns, 1);

  const restored = createProjectTerminalJobsPort({ repository: memoryRepository(records) });
  const afterRestart = await restored.start(input);
  assert.equal(afterRestart.id, started.id);
  assert.equal(afterRestart.state, 'unknown');
  assert.equal(commandRuns, 1);
});

test('durable terminal jobs retry once only when the sandbox proves no process started', async () => {
  const jobs = createProjectTerminalJobsPort({ repository: memoryRepository() });
  const attempts = [];
  const terminal = fakeTerminal(async (_request, options) => {
    attempts.push(options.receipt.id);
    if (attempts.length === 1) return terminalResult({
      started: false,
      sandboxProcessNotStarted: true,
      exitCode: null,
      error: 'sandbox confirmed no process started',
    });
    return terminalResult({ started: true, stdout: 'PASS' });
  });
  const started = await jobs.start({ owner: 'run-retry', command: 'npm test', directory, terminal });
  let completed = started;
  for (let attempt = 0; attempt < 20 && completed.state !== 'succeeded'; attempt += 1) {
    completed = await jobs.wait({ owner: 'run-retry', jobId: started.id, directory, afterVersion: completed.version, timeoutMs: 250 }) || completed;
  }
  assert.equal(completed.state, 'succeeded');
  assert.equal(completed.result?.stdout, 'PASS');
  assert.equal(attempts.length, 2);
  assert.notEqual(attempts[0], attempts[1]);
});

test('durable terminal jobs do not replay a command when its start state is unknown', async () => {
  const jobs = createProjectTerminalJobsPort({ repository: memoryRepository() });
  let commandRuns = 0;
  const terminal = fakeTerminal(async () => {
    commandRuns += 1;
    return terminalResult({ started: false, exitCode: null, error: 'sandbox start state unknown' });
  });
  const started = await jobs.start({ owner: 'run-unknown', command: 'npm test', directory, terminal, executionKey: 'call-unknown' });
  let completed = started;
  for (let attempt = 0; attempt < 20 && completed.state !== 'unknown'; attempt += 1) {
    completed = await jobs.wait({ owner: 'run-unknown', jobId: started.id, directory, afterVersion: completed.version, timeoutMs: 250 }) || completed;
  }
  assert.equal(completed.state, 'unknown');
  assert.equal(commandRuns, 1);
});

test('cancel reports success only after the sandbox confirms the process stopped', async () => {
  const jobs = createProjectTerminalJobsPort({ repository: memoryRepository() });
  const terminal = fakeTerminal((_input, options) => new Promise((resolve) => {
    options.signal.addEventListener('abort', () => resolve(terminalResult({
      exitCode: 130,
      cancelled: true,
    })), { once: true });
  }));
  const job = await jobs.start({ owner: 'run-a', command: 'npm test', directory, terminal });
  const cancelled = await jobs.cancel({ owner: 'run-a', jobId: job.id, directory });
  assert.equal(cancelled?.state, 'cancelled');
});

test('explicit AgentRun stop cancels its detached sandbox job', async () => {
  const jobs = createProjectTerminalJobsPort({ repository: memoryRepository() });
  const stop = new AbortController();
  const terminal = fakeTerminal((_input, options) => new Promise((resolve) => {
    options.signal.addEventListener('abort', () => resolve(terminalResult({
      exitCode: 130,
      cancelled: true,
    })), { once: true });
  }));
  const job = await jobs.start({ owner: 'run-a', command: 'npm test', directory, terminal, stopSignal: stop.signal });
  stop.abort(new Error('AGENT_CANCELLED'));
  const cancelled = await jobs.wait({
    owner: 'run-a',
    jobId: job.id,
    directory,
    afterVersion: job.version,
    timeoutMs: 1_000,
  });
  assert.equal(cancelled?.state, 'cancelled');
});

test('background jobs reject a directory outside current terminal authorization', async () => {
  const jobs = createProjectTerminalJobsPort({ repository: memoryRepository() });
  const terminal = fakeTerminal(async () => terminalResult());
  await assert.rejects(jobs.start({
    owner: 'run-a',
    command: 'npm test',
    directory: 'C:\\outside',
    terminal,
  }), /授权已失效/u);
});

test('completed jobs and redacted incremental output survive a runtime restart', async () => {
  const records = new Map();
  const repository = memoryRepository(records);
  const jobs = createProjectTerminalJobsPort({ repository });
  const terminal = fakeTerminal(async (_input, options) => {
    options.onOutput('stdout', 'TAP version 13\n# tests 1\n# pass 1\npassword=hunter2\n');
    return terminalResult({ stdout: 'TAP version 13\n# tests 1\n# pass 1\npassword=hunter2\n' });
  });
  const started = await jobs.start({ owner: 'run-a', command: 'npm test', directory, terminal });
  const completed = await jobs.wait({ owner: 'run-a', jobId: started.id, directory, afterVersion: started.version, timeoutMs: 1_000 });
  assert.equal(completed?.state, 'succeeded');

  const restored = createProjectTerminalJobsPort({ repository: memoryRepository(records) });
  const job = await restored.read({ owner: 'run-a', jobId: started.id, directory });
  const output = await restored.readOutput({ owner: 'run-a', jobId: started.id, directory, from: 0 });
  assert.equal(job?.state, 'succeeded');
  assert.equal(job?.durable, true);
  assert.match(output?.chunks.map((chunk) => chunk.text).join(''), /\[敏感输出已隐藏\]/u);
  assert.doesNotMatch(JSON.stringify([...records.values()]), /hunter2/u);
});

test('active persisted jobs are restored as unknown after runtime restart', async () => {
  const records = new Map();
  const repository = memoryRepository(records);
  const jobs = createProjectTerminalJobsPort({ repository });
  const terminal = fakeTerminal(() => new Promise(() => {}));
  const started = await jobs.start({ owner: 'run-a', command: 'npm test', directory, terminal });

  const restarted = createProjectTerminalJobsPort({ repository: memoryRepository(records) });
  const recovered = await restarted.read({ owner: 'run-a', jobId: started.id, directory });
  assert.equal(recovered?.state, 'unknown');
  assert.match(recovered?.error || '', /服务重启后/u);
  assert.equal(recovered?.durable, true);
});


test('active terminal job reattaches to its supervisor after service restart without rerunning the command', async () => {
  const records = new Map();
  let commandRuns = 0;
  let supervisorSnapshot;
  let acknowledged = 0;
  const supervisorJobId = 'supervised-task-1';
  const jobs = createProjectTerminalJobsPort({
    repository: memoryRepository(records),
    readSupervisorSnapshot: async ({ id }) => id === supervisorJobId ? supervisorSnapshot : null,
    acknowledgeSupervisorJob: async ({ id }) => {
      if (id !== supervisorJobId) return false;
      acknowledged += 1;
      return true;
    },
  });
  const terminal = fakeTerminal(async (_input, options) => {
    commandRuns += 1;
    await options.onBackgroundCommand(supervisorJobId);
    options.onOutput('stdout', 'Building project\n');
    options.receipt.onStep({
      id: options.receipt.id,
      label: '沙箱终端命令',
      executable: 'sandbox',
      args: [],
      directory,
      state: 'running',
      exitCode: null,
      durationMs: 8,
      stdout: 'Building project\n',
      stderr: '',
      outputTruncated: false,
    });
    return new Promise(() => {});
  });

  const started = await jobs.start({ owner: 'run-restart', command: 'npm test', directory, terminal });
  for (let attempt = 0; attempt < 10 && !records.get(started.id)?.supervisorJobId; attempt += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(records.get(started.id)?.supervisorJobId, supervisorJobId);

  const firstText = 'Building project\npassword=hunter2\n';
  supervisorSnapshot = {
    id: supervisorJobId,
    state: 'running',
    version: 3,
    createdAt: Date.now() - 100,
    updatedAt: Date.now(),
    processId: 42,
    warnings: false,
    output: {
      chunks: [{ at: 0, text: firstText, channel: 'stdout' }],
      next: Buffer.byteLength(firstText),
      lossy: false,
    },
  };
  const restarted = createProjectTerminalJobsPort({
    repository: memoryRepository(records),
    readSupervisorSnapshot: async ({ id }) => id === supervisorJobId ? supervisorSnapshot : null,
    acknowledgeSupervisorJob: async ({ id }) => {
      if (id !== supervisorJobId) return false;
      acknowledged += 1;
      return true;
    },
  });
  const recovered = await restarted.read({ owner: 'run-restart', jobId: started.id, directory });
  assert.equal(recovered?.state, 'running');
  const recoveredOutput = (await restarted.readOutput({ owner: 'run-restart', jobId: started.id, directory, from: 0 }))?.chunks.map((chunk) => chunk.text).join('') || '';
  assert.match(recoveredOutput, /\[敏感输出已隐藏\]/u);
  assert.doesNotMatch(JSON.stringify([...records.values()]), /hunter2/u);

  const finalText = 'Building project\nTests passed\n';
  supervisorSnapshot = {
    ...supervisorSnapshot,
    state: 'succeeded',
    version: 4,
    updatedAt: Date.now() + 1,
    output: {
      chunks: [{ at: 0, text: finalText, channel: 'stdout' }],
      next: Buffer.byteLength(finalText),
      lossy: false,
    },
    result: { exitCode: 0, timedOut: false, cancelled: false, durationMs: 240 },
  };
  const completed = await restarted.wait({
    owner: 'run-restart',
    jobId: started.id,
    directory,
    afterVersion: recovered?.version || 0,
    timeoutMs: 1_000,
  });
  assert.equal(completed?.state, 'succeeded');
  assert.equal(completed?.result?.exitCode, 0);
  assert.equal(commandRuns, 1);
  assert.equal(acknowledged, 1);
});
test('a running service detaches only with matching readiness output and survives AgentRun stop', async () => {
  const jobs = createProjectTerminalJobsPort({ repository: memoryRepository() });
  const stop = new AbortController();
  let finish;
  const terminal = fakeTerminal((_input, options) => {
    options.onOutput('stdout', 'Server is ready and listening on port 3210\n');
    options.receipt.onStep({
      id: options.receipt.id,
      label: '开发服务',
      executable: 'sandbox',
      args: ['npm run dev'],
      directory,
      state: 'running',
      exitCode: null,
      durationMs: 8,
      stdout: 'Server is ready and listening on port 3210\n',
      stderr: '',
      outputTruncated: false,
    });
    return new Promise((resolve) => { finish = resolve; });
  });
  const started = await jobs.start({ owner: 'run-service', command: 'npm run dev', directory, terminal, stopSignal: stop.signal });
  const readinessOutput = await jobs.readOutput({ owner: 'run-service', jobId: started.id, directory, from: 0 });
  assert.equal(readinessOutput?.chunks.map((chunk) => chunk.text).join(''), '[服务就绪日志已核对]\n');
  await assert.rejects(jobs.detach({
    owner: 'run-service', jobId: started.id, directory, readinessEvidence: 'Server is ready but this phrase is absent',
  }), /完全匹配/u);

  const detached = await jobs.detach({
    owner: 'run-service', jobId: started.id, directory,
    readinessEvidence: '[服务就绪日志已核对]',
  });
  assert.equal(detached?.state, 'running');
  assert.equal(detached?.detached, true);

  stop.abort(new Error('AGENT_CANCELLED'));
  await new Promise((resolve) => setImmediate(resolve));
  const stillRunning = await jobs.read({ owner: 'run-service', jobId: started.id, directory });
  assert.equal(stillRunning?.state, 'running');

  finish(terminalResult({ command: 'npm run dev' }));
  const completed = await jobs.wait({ owner: 'run-service', jobId: started.id, directory, afterVersion: stillRunning.version, timeoutMs: 1_000 });
  assert.equal(completed?.state, 'succeeded');
  assert.equal(completed?.detached, true);
});


test('a recovered successful toolchain setup resumes the command once with its saved root', async () => {
  const records = new Map();
  const repository = memoryRepository(records);
  const jobs = createProjectTerminalJobsPort({ repository });
  let setupPersistedResolve;
  const setupPersisted = new Promise((resolve) => { setupPersistedResolve = resolve; });
  let setupId = '';
  const setupTerminal = fakeTerminal(async (_input, options) => {
    setupId = options.receipt.id + ':python-toolchain';
    await options.onBackgroundToolchainSetup(setupId, { kind: 'python', requestedMinor: '12' });
    setupPersistedResolve();
    return await new Promise(() => {});
  });
  const started = await jobs.start({ owner: 'run-a', command: 'python app.py', directory, terminal: setupTerminal });
  await setupPersisted;

  const rootDirectory = 'C:\\\\SANMAO\\\\data\\\\agent\\\\toolchains\\\\python\\\\3.12.8';
  const supervisorSnapshot = {
    id: setupId,
    state: 'succeeded',
    version: 3,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    warnings: false,
    output: { chunks: [], next: 0, lossy: false },
    result: { exitCode: 0, timedOut: false, cancelled: false, durationMs: 120, toolchainRootDirectory: rootDirectory },
  };
  let resumedCount = 0;
  const resumedTerminal = fakeTerminal(async (_input, options) => {
    resumedCount += 1;
    assert.equal(options.preparedToolchain?.rootDirectory, rootDirectory);
    assert.equal(options.preparedToolchain?.supervisorJobId, started.id + ':python-retry');
    await options.onBackgroundCommand(options.preparedToolchain.supervisorJobId, options.preparedToolchain);
    return terminalResult({ stdout: 'application completed' });
  });
  const restarted = createProjectTerminalJobsPort({
    repository: memoryRepository(records),
    readSupervisorSnapshot: async ({ id }) => id === setupId ? supervisorSnapshot : null,
    acknowledgeSupervisorJob: async () => true,
  });

  let recovered = await restarted.read({ owner: 'run-a', jobId: started.id, directory, terminal: resumedTerminal });
  for (let attempt = 0; attempt < 20 && recovered?.state === 'running'; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1));
    recovered = await restarted.read({ owner: 'run-a', jobId: started.id, directory, terminal: resumedTerminal });
  }
  assert.equal(recovered?.state, 'succeeded');
  assert.equal(recovered?.result?.stdout, 'application completed');
  assert.equal(resumedCount, 1);
});

test('a lost setup supervisor is marked unknown without replaying the original command', async () => {
  const records = new Map();
  const repository = memoryRepository(records);
  const jobs = createProjectTerminalJobsPort({ repository });
  let setupPersistedResolve;
  const setupPersisted = new Promise((resolve) => { setupPersistedResolve = resolve; });
  const setupTerminal = fakeTerminal(async (_input, options) => {
    await options.onBackgroundToolchainSetup(options.receipt.id + ':python-toolchain', { kind: 'python' });
    setupPersistedResolve();
    return await new Promise(() => {});
  });
  const started = await jobs.start({ owner: 'run-a', command: 'python app.py', directory, terminal: setupTerminal });
  await setupPersisted;

  let commandRuns = 0;
  const restarted = createProjectTerminalJobsPort({
    repository: memoryRepository(records),
    readSupervisorSnapshot: async () => null,
  });
  const recovered = await restarted.read({
    owner: 'run-a',
    jobId: started.id,
    directory,
    terminal: fakeTerminal(async () => {
      commandRuns += 1;
      return terminalResult();
    }),
  });
  assert.equal(recovered?.state, 'unknown');
  assert.equal(commandRuns, 0);
});
