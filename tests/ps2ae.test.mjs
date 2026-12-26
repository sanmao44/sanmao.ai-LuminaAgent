import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequireSuite } from './ts-require.mjs';

const suite = createTsRequireSuite();
const load = suite(process.cwd());
const { PS2AE, PS2AE_ASSETS } = load('./packages/contracts/ps2ae');
const { isPs2AeInvocation, selectPs2AeRequest } = load('./packages/agent-core/ps2ae-request');
const { createPs2AeApplication } = load('./apps/api/ps2ae-application');
const { BufferedRuntimeObserver } = load('./packages/contracts/observability');
const { runPs2AeTool } = load('./packages/tool-runtime/ps2ae-capability');
const { photoshopProgram, readPs2AeScript } = load('./lib/ps2ae/scripts');
const { discoverPhotoshopExecutable, normalizePhotoshopCandidate, parsePhotoshopCandidates } = load('./lib/ps2ae/photoshop-discovery');
const signal = new AbortController().signal;

test('PS2AE discovers custom Photoshop install paths from registry-shaped values without trusting arbitrary paths', () => {
  assert.equal(normalizePhotoshopCandidate('C:/Program Files/Adobe/Adobe Photoshop 2025/Photoshop.exe'), 'C:\\Program Files\\Adobe\\Adobe Photoshop 2025\\Photoshop.exe');
  assert.equal(normalizePhotoshopCandidate('"D:\\Apps\\Adobe Photoshop\\Photoshop.exe",0'), 'D:\\Apps\\Adobe Photoshop\\Photoshop.exe');
  assert.equal(normalizePhotoshopCandidate('D:\\Apps\\Adobe Photoshop\\Photoshop.exe /Automation'), 'D:\\Apps\\Adobe Photoshop\\Photoshop.exe');
  assert.equal(normalizePhotoshopCandidate('"D:\\Apps, Inc\\Adobe Photoshop\\Photoshop.exe",0'), 'D:\\Apps, Inc\\Adobe Photoshop\\Photoshop.exe');
  assert.equal(normalizePhotoshopCandidate('D:\\Apps\\Adobe Photoshop\\'), 'D:\\Apps\\Adobe Photoshop\\Photoshop.exe');
  assert.equal(normalizePhotoshopCandidate('Photoshop.exe'), null);
  const installed = new Set(['D:\\Apps\\Adobe Photoshop\\Photoshop.exe'.toLowerCase()]);
  assert.equal(parsePhotoshopCandidates([
    'C:\\missing\\Photoshop.exe',
    '"D:\\Apps\\Adobe Photoshop\\Photoshop.exe",0',
  ], value => installed.has(value.toLowerCase())), 'D:\\Apps\\Adobe Photoshop\\Photoshop.exe');
  assert.equal(parsePhotoshopCandidates(['C:\\tools\\other.exe'], () => true), null);
});

test('PS2AE Windows discovery uses a fixed PowerShell query, verifies the candidate, and degrades safely', async () => {
  const calls = [];
  const result = await discoverPhotoshopExecutable({
    platform: 'win32', systemRoot: 'C:\\Windows',
    execFileImpl: async (...args) => { calls.push(args); return { stdout: '"E:\\Adobe 自定义\\Photoshop.exe",0\r\n', stderr: '' }; },
    fileExists: value => value === 'E:\\Adobe 自定义\\Photoshop.exe',
  });
  assert.equal(result, 'E:\\Adobe 自定义\\Photoshop.exe');
  assert.match(calls[0][1].at(-1), /App Paths/);
  assert.equal(calls[0][2].timeout, 5000);
  assert.equal(await discoverPhotoshopExecutable({ platform: 'linux', execFileImpl: async () => { assert.fail('must not spawn'); } }), null);
  assert.equal(await discoverPhotoshopExecutable({ platform: 'win32', execFileImpl: async () => { throw new Error('registry unavailable'); } }), null);
});

