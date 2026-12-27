import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

function loadTransport({ trusted = true, owner = 'owner-hash', schedules = [], createResult = null, changeResult = null, retryResult = null } = {}) {
  const calls = [];
  const transport = createTsRequire(process.cwd(), {
    '@/lib/auth': { isTrustedAppRequest: () => trusted },
    './agent-project-access-transport': { assistantRunOwner: () => owner },
    './agent-schedule-composition': {
      listAgentSchedules: async (value) => { calls.push(['list', value]); return { schedules, projects: [] }; },
      createAgentSchedule: async (value, input) => { calls.push(['create', value, input]); return createResult; },
      changeAgentSchedule: async (value, id, action) => { calls.push(['change', value, id, action]); return changeResult; },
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
  const { transport, calls } = loadTransport({ owner: 'owner-b', changeResult: { id: 'schedule-2', state: 'paused' } });
  const invalid = await transport.handleAgentScheduleChangeRequest(new Request('http://localhost/api/agent/schedules/schedule-2', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'delete' }),
  }), 'schedule-2');
  assert.equal(invalid.status, 400);
  assert.equal(calls.length, 0);

  const valid = await transport.handleAgentScheduleChangeRequest(new Request('http://localhost/api/agent/schedules/schedule-2', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'pause' }),
  }), 'schedule-2');
  assert.equal(valid.status, 200);
  assert.deepEqual(calls[0], ['change', 'owner-b', 'schedule-2', 'pause']);
});
