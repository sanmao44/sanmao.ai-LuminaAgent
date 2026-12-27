import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { createProjectTerminalSupervisorService } = load('./lib/agent/project-terminal-supervisor');
const {
  acknowledgeProjectTerminalSupervisorJob,
  projectTerminalSupervisorPaths,
  readProjectTerminalSupervisorSnapshot,
  spawnProjectTerminalSupervisorProcess,
} = load('./lib/agent/project-terminal-supervisor-client');
const { createProjectTerminalSandboxRunner } = load('./lib/agent/project-terminal-sandbox');
for (const stage of ['accepted', 'not-accepted']) {
  test('supervisor start recovers a lost acknowledgement when the first request was ' + stage, async (t) => {
    const root = process.cwd();
    const dataDirectory = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'sanmao-terminal-lost-ack-')));
    const paths = projectTerminalSupervisorPaths(dataDirectory, root);
    const token = 'a'.repeat(64);
    writeFileSync(paths.tokenPath, token + String.fromCharCode(10), { mode: 0o600 });
    writeFileSync(paths.pidPath, JSON.stringify({ pid: process.pid, address: paths.address, startedAt: Date.now(), instanceId: randomUUID() }), { mode: 0o600 });
    let startCalls = 0;
    let snapshotCalls = 0;
    let executedCommands = 0;
    let authenticated = true;
    let job;
    const makeJob = (id) => ({
      id, state: 'succeeded', version: 2, createdAt: 1, updatedAt: 2, processId: 1234,
      warnings: false, output: { chunks: [], next: 0, lossy: false },
      result: { exitCode: 0, timedOut: false, cancelled: false, durationMs: 1 },
    });
    const server = createServer((socket) => {
      let body = '';
      socket.setEncoding('utf8');
      socket.on('data', (chunk) => {
        body += chunk;
        const newline = body.indexOf(String.fromCharCode(10));
        if (newline < 0) return;
        const request = JSON.parse(body.slice(0, newline));
        authenticated &&= request.token === token;
        if (request.action === 'start') {
          startCalls += 1;
          if (startCalls === 1) {
            if (stage === 'accepted') { job = makeJob(request.id); executedCommands += 1; }
            socket.destroy();
            return;
          }
          if (!job) { job = makeJob(request.id); executedCommands += 1; }
          socket.end(JSON.stringify({ ok: true, job }) + String.fromCharCode(10));
          return;
        }
        if (request.action === 'snapshot') {
          snapshotCalls += 1;
          const response = job ? { ok: true, job } : { ok: false, errorCode: 'JOB_NOT_FOUND', error: 'missing' };
          socket.end(JSON.stringify(response) + String.fromCharCode(10));
          return;
        }
        if (request.action === 'wait') {
          socket.end(JSON.stringify({ ok: true, job }) + String.fromCharCode(10));
          return;
        }
        socket.end(JSON.stringify({ ok: false, errorCode: 'INVALID_REQUEST', error: 'unexpected request' }) + String.fromCharCode(10));
      });
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(paths.address, () => { server.removeListener('error', reject); resolve(); });
    });
    t.after(async () => {
      await new Promise((resolve) => server.close(() => resolve()));
      rmSync(dataDirectory, { recursive: true, force: true });
    });

    const supervisorProcess = await spawnProjectTerminalSupervisorProcess({
      id: 'supervisor-lost-ack-' + stage,
      request: { kind: 'toolchain_setup', setup: { kind: 'python' } },
      retainUntilAck: true,
      dataDirectory,
      root,
    });
    const result = await supervisorProcess.wait();
    supervisorProcess.dispose();

    assert.equal(authenticated, true);
    assert.equal(result.exitCode, 0);
    assert.equal(startCalls, stage === 'accepted' ? 1 : 2);
    assert.equal(snapshotCalls, 1);
    assert.equal(executedCommands, 1, 'a retried request with the same supervisor ID cannot launch a duplicate command');
  });
}

