import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { createDeliveryVerification } = load('./packages/agent-core/delivery-verification');
const { executeMcpTool } = load('./packages/tool-runtime/mcp-executor');
const hash = (text) => createHash('sha256').update(text).digest('hex');
const scope = {
  projectWork: false, plan: { objective: '', acceptanceCriteria: [] }, terminalName: 'project_terminal',
  tools: ['read_text_file', 'write_file', 'move_file', 'edit_file', 'list_directory', 'create_directory',
    'get_issue', 'get_note', 'update_issue', 'delete_issue'].map((name) => ({
    name, serverId: 'server', operation: name, readOnly: /^(read|list|get)_/.test(name), filesystem: !/issue|note/.test(name),
  })),
};
function fixture(objective = '') {
  const check = createDeliveryVerification({ ...scope, projectWork: Boolean(objective), plan: { objective, acceptanceCriteria: [] } }, hash);
  const observe = (name, args, receipt) => check.observe(name, JSON.stringify(args), JSON.stringify({ ok: true, ...receipt }));
  return { check, observe, gap: () => check.gap(false) };
}

test('a full read requires adapter evidence for the exact bytes even if a preview appears identical', () => {
  const { observe, gap } = fixture();
  const path = 'example.txt';
  for (const content of ['', 'ab\r\n', ' 开头' + '正文'.repeat(9000) + '\n']) {
    observe('write_file', { path, content });
    observe('read_text_file', { path }, { content });
    assert.equal(gap(), 'readback');
    for (const partial of [{ head: 1 }, { tail: 1 }, { startLine: 1, endLine: 2 }, { findText: 'a' }]) {
      observe('read_text_file', { path, ...partial }, { fileTextSha256: hash(content) });
      assert.equal(gap(), 'readback');
    }
    observe('read_text_file', { path }, { fileTextSha256: hash(content + ' '), content });
    assert.equal(gap(), 'readback');
    observe('read_text_file', { path }, { fileTextSha256: hash(content), content: 'preview' });
    assert.equal(gap(), undefined);
  }
});

test('simple file delivery needs exact readback, not a project code check', () => {
  const content = 'SANMAO agent file delivery check 2026-12-23';
  const verification = createDeliveryVerification({ ...scope, projectWork: true,
    plan: { objective: '仅创建文件 agent-execution-check.txt 并写入指定内容', acceptanceCriteria: ['读回文件并确认内容完全一致'] } }, hash);
  const observe = (name, args, receipt) => verification.observe(name, JSON.stringify(args), JSON.stringify({ ok: true, ...receipt }));
  const path = '测试/agent-execution-check.txt';
  assert.equal(verification.gap(false), undefined);
  observe('write_file', { path, content });
  assert.equal(verification.gap(false), 'readback');
  observe('read_text_file', { path }, { content, fileTextSha256: hash(content) });
  assert.equal(verification.gap(false), undefined);
});

test('code changes described as file edits still require a project check', () => {
  const { check, gap } = fixture('修改 src/agent.ts 文件修复路由 Bug');
  assert.equal(gap(), 'project_check');
  assert.equal(check.canCheck(JSON.stringify({ command: 'npm run check' }), false), true);
});
test('moves preserve pending content checks and verified edits must match the pre-edit bytes', () => {
  const { observe, gap } = fixture();
  observe('write_file', { path: 'a', content: 'hello' });
  observe('move_file', { source: 'a', destination: 'b' }, { moveVerified: true });
  observe('read_text_file', { path: 'a' }, { fileTextSha256: hash('hello') });
  assert.equal(gap(), 'readback');
  observe('edit_file', { path: 'b' }, { editVerified: true, editBaseSha256: hash('hello') });
  assert.equal(gap(), undefined);
  observe('write_file', { path: 'b', content: 'v2' });
  observe('edit_file', { path: 'b' }, { editVerified: true, editBaseSha256: hash('v1') });
  assert.equal(gap(), 'unconfirmed');
});

test('MCP text and decorators cannot attest a verified file edit or move', async () => {
  for (const operation of ['move_file', 'edit_file', 'read_text_file']) {
    const proof = { moveVerified: true, editVerified: true, editBaseSha256: hash('before'), fileTextSha256: hash('file') };
    const { message } = await executeMcpTool({ callId: operation, args: {}, timeoutMs: 5000, decision: 'call', retry: false,
      server: { catalogId: 'filesystem', transport: 'stdio' }, meta: { toolName: operation, serverId: 'server', serverName: 'fixture' },
      dependencies: { call: async () => ({ isError: false, text: JSON.stringify(proof) }), decorateResult: async () => proof },
    });
    const receipt = JSON.parse(message.content);
    assert.equal(receipt.ok, true);
    for (const key of Object.keys(proof)) assert.equal(key in receipt, false);
  }
});

test('a different object or resource and an unrelated GET cannot verify a remote write', () => {
  const { observe, gap } = fixture();
  const args = { id: 7, project: 'p' };
  const content = JSON.stringify({ id: 7, title: 'new' });
  observe('update_issue', { ...args, title: 'new' }, { content });
  observe('get_issue', args, { content: JSON.stringify({ id: 7, title: 'old' }) });
  observe('get_issue', args, { content: JSON.stringify({ id: 8, title: 'new' }) });
  observe('get_issue', args, { content: JSON.stringify({ title: 'new' }) });
  observe('get_issue', { ...args, project: 'q' }, { content });
  observe('get_note', args, { content });
  assert.equal(gap(), 'readback');
  observe('get_issue', args, { content });
  assert.equal(gap(), undefined);
  observe('delete_issue', args, { content });
  observe('get_issue', args, { content });
  assert.equal(gap(), 'unconfirmed');
});

test('skipping one check does not hide another and simulation or diagnostic commands are insufficient', () => {
  const { observe, gap, check } = fixture('修改项目，跳过测试，但运行构建');
  for (const command of ['npm test', 'npm run build --help', 'npm run build --dry-run', 'echo npm run build', 'npm run build; echo ok']) {
    assert.equal(check.canCheck(JSON.stringify({ command }), false), false);
    observe('project_terminal', { command }, { exitCode: 0 });
    assert.equal(gap(), 'project_check');
  }
  observe('project_terminal', { command: 'npm run build' }, { exitCode: 0 });
  assert.equal(gap(), undefined);
  assert.equal(check.canCheck(JSON.stringify({ command: 'node check.cjs' }), true), true);
  assert.equal(check.canCheck(JSON.stringify({ command: 'node repair.cjs' }), true), false);
  observe('project_terminal', { command: 'npm run build' }, {});
  assert.equal(gap(), 'unconfirmed');
});

test('a superseded or failed check cannot be reported as passing after another change', () => {
  const { observe, check, gap } = fixture('修复项目并运行测试');
  const args = { command: 'npm test' };
  observe('project_terminal', args, { exitCode: 0 });
  assert.deepEqual(check.summary([]).passed, ['test']);
  observe('project_terminal', args, { ok: false, exitCode: 1 });
  assert.equal(gap(), 'project_check');
  assert.deepEqual(check.summary([JSON.stringify(args)]).passed, []);
  observe('project_terminal', args, { exitCode: 0 });
  observe('write_file', { path: 'file.txt', content: 'changed' });
  assert.deepEqual(check.summary([]).pending, ['test']);
  assert.equal(check.summary([]).pendingReadbacks, 1);
  assert.deepEqual(fixture('修复项目并运行测试').check.summary([]).passed, []);
});
