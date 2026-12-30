import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

function loadTransport({ trusted = true, owner = 'owner-hash', schedules = [], createResult = null, changeResult = null, deleteResult = false, retryResult = null } = {}) {
  const calls = [];
  const transport = createTsRequire(process.cwd(), {
    '@/lib/auth': { isTrustedAppRequest: () => trusted },
    './agent-project-access-transport': { assistantRunOwner: () => owner },
    './agent-schedule-composition': {
      listAgentSchedules: async (value) => { calls.push(['list', value]); return { schedules, projects: [] }; },
      createAgentSchedule: async (value, input) => { calls.push(['create', value, input]); return createResult; },
      changeAgentSchedule: async (value, id, action) => { calls.push(['change', value, id, action]); return changeResult; },
      deleteAgentSchedule: async (value, id, version) => { calls.push(['delete', value, id, version]); return deleteResult; },
      editAgentSchedule: async (...args) => { calls.push(['edit', ...args]); return changeResult; },
      runAgentScheduleNow: async (...args) => { calls.push(['trial', ...args]); return changeResult; },
      readAgentScheduleOccurrence: async (...args) => { calls.push(['detail', ...args]); return changeResult; },
      retryAgentSchedule: async (value, id, runId) => { calls.push(['retry', value, id, runId]); return retryResult; },
    },
  })('./apps/api/agent-schedule-transport');
  return { transport, calls };
}

test('schedule transport requires trusted app access before touching schedule application state', async () => {
  const { transport, calls } = loadTransport({ trusted: false });
  const response = await transport.handleAgentSchedulesRequest(new Request('http://localhost/api/agent/schedules'));
  assert.equal(response.status, 401);
  assert.equal(calls.length, 0);
});

test('schedule transport scopes list and create operations to the authenticated owner', async () => {
  const created = { id: 'schedule-1', state: 'active' };
  const { transport, calls } = loadTransport({ owner: 'owner-a', createResult: created });
  const listResponse = await transport.handleAgentSchedulesRequest(new Request('http://localhost/api/agent/schedules'));
  assert.equal(listResponse.status, 200);
  assert.deepEqual(calls[0], ['list', 'owner-a']);

  const input = { requestId: '123e4567-e89b-42d3-a456-426614174099', prompt: 'daily report' };
  const createResponse = await transport.handleAgentSchedulesRequest(new Request('http://localhost/api/agent/schedules', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  }));
  assert.equal(createResponse.status, 201);
  assert.deepEqual(calls[1], ['create', 'owner-a', input]);
});

test('schedule retry validates the run ID and remains owner scoped', async () => {
  const { transport, calls } = loadTransport({ owner: 'owner-c', retryResult: { id: 'schedule-3', state: 'active' } });
  const invalid = await transport.handleAgentScheduleChangeRequest(new Request('http://localhost/api/agent/schedules/schedule-3', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'retry', runId: '' }),
  }), 'schedule-3');
  assert.equal(invalid.status, 400);
  assert.equal(calls.length, 0);

  const valid = await transport.handleAgentScheduleChangeRequest(new Request('http://localhost/api/agent/schedules/schedule-3', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'retry', runId: 'run-failed' }),
  }), 'schedule-3');
  assert.equal(valid.status, 200);
  assert.deepEqual(calls[0], ['retry', 'owner-c', 'schedule-3', 'run-failed']);
});

test('schedule retry reports a stale or unavailable occurrence as a conflict', async () => {
  const { transport } = loadTransport({ owner: 'owner-c' });
  const response = await transport.handleAgentScheduleChangeRequest(new Request('http://localhost/api/agent/schedules/schedule-3', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'retry', runId: 'run-failed' }),
  }), 'schedule-3');
  assert.equal(response.status, 409);
});

test('schedule transport validates actions and keeps updates owner scoped', async () => {
  const { transport, calls } = loadTransport({ owner: 'owner-b', changeResult: { id: 'schedule-2', state: 'paused' }, deleteResult: true });
  const invalid = await transport.handleAgentScheduleChangeRequest(new Request('http://localhost/api/agent/schedules/schedule-2', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'delete' }),
  }), 'schedule-2');
  assert.equal(invalid.status, 400);
  assert.equal(calls.length, 0);

  const deleted = await transport.handleAgentScheduleChangeRequest(new Request('http://localhost/api/agent/schedules/schedule-2', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'delete', expectedUpdatedAt: 'v1' }),
  }), 'schedule-2');
  assert.equal(deleted.status, 204);
  assert.deepEqual(calls[0], ['delete', 'owner-b', 'schedule-2', 'v1']);

  const stale = loadTransport({ owner: 'owner-b', deleteResult: false });
  const conflict = await stale.transport.handleAgentScheduleChangeRequest(new Request('http://localhost/api/agent/schedules/schedule-2', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'delete', expectedUpdatedAt: 'stale' }),
  }), 'schedule-2');
  assert.equal(conflict.status, 409);

  const valid = await transport.handleAgentScheduleChangeRequest(new Request('http://localhost/api/agent/schedules/schedule-2', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'pause' }),
  }), 'schedule-2');
  assert.equal(valid.status, 200);
  assert.deepEqual(calls[1], ['change', 'owner-b', 'schedule-2', 'pause']);
});

test('edit, trial and full result transport require a trusted caller and forward only the authenticated owner', async () => {
  const url = 'http://localhost/api/agent/schedules/s1';
  const edit = { action: 'edit', definition: { name: 'daily' }, owner: 'other', expectedUpdatedAt: 'v1' };
  const trial = { action: 'runNow', requestId: 'key', expectedUpdatedAt: 'v1' };
  const patch = (value) => new Request(url, { method: 'PATCH', body: JSON.stringify(value) });
  const detail = () => new Request(url + '?runId=run-1');
  const rejected = loadTransport({ trusted: false });
  assert.equal((await rejected.transport.handleAgentScheduleChangeRequest(patch(edit), 's1')).status, 401);
  assert.equal((await rejected.transport.handleAgentScheduleOccurrenceRequest(detail(), 's1')).status, 401);
  assert.deepEqual(rejected.calls, []);
  const { transport, calls } = loadTransport({ changeResult: { id: 's1' } });
  assert.equal((await transport.handleAgentScheduleOccurrenceRequest(new Request(url), 's1')).status, 400);
  assert.equal((await transport.handleAgentScheduleChangeRequest(patch({ action: 'edit' }), 's1')).status, 400);
  for (const body of [edit, trial]) assert.equal((await transport.handleAgentScheduleChangeRequest(patch(body), 's1')).status, 200);
  const response = await transport.handleAgentScheduleOccurrenceRequest(detail(), 's1');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(calls, [
    ['edit', 'owner-hash', 's1', 'v1', edit.definition], ['trial', 'owner-hash', 's1', 'v1', 'key'], ['detail', 'owner-hash', 's1', 'run-1'],
  ]);
  const stale = loadTransport();
  assert.equal((await stale.transport.handleAgentScheduleChangeRequest(patch(trial), 's1')).status, 409);
  assert.equal((await stale.transport.handleAgentScheduleOccurrenceRequest(detail(), 's1')).status, 404);
});