test('toolchain setup runs in the supervisor and returns its verified private root', async () => {
  const events = [];
  const service = createProjectTerminalSupervisorService({
    runtime: {
      probe: async () => { throw new Error('sandbox probe must not run for toolchain setup'); },
      spawn: async () => { throw new Error('sandbox command must not run for toolchain setup'); },
    },
    prepareToolchain: async (setup, options) => {
      events.push(setup);
      options.onProgress({ stage: 'downloading', version: 'Python 3.12.8', downloadedBytes: 64, totalBytes: 128 });
      return { rootDirectory: 'C:\\SANMAO\\data\\agent\\toolchains\\python\\3.12.8' };
    },
  });

  const started = await service.handle({
    version: 1,
    token: 'supervisor-test-token',
    action: 'start',
    id: 'toolchain-setup-python',
    request: { kind: 'toolchain_setup', setup: { kind: 'python', requestedMinor: '12' } },
    retainUntilAck: true,
  });
  assert.equal(started.ok, true);
  assert.deepEqual(events, [{ kind: 'python', requestedMinor: '12' }]);

  let job = started.job;
  for (let attempt = 0; attempt < 20 && job?.state !== 'succeeded'; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1));
    const current = await service.handle({
      version: 1,
      token: 'supervisor-test-token',
      action: 'snapshot',
      id: 'toolchain-setup-python',
      outputOffset: 0,
    });
    if (current.ok) job = current.job;
  }

  assert.equal(job?.state, 'succeeded');
  assert.equal(job?.result?.exitCode, 0);
  assert.equal(job?.result?.toolchainRootDirectory, 'C:\\SANMAO\\data\\agent\\toolchains\\python\\3.12.8');
  assert.match(job?.output.chunks.map((chunk) => chunk.text).join(''), /toolchain_progress/u);
});

test('supervisor rejects malformed toolchain setup before invoking the installer', async () => {
  let invoked = false;
  const service = createProjectTerminalSupervisorService({
    runtime: { probe: async () => ({}), spawn: async () => { throw new Error('not used'); } },
    prepareToolchain: async () => {
      invoked = true;
      return { rootDirectory: '/private/toolchain' };
    },
  });
  const result = await service.handle({
    version: 1,
    token: 'supervisor-test-token',
    action: 'start',
    id: 'toolchain-invalid',
    request: { kind: 'toolchain_setup', setup: { kind: 'python', requestedMinor: '../12' } },
    retainUntilAck: true,
  });
  assert.equal(result.ok, false);
  assert.equal(invoked, false);
});

test('persistent supervisor derives runtime read paths without widening project write access', async (t) => {
  const root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'sanmao-terminal-policy-root-')));
  const projectDirectory = path.join(root, 'project');
  const toolDirectory = path.join(root, 'tools');
  mkdirSync(projectDirectory);
  mkdirSync(toolDirectory);
  t.after(() => rmSync(root, { recursive: true, force: true }));

  let probeRequest;
  let spawnRequest;
  let policyOptions;
  const service = createProjectTerminalSupervisorService({
    runtime: {
      policy: { filesystem: { getAvailableToolsPolicy: (_environment, options) => {
        policyOptions = options;
        return { readonlyPaths: [toolDirectory, projectDirectory], readwritePaths: [] };
      } } },
      probe: async (request) => { probeRequest = request; return { tier: 'base-container', warnings: [] }; },
      spawn: async (request) => {
        spawnRequest = request;
        const standardOutput = new PassThrough();
        const standardError = new PassThrough();
        return {
          id: 4321,
          standardOutput,
          standardError,
          warnings: [],
          kill() {},
          dispose() {},
          wait: async () => { standardOutput.end(); standardError.end(); return { exitCode: 0, timedOut: false }; },
        };
      },
    },
  });
  const request = {
    command: 'node --version',
    workingDirectory: projectDirectory,
    timeoutMs: 30_000,
    environment: { PATH: 'safe-path' },
    inheritDefaultEnvironment: false,
    containment: { type: 'process' },
    filesystem: { readwritePaths: [projectDirectory], readonlyPaths: [] },
    network: { egress: { default: 'deny' }, ingress: { default: 'deny', hostLoopback: 'deny' } },
    ui: { disable: process.platform !== 'win32', clipboard: 'none', allowInputInjection: false },
  };
  let response = await service.handle({
    version: 1,
    token: 'supervisor-test-token',
    action: 'start',
    id: 'supervisor-runtime-policy',
    request: { kind: 'sandbox', request },
    retainUntilAck: true,
  });
  assert.equal(response.ok, true);
  let job = response.job;
  for (let attempt = 0; attempt < 50 && job?.state !== 'succeeded'; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1));
    response = await service.handle({
      version: 1, token: 'supervisor-test-token', action: 'snapshot', id: 'supervisor-runtime-policy', outputOffset: 0,
    });
    if (response.ok) job = response.job;
  }

  assert.equal(job?.state, 'succeeded');
  assert.deepEqual(probeRequest.filesystem.readonlyPaths, [toolDirectory]);
  assert.deepEqual(spawnRequest.filesystem.readonlyPaths, [toolDirectory]);
  assert.deepEqual(spawnRequest.filesystem.readwritePaths, [projectDirectory]);
  assert.equal(policyOptions?.containerType, process.platform === 'win32' ? 'processcontainer' : undefined);
});

