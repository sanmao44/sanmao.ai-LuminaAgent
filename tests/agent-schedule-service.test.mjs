import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const { createAgentScheduleService } = createTsRequire(process.cwd())('./apps/worker/agent-schedule-service');

function makeRepository() {
  const records = new Map();
  return {
    records,
    async list(limit = 1_000) { return [...records.values()].slice(0, limit).map((value) => structuredClone(value)); },
    async find(id) { return structuredClone(records.get(id) || null); },
    async findByIdempotencyKey(key) { return structuredClone([...records.values()].find((value) => value.idempotencyKey === key) || null); },
    async insert(record) {
      const existing = [...records.values()].find((value) => value.idempotencyKey === record.idempotencyKey);
      if (existing) return { task: structuredClone(existing), created: false };
      records.set(record.id, structuredClone(record));
      return { task: structuredClone(record), created: true };
    },
    async updateIf(id, change) {
      const current = records.get(id);
      if (!current) return null;
      const patch = change(structuredClone(current));
      if (!patch) return null;
      const next = { ...current, ...patch, id };
      records.set(id, structuredClone(next));
      return structuredClone(next);
    },
  };
}

function fixture(now) {
  const repository = makeRepository();
  const attempts = [];
  const runs = new Map();
  const cancelled = [];
  let failNextStart = false;
  const deps = {
    repository,
    now: () => now.value,
    newId: () => `schedule-${repository.records.size + 1}`,
    isAuthorizedProject: (directory) => directory === 'C:/Projects/demo',
    listProjects: () => [{ directory: 'C:/Projects/demo', writable: true }],
    async startRun(request) {
      attempts.push(request);
      if (failNextStart) {
        failNextStart = false;
        throw new Error('injected start failure');
      }
      let reply = runs.get(request.runId);
      if (!reply) {
        reply = { run: { runId: request.runId, state: 'running', updatedAt: new Date(now.value).toISOString(), completedToolCalls: 0 } };
        runs.set(request.runId, reply);
      }
      return reply;
    },
    async readRun(owner, runId) { return owner === 'owner-a' ? runs.get(runId) || null : null; },
    async controlRun(owner, runId, action) {
      cancelled.push([owner, runId, action]);
      const reply = runs.get(runId);
      if (reply) runs.set(runId, { ...reply, run: { ...reply.run, state: action === 'cancel' ? 'cancelled' : action === 'pause' ? 'paused' : 'running' } });
    },
  };
  return {
    repository, attempts, runs, cancelled,
    service: () => createAgentScheduleService(deps),
    setNow(value) { now.value = value; },
    failStart() { failNextStart = true; },
  };
}

function createInput(requestId, overrides = {}) {
  return {
    requestId,
    prompt: '每天整理一份简短的技术动态摘要。',
    rule: { kind: 'daily', time: '09:00' },
    timeZone: 'UTC',
    mode: 'conversation',
    ...overrides,
  };
}

test('scheduled definitions are owner scoped and request creation is idempotent', async () => {
  const state = fixture({ value: Date.parse('2026-01-01T08:00:00Z') });
  const service = state.service();
  const input = createInput('123e4567-e89b-42d3-a456-426614174000');
  const first = await service.create('owner-a', input);
  const duplicate = await service.create('owner-a', input);
  assert.equal(first.id, duplicate.id);
  assert.equal((await service.list('owner-b')).schedules.length, 0);
  assert.equal(await service.change('owner-b', first.id, 'cancel'), null);
});

test('a due schedule starts one durable AgentRun and survives reconciler recreation without duplicate starts', async () => {
  const state = fixture({ value: Date.parse('2026-01-01T08:00:00Z') });
  const input = createInput('123e4567-e89b-42d3-a456-426614174001');
  const schedule = await state.service().create('owner-a', input);
  state.setNow(Date.parse('2026-01-01T09:00:01Z'));
  assert.deepEqual(await state.service().reconcile(), { scanned: 1, started: 1, skipped: 0, failed: 0 });
  assert.equal(state.attempts.length, 1);
  assert.equal(state.attempts[0].body.interactionMode, 'conversation');
  assert.deepEqual(state.attempts[0].body.messages, [{ role: 'user', content: input.prompt }]);
  assert.equal(state.attempts[0].body.projectDirectory, undefined);

  const restartedService = state.service();
  assert.deepEqual(await restartedService.reconcile(), { scanned: 1, started: 0, skipped: 0, failed: 0 });
  assert.equal(state.attempts.length, 1);
  const listed = await restartedService.list('owner-a');
  assert.equal(listed.schedules[0].occurrences[0].state, 'running');
});

