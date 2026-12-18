import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { createProjectTerminalSessionPort } = load('./lib/agent/project-terminal-session');
const { createAgentTerminalApplication } = load('./apps/api/agent-terminal-application');

function makeProject(t) {
  const root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'sanmao-agent-terminal-test-')));
  const project = path.join(root, 'project');
  const tools = path.join(root, 'tools');
  mkdirSync(project);
  mkdirSync(tools);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, project, tools };
}

function fakeRuntime({ warnings = [], outputText = '' } = {}) {
  let rootPath = '';
  let projectPath = '';
  let toolsPath = '';
  let spawnCount = 0;
  let resolveWait;
  const output = new PassThrough();
  const input = new PassThrough();
  const inputs = [];
  input.on('data', (data) => inputs.push(data.toString()));
  const wait = new Promise((resolve) => { resolveWait = resolve; });
  let lastRequest;
  let lastSize;
  let killed = false;
  let disposed = false;
  const handle = {
    output,
    input,
    warnings,
    resize: (size) => { lastSize = size; },
    kill: () => {
      killed = true;
      if (!output.writableEnded) output.end();
      resolveWait({ exitCode: 130, timedOut: false });
    },
    wait: () => wait,
    dispose: () => { disposed = true; },
  };
  return {
    runtime: {
      policy: { filesystem: { getAvailableToolsPolicy: () => ({ readonlyPaths: [toolsPath, rootPath, projectPath] }) } },
      probe: async (request) => { lastRequest = request; return { tier: 'base-container', warnings }; },
      spawnWithPty: async (request, options) => {
        spawnCount += 1;
        lastRequest = request;
        lastSize = options.size;
        if (outputText) output.write(outputText);
        return handle;
      },
    },
    handle,
    inputs,
    getRequest: () => lastRequest,
    getSize: () => lastSize,
    getSpawnCount: () => spawnCount,
    wasKilled: () => killed,
    wasDisposed: () => disposed,
    finish: (exitCode = 0) => {
      if (!output.writableEnded) output.end();
      resolveWait({ exitCode, timedOut: false });
    },
    setPaths: ({ root, project, tools }) => { rootPath = root; projectPath = project; toolsPath = tools; },
  };
}

function createSessionPort(paths, fake) {
  fake.setPaths(paths);
  return createProjectTerminalSessionPort({
    listAuthorizedRoots: () => [paths.project],
    validateDirectory: (directory, roots) => roots.includes(directory)
      ? { ok: true, directory }
      : { ok: false, reason: 'project is not authorized' },
    loadRuntime: async () => fake.runtime,
    getEnvironment: () => ({ PATH: paths.tools, USERPROFILE: paths.root, SESSION_SECRET: 'not inherited' }),
    getNodeVersion: () => 'v26.13.0',
    getPlatform: () => 'linux',
    getTempDirectory: () => paths.root,
  });
}

test('a project terminal starts a PTY inside the validated sandbox, streams output, accepts input, and stops', async (t) => {
  const paths = makeProject(t);
  const fake = fakeRuntime({ outputText: 'ready\r\n' });
  const sessions = createSessionPort(paths, fake);
  const started = await sessions.start({ owner: 'browser-a', directory: paths.project, rows: 24, columns: 80 });

  assert.equal(started.session.state, 'running');
  assert.equal(fake.getRequest().containment.type, 'process');
  assert.equal(fake.getRequest().workingDirectory, paths.project);
  assert.equal(fake.getRequest().command, '/bin/sh -i');
  assert.deepEqual(fake.getSize(), { rows: 24, columns: 80 });
  assert.equal(fake.getRequest().environment.SESSION_SECRET, undefined);
  assert.deepEqual(fake.getRequest().filesystem.readwritePaths.slice(0, 1), [paths.project]);
  assert.ok(fake.getRequest().filesystem.readwritePaths.some((directory) => directory !== paths.project));
  assert.equal(fake.getRequest().network.egress.default, 'deny');
  assert.ok(fake.getRequest().network.egress.allow[0].ports.some((port) => port.port === 443));
  assert.ok(fake.getRequest().filesystem.readonlyPaths.includes(paths.tools));

  await new Promise((resolve) => setImmediate(resolve));
  const read = sessions.read({ owner: 'browser-a', sessionId: started.session.id, after: 0 });
  assert.match(read.output.map((chunk) => chunk.data).join(''), /ready/u);
  assert.equal(sessions.read({ owner: 'browser-b', sessionId: started.session.id, after: 0 }), null);
  assert.equal(sessions.write({ owner: 'browser-b', sessionId: started.session.id, data: 'whoami\r' }), false);
  assert.equal(sessions.write({ owner: 'browser-a', sessionId: started.session.id, data: 'npm test\r' }), true);
  assert.equal(fake.inputs.join(''), 'npm test\r');
  assert.equal(sessions.resize({ owner: 'browser-a', sessionId: started.session.id, rows: 40, columns: 120 }), true);
  assert.deepEqual(fake.getSize(), { rows: 40, columns: 120 });

  const stopped = await sessions.stop({ owner: 'browser-a', sessionId: started.session.id });
  assert.equal(stopped.session.state, 'exited');
  assert.equal(stopped.session.exitCode, 130);
  assert.equal(fake.wasKilled(), true);
  assert.equal(fake.wasDisposed(), true);
});

