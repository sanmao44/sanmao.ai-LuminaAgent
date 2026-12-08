import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { agentModelIdForSessionWrite, reasoningEffortForSessionWrite, saveSessionAgentModel } = load('./lib/conversation/session-model');
const { queueSessionMutation } = load('./lib/agent/approval-session');
const session = (id, agentModelId) => ({ id, title: id, agentModelId, createdAt: 1, updatedAt: 2, messages: [] });

function repositoryFor(...sessions) {
  const data = new Map(sessions.map((entry) => [entry.id, entry]));
  return {
    async get(id) { return structuredClone(data.get(id) ?? null); },
    async save(entry) { data.set(entry.id, structuredClone(entry)); },
  };
}

test('new and legacy sessions default to auto without inheriting the last open chat', () => {
  assert.equal(agentModelIdForSessionWrite(null, 'auto'), 'auto');
  assert.equal(agentModelIdForSessionWrite(null, 'chosen-for-draft'), 'chosen-for-draft');
  assert.equal(agentModelIdForSessionWrite(session('legacy'), 'unrelated-manual-choice'), 'auto');
  assert.equal(agentModelIdForSessionWrite(session('explicit', 'auto'), 'unrelated-manual-choice'), 'auto');
});

test('rapid model changes stay scoped to their conversation across queued background completion and reload', async () => {
  const queues = new Map();
  const repo = repositoryFor(session('a', 'old-model'), session('b', 'other-model'));
  const resume = Promise.withResolvers();
  const completed = [{ id: 'reply', role: 'assistant', content: '后台生成完毕' }];
  const initialWrite = queueSessionMutation(queues, 'a', () => resume.promise);
  const selectA = queueSessionMutation(queues, 'a', () => saveSessionAgentModel(repo, 'a', 'chosen-a', { now: 5 }));
  const selectB = queueSessionMutation(queues, 'b', () => saveSessionAgentModel(repo, 'b', 'chosen-b', { now: 6 }));
  const selectAAgain = queueSessionMutation(queues, 'a', () => saveSessionAgentModel(repo, 'a', 'newest-a', { now: 7 }));
  const finishA = queueSessionMutation(queues, 'a', async () => {
    const persisted = await repo.get('a');
    await repo.save({ ...persisted, messages: completed, agentModelId: agentModelIdForSessionWrite(persisted, 'auto') });
  });
  await selectB;
  assert.equal((await repo.get('b')).agentModelId, 'chosen-b', 'A does not block writes to B');
  resume.resolve();
  await Promise.all([initialWrite, selectA, selectAAgain, finishA]);
  assert.deepEqual(await repo.get('a'), { ...session('a', 'newest-a'), updatedAt: 7, messages: completed });
  assert.equal((await repo.get('b')).agentModelId, 'chosen-b');
});

test('reasoning follows the conversation model, including its initial draft, without inheriting a stale completion', async () => {
  assert.equal(reasoningEffortForSessionWrite(null, 'high'), 'high');
  assert.equal(reasoningEffortForSessionWrite(null, 'unknown'), undefined);
  assert.equal(reasoningEffortForSessionWrite(session('legacy'), 'high'), undefined);
  const repo = repositoryFor(session('a', 'manual'), session('b', 'other-model'));
  await saveSessionAgentModel(repo, 'a', 'manual', { reasoningEffort: 'max' });
  assert.equal(reasoningEffortForSessionWrite(await repo.get('a'), 'low'), 'max');
  assert.equal((await repo.get('b')).reasoningEffort, undefined);
  await saveSessionAgentModel(repo, 'a', 'new-model');
  assert.equal(reasoningEffortForSessionWrite(await repo.get('a'), 'max'), undefined);
  await saveSessionAgentModel(repo, 'a', 'auto', { reasoningEffort: 'max' });
  assert.equal((await repo.get('a')).reasoningEffort, undefined);
});

test('auto may be saved explicitly but a deleted session cannot be recreated by a queued model change', async () => {
  const repo = repositoryFor(session('a', 'model-a'));
  assert.equal((await saveSessionAgentModel(repo, 'a', 'auto')).agentModelId, 'auto');
  assert.equal(await saveSessionAgentModel(repo, 'deleted', 'model-a'), null);
  assert.equal(await repo.get('deleted'), null);
});
