#!/usr/bin/env node
/**
 * From the repository root, set SANMAO_QA_DIST_DIR=.next-agent-performance-20261213-qa,
 * then run `npm run build` and `node scripts/smoke-agent-project-retest.mjs`.
 * Add --ui and set HYPERFRAMES_BROWSER_PATH for a real Chromium run.
 * Pass --mcp for an interrupted, real HTTP plugin submission and read-only restart.
 * Combine with --ui to test automatic readback, plus --outage for recovery after reload.
 * Starts and kills only its own Next process; all work orders, storage and
 * provider responses are synthetic. Keeps its temporary evidence for review.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { access, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { expireAgentRunLease } from '../tests/agent-run-restart-fixture.mjs';
const cwd = process.cwd();
const dist = process.env.SANMAO_QA_DIST_DIR || '.next-agent-performance-20261213-qa';
const buildId = (await readFile(join(cwd, dist, 'BUILD_ID'), 'utf8')).trim();
const fixture = await realpath(await mkdtemp(join(tmpdir(), 'sanmao-project-delivery-qa-')));
const dataDir = join(fixture, 'data');
const imageDir = join(fixture, 'images');
const appLog = createWriteStream(join(fixture, 'next-start.log'));
const mockErrors = [];
const textElement = (text) => ({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] });
function send(response, data, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(data));
}


const ui = process.argv.includes('--ui');
const jobFixture = process.argv.includes('--mcp') ? (await import('./smoke-agent-remote-job.mjs')).remoteJobFixture() : undefined;
const availableProjects = jobFixture ? [] : ui ? ['auto', 'approval', 'reject'] : ['omit', 'comply', 'interrupt', 'modified', 'revoked'];
const selectedScenarios = process.argv.find(argument => argument.startsWith('--scenario='))?.slice('--scenario='.length)
  .split(',').filter(Boolean) || [];
if (selectedScenarios.some((scenario, index) => !availableProjects.includes(scenario) || selectedScenarios.indexOf(scenario) !== index)) {
  throw new Error('Unsupported or duplicate project retest scenario.');
}
const projects = selectedScenarios.length ? selectedScenarios : availableProjects;
const projectRoot = scenario => join(fixture, 'proj-' + scenario);
const source = 'module.exports = (a,b) => a - b;\n';
const fixed = 'module.exports = (a,b) => a + b;\n';
// After a repair, a platform-initiated retest must not be able to write to the project.
const check = `const sum = require('./sum.cjs'); const assert = require('node:assert/strict');
assert.equal(sum(4,2),6); assert.equal(sum(-7, 7), 0);`;
const liveCheck = `const sum = require('./sum.cjs');
console.log('TAP version 13'); console.log('fixture-private-line'); console.log('TOKEN=do-not-display');
setTimeout(() => console.log('ok 1 - private-title'), 1600);
setTimeout(() => {
  const pass = sum(4,2) === 6;
  console.log((pass ? 'ok' : 'not ok') + ' 2 - result');
  console.log('# tests 2'); console.log('# pass ' + (pass ? 2 : 1)); console.log('# fail ' + (pass ? 0 : 1));
  process.exitCode = pass ? 0 : 1;
}, 4300);`;
const probe = `assert.throws(() => require('node:fs').writeFileSync('unexpected-write.txt', 'failure'));`;
await mkdir(join(dataDir, 'mcp'), { recursive: true });
for (const scenario of projects) {
  const dir = projectRoot(scenario);
  await mkdir(dir);
  await writeFile(join(dir, 'sum.cjs'), source);
  await writeFile(join(dir, 'check.cjs'), ui ? liveCheck : check + (scenario === 'comply' ? '' : probe));
  await writeFile(join(dir, 'repair.cjs'), `const fs = require('node:fs'); fs.writeFileSync('sum.cjs', ${JSON.stringify(fixed)}); fs.appendFileSync('fix-count.txt', '1');`);
}
await writeFile(join(dataDir, 'mcp', 'filesystem-roots.json'), JSON.stringify({
  version: 2, roots: projects.map(name => ({ path: projectRoot(name), write: true })),
}));
const call = (id, command) => ({ type: 'function_call', call_id: id, name: 'project_terminal', arguments: JSON.stringify({ command }) });
let mode, prompted, count, held;
const restart = () => ['interrupt', 'modified', 'revoked'].includes(mode);
const provider = createServer(async (request, response) => {
  try {
    assert.equal(request.method, 'POST');
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (jobFixture) return jobFixture.handle(request.url, body, response, send);
    assert.equal(request.url, '/responses');
    const incoming = JSON.stringify(body.input);
    const terminal = body.tools?.some(tool => tool.name === 'project_terminal' || tool.function?.name === 'project_terminal');
    const receipt = id => body.input.find(item => item.type === 'function_call_output' && item.call_id === id);
    let output;
    assert.ok(++count <= 9, 'loop unexpectedly long');
    if (incoming.includes('只判断当前用户的请求模式')) {
      output = [textElement(JSON.stringify({ mode: 'execute', deliverable: 'TEXT', operation: 'edit', toolExecutionRequired: true,
        requiredCapabilities: ['mcp'], requestedScope: { target: 'project' }, constraints: [], acceptanceCriteria: ['运行原始检查'],
        budgetProfile: 'balanced', ambiguities: [], confidence: 'high', reason: 'fixture' }))];
    } else if (ui && receipt('qa-diagnose') && !receipt('qa-repair')) {
      assert.equal(JSON.parse(receipt('qa-diagnose').output).exitCode, 0);
      output = [call('qa-repair', 'node repair.cjs')];
    } else if (receipt('qa-retest')) {
      assert.equal(JSON.parse(receipt('qa-retest').output).exitCode, 0);
      output = [textElement('重新执行检查后通过。')];
    } else if (receipt('qa-repair')) {
      assert.equal(JSON.parse(receipt('qa-repair').output).exitCode, 0);
      if (incoming.includes('只复测已定位')) prompted = true;
      if (restart() && prompted) { held = true; return; }
      const recheck = ui && body.input.find(item => item.type === 'function_call_output' && item.call_id?.startsWith('retest_'));
      if (recheck) {
        assert.equal(JSON.parse(recheck.output).exitCode, 0);
        output = [textElement('重新执行检查后通过。')];
      } else output = mode === 'auto' || (prompted && mode === 'comply')
        ? [call('qa-retest', 'node check.cjs')] : [textElement('所有检查均已成功，可以交付。')];
    } else if (receipt('qa-first')) {
      assert.equal(JSON.parse(receipt('qa-first').output).exitCode, 1);
      assert.ok(terminal, 'repair terminal not offered');
      output = mode === 'approval' ? [call('qa-diagnose', 'node --version')] : [call('qa-repair', 'node repair.cjs')];
    } else output = terminal ? [call('qa-first', 'node check.cjs')] : [textElement('我先运行实际检查。')];
    const payload = { object: 'response', model: 'deepseek-flash', status: 'completed', output, usage: { input_tokens: 11, output_tokens: 9, total_tokens: 20 } };
    if (body.stream) {
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      response.end(`data: ${JSON.stringify({ type: 'response.completed', response: payload })}\n\n`);
    } else send(response, payload);
  } catch (error) {
    mockErrors.push(error.name);
    if (!response.headersSent) send(response, { error: 'fixture mismatch' }, 500);
    else response.end();
  }
});
provider.listen(0, '127.0.0.1');
await once(provider, 'listening');
const providerUrl = `http://127.0.0.1:${provider.address().port}`;
if (jobFixture) await jobFixture.configure(dataDir, providerUrl);
const reservation = createServer();
reservation.listen(0, '127.0.0.1');
await once(reservation, 'listening');
const port = reservation.address().port;
await new Promise((resolve) => reservation.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const guard = join(fixture, 'loopback-only.mjs');
await writeFile(guard, `const realFetch = globalThis.fetch; globalThis.fetch = (input, options) => {
  const url = new URL(typeof input === 'string' ? input : input.url || input.href);
  if (url.origin !== ${JSON.stringify(providerUrl)}) throw new Error('QA blocked all non-fixture outbound fetch');
  return realFetch(input, { ...options, redirect: 'error' });
};`);
function startApp() {
  const child = spawn(process.execPath, ['--import', pathToFileURL(guard).href, join(cwd, 'node_modules', 'next', 'dist', 'bin', 'next'), 'start', '-H', '127.0.0.1', '-p', String(port)], {
    cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env,
      SANMAO_LIFECYCLE: ui ? '1' : '0', SANMAO_QA_DIST_DIR: dist, SANMAO_DATA_DIR: dataDir, SANMAO_PROVIDER_CONFIG_DIR: join(fixture, 'config'),
      SANMAO_MEDIA_ROOT: join(fixture, 'media'), SANMAO_IMAGE_STORAGE_PATH: imageDir, SANMAO_MEDIA_LIBRARY_COPY: '0',
      SANMAO_ADMIN_PASSWORD: '', ANYSEARCH_API_KEY: 'synthetic-local-test', QIANFAN_API_KEY: '', SANMAO_NETWORK_MODE: 'local', NEXT_TELEMETRY_DISABLED: '1', NO_PROXY: '127.0.0.1,localhost',
    },
  });
  child.stdout.pipe(appLog, { end: false });
  child.stderr.pipe(appLog, { end: false });
  return { child, done: once(child, 'exit') };
}
async function http(path, body, status = 200, method = body ? 'POST' : 'GET', extraHeaders = {}) {
  const response = await fetch(origin + path, { method, ...(body ? { body: JSON.stringify(body) } : {}),
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...extraHeaders }, signal: AbortSignal.timeout(10_000),
  });
  const data = await response.json();
  assert.equal(response.status, status, `${method} ${path}: ${data.run?.state || '-'}`);
  return data;
}
async function poll(fn, predicate, label, timeout = 20_000) {
  let value;
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    value = await fn();
    if (predicate(value)) return value;
    await wait(75);
  }
  assert.fail(`${label}; last state=${value?.run?.state || 'missing'} mock_errors=${JSON.stringify(mockErrors)}`);
}
const runPath = (id) => `/api/agent/runs/${id}/execution`;
const ready = () => poll(async () => { try { return await http('/api/state'); } catch (e) { if (!(e instanceof TypeError)) throw e; return null; } }, Boolean, 'Next server did not become ready');
let { child, done } = startApp();
async function restartOwnedApp(prepareRestart) {
  const previousPid = child.pid;
  assert.equal(child.kill('SIGKILL'), true);
  await Promise.race([done, wait(6_000, null, { ref: false }).then(() => { throw new Error('owned process still running'); })]);
  await prepareRestart?.();
  ({ child, done } = startApp());
  await ready();
  assert.notEqual(previousPid, child.pid);
}
try {
  assert.equal((await ready()).providers.length, 0, 'must not load user providers');
  const chat = await http('/api/providers', { platform: 'deepseek', name: 'Loopback Chat', baseUrl: providerUrl, responsesPath: providerUrl + '/responses', apiKey: 'local-fixture' });
  assert.equal(chat.state.providers.find(({ id }) => id === chat.id)?.responsesPath, providerUrl + '/responses');
  const { model } = await http(`/api/providers/${chat.id}/models`, { rawId: 'deepseek-flash', kind: 'chat', displayName: 'Fixture Chat' });
  await http(`/api/models/${model.id}`, { published: true, enabled: true }, 200, 'PATCH');
  console.log(`BUILD_ID=${buildId} DATA_PROFILE=isolated PROVIDERS=loopback`);


  await http('/api/settings', { agentModelId: model.id, mcpApprovalPolicy: 'full' }, 200, 'PATCH');
  if (ui) await http('/api/onboarding', {});
  if (jobFixture) {
    await jobFixture.run({ http, poll, model, runPath, restartOwnedApp, ui, origin, fixture, outage: process.argv.includes('--outage') });
    assert.deepEqual(mockErrors, []);
  }
  for (const scenario of projects) {
    mode = scenario;
    count = 0;
    prompted = held = false;
    const projectDirectory = projectRoot(mode);
    const runId = 'qa-project-verify-' + mode;
    const brief = '在当前项目里修复加法代码。请用命令行运行 node check.cjs 验证结果，若失败，依据报错修复并重新验证。';
    if (ui) {
      const { checkTerminalUi } = await import('./smoke-agent-terminal-ui.mjs');
      await http('/api/settings', { mcpApprovalPolicy: mode === 'auto' ? 'full' : 'always' }, 200, 'PATCH');
      await checkTerminalUi({ origin, mode, brief, projectDirectory, fixture });
      assert.equal(mockErrors.length, 0);
      continue;
    }
    await http('/api/agent', { model: model.id, webMode: 'off', managedRun: true, runId, projectDirectory, messages: [{ role: 'user', content: brief }] }, 202);
    let before;
    if (restart()) {
      await poll(() => held, Boolean, 'missing pending recheck', 80_000);
      const pending = await http(runPath(runId));
      assert.equal(pending.run.state, 'running');
      assert.equal(pending.run.verificationSummary.pendingRetests, 1);
      assert.deepEqual(pending.run.verificationSummary.pending, ['verify']);
      assert.equal(pending.run.checkpoint.phase, 'after_tool');
      assert.equal(pending.run.checkpoint.replay, 'manual');
      before = count;
      await restartOwnedApp(async () => {
        await expireAgentRunLease(dataDir, runId);
        if (mode === 'modified') await writeFile(join(projectDirectory, 'sum.cjs'), source);
        if (mode === 'revoked') {
          const rootsPath = join(dataDir, 'mcp', 'filesystem-roots.json');
          const registry = JSON.parse(await readFile(rootsPath, 'utf8'));
          registry.roots = registry.roots.filter(root => root.path !== projectDirectory);
          await writeFile(rootsPath, JSON.stringify(registry));
        }
      });
    }
    const final = await poll(() => http(runPath(runId)), data => ['succeeded', 'failed', 'cancelled'].includes(data.run.state), 'project run did not settle', 100_000);
    const result = final.result;
    const exits = (final.commandSteps || []).filter(step => step.kind === undefined).map(step => step.exitCode);
    console.log(JSON.stringify({ scenario, state: final.run.state, gap: result?.verificationGap, exits, prompted, modelCalls: count,
      modelCallsOnResume: restart() ? count - before : undefined, mockErrors: mockErrors.length }));
    assert.equal(mockErrors.length, 0);
    assert.ok(prompted, 'runtime must request a retest after premature completion');
    assert.equal(await readFile(join(projectDirectory, 'sum.cjs'), 'utf8'), mode === 'modified' ? source : fixed);
    assert.equal(await readFile(join(projectDirectory, 'check.cjs'), 'utf8'), check + (mode === 'comply' ? '' : probe));
    assert.equal(await readFile(join(projectDirectory, 'fix-count.txt'), 'utf8'), '1', 'a successful repair cannot be replayed');
    await assert.rejects(access(join(projectDirectory, 'unexpected-write.txt')), { code: 'ENOENT' });
    if (restart()) assert.equal(count, before);
    if (mode === 'modified' || mode === 'revoked') {
      assert.equal(final.run.state, 'failed');
      assert.equal(result.verificationGap, 'retest');
      assert.deepEqual(exits, [1, 0]);
    } else {
      assert.equal(final.run.state, 'succeeded');
      assert.equal(result.verificationGap, undefined);
      assert.equal(final.run.verificationSummary.pendingRetests, 0);
      assert.deepEqual(final.run.verificationSummary.passed, ['verify']);
      assert.deepEqual(exits, [1, 0, 0]);
      assert.match(result.message, mode === 'comply' ? /重新执行检查后通过/ : /只读沙箱.*退出码为 0/);
    }
  }
  console.log('QA_RESULT=PASS');
} finally {
  console.log('OWNED_NEXT_EXIT_BEFORE_CLEANUP=' + JSON.stringify({ exitCode: child.exitCode, signalCode: child.signalCode }));
  if (child.exitCode === null && child.signalCode === null) child.kill();
  await Promise.race([done, wait(3_000, null, { ref: false })]);
  provider.closeAllConnections();
  await new Promise((resolve) => provider.close(resolve));
  appLog.end();
  console.log('NEXT_LOG=' + join(fixture, 'next-start.log'));
}