test('PS2AE only handles explicit selection and clear PSD handoffs', () => {
  const { skillSlashQuery, skillTriggerText } = load('./lib/skill-picker');
  assert.equal(skillSlashQuery('/ps2a'), 'ps2a');
  assert.equal(skillSlashQuery('/PS2AE'), null);
  for (const input of ['/ps2ae', '/PS2AE 整理', 'ps图层整理', '打开 PS 图层整理', skillTriggerText('ps图层整理'), '帮我把 PSD 图层整理给 AE 做动画', 'PS 转 AE', '请把这个PSB转成AE分层']) {
    assert.equal(selectPs2AeRequest(input), true, input);
  }
  assert.ok(selectPs2AeRequest('开始', PS2AE.id));
  assert.ok(!selectPs2AeRequest('/ps2ae', 'other'));
  for (const input of ['', '/ps2aex', '如何把 PSD 导入 AE？', '写一个PSD转AE的工具', '帮我处理 PSD 里的文字', '不要把 PSD 转 AE', '导入 AE 视频', 'PSD 和 AE 有什么区别', '请帮我制作一个海报']) {
    assert.equal(selectPs2AeRequest(input), false, input);
  }
});

test('PS2AE file handling needs the current chip or exact command, never a guess or stale selection', () => {
  const { skillTriggerText } = load('./lib/skill-picker');
  const chip = skillTriggerText(PS2AE.name);
  for (const draft of [chip, `${chip}第一版`, ' /PS2AE ', '/ps2ae 需求']) {
    assert.ok(isPs2AeInvocation(draft), draft);
    assert.ok(selectPs2AeRequest(draft, undefined, true), draft);
    assert.equal(isPs2AeInvocation(draft, 'another-skill'), false);
    assert.equal(selectPs2AeRequest(draft, 'another-skill', true), false);
  }
  for (const draft of ['', 'ps图层整理', '/ps2', '/ps2ae-other', '/以后开发 /ps2ae', '/sanmao-docs',
    '帮我把 PSD 图层整理给 AE 做动画', 'PS 转 AE', '解释 /ps2ae', skillTriggerText('其他技能')]) {
    assert.equal(isPs2AeInvocation(draft), false, draft);
    assert.equal(isPs2AeInvocation(draft, PS2AE.id), false, draft);
    assert.equal(selectPs2AeRequest(draft, undefined, true), false, draft);
  }
});

test('PS2AE is bundled, enabled on first use, read-only, and switchable per store', async (t) => {
  const skills = load('./lib/skills');
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'ps2ae-store-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const store = { dataDir };
  const record = skills.listSkills(store).find((skill) => skill.id === PS2AE.id);
  assert.ok(record.builtIn && record.enabled);
  assert.equal(record.name, 'ps图层整理');
  assert.deepEqual(record.tools, [PS2AE.prepare]);
  assert.equal(skills.readSkill(record.id, { ...store, pending: true }), null);
  assert.throws(() => skills.installSkill({ id: record.id, name: record.name, body: 'replace', overwrite: true }, store), /内置/);
  assert.throws(() => skills.deleteSkill(record.id, store), /内置/);
  assert.throws(() => skills.updateSkill(record.id, { body: 'replace' }, store), /只读/);
  skills.setSkillEnabled(record.id, false, store);
  assert.equal(skills.readSkill(record.id, store).enabled, false);
  assert.equal(skills.readSkill(record.id, { dataDir: path.join(dataDir, 'new') }).enabled, true);
});

test('PS2AE chat and menu render the same fixed tool link; arbitrary local links remain inert', async () => {
  const observer = new BufferedRuntimeObserver();
  const args = { kind: 'prepare', signal, runId: 'case', observer, blocked: () => false };
  const result = await runPs2AeTool(args);
  assert.equal(result.status, 'prepared');
  const Menu = load('./components/ps2ae/Ps2AeMenuItem').default;
  const Markdown = load('./components/AssistantMarkdown').default;
  const markup = renderToStaticMarkup(createElement(Markdown, { content: `${result.message}\n\n[other](/api/ps2ae)`, Icon: () => null, onNotify() {} }));
  assert.match(markup, /href="\/ps2ae"/);
  assert.doesNotMatch(markup, /href="\/ps2ae"[^>]*target="_blank"/);
  assert.match(markup, /打开 ps图层整理/);
  assert.match(markup, /href="\/api\/ps2ae\?asset=navigator"/);
  assert.doesNotMatch(markup, /href="\/api\/ps2ae"/);
  const menu = renderToStaticMarkup(createElement(Menu));
  assert.match(menu, /href="\/ps2ae"/);
  assert.match(menu, /ps图层整理/);
  assert.deepEqual(observer.snapshot().map(e => [e.identity, e.phase]), [[PS2AE.prepare, 'started'], [PS2AE.prepare, 'completed']]);
  assert.equal((await runPs2AeTool({ ...args, blocked: () => true })).status, 'blocked');
});

