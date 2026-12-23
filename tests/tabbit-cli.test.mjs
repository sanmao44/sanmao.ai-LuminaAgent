import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTabbitCliModule, buildToolsModule } from './tools-build.mjs';

const cli = await buildTabbitCliModule();
const { tabbitBrowserTool } = await buildToolsModule();

test('已知新网址用合法的 nodejs CLI 参数运行只读导航程序', () => {
  const invocation = cli.buildTabbitCliInvocation({
    action: 'nodejs',
    task: 'bilibili-nav',
    requestId: 'open-bilibili',
    code: 'await page.goto("https://www.bilibili.com/"); return {url: page.url()};',
    readOnly: true,
  });

  assert.deepEqual(invocation.args, [
    'nodejs', '--task', 'bilibili-nav', '--request-id', 'open-bilibili',
    '--timeout-ms', '20000',
  ]);
  assert.equal(invocation.stdin, 'await page.goto("https://www.bilibili.com/"); return {url: page.url()};');
  assert.equal(invocation.timeoutMs, 70000, 'process deadline includes Tabbit initial receipt wait and startup grace');
});

test('Tabbit nodejs 允许生成 requestId 并按真实范围配置超时和标签组', () => {
  const invocation = cli.buildTabbitCliInvocation({
    action: 'nodejs', task: 'Research pages', requestId: '', group: true, timeoutMs: 300000,
    code: 'return {title: await page.title()};',
  });
  assert.deepEqual(invocation.args, [
    'nodejs', '--task', 'Research pages', '--group', '--timeout-ms', '300000',
  ]);
  assert.equal(invocation.timeoutMs, 230000, 'Tabbit initial receipt wait is capped at 200 seconds');
  assert.throws(() => cli.buildTabbitCliInvocation({ action: 'nodejs', task: 'x', timeoutMs: 0, code: 'return true;' }), /timeoutMs 超出允许范围/);
  assert.throws(() => cli.buildTabbitCliInvocation({ action: 'nodejs', task: 'x', timeoutMs: 600001, code: 'return true;' }), /timeoutMs 超出允许范围/);
});

test('认领已有标签页使用 Tabbit 的 --claim tab/group 参数和数字 ID', () => {
  const claim = cli.buildTabbitCliInvocation({ action: 'claim', task: 'Research pages', tabIds: [17, 18], groupId: 7 });
  assert.deepEqual(claim.args, [
    'claim', '--task', 'Research pages', '--claim', 'tab:17', '--claim', 'tab:18', '--claim', 'group:7',
  ]);

  const nodejs = cli.buildTabbitCliInvocation({ action: 'nodejs', task: 'Research pages', groupId: 7, code: 'return pages().length;' });
  assert.deepEqual(nodejs.args, [
    'nodejs', '--task', 'Research pages', '--claim', 'group:7', '--timeout-ms', '20000',
  ]);
  assert.throws(() => cli.buildTabbitCliInvocation({ action: 'claim', task: 'Research', groupId: 'abcdef0123456789' }), /groupId 超出允许范围/);
  assert.throws(() => cli.buildTabbitCliInvocation({ action: 'claim', task: 'Research' }), /claim 需要 1-20 个 tabId 或 groupId/);
});

test('恢复任务和读取 receipt 使用本机支持的参数，receipt 不会重跑程序', () => {
  const resume = cli.buildTabbitCliInvocation({ action: 'resume', task: 'Research pages', groupId: 7 });
  assert.deepEqual(resume.args, ['resume', '--task', 'Research pages'], 'resume does not accept a group argument');

  const receipt = cli.buildTabbitCliInvocation({ action: 'receipt', task: 'Research pages', requestId: 'request.2-abc', waitMs: 20000 });
  assert.deepEqual(receipt.args, ['receipt', '--task', 'Research pages', '--request-id', 'request.2-abc', '--wait-ms', '20000']);
  assert.equal(receipt.timeoutMs, 50000);
  assert.throws(() => cli.buildTabbitCliInvocation({ action: 'receipt', task: 'Research pages', requestId: 'bad id' }), /requestId 格式无效/);
});

test('模型 schema 和操作说明只暴露本机真实支持的命令', () => {
  assert.deepEqual(tabbitBrowserTool.schema.properties.action.enum, ['diagnose', 'claim', 'resume', 'nodejs', 'receipt', 'finish']);
  assert.deepEqual(tabbitBrowserTool.schema.properties.groupId, { type: 'integer', minimum: 1 });
  assert.equal(tabbitBrowserTool.schema.properties.timeoutMs.minimum, 1);
  assert.equal(tabbitBrowserTool.schema.properties.timeoutMs.maximum, 600000);
  assert.match(tabbitBrowserTool.description, /diagnose.*tabId\/groupId.*claim/s);
  assert.match(tabbitBrowserTool.schema.properties.task.description, /自动创建任务/);
  assert.match(tabbitBrowserTool.schema.properties.requestId.description, /可省略由 Tabbit 生成/);
});

test('旧协议动作和缺少必要参数的调用会被本地拒绝', () => {
  for (const action of ['create', 'tabs', 'resource']) {
    assert.throws(() => cli.buildTabbitCliInvocation({ action, task: 'Research pages' }), /只支持 diagnose、claim、resume、nodejs、receipt、finish/);
  }
  assert.throws(() => cli.buildTabbitCliInvocation({ action: 'nodejs', code: 'return true;' }), /nodejs 需要 task/);
  assert.throws(() => cli.buildTabbitCliInvocation({ action: 'nodejs', task: 'bad\ntask', code: 'return true;' }), /task 格式无效/);
  assert.throws(() => cli.buildTabbitCliInvocation({ action: 'claim', task: 'Research', tabId: 0 }), /tabId 超出允许范围/);
});