test('real detached supervisor starts a sandbox command and returns its output', {
  skip: process.env.SANMAO_RUN_TERMINAL_SUPERVISOR_INTEGRATION === '1'
    ? false : 'Set SANMAO_RUN_TERMINAL_SUPERVISOR_INTEGRATION=1 to run the detached supervisor integration check',
}, async (t) => {
  const root = process.cwd();
  const projectDirectory = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'sanmao-terminal-supervisor-project-')));
  const dataDirectory = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'sanmao-terminal-supervisor-data-')));
  const id = 'supervisor-integration-' + Date.now();
  const paths = projectTerminalSupervisorPaths(dataDirectory, root);

  t.after(async () => {
    await acknowledgeProjectTerminalSupervisorJob({ id, dataDirectory, root }).catch(() => false);
    if (existsSync(paths.pidPath)) {
      try {
        const marker = JSON.parse(readFileSync(paths.pidPath, 'utf8'));
        if (Number.isSafeInteger(marker.pid) && marker.pid > 0) {
          try { process.kill(marker.pid, 'SIGTERM'); } catch { /* The supervisor already exited. */ }
          for (let attempt = 0; attempt < 20; attempt += 1) {
            try { process.kill(marker.pid, 0); } catch { break; }
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
        }
      } catch { /* The marker is scoped to this temporary integration run. */ }
    }
    rmSync(projectDirectory, { recursive: true, force: true });
    rmSync(dataDirectory, { recursive: true, force: true });
  });

  const output = [];
  const runner = createProjectTerminalSandboxRunner({ getDataDirectory: () => dataDirectory });
  const result = await runner({ directory: projectDirectory, command: 'node --version' }, {
    id,
    label: 'detached supervisor integration check',
    timeoutMs: 30_000,
    backgroundJobId: id,
    onOutput: (channel, text) => output.push({ channel, text }),
  });

  assert.equal(result.started, true, result.error || 'The detached sandbox command was not started.');
  assert.equal(result.state, 'succeeded', result.error || result.stderr || 'The detached sandbox command failed.');
  assert.match(result.stdout, /^v\d+\.\d+/u);
  assert.ok(output.some((item) => item.channel === 'stdout' && /^v\d+\.\d+/u.test(item.text)));
});

