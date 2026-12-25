import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { createDeliveryVerification, verifiedProjectDownloadReceipt, verifiedProjectFileOperationReceipt } = load('./packages/agent-core/delivery-verification');
const { executeMcpTool } = load('./packages/tool-runtime/mcp-executor');
const hash = (text) => createHash('sha256').update(text).digest('hex');
test('a project download receipt settles only for the exact URL and a verified safe file result', () => {
  const url = 'https://downloads.example.org/tool.zip';
  const request = { operation: 'download', url };
  const result = { ok: true, operation: 'download', path: 'Downloads/tool.zip', sizeBytes: 12, sha256: 'a'.repeat(64), verified: true };
  assert.deepEqual(verifiedProjectDownloadReceipt(request, result, url), {
    path: 'Downloads/tool.zip', sizeBytes: 12, sha256: 'a'.repeat(64),
  });
  for (const [args, receipt] of [
    [{ ...request, url: 'https://downloads.example.org/other.zip' }, result],
    [request, { ...result, verified: false }],
    [request, { ...result, ok: false }],
    [request, { ...result, path: '../outside.zip' }],
    [request, { ...result, path: 'C:/outside.zip' }],
    [request, { ...result, sizeBytes: Number.MAX_SAFE_INTEGER + 1 }],
    [request, { ...result, sha256: 'not-a-digest' }],
  ]) assert.equal(verifiedProjectDownloadReceipt(args, receipt, url), undefined);
});
test('a project file operation settles only for the same safe target and verified native readback', () => {
  for (const operation of ['create', 'edit']) {
    const request = { operation, path: 'src/agent.ts' };
    const result = { ok: true, operation, path: 'src/agent.ts', verified: true };
    assert.deepEqual(verifiedProjectFileOperationReceipt(request, result), { operation, path: 'src/agent.ts' });
    for (const [args, receipt] of [
      [{ ...request, path: 'src/other.ts' }, result],
      [request, { ...result, operation: 'download' }],
      [request, { ...result, ok: false }],
      [request, { ...result, verified: false }],
      [request, { ...result, path: '../outside.ts' }],
      [request, { ...result, path: '.env' }],
      [{ ...request, operation: 'create_tree' }, result],
    ]) assert.equal(verifiedProjectFileOperationReceipt(args, receipt), undefined);
  }
});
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

test('project completion requires a passed check and a later native write invalidates it', () => {
  const { observe, check, gap } = fixture('修复项目代码并运行测试');
  assert.deepEqual(check.completion(false), { complete: false, passedChecks: 0, totalChecks: 1 });
  observe('project_terminal', { command: 'npm test' }, { exitCode: 0 });
  assert.deepEqual(check.completion(false), { complete: true, passedChecks: 1, totalChecks: 1 });
  check.invalidate();
  assert.equal(gap(), 'project_check');
  assert.deepEqual(check.completion(false), { complete: false, passedChecks: 0, totalChecks: 1 });
});
