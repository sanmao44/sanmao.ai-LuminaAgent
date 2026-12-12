import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const contract = createTsRequire(process.cwd())('./packages/contracts/agent');

test('sanitizes structured follow-ups into at most three safe actions', () => {
  const result = contract.sanitizeAgentFollowUps([
    { prompt: '  分析这份回答  ', label: '', kind: 'question', risk: 'none' },
    { prompt: '分析这份回答', label: '重复项', kind: 'question', risk: 'none' },
    { prompt: '整理成执行清单', label: '整理清单', kind: 'question', risk: 'none', sourceMessageId: 'msg-1' },
    { prompt: '删除这份文件', label: '删除文件', kind: 'question', risk: 'none' },
    { prompt: '比较两种方案', label: '比较方案', kind: 'question', risk: 'none' },
    { prompt: '继续调整构图', label: '调整构图', kind: 'image-edit', risk: 'confirm' },
  ]);

  assert.deepEqual(result.map((item) => item.prompt), ['分析这份回答', '整理成执行清单', '比较两种方案']);
  assert.equal(result[0].label, '分析这份回答');
  assert.equal(result[1].sourceMessageId, 'msg-1');
  assert.equal(result.length, 3);
});

test('rejects malformed payloads and keeps generated ids deterministic', () => {
  const input = [
    '分析这份回答',
    { prompt: '', kind: 'question', risk: 'none' },
    { prompt: '比较方案', kind: 'unknown', risk: 'none' },
    { prompt: '比较方案', kind: 'question', risk: 'none' },
  ];
  const first = contract.sanitizeAgentFollowUps(input);
  const second = contract.sanitizeAgentFollowUps(input);
  assert.equal(first.length, 1);
  assert.equal(first[0].id, second[0].id);
  assert.match(first[0].id, /^follow-up-/u);
});

test('requires confirmation risk for image edits and rejects unsafe question actions', () => {
  assert.deepEqual(contract.sanitizeAgentFollowUps([
    { prompt: '继续调整构图', label: '调整构图', kind: 'image-edit', risk: 'none' },
    { prompt: '继续调整构图', label: '调整构图', kind: 'image-edit', risk: 'confirm' },
    { prompt: '发送这条消息', label: '发送', kind: 'question', risk: 'none' },
  ]).map((item) => item.risk), ['confirm']);
});

test('provides three safe defaults for completed image replies', () => {
  const defaults = contract.defaultAgentImageFollowUps();
  assert.equal(defaults.length, 3);
  assert.deepEqual(defaults.map((item) => item.kind), ['image-edit', 'image-edit', 'image-edit']);
  assert.deepEqual(defaults.map((item) => item.risk), ['confirm', 'confirm', 'confirm']);
  assert.equal(contract.sanitizeAgentFollowUps(defaults).length, 3);
});

test('provides three safe defaults for completed text replies', () => {
  const defaults = contract.defaultAgentChatFollowUps();
  assert.equal(defaults.length, 3);
  assert.deepEqual(defaults.map((item) => item.kind), ['question', 'question', 'question']);
  assert.deepEqual(defaults.map((item) => item.risk), ['none', 'none', 'none']);
  assert.equal(contract.sanitizeAgentFollowUps(defaults).length, 3);
});