test('PS2AE desktop dispatch requires a local supported port and respects tool policy and abort', async () => {
  const observer = new BufferedRuntimeObserver();
  const calls = [];
  let status = 'cancelled';
  const port = { desktop: true, available: async () => true, script: readPs2AeScript, launch: async (...args) => { calls.push(args); return status; } };
  const app = createPs2AeApplication(port, () => false, () => observer);
  assert.deepEqual(await app.status(true), { canLaunch: true });
  for (const [instance, local] of [[app, false], [createPs2AeApplication({ ...port, desktop: false }, () => false, () => observer), true],
    [createPs2AeApplication({ ...port, available: async () => false }, () => false, () => observer), true],
    [createPs2AeApplication(port, name => name === 'native:' + PS2AE.launch, () => observer), true]]) {
    assert.equal((await instance.status(local)).canLaunch, false);
    assert.equal((await instance.launch(local, signal)).status, 'blocked');
  }
  assert.equal(calls.length, 0);
  for (status of ['cancelled', 'busy', 'unavailable', 'starting', 'failed']) {
    const result = await app.launch(true, signal);
    assert.equal(result.status, status);
    if (status === 'starting') assert.match(result.message, /已找到并启动 Photoshop/);
  }
  const verified = { status: 'optimized', path: 'D:/test_AE.psd', detail: 'ok', ticket: 'proof' };
  status = [verified];
  assert.equal((await app.launch(true,signal)).status,'completed');
  for (const mode of ['cleanup', 'backup', 'failed']) {
    status = [verified, { ...verified, status: mode }];
    const partial = await app.launch(true,signal);
    assert.equal(partial.status,'partial');
    assert.equal(partial.message, `已整理 1 份，${{cleanup:'仅安全清理',backup:'仅备份',failed:'未完成'}[mode]} 1 份`);
  }
  assert.equal(observer.snapshot().filter(e => e.identity === PS2AE.launch && e.phase === 'completed').length, 1);
  assert.deepEqual(calls, Array.from({ length: 9 }, () => [signal]));
  const aborted = AbortSignal.abort();
  await assert.rejects(app.launch(true, aborted), { name: 'AbortError' });
  assert.equal(calls.length, 9);
});

test('PS2AE HTTP serves only fixed assets and never dispatches host Photoshop for LAN users or supplied arguments', async () => {
  let calls = 0;
  const ps2AeApplication = createPs2AeApplication({ desktop: true, available: async () => true, script: readPs2AeScript, launch: async () => { calls++; return 'cancelled'; } }, () => false, () => new BufferedRuntimeObserver());
  const { GET, POST } = suite(process.cwd(), {
    '@/apps/api/ps2ae-composition': { ps2AeApplication },
    '@/lib/auth': { isTrustedAppRequest: r => r.headers.get('sec-fetch-site') === 'same-origin', isLoopbackRequest: r => new URL(r.url).hostname === 'localhost' },
    '@/apps/api/agent-project-access-transport': { browserBinding: r => r.headers.has('origin') ? { origin: 'http://localhost' } : null },
  })('./app/api/ps2ae/route');
  const headers = { origin: 'http://localhost', 'sec-fetch-site': 'same-origin', 'X-Sanmao-PS2AE': 'launch' };
  const request = (suffix = '', options = {}, host = 'localhost') => new Request(`http://${host}${PS2AE.api}${suffix}`, { headers, ...options });
  assert.equal((await GET(request('', { headers: {} }))).status, 401);
  assert.deepEqual(await (await GET(request())).json(), { canLaunch: true });
  assert.deepEqual(await (await GET(request('', {}, 'lan'))).json(), { canLaunch: false });
  for (const asset of ['photoshop', 'navigator']) {
    const response = await GET(request('?asset=' + asset, {}, 'lan'));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-disposition'), `attachment; filename="${PS2AE_ASSETS[asset]}"`);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from(await readPs2AeScript(asset)));
  }
  for (const suffix of ['?asset=other', '?asset=photoshop&asset=navigator', '?path=./file']) assert.equal((await GET(request(suffix))).status, 400);
  const post = { method: 'POST' };
  assert.equal((await POST(request('', post, 'lan'))).status, 403);
  assert.equal((await POST(request('', { ...post, headers: { ...headers, 'sec-fetch-site': 'cross-site' } }))).status, 403);
  assert.equal((await POST(request('', { ...post, headers: { 'sec-fetch-site': 'same-origin' } }))).status, 403);
  assert.equal((await POST(request('', { ...post, headers: { ...headers, 'X-Sanmao-PS2AE': '' } }))).status, 400);
  assert.equal((await POST(request('?file=x', post))).status, 400);
  assert.equal((await POST(request('', { ...post, body: '{"script":"x"}' }))).status, 400);
  assert.equal(calls, 0);
  assert.equal((await POST(request('', { ...post, body: '' }))).status, 200);
  assert.equal(calls, 1);
});