test('the terminal rejects unselected projects and never starts when sandbox preflight warns', async (t) => {
  const paths = makeProject(t);
  let runtimeLoads = 0;
  const sessions = createProjectTerminalSessionPort({
    listAuthorizedRoots: () => [paths.project],
    validateDirectory: (directory, roots) => roots.includes(directory)
      ? { ok: true, directory }
      : { ok: false, reason: 'project is not authorized' },
    loadRuntime: async () => { runtimeLoads += 1; throw new Error('must not load'); },
    getNodeVersion: () => 'v26.13.0', getPlatform: () => 'linux', getTempDirectory: () => paths.root,
  });
  await assert.rejects(sessions.start({ owner: 'browser-a', directory: paths.tools, rows: 24, columns: 80 }), /authorized/u);
  assert.equal(runtimeLoads, 0);

  const fake = fakeRuntime({ warnings: ['filesystem policy warning'] });
  const warnedSessions = createSessionPort(paths, fake);
  await assert.rejects(warnedSessions.start({ owner: 'browser-a', directory: paths.project, rows: 24, columns: 80 }), /沙箱/u);
  assert.equal(fake.getSpawnCount(), 0);
});

test('the Agent terminal application requires a selected project and maps missing sessions to 404', async (t) => {
  const paths = makeProject(t);
  const calls = [];
  const application = createAgentTerminalApplication({
    sessions: {
      start: async (input) => { calls.push(['start', input]); return { session: { id: '00000000-0000-4000-8000-000000000001' } }; },
      read: () => null,
      write: () => false,
      resize: () => false,
      stop: async () => null,
    },
    projectTerminal: {
      listAuthorizedRoots: () => [paths.project],
      validateDirectory: (directory, roots) => roots.includes(directory) ? { ok: true, directory } : { ok: false, reason: 'invalid' },
    },
    listProjects: () => [paths.project],
  });

  await assert.rejects(application.start({ owner: 'browser-a', directory: paths.tools, rows: 24, columns: 80 }),
    (error) => error?.status === 403);
  assert.equal(calls.length, 0);
  await application.start({ owner: 'browser-a', directory: paths.project, rows: 24, columns: 80 });
  assert.equal(calls[0][1].owner, 'browser-a');
  assert.throws(() => application.read({ owner: 'browser-a', sessionId: '00000000-0000-4000-8000-000000000001', after: 0 }),
    (error) => error?.status === 404);
});

test('terminal output retention is bounded and reports when older output was dropped', async (t) => {
  const paths = makeProject(t);
  const fake = fakeRuntime();
  const sessions = createSessionPort(paths, fake);
  const started = await sessions.start({ owner: 'browser-a', directory: paths.project, rows: 24, columns: 80 });
  fake.handle.output.write(Buffer.alloc(600 * 1024, 120));
  const read = sessions.read({ owner: 'browser-a', sessionId: started.session.id, after: 0 });
  const retainedBytes = read.output.reduce((total, chunk) => total + Buffer.byteLength(chunk.data), 0);
  assert.equal(read.outputTruncated, true);
  assert.ok(retainedBytes <= 512 * 1024);
  fake.finish();
  await new Promise((resolve) => setImmediate(resolve));
});

test('MXC integration opens a real interactive shell inside the selected project', {
  skip: process.env.SANMAO_RUN_TERMINAL_SESSION_INTEGRATION !== '1',
}, async (t) => {
  const paths = makeProject(t);
  const sessions = createProjectTerminalSessionPort({
    listAuthorizedRoots: () => [paths.project],
    validateDirectory: (directory, roots) => roots.includes(directory)
      ? { ok: true, directory }
      : { ok: false, reason: 'project is not authorized' },
  });
  const owner = 'terminal-integration';
  const started = await sessions.start({ owner, directory: paths.project, rows: 24, columns: 80 });
  t.after(() => sessions.stop({ owner, sessionId: started.session.id }));
  const command = process.platform === 'win32'
    ? "Write-Output 'SANMAO_TERMINAL_PTY_OK'\r"
    : "printf 'SANMAO_TERMINAL_PTY_OK\\n'\r";
  assert.equal(sessions.write({ owner, sessionId: started.session.id, data: command }), true);

  let output = '';
  for (let attempt = 0; attempt < 40 && !output.includes('SANMAO_TERMINAL_PTY_OK'); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    const snapshot = sessions.read({ owner, sessionId: started.session.id, after: 0 });
    output = snapshot?.output.map((chunk) => chunk.data).join('') || '';
  }
  assert.match(output, /SANMAO_TERMINAL_PTY_OK/u);
  const stopped = await sessions.stop({ owner, sessionId: started.session.id });
  assert.equal(stopped.session.state, 'exited');
});
