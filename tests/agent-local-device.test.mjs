import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { createTsRequireSuite } from './ts-require.mjs';

const previous = process.env.SANMAO_DATA_DIR;
const data = await mkdtemp(path.join(os.tmpdir(), 'device-run-test-'));
process.env.SANMAO_DATA_DIR = data;
test.after(async () => {
  if (previous === undefined) delete process.env.SANMAO_DATA_DIR;
  else process.env.SANMAO_DATA_DIR = previous;
  await rm(data, { recursive: true, force: true, maxRetries: 4 });
});
const make = createTsRequireSuite();
function modules() {
  const load = make(process.cwd(), {
    '@/apps/api/agent-composition': { createAgentRuntimeObserver: () => ({ emit: () => {} }) },
    '@/lib/agent/hyperframes': {},
    '@/lib/providers': { chatCompletion: () => assert.fail('No model needed') },
    '@/lib/agent/local-device': { localDevicePort: null },
  });
  return { ...load('./apps/api/agent-assistant-runs'), ...load('./apps/api/agent-approval-continuation'),
    ...load('./apps/api/agent-local-device'), ...load('./lib/agent/approval') };
}
const app = modules();
const owner = 'session-one';
const local = { origin: 'http://localhost:3210', owner };
const select = make(process.cwd())('./packages/agent-core/local-device-request').selectLocalDeviceRequest;
const install = select('请帮我下载哔哩哔哩的桌面版应用，并安装到电脑上。');
const signal = new AbortController().signal;
const result = (body) => ({ kind: 'json', body });
async function settled(runId) {
  for (let i = 0; i < 200; i++) {
    const run = await app.readAgentAssistantRun(owner, runId);
    if (run.run.state !== 'running') return run;
    await wait(10);
  }
  assert.fail('run not settled');
}

test('device routing is direct, bounded, and independent of web search and prior turns', () => {
  assert.deepEqual(install, { kind: 'package', packageId: 'Bilibili.Bilibili', install: true });
  for (const [text, drive] of [['电脑C盘还有多少存储空间？','C'], ['查一下我的D盘剩余空间','D'], ['how much free space is on my E drive?', 'E'], ['系统盘还有多少空间', undefined]]) {
    assert.deepEqual(select(text), { kind: 'disk', drive }, text);
  }
  assert.deepEqual(select('我电脑的内存还有多少'), { kind: 'system', detail: 'memory' });
  assert.equal(select('本机 CPU 型号').detail, 'cpu');
  assert.equal(select('安装 VS Code').packageId, 'Microsoft.VisualStudioCode');
  assert.equal(select('查询微信版本').install, false);
  assert.equal(select('Is 7zip installed?').install, false);
  assert.equal(select('帮我安装桌面版微信').install, true);
  for (const text of ['不要安装微信','如何安装微信','举例：安装微信','转述“安装微信”','下载哔哩哔哩的视频','下载 https://bilibili.com/video/x',
    '从网站下载并安装微信','安装微信和QQ','清理C盘并查看空间','请帮我装 foo.exe','装个浏览器','内存是什么','安装微信;shutdown',
    '安装微信\n和QQ','请搜索电脑C盘还有多少存储空间？','如何查询C盘空间','install git --custom xyz','下载 GitHub 技能']) assert.equal(select(text), undefined, text);
});

test('exact package receipts reject unknown, mislabeled, truncated and ambiguous versions', () => {
  const { readExactPackageVersion: parse } = make(process.cwd())('./lib/agent/local-device');
  const id = 'Bilibili.Bilibili';
  const row = `哔哩哔哩 ${id} 1.2.3 winget`;
  assert.equal(parse(id, { code: 0, output: row }), '1.2.3');
  assert.equal(parse(id, { code: 0x8a150014, output: '' }), null);
  for (const output of ['foo 1.0', `${id} unknown`, `${row}\n${row}`, `${id} 1.2…`]) assert.throws(() => parse(id, { code: 0, output }));
  assert.throws(() => parse(id, { code: 2, output: row }));
  assert.throws(() => app.setToolApprovalPolicy('native:device_install', 'always_allow'));
});