test('a missed daily window catches up once, then advances beyond all missed windows', async () => {
  const state = fixture({ value: Date.parse('2026-01-01T08:00:00Z') });
  await state.service().create('owner-a', createInput('123e4567-e89b-42d3-a456-426614174002'));
  state.setNow(Date.parse('2026-01-05T11:00:00Z'));
  const result = await state.service().reconcile();
  assert.equal(result.started, 1);
  assert.equal(state.attempts.length, 1);
  const listed = await state.service().list('owner-a');
  assert.equal(listed.schedules[0].occurrences.length, 1);
  assert.equal(listed.schedules[0].nextRunAt, '2026-01-06T09:00:00.000Z');
});

test('overlapping occurrences are recorded as skipped without starting a second AgentRun', async () => {
  const state = fixture({ value: Date.parse('2026-01-01T23:00:00Z') });
  await state.service().create('owner-a', createInput('123e4567-e89b-42d3-a456-426614174003', { rule: { kind: 'daily', time: '00:00' } }));
  state.setNow(Date.parse('2026-01-02T00:00:01Z'));
  await state.service().reconcile();
  state.setNow(Date.parse('2026-01-03T00:00:01Z'));
  const result = await state.service().reconcile();
  assert.equal(result.skipped, 1);
  assert.equal(state.attempts.length, 1);
  const listed = await state.service().list('owner-a');
  assert.equal(listed.schedules[0].occurrences[0].state, 'skipped_overlap');
  assert.match(listed.schedules[0].occurrences[0].note, /上一次运行尚未结束/u);
});

test('a failed dispatch keeps its occurrence key so restart retries the same AgentRun idempotently', async () => {
  const state = fixture({ value: Date.parse('2026-01-01T08:00:00Z') });
  await state.service().create('owner-a', createInput('123e4567-e89b-42d3-a456-426614174004', { rule: { kind: 'once', at: '2026-01-01T09:00:00.000Z' } }));
  state.failStart();
  state.setNow(Date.parse('2026-01-01T09:00:01Z'));
  assert.equal((await state.service().reconcile()).failed, 1);
  assert.equal((await state.service().reconcile()).started, 1);
  assert.equal(state.attempts.length, 2);
  assert.equal(state.attempts[0].runId, state.attempts[1].runId);
});

test('one-time schedules stay controllable while their AgentRun is active and complete after it settles', async () => {
  const state = fixture({ value: Date.parse('2026-01-01T08:00:00Z') });
  await state.service().create('owner-a', createInput('123e4567-e89b-42d3-a456-426614174008', { rule: { kind: 'once', at: '2026-01-01T09:00:00.000Z' } }));
  state.setNow(Date.parse('2026-01-01T09:00:01Z'));
  await state.service().reconcile();
  let schedule = (await state.service().list('owner-a')).schedules[0];
  assert.equal(schedule.state, 'active');
  await state.service().change('owner-a', schedule.id, 'pause');
  assert.deepEqual(state.cancelled[0].slice(0, 3), ['owner-a', state.attempts[0].runId, 'pause']);
  await state.service().change('owner-a', schedule.id, 'resume');
  assert.deepEqual(state.cancelled[1].slice(0, 3), ['owner-a', state.attempts[0].runId, 'resume']);
  state.runs.set(state.attempts[0].runId, { run: { runId: state.attempts[0].runId, state: 'succeeded', updatedAt: new Date().toISOString(), completedToolCalls: 0 }, result: { message: '任务完成' } });
  await state.service().reconcile();
  schedule = (await state.service().list('owner-a')).schedules[0];
  assert.equal(schedule.state, 'completed');
  assert.equal(schedule.occurrences[0].resultText, '任务完成');
});

test('pause and cancellation stop future occurrences, while cancellation reaches the active AgentRun', async () => {
  const state = fixture({ value: Date.parse('2026-01-01T08:00:00Z') });
  const schedule = await state.service().create('owner-a', createInput('123e4567-e89b-42d3-a456-426614174005'));
  await state.service().change('owner-a', schedule.id, 'pause');
  state.setNow(Date.parse('2026-01-01T10:00:00Z'));
  assert.equal((await state.service().reconcile()).started, 0);
  await state.service().change('owner-a', schedule.id, 'resume');
  assert.equal((await state.service().reconcile()).started, 0);
  state.setNow(Date.parse('2026-01-02T09:00:01Z'));
  await state.service().reconcile();
  const current = (await state.service().list('owner-a')).schedules[0];
  await state.service().change('owner-a', current.id, 'cancel');
  assert.equal(state.cancelled.length, 1);
  state.setNow(Date.parse('2026-01-03T09:00:01Z'));
  assert.equal((await state.service().reconcile()).started, 0);
});

