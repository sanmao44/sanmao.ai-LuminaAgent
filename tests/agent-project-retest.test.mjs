import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';
import { expireAgentRunLease } from './agent-run-restart-fixture.mjs';

const root = await realpath(await mkdtemp(join(tmpdir(), 'sanmao-project-retest-')));
const previous = process.env.SANMAO_DATA_DIR;
process.env.SANMAO_DATA_DIR = join(root, 'data');
test.after(async () => {
  if (previous === undefined) delete process.env.SANMAO_DATA_DIR;
  else process.env.SANMAO_DATA_DIR = previous;
  await rm(root, { recursive: true, force: true, maxRetries: 5 });
});
const load = createTsRequire(process.cwd());
const original = load('./apps/api/agent-assistant-runs');
const restored = createTsRequire(process.cwd())('./apps/api/agent-assistant-runs');
const { requestedProjectCheck } = load('./packages/agent-core/project-retest');
const { runProjectRetest, trackProjectRetest } = load('./apps/api/agent-project-retest');
const { fingerprintRetestProject } = load('./lib/agent/project-retest-fingerprint');
const owner = 'fixture';
const content = '修复加法并运行 node check.cjs 检查结果。';
const summary = { passed: [], pending: ['verify'], pendingRetests: 1, verifiedReadbacks: 0, pendingReadbacks: 0, unconfirmed: false };

test('only a single explicit standalone check can be proposed, not a command fragment or compound delivery', () => {
  assert.equal(requestedProjectCheck(content, 'node check.cjs'), 'check.cjs');
  assert.equal(requestedProjectCheck('Fix sum and run `node validate.mjs`.', 'node validate.mjs'), 'validate.mjs');
  for (const value of ['node check.cjs --write', 'node ../check.cjs', 'node check.js && npm test', 'node -e 1', 'npm test', 'node repair.js']) {
    assert.equal(requestedProjectCheck(`修复后运行 ${value}`, value), undefined);
  }
  for (const text of ['不要' + content, '修复并运行 node check.cjs --all', '修复并运行 node check.cjs positional', '修复后运行 node check.cjs && npm test', content + '同时提交报告', content + content]) {
    assert.equal(requestedProjectCheck(text, 'node check.cjs'), undefined);
  }
});

test('fingerprint fails closed for unsupported dependencies, oversized files and cancellation', async () => {
  const dir = await mkdtemp(join(root, 'bounds-'));
  const stamp = signal => fingerprintRetestProject(dir, 'check.cjs', signal || new AbortController().signal);
  await writeFile(join(dir, 'check.cjs'), 'check');
  assert.ok(await stamp());
  assert.equal(await stamp(AbortSignal.abort()), null);
  await writeFile(join(dir, 'huge.txt'), Buffer.alloc(2 * 1024 ** 2));
  assert.equal(await stamp(), null);
  await rm(join(dir, 'huge.txt'));
  await writeFile(join(dir, '.unknown'), 'hidden');
  assert.equal(await stamp(), null);
});