test('sandbox command finishes and can be recovered after its requesting service process exits', {
  skip: process.env.SANMAO_RUN_TERMINAL_SUPERVISOR_INTEGRATION === '1'
    ? false : 'Set SANMAO_RUN_TERMINAL_SUPERVISOR_INTEGRATION=1 to run the detached supervisor integration check',
}, async (t) => {
  const root = process.cwd();
  const projectDirectory = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'sanmao-terminal-parent-exit-project-')));
  const dataDirectory = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'sanmao-terminal-parent-exit-data-')));
  const id = 'supervisor-parent-exit-' + Date.now();
  const paths = projectTerminalSupervisorPaths(dataDirectory, root);
  const markerPath = path.join(projectDirectory, 'completed-after-parent-exit.txt');

  t.after(async () => {
    await acknowledgeProjectTerminalSupervisorJob({ id, dataDirectory, root }).catch(() => false);
    if (existsSync(paths.pidPath)) {
      try {
        const marker = JSON.parse(readFileSync(paths.pidPath, 'utf8'));
        if (Number.isSafeInteger(marker.pid) && marker.pid > 0) {
          try { process.kill(marker.pid, 'SIGTERM'); } catch { /* The supervisor already exited. */ }
          for (let attempt = 0; attempt < 20; attempt += 1) {
            try { process.kill(marker.pid, 0); } catch { break; }
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
        }
      } catch { /* The marker is scoped to this temporary integration run. */ }
    }
    rmSync(projectDirectory, { recursive: true, force: true });
    rmSync(dataDirectory, { recursive: true, force: true });
  });

  writeFileSync(path.join(projectDirectory, 'finish-after-parent-exit.mjs'), [
    "import { writeFileSync } from 'node:fs';",
    'await new Promise((resolve) => setTimeout(resolve, 1_200));',
    "writeFileSync('completed-after-parent-exit.txt', 'done', 'utf8');",
    "process.stdout.write('completed after requesting process exited\\n');",
  ].join('\n'));

  const loaderUrl = pathToFileURL(path.join(root, 'scripts', 'project-terminal-ts-loader.mjs')).href;
  const runnerUrl = pathToFileURL(path.join(root, 'lib', 'agent', 'project-terminal-sandbox.ts')).href;
  const childSource = [
    "import { registerHooks } from 'node:module';",
    'import { resolve } from ' + JSON.stringify(loaderUrl) + ';',
    'registerHooks({ resolve });',
    'const { createProjectTerminalSandboxRunner } = await import(' + JSON.stringify(runnerUrl) + ');',
    'const runner = createProjectTerminalSandboxRunner({ getDataDirectory: () => ' + JSON.stringify(dataDirectory) + ' });',
    'await runner({ command: "node finish-after-parent-exit.mjs", directory: ' + JSON.stringify(projectDirectory) + ' }, {',
    '  id: ' + JSON.stringify(id) + ', label: "parent exit recovery integration", timeoutMs: 30_000, backgroundJobId: ' + JSON.stringify(id) + ',',
    '  onProgress(step) { if (step.started) process.exit(0); },',
    '});',
    'process.exit(12);',
  ].join('\n');
  const requester = spawnSync(process.execPath, ['--input-type=module', '-e', childSource], {
    cwd: root,
    encoding: 'utf8',
    timeout: 45_000,
    windowsHide: true,
  });
  assert.equal(requester.error, undefined, requester.error?.message || requester.stderr);
  assert.equal(requester.status, 0, requester.stderr || requester.stdout || 'The requesting process did not exit after the supervisor started.');

  let finalSnapshot = null;
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    finalSnapshot = await readProjectTerminalSupervisorSnapshot({ id, dataDirectory, root });
    if (finalSnapshot && ['succeeded', 'failed', 'timed_out', 'cancelled', 'unknown'].includes(finalSnapshot.state)) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  assert.equal(finalSnapshot?.state, 'succeeded', finalSnapshot?.error || 'The detached sandbox command did not complete.');
  assert.equal(finalSnapshot?.result?.exitCode, 0);
  assert.match(finalSnapshot?.output.chunks.map((chunk) => chunk.text).join('') || '', /completed after requesting process exited/u);
  assert.equal(readFileSync(markerPath, 'utf8'), 'done');
});