test('PS2AE desktop and downloadable JS run the same Photoshop program; cancelling is a no-op and batch errors are isolated', async () => {
  const downloaded = await readPs2AeScript('photoshop');
  const program = await photoshopProgram();
  assert.equal(downloaded, '\uFEFF#target photoshop\n' + program);
  const navigator = await readPs2AeScript('navigator');
  new vm.Script(navigator.replace(/^\uFEFF?#target[^\n]+/, ''));
  const log = [];
  const env = { app: { documents: [] }, DialogModes: { NO: 0 }, stringIDToTypeID: key => key, File: { openDialog: () => null }, alert: text => log.push(text) };
  vm.runInNewContext(program, env);
  assert.deepEqual(log, []);
  vm.runInNewContext(`File.openDialog = function () { return [{name: '坏稿.psd'}, {name: '后续.psb'}]; };\n` + program, env);
  assert.equal(log.length, 1);
  assert.match(log[0], /坏稿\.psd[\s\S]+后续\.psb/);
  assert.equal(env.app.documents.length, 0);
});

test('PS2AE packaged planner keeps hidden artboards, separates alternative designs, cleans hidden contents, and preserves adjustment and plain text layers', async () => {
  const rules = vm.runInNewContext(await readFile(new URL('../lib/ps2ae/scripts/plan.jsxinc', import.meta.url), 'utf8') + '\nPSAEPlan;');
  const rect = [0, 0, 800, 600];
  const layer = (id, props) => ({ id, kind: 1, mode: 'normal', name: '图层 ' + id, visible: true, bounds: rect, opacity: 255, fill: 255, ...props });
  const group = (id, children, props) => layer(id, { kind: 7, mode: 'passThrough', children, rect, ...props });
  const a = group(2, [layer(3, { kind: 3 }), layer(4, { fx: true }), layer(5, { visible: false })], { name: 'EN' });
  const b = group(6, [layer(7, { kind: 3, fx: true }), layer(8, { kind: 2 }), layer(9, { mask: true }), layer(10, { visible: false })], { name: 'CN', visible: false });
  const board = group(1, [a, b], { board: true, visible: false });
  const empty = group(11, [], { board: true, visible: false });
  assert.deepEqual(Array.from(rules.scopes([board, empty], 800, 600), item => item.id), [1, 11]);
  rules.build(board);
  assert.deepEqual(Array.from(board.pages, item => item.id), [2, 6]);
  const en = rules.build(a), cn = rules.build(b);
  assert.deepEqual([...en.remove], [5]);
  assert.deepEqual([...cn.remove], [10]);
  assert.deepEqual(Array.from(en.ops, op => op.type), ['text', 'bake']);
  assert.deepEqual(Array.from(cn.ops, op => op.type), ['bake', 'adjustment', 'bake']);
  assert.ok(en.ops[0].text && cn.ops[0].text);
  assert.ok(!board.visible && !b.visible);
});
