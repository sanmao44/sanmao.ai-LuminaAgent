import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { createProjectTerminalSupervisorService } = load('./lib/agent/project-terminal-supervisor');
const { acknowledgeProjectTerminalSupervisorJob, projectTerminalSupervisorPaths } = load('./lib/agent/project-terminal-supervisor-client');
const { createProjectTerminalSandboxRunner } = load('./lib/agent/project-terminal-sandbox');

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