test('manual retry uses the original schedule configuration and deduplicates by failed run ID', async () => {
  const state = fixture({ value: Date.parse('2026-01-01T08:00:00Z') });
  const service = state.service();
  const input = createInput('123e4567-e89b-42d3-a456-426614174010', {
    mode: 'work', projectDirectory: 'C:/Projects/demo', model: 'configured-model',
  });
  const schedule = await service.create('owner-a', input);
  state.setNow(Date.parse('2026-01-01T09:00:01Z'));
  await service.reconcile();
  const original = state.attempts[0];
  assert.equal(await service.retry('owner-a', schedule.id, original.runId), null);
  assert.equal(await service.retry('owner-b', schedule.id, original.runId), null);
  assert.equal(state.attempts.length, 1);
  state.runs.set(original.runId, {
    ...state.runs.get(original.runId),
    run: { ...state.runs.get(original.runId).run, state: 'failed', error: 'temporary failure' },
  });
  const nextRunAt = (await service.list('owner-a')).schedules[0].nextRunAt;
  state.failStart();

  const retried = await service.retry('owner-a', schedule.id, original.runId);
  assert.equal(state.attempts.length, 2);
  const retryRequest = state.attempts[1];
  assert.notEqual(retryRequest.runId, original.runId);
  assert.deepEqual(retryRequest.body.messages, [{ role: 'user', content: input.prompt }]);
  assert.equal(retryRequest.body.interactionMode, 'work');
  assert.equal(retryRequest.body.projectDirectory, 'C:/Projects/demo');
  assert.equal(retryRequest.body.model, 'configured-model');
  assert.equal(retried.nextRunAt, nextRunAt);
  assert.equal(retried.occurrences.find((item) => item.runId === retryRequest.runId).retryOfRunId, original.runId);

  const duplicate = await service.retry('owner-a', schedule.id, original.runId);
  assert.equal(state.attempts.length, 2);
  assert.equal(duplicate.occurrences.find((item) => item.retryOfRunId === original.runId).runId, retryRequest.runId);
  assert.equal(await service.reconcile().then((result) => result.started), 1);
  assert.equal(state.attempts.length, 3);
  assert.equal(state.attempts[2].runId, retryRequest.runId);
  assert.equal((await service.list('owner-a')).schedules[0].nextRunAt, nextRunAt);
});

test('a failed completed one-time schedule can be retried and completes after the retry settles', async () => {
  const state = fixture({ value: Date.parse('2026-01-01T08:00:00Z') });
  const service = state.service();
  const schedule = await service.create('owner-a', createInput('123e4567-e89b-42d3-a456-426614174011', {
    rule: { kind: 'once', at: '2026-01-01T09:00:00.000Z' },
  }));
  state.setNow(Date.parse('2026-01-01T09:00:01Z'));
  await service.reconcile();
  const originalRunId = state.attempts[0].runId;
  state.runs.set(originalRunId, {
    ...state.runs.get(originalRunId),
    run: { ...state.runs.get(originalRunId).run, state: 'failed' },
  });
  await service.reconcile();
  assert.equal((await service.list('owner-a')).schedules[0].state, 'completed');

  const retried = await service.retry('owner-a', schedule.id, originalRunId);
  assert.equal(retried.state, 'active');
  assert.equal(state.attempts.length, 2);
  const retryRunId = state.attempts[1].runId;
  assert.equal((await service.reconcile()).scanned, 1);
  assert.equal((await service.list('owner-a')).schedules[0].state, 'active');
  state.runs.set(retryRunId, { ...state.runs.get(retryRunId), run: { ...state.runs.get(retryRunId).run, state: 'failed' } });
  await service.reconcile();
  assert.equal((await service.list('owner-a')).schedules[0].state, 'completed');
});

test('work schedules require an authorized project and never store a project-scoped browser grant', async () => {
  const state = fixture({ value: Date.parse('2026-01-01T08:00:00Z') });
  const service = state.service();
  const input = createInput('123e4567-e89b-42d3-a456-426614174006', {
    mode: 'work', projectDirectory: 'C:/Projects/demo', rule: { kind: 'once', at: '2026-01-01T09:00:00.000Z' },
  });
  await service.create('owner-a', input);
  state.setNow(Date.parse('2026-01-01T09:00:01Z'));
  await service.reconcile();
  assert.equal(state.attempts[0].body.projectDirectory, 'C:/Projects/demo');
  assert.equal(Object.keys(state.attempts[0].body).some((key) => /grant|cookie|token/iu.test(key)), false);
  await assert.rejects(() => service.create('owner-a', { ...input, requestId: '123e4567-e89b-42d3-a456-426614174007', projectDirectory: 'C:/Projects/other' }));
});
