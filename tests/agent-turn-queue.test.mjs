import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const {
  MAX_QUEUED_AGENT_TURNS,
  enqueueAgentTurn,
  editAgentQueue,
  firstQueuedAgentTurn,
  normalizeAgentQueuedTurns,
  removeQueuedAgentTurn,
} = createTsRequire(process.cwd())('./lib/agent/turn-queue');

const { reasoningEffortForModel } = createTsRequire(process.cwd())('./packages/contracts/agent-reasoning');

const turn = (id, content, extra = {}) => ({
  id,
  content,
  references: [],
  files: [],
  createdAt: 100,
  ...extra,
});

const canvasQueue = createTsRequire(process.cwd())('./lib/canvas/agent-turn-queue');
const canvasTurn = (id, content = id, extra = {}) => ({
  id, content, createdAt: 100, references: [], pastedReferences: [], canvasNodeIds: [],
  contextBlock: 'canvas snapshot', model: 'chat', imageModelId: 'image', webMode: 'off', autoApply: true, projectBrief: null,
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

test('queue edits preserve the item ID, attachments and the remaining order', () => {
  const attachment = { id: 'attachment', name: 'sample.txt', mimeType: 'text/plain', content: 'sample' };
  const original = [turn('q-1', 'first'), turn('q-2', 'second', { files: [attachment], model: 'auto' }), turn('q-3', 'third')];
  const edited = editAgentQueue(original, 'q-2', { kind: 'edit', content: ' edited ' });
  assert.deepEqual(edited[1], { ...original[1], content: 'edited' });
  assert.deepEqual(editAgentQueue(edited, 'q-2', { kind: 'edit', content: ' ' }), edited);
  const prioritized = editAgentQueue(edited, 'q-2', { kind: 'prioritize' });
  assert.deepEqual(prioritized.map(({ id }) => id), ['q-2', 'q-1', 'q-3']);
  assert.deepEqual(editAgentQueue(prioritized, 'q-2', { kind: 'remove' }).map(({ id }) => id), ['q-1', 'q-3']);
  assert.equal(original[1].content, 'second');
});


test('Agent queue retains only its enqueue-time model, reasoning level and public project revision', () => {
  const revision = 'a011ae22-3333-4444-8555-123456789abc';
  const model = 'model-at-enqueue';
  const queue = normalizeAgentQueuedTurns(JSON.parse(JSON.stringify([
    turn('q-settings', '跑一下项目测试', { model, reasoningEffort: 'max', projectGrantRevision: revision, projectGrantToken: 'not-for-history' }),
    turn('q-legacy', '再检查一下'),
    turn('q-invalid', '只是说明', { model: 'auto', reasoningEffort: 'unknown', projectGrantRevision: 'not-a-revision' }),
  ])));
  assert.deepEqual(queue[0], turn('q-settings', '跑一下项目测试', { model, reasoningEffort: 'max', projectGrantRevision: revision }));
  assert.equal(queue[1].reasoningEffort, undefined);
  assert.equal(queue[1].projectGrantRevision, undefined);
  assert.equal(queue[2].reasoningEffort, undefined);
  assert.equal(queue[2].projectGrantRevision, undefined);
  const models = [{ id: model, agentReasoningEfforts: ['low', 'high', 'max'] }, { id: 'later-model' }];
  assert.equal(reasoningEffortForModel(queue[0].model, models, queue[0].reasoningEffort), 'max');
  assert.equal(reasoningEffortForModel(queue[1].model || 'auto', models, queue[1].reasoningEffort), 'auto');
  assert.equal(reasoningEffortForModel(queue[0].model, [], queue[0].reasoningEffort), 'auto');
  const [edited] = editAgentQueue(queue, queue[0].id, { kind: 'edit', content: '跑一下构建' });
  assert.deepEqual(edited, turn('q-settings', '跑一下构建', { model, reasoningEffort: 'max' }));
});

test('canvas queue keeps FIFO snapshots isolated from later selection changes', async () => {
  const first = canvasTurn('canvas-1', '先分析这张图', {
    references: [{ id: 'r1', kind: 'image', name: '参考图', url: 'https://assets.test/ref.png', nodeId: 'node-1' }],
    canvasNodeIds: ['node-1'],
    contextBlock: 'enqueue-time canvas context',
    model: 'model-at-enqueue',
    projectBrief: { intent: '做活动主视觉', style: '简洁', audience: '年轻人', constraints: '不要人物', deliverable: 'image' },
  });
  const archived = await canvasQueue.snapshotCanvasQueuedTurn(first, async (urls) => new Map([[urls[0], '/api/storage/file?name=ref.png']]));
  const second = canvasTurn('canvas-2', '然后执行测试');
  assert.equal(archived.references[0].url, '/api/storage/file?name=ref.png');
  assert.equal(archived.contextBlock, 'enqueue-time canvas context');
  assert.equal(archived.canvasNodeIds[0], 'node-1');
  assert.deepEqual([archived, second].map((item) => item.id), ['canvas-1', 'canvas-2']);
  assert.equal(archived.model, 'model-at-enqueue');
  assert.deepEqual(archived.projectBrief, first.projectBrief);
  assert.equal(canvasQueue.readCanvasQueuedTurns([{ ...archived, projectBrief: undefined }])[0].projectBrief, null);
});


test('Canvas queue restores the saved reasoning setting from a JSON round trip', async () => {
  const queued = await canvasQueue.snapshotCanvasQueuedTurn(canvasTurn('q-reasoning', '准备创意方案', { reasoningEffort: 'max' }));
  const [restored, legacy] = canvasQueue.readCanvasQueuedTurns(JSON.parse(JSON.stringify([queued, canvasTurn('q-legacy')])));
  assert.equal(restored.reasoningEffort, 'max');
  assert.equal(legacy.reasoningEffort, undefined);
  assert.deepEqual(canvasQueue.readCanvasQueuedTurns([{ ...queued, reasoningEffort: 'unsupported' }]), []);
});

test('canvas queue pauses at clarification, approval and unconfirmed outcomes', () => {
  const turns = [canvasTurn('canvas-1')];
  assert.equal(canvasQueue.nextCanvasQueuedTurn(turns, {
    scopeKey: 'p:c', loadedScopeKey: 'p:c', occupied: false, messages: [{ needsInput: true }],
  }), undefined);
  assert.equal(canvasQueue.nextCanvasQueuedTurn(turns, {
    scopeKey: 'p:c', loadedScopeKey: 'p:c', occupied: false, messages: [{ approval: { action: 'write' } }],
  }), undefined);
  assert.equal(canvasQueue.nextCanvasQueuedTurn(turns, {
    scopeKey: 'p:c', loadedScopeKey: 'p:c', occupied: false,
    messages: [{ assistantRun: { runId: 'run-1', scopeKey: 'p:c' }, outcomeUnconfirmed: true }],
  }), undefined);
  assert.equal(canvasQueue.nextCanvasQueuedTurn(turns, {
    scopeKey: 'p:c', loadedScopeKey: 'other', occupied: false, messages: [],
  }), undefined);
  assert.equal(canvasQueue.nextCanvasQueuedTurn(turns, {
    scopeKey: 'p:c', loadedScopeKey: 'p:c', occupied: false, messages: [],
  })?.id, 'canvas-1');
});

test('canvas queue handoff persists queue removal with the durable pending run', () => {
  const turns = [canvasTurn('run-1'), canvasTurn('run-2')];
  const transcript = [{ role: 'user', content: 'first' }, {
    role: 'assistant', pending: true, assistantRun: { runId: 'run-1', scopeKey: 'p:c' },
  }];
  let persisted;
  const handedOff = canvasQueue.handoffCanvasQueuedTurn(turns, transcript, 'p:c', (remaining, messages) => {
    persisted = { remaining, messages };
    return true;
  });
  assert.equal(handedOff, true);
  assert.deepEqual(persisted.remaining.map((item) => item.id), ['run-2']);
  assert.equal(persisted.messages.at(-1).assistantRun.runId, 'run-1');
  assert.equal(canvasQueue.handoffCanvasQueuedTurn(turns, [{ role: 'assistant', pending: false }], 'p:c', () => true), false);
});

test('only ambiguous dispatched runs require manual review', () => {
  assert.equal(canvasQueue.canvasRunOutcomeUnconfirmed(new Error('network lost'), true), true);
  assert.equal(canvasQueue.canvasRunOutcomeUnconfirmed(Object.assign(new Error('failed'), { terminalState: 'failed' }), true), false);
  assert.equal(canvasQueue.canvasRunOutcomeUnconfirmed(new Error('before dispatch'), false), false);
});


test('Canvas queue snapshots preserve bounded user file attachments across refresh', async () => {
  const file = { id: 'file-1', name: 'brief.md', mimeType: 'text/markdown', content: '# Brief', encoding: 'utf8', size: 7 };
  const queued = await canvasQueue.snapshotCanvasQueuedTurn(canvasTurn('q-files', '分析附件', { files: [file] }));
  assert.deepEqual(canvasQueue.readCanvasQueuedTurns(JSON.parse(JSON.stringify([queued])))[0].files, [file]);
  assert.deepEqual(canvasQueue.readCanvasQueuedTurns([{ ...queued, files: [{ ...file, content: 'x'.repeat(4 * 1024 * 1024 + 1) }] }]), []);
  assert.deepEqual(canvasQueue.readCanvasQueuedTurns([{ ...queued, files: Array.from({ length: 9 }, (_, index) => ({ ...file, id: `f-${index}` })) }]), []);
});

test('Canvas queues keep opt-in and opt-out for parallel review across refresh', async () => {
  const draft = canvasTurn('q-parallel-review', '准备创意方案', { reasoningEffort: 'max', parallelReview: true });
  const saved = await canvasQueue.snapshotCanvasQueuedTurn(draft);
  draft.parallelReview = false;
  const disabled = await canvasQueue.snapshotCanvasQueuedTurn({ ...draft, id: 'q-no-review' });
  const restored = canvasQueue.readCanvasQueuedTurns(JSON.parse(JSON.stringify([saved, disabled, canvasTurn('q-legacy')])));
  assert.deepEqual(restored.map(({ parallelReview }) => parallelReview), [true, false, undefined]);
  assert.deepEqual(canvasQueue.readCanvasQueuedTurns([{ ...saved, parallelReview: 'true' }]), []);
});