for (const scenario of ['success', 'reject', 'changed', 'already', 'concurrent', 'revoked', 'unknown', 'mismatch', 'failure', 'cancel', 'no-readback']) {
  test(`managed software request: ${scenario}`, async () => {
    const runId = 'device-install-' + scenario;
    const events = [];
    const controller = new AbortController();
    let reads = 0;
    const port = {
      async inspect(id) {
        assert.equal(id, install.packageId);
        events.push('read');
        reads++;
        if (reads === 3 && scenario === 'no-readback') throw new Error('private-install-detail');
        const installed = scenario === 'already' || reads === 3 && scenario !== 'failure';
        return { available: reads === 2 && scenario === 'changed' ? '2.0' : '1.0', installed: installed ? (scenario === 'mismatch' ? '2.0' : '1.0') : null };
      },
      async install(id, version) {
        assert.equal(id, install.packageId);
        assert.equal(version, '1.0');
        events.push('install');
        assert.equal((await app.readAgentAssistantRun(owner, runId)).run.state, 'executing_approval');
        if (scenario === 'cancel') controller.abort();
        return scenario === 'unknown' ? 'unknown' : scenario === 'failure' ? 'failed' : 'completed';
      },
    };
    await app.startAgentAssistantRun({ body: {}, signal }, runId, owner, async (_, execution) => result(await app.runDeviceTurn(install,
      { port, signal, binding: local, runId: execution.runId, onStep: execution.recordCommandStep })));
    const initial = await settled(runId);
    assert.deepEqual(events, ['read']);
    if (scenario === 'already') return assert.equal(initial.run.state, 'succeeded');
    assert.equal(initial.run.state, 'waiting_for_approval');
    assert.equal(initial.run.checkpoint.replay, 'manual');
    assert.equal(initial.result.approval.calls[0].operation.packageId, install.packageId);
    assert.doesNotMatch(JSON.stringify(initial), /session-one|localhost|binding/);
    const id = initial.result.approval.id;
    const request = { id, action: scenario === 'reject' ? 'reject' : 'approve', signal: controller.signal, owner, admin: true, local };
    const restarted = scenario === 'success' ? modules() : app;
    const decide = input => restarted.resumeAssistantApproval(input, port);
    assert.equal((await decide({ ...request, local: null })).status, 403);
    assert.equal((await decide({ ...request, owner: 'other' })).status, 409);
    assert.ok(app.readApproval(id));
    if (scenario === 'revoked') app.setToolApprovalPolicy('native:device_install', 'block');
    try {
      const attempts = await Promise.all([decide(request), ...(scenario === 'concurrent' ? [decide(request)] : [])]);
      assert.equal(attempts.filter(v => v.status === 200).length, 1);
      assert.equal((await decide(request)).status, 404);
      const done = await restarted.readAgentAssistantRun(owner, runId);
      assert.equal(done.run.state, scenario === 'reject' ? 'cancelled' : ['success', 'concurrent'].includes(scenario) ? 'succeeded' : 'failed');
      assert.equal(done.result.approval, undefined);
      assert.doesNotMatch(JSON.stringify(done), /private-install-detail/);
      assert.equal(events.filter(v => v === 'install').length, ['reject', 'changed', 'revoked'].includes(scenario) ? 0 : 1);
      if (done.run.state === 'succeeded') assert.deepEqual(events, ['read', 'read', 'install', 'read']);
    } finally { if (scenario === 'revoked') app.setToolApprovalPolicy('native:device_install', 'ask'); }
  });
}

test('durable approval transitions reject stale replies and expire without replaying', async () => {
  const payload = (id, time = 60_000) => ({ ok: true, needsApproval: true, approval: { id, expiresAt: Date.now() + time } });
  const runId = 'chained-approvals';
  await app.startAgentAssistantRun({ body: {}, signal }, runId, owner, async () => result(payload('first')));
  await settled(runId);
  const complete = await app.beginAssistantApproval(owner, runId, 'first');
  await complete(200, payload('second'), []);
  await assert.rejects(complete(200, { ok: true }, []));
  assert.equal((await settled(runId)).result.approval.id, 'second');
  const second = await app.beginAssistantApproval(owner, runId, 'second');
  await second(200, payload('third', -1), []);
  assert.equal((await settled(runId)).run.state, 'failed');
  assert.equal(await app.beginAssistantApproval(owner, runId, 'third'), null);
});

test('settling the final approval clears the earlier verification gap and counts multiple observed tools', async () => {
  const pending = id => ({ ok: true, needsApproval: true, approval: { id, expiresAt: Date.now() + 60_000 } });
  const runId = 'retested-approval';
  const completed = { stage: 'thinking', message: 'prepared', status: 'completed' };
  await app.startAgentAssistantRun({ body: {}, signal }, runId, owner, async () => result({ ...pending('initial'),
    progressSteps: [completed, { stage: 'tool', message: 'approval', status: 'waiting' }] }));
  await settled(runId);
  const first = await app.beginAssistantApproval(owner, runId, 'initial');
  await first(200, { ...pending('recheck'), verificationGap: 'retest', ok: false }, []);
  assert.equal((await settled(runId)).run.state, 'waiting_for_approval');
  const last = await app.beginAssistantApproval(owner, runId, 'recheck');
  await last(200, { ok: true, mcpTools: [{ ok: true }, { ok: true }] }, []);
  const final = await settled(runId);
  assert.equal(final.run.state, 'succeeded');
  assert.deepEqual(final.result.progressSteps, [completed]);
  assert.equal(final.run.completedToolCalls, 3);
  assert.equal(final.result.verificationGap, undefined);
});
