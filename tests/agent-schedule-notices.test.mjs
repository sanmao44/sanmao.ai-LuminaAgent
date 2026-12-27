import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const { collectPendingAgentScheduleFailureNotices } = createTsRequire(process.cwd())('./components/agent-schedule-failure-notices');

function schedule(id, occurrences, prompt = `Task ${id}`) {
  return { id, prompt, timeZone: 'UTC', occurrences };
}

test('only failed AgentRun occurrences become notices, newest first', () => {
  const notices = collectPendingAgentScheduleFailureNotices([
    schedule('daily', [
      { runId: 'run-old', scheduledFor: '2026-12-25T09:00:00.000Z', state: 'failed' },
      { runId: 'run-ok', scheduledFor: '2026-12-26T09:00:00.000Z', state: 'succeeded' },
      { runId: 'run-new', scheduledFor: '2026-12-27T09:00:00.000Z', state: 'failed' },
      { runId: 'run-live', scheduledFor: '2026-12-28T09:00:00.000Z', state: 'running' },
      { runId: 'run-interrupted', scheduledFor: '2026-12-29T09:00:00.000Z', state: 'interrupted' },
    ]),
  ], new Set());

  assert.deepEqual(notices.map((notice) => notice.key), [
    JSON.stringify(['daily', 'run-new']),
    JSON.stringify(['daily', 'run-old']),
  ]);
});

test('a failed occurrence stops generating a notice after a retry is recorded', () => {
  const notices = collectPendingAgentScheduleFailureNotices([schedule('daily', [
    { runId: 'run-failed', scheduledFor: '2026-12-26T09:00:00.000Z', state: 'failed' },
    { runId: 'run-retry', retryOfRunId: 'run-failed', scheduledFor: '2026-12-26T10:00:00.000Z', state: 'running' },
  ])], new Set());

  assert.deepEqual(notices, []);
});

test('dismissal is scoped to one schedule occurrence and uses scheduled time when Run ID is absent', () => {
  const newer = { runId: 'same-run', scheduledFor: '2026-12-26T09:00:00.000Z', state: 'failed' };
  const otherSchedule = { ...newer };
  const fallback = { scheduledFor: '2026-12-25T09:00:00.000Z', state: 'failed' };
  const dismissed = new Set([JSON.stringify(['daily-a', 'same-run'])]);
  const notices = collectPendingAgentScheduleFailureNotices([
    schedule('daily-a', [newer, fallback]),
    schedule('daily-b', [otherSchedule]),
  ], dismissed);

  assert.deepEqual(notices.map((notice) => notice.key), [
    JSON.stringify(['daily-b', 'same-run']),
    JSON.stringify(['daily-a', '2026-12-25T09:00:00.000Z']),
  ]);
});