for (const mode of ['success', 'changed', 'changed-script', 'revoked', 'drift-during-test', 'no-proof', 'unknown', 'extra-condition', 'steered', 'later-read', 'unfinished']) {
  test(`managed project restart: ${mode}`, { timeout: 15_000 }, async () => {
    const directory = await mkdtemp(join(root, 'project-'));
    const script = join(directory, 'check.cjs');
    const code = join(directory, 'sum.cjs');
    await writeFile(script, 'original');
    await writeFile(code, 'wrong');
    const runId = `retest-${mode}`;
    let granted = true;
    const port = { authorize: async dir => granted && dir === directory, fingerprint: fingerprintRetestProject };
    const hold = Promise.withResolvers();
    const started = Promise.withResolvers();
    const body = { projectDirectory: directory, messages: [{ role: 'user', content }], ...(mode === 'extra-condition' ? { acceptanceCriteria: ['other work'] } : {}) };
    await original.startAgentAssistantRun({ body, signal: new AbortController().signal }, runId, owner, async (_, execution) => {
      started.resolve(execution);
      await hold.promise;
      return { kind: 'json', body: { message: 'late original' } };
    });
    try {
      const execution = await started.promise;
      const tracker = trackProjectRetest(port, directory, content, execution);
      const checkpoint = (id, phase, outcome, toolName = 'project_terminal') => execution.checkpoint({
        checkpoint: { phase, toolCallId: id, toolName, replay: 'manual', outcome, outputDigest: 'a'.repeat(64) },
        completedToolCall: outcome === 'completed',
      });
      await tracker.beforeTool('project_terminal', 'first', JSON.stringify({ command: 'node check.cjs' }));
      await checkpoint('first', 'before_tool', 'unknown');
      await checkpoint('first', 'after_tool', 'failed');
      await tracker.beforeTool('project_terminal', 'repair', JSON.stringify({ command: 'node repair.cjs' }));
      await checkpoint('repair', 'before_tool', 'unknown');
      await writeFile(code, 'fixed');
      await checkpoint('repair', 'after_tool', 'completed');
      await tracker.save({ ...summary, unconfirmed: mode === 'unknown' }, 'repair', mode === 'no-proof' ? undefined : 'first');
      if (mode === 'steered') assert.ok((await original.steerAgentAssistantRun(owner, runId, 'new', 'more work')).ok);
      if (mode === 'later-read') await checkpoint('read', 'after_tool', 'completed', 'read_file');
      if (mode === 'unfinished') await checkpoint('new', 'before_tool', 'unknown');
      await expireAgentRunLease(join(root, 'data'), runId);
      const interrupted = await restored.readAgentAssistantRun(owner, runId);
      assert.equal(interrupted.run.state, 'interrupted');
      assert.doesNotMatch(JSON.stringify(interrupted), /projectSha256|scriptSha256|repairOutputDigest|repairCallId|"projectRetest"/);
      let models = 0;
      const model = async () => { models++; throw new Error('unexpected model invocation'); };
      const terminalCalls = [];
      const terminal = {
        listAuthorizedRoots: () => [directory], validateDirectory: () => ({ ok: true, directory }),
        async run(request, options) {
          terminalCalls.push([request.directory, request.command, options.readOnly]);
          if (mode === 'drift-during-test') await writeFile(code, 'changed again');
          return { ...request, exitCode: 0, stdout: '', stderr: '', durationMs: 1, timedOut: false, cancelled: false, outputTruncated: false };
        },
      };
      const resume = () => restored.resumeInterruptedAgentAssistantRun(owner, runId, model, undefined,
        (proof, control) => runProjectRetest(proof, control, port, terminal));
      assert.equal((await restored.resumeInterruptedAgentAssistantRun(owner, runId, model)).status, 409);
      if (['no-proof','unknown','extra-condition','steered','later-read','unfinished'].includes(mode)) {
        assert.equal(interrupted.run.recovery, 'needs_review');
        assert.equal(interrupted.run.projectRetestAvailable, undefined);
        assert.equal((await resume()).status, 409);
        assert.equal(models, 0);
        assert.deepEqual(terminalCalls, []);
        return;
      }
      assert.equal(interrupted.run.recovery, 'safe_to_continue');
      assert.equal(interrupted.run.projectRetestAvailable, true);
      if (mode === 'changed') await writeFile(code, 'changed');
      if (mode === 'changed-script') await writeFile(script, 'replacement');
      if (mode === 'revoked') granted = false;
      const attempts = await Promise.all([resume(), resume()]);
      assert.equal(attempts.filter(result => result.ok).length, 1);
      assert.equal(attempts.filter(result => result.status === 409).length, 1);
      const passed = mode === 'success';
      let final;
      for (let i = 0; i < 250; i++) {
        final = await restored.readAgentAssistantRun(owner, runId);
        if (final.run.state !== 'running') break;
        await delay(10);
      }
      assert.equal(final.run.state, passed ? 'succeeded' : 'failed');
      assert.equal(final.run.projectRetestAvailable, undefined);
      assert.equal(final.result.verificationGap, passed ? undefined : 'retest');
      if (passed) assert.deepEqual(final.run.verificationSummary.passed, ['verify']);
      assert.equal(models, 0);
      assert.deepEqual(terminalCalls, passed || mode === 'drift-during-test' ? [[directory, 'node check.cjs', true]] : []);
      assert.equal((await resume()).status, 409);
      assert.equal((await original.readAgentAssistantRun(owner, runId)).run.state, final.run.state);
      await assert.rejects(checkpoint('late', 'before_tool', 'unknown'), /STALE/);
      assert.deepEqual((await restored.readAgentAssistantRun(owner, runId)).result, final.result);
    } finally {
      hold.resolve();
      await delay(25);
    }
  });
}

