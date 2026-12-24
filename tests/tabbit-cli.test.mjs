import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTabbitCliModule, buildToolsModule } from './tools-build.mjs';

const cli = await buildTabbitCliModule();
const { tabbitBrowserTool } = await buildToolsModule();

test('已知新网址直接以 nodejs 创建任务并运行导航程序', () => {
  const invocation = cli.buildTabbitCliInvocation({
    action: 'nodejs',
    task: 'bilibili-nav',
    requestId: 'open-bilibili',
    code: 'await page.goto("https://www.bilibili.com/"); return {url: page.url()};',
  });

  assert.deepEqual(invocation.args, [
    'nodejs', '--task', 'bilibili-nav', '--request-id', 'open-bilibili',
    '--timeout-ms', '60000',
  ]);
  assert.equal(invocation.stdin, 'await page.goto("https://www.bilibili.com/"); return {url: page.url()};');
});

test('已有标签页使用 diagnose 查看，并由 nodejs 原子认领后操作', () => {
  const diagnose = cli.buildTabbitCliInvocation({ action: 'diagnose', task: 'Bilibili navigation' });
  const nodejs = cli.buildTabbitCliInvocation({
    action: 'nodejs', task: 'Bilibili navigation', requestId: 'inspect-current-tab',
    tabIds: [17, 18], code: 'return {url: page.url()};', readOnly: true,
  });

  assert.deepEqual(diagnose.args, ['diagnose', '--task', 'Bilibili navigation']);
  assert.deepEqual(nodejs.args, [
    'nodejs', '--task', 'Bilibili navigation', '--request-id', 'inspect-current-tab',
    '--claim', 'tab:17', '--claim', 'tab:18', '--timeout-ms', '60000',
  ]);
  assert.equal(nodejs.args.includes('--read-only'), false, 'readOnly is host policy metadata, not a Tabbit CLI flag');
});

test('claim action uses the CLI claim contract and resume takes only task', () => {
  const claim = cli.buildTabbitCliInvocation({ action: 'claim', task: 'Research', tabIds: [9], groupId: 'ab'.repeat(8) });
  const resume = cli.buildTabbitCliInvocation({ action: 'resume', task: 'Research' });

  assert.deepEqual(claim.args, ['claim', '--task', 'Research', '--claim', 'tab:9', '--claim', `group:${'ab'.repeat(8)}`]);
  assert.deepEqual(resume.args, ['resume', '--task', 'Research']);
});

test('暴露给模型的 Tabbit schema 只列出本机 CLI 实际支持的命令', () => {
  assert.deepEqual(tabbitBrowserTool.schema.properties.action.enum, ['diagnose', 'claim', 'resume', 'nodejs', 'receipt', 'finish']);
  assert.match(tabbitBrowserTool.description, /新网址时直接用 nodejs/);
  assert.match(tabbitBrowserTool.description, /diagnose/);
  assert.match(tabbitBrowserTool.schema.properties.requestId.description, /每个新的 nodejs 程序使用唯一 ID/);
  assert.deepEqual(tabbitBrowserTool.schema.properties.commentStage.enum, ['prepare', 'fill', 'submit']);
});

test('创建任务和执行程序都拒绝缺少 task 的调用', () => {
  assert.throws(() => cli.buildTabbitCliInvocation({ action: 'tabs', task: 'Research' }), /Tabbit action 无效/);
  assert.throws(() => cli.buildTabbitCliInvocation({ action: 'resource', task: 'Research', resource: 'snapshot' }), /Tabbit action 无效/);
  assert.throws(() => cli.buildTabbitCliInvocation({ action: 'nodejs', requestId: 'open-bilibili', code: 'return true;' }), /nodejs 需要 task 和 requestId/);
  assert.throws(() => cli.buildTabbitCliInvocation({ action: 'nodejs', task: 'Research', requestId: 'write-1', tabIds: [0], code: 'return true;' }), /tabId 超出允许范围/);
  assert.throws(() => cli.buildTabbitCliInvocation({ action: 'claim', task: 'Research' }), /claim 需要至少一个 tabId 或 groupId/);
  assert.throws(() => cli.buildTabbitCliInvocation({ action: 'nodejs', task: 'bad\ntask', requestId: 'open-bilibili', code: 'return true;' }), /task 格式无效/);
});
