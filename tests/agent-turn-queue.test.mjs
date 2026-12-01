import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const {
  MAX_QUEUED_AGENT_TURNS,
  enqueueAgentTurn,
  firstQueuedAgentTurn,
  normalizeAgentQueuedTurns,
  removeQueuedAgentTurn,
} = createTsRequire(process.cwd())('./lib/agent/turn-queue');

const turn = (id, content, extra = {}) => ({
  id,
  content,
  references: [],
  files: [],
  createdAt: 100,
  ...extra,
});

test('queued turns preserve order and duplicate submission IDs are idempotent', () => {
  const first = turn('q-1', '先检查项目');
  const second = turn('q-2', '再运行测试');
  const queued = enqueueAgentTurn(enqueueAgentTurn([], first), second);

  assert.deepEqual(queued.map((item) => item.id), ['q-1', 'q-2']);
  assert.deepEqual(enqueueAgentTurn(queued, { ...first, content: '重复提交' }), queued);
  assert.equal(firstQueuedAgentTurn(queued)?.content, '先检查项目');
});

test('normalization drops malformed entries, keeps supported payloads, and bounds the queue', () => {
  const raw = [
    null,
    { id: 'missing-content', references: [], files: [] },
    turn('q-1', '读取文件', {
      references: [{ id: 'ref-1', kind: 'image', name: '参考图', url: 'data:image/png;base64,abc' }],
      files: [{ id: 'file-1', name: 'brief.txt', mimeType: 'text/plain', content: 'brief', encoding: 'utf8' }],
    }),
    turn('q-1', 'duplicate'),
    ...Array.from({ length: MAX_QUEUED_AGENT_TURNS + 2 }, (_, index) => turn(`q-${index + 2}`, `任务 ${index + 2}`)),
  ];
  const normalized = normalizeAgentQueuedTurns(raw);

  assert.equal(normalized.length, MAX_QUEUED_AGENT_TURNS);
  assert.equal(normalized[0].references[0].url, 'data:image/png;base64,abc');
  assert.equal(normalized[0].files[0].content, 'brief');
  assert.equal(normalized.filter((item) => item.id === 'q-1').length, 1);
});

test('removing a queue item leaves the remaining durable order intact', () => {
  const queued = [turn('q-1', 'a'), turn('q-2', 'b'), turn('q-3', 'c')];
  assert.deepEqual(removeQueuedAgentTurn(queued, 'q-2').map((item) => item.id), ['q-1', 'q-3']);
  assert.equal(firstQueuedAgentTurn(removeQueuedAgentTurn(queued, 'q-1'))?.id, 'q-2');
});