for (const mode of ['success', 'changed', 'revoked']) {
  test(`host restart automatically completes only a still-safe project retest: ${mode}`, { timeout: 15_000 }, async () => {
    const directory = await mkdtemp(join(root, 'auto-project-'));
    const script = join(directory, 'check.cjs');
    const code = join(directory, 'sum.cjs');
    await writeFile(script, 'original');
    await writeFile(code, 'wrong');
    const runId = `auto-retest-${mode}`;
    let granted = true;
    const port = { authorize: async dir => granted && dir === directory, fingerprint: fingerprintRetestProject };
    const hold = Promise.withResolvers();
    const started = Promise.withResolvers();
    await original.startAgentAssistantRun({
      body: { projectDirectory: directory, messages: [{ role: 'user', content }] },
      signal: new AbortController().signal,
    }, runId, owner, async (_, execution) => {
      started.resolve(execution);
      await hold.promise;
      return { kind: 'json', body: { message: 'late original' } };
    });
    try {
      const execution = await started.promise;
      const tracker = trackProjectRetest(port, directory, content, execution);
      const checkpoint = (id, phase, outcome) => execution.checkpoint({
        checkpoint: { phase, toolCallId: id, toolName: 'project_terminal', replay: 'manual', outcome, outputDigest: 'a'.repeat(64) },
        completedToolCall: outcome === 'completed',
      });
      await tracker.beforeTool('project_terminal', 'first', JSON.stringify({ command: 'node check.cjs' }));
      await checkpoint('first', 'before_tool', 'unknown');
      await checkpoint('first', 'after_tool', 'failed');
      await tracker.beforeTool('project_terminal', 'repair', JSON.stringify({ command: 'node repair.cjs' }));
      await checkpoint('repair', 'before_tool', 'unknown');
      await writeFile(code, 'fixed');
      await checkpoint('repair', 'after_tool', 'completed');
      await tracker.save(summary, 'repair', 'first');
      await expireAgentRunLease(join(root, 'data'), runId);
      if (mode === 'changed') await writeFile(code, 'changed');
      if (mode === 'revoked') granted = false;

      let models = 0;
      const terminalCalls = [];
      const terminal = {
        listAuthorizedRoots: () => granted ? [directory] : [],
        validateDirectory: () => granted ? { ok: true, directory } : { ok: false },
        async run(request, options) {
          terminalCalls.push([request.directory, request.command, options.readOnly]);
          return { ...request, exitCode: 0, stdout: '', stderr: '', durationMs: 1, timedOut: false, cancelled: false, outputTruncated: false };
        },
      };
      const reconciled = await restored.reconcileInterruptedAgentAssistantRuns(
        undefined,
        async () => { models += 1; throw new Error('automatic retest must not invoke a model'); },
        (proof, control) => runProjectRetest(proof, control, port, terminal),
      );
      assert.equal(reconciled.resumed, 1);
      assert.equal(reconciled.failed, 0);
      let final;
      for (let i = 0; i < 250; i++) {
        final = await restored.readAgentAssistantRun(owner, runId);
        if (final.run.state !== 'running') break;
        await delay(10);
      }
      const passed = mode === 'success';
      assert.equal(final.run.state, passed ? 'succeeded' : 'failed');
      assert.equal(final.result.verificationGap, passed ? undefined : 'retest');
      assert.equal(models, 0);
      assert.deepEqual(terminalCalls, passed ? [[directory, 'node check.cjs', true]] : []);
      assert.equal((await restored.reconcileInterruptedAgentAssistantRuns(undefined, async () => {},
        (proof, control) => runProjectRetest(proof, control, port, terminal))).resumed, 0);
    } finally {
      hold.resolve();
      await delay(25);
    }
  });
}
