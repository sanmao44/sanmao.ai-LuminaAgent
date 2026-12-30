import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const { collectScheduleNotices } = createTsRequire(process.cwd())('./components/agent-schedule-notices');

function schedule(id, occurrences, prompt = `Task ${id}`) {
  return { id, prompt, timeZone: 'UTC', occurrences };
}

test('legacy schedules notify failed and interrupted runs, but not old successes', () => {
  const notices = collectScheduleNotices([
    schedule('daily', [
      { runId: 'run-old', scheduledFor: '2026-12-25T09:00:00.000Z', state: 'failed' },
      { runId: 'run-ok', scheduledFor: '2026-12-26T09:00:00.000Z', state: 'succeeded' },
      { runId: 'run-new', scheduledFor: '2026-12-27T09:00:00.000Z', state: 'failed' },
      { runId: 'run-live', scheduledFor: '2026-12-28T09:00:00.000Z', state: 'running' },
      { runId: 'run-interrupted', scheduledFor: '2026-12-29T09:00:00.000Z', state: 'interrupted' },
    ]),
  ], new Set());

  assert.deepEqual(notices.map((notice) => notice.key), [
    JSON.stringify(['daily', 'run-interrupted', 'interrupted']),
    JSON.stringify(['daily', 'run-new']),
    JSON.stringify(['daily', 'run-old']),
  ]);
});

test('a failed occurrence stops generating a notice after a retry is recorded', () => {
  const notices = collectScheduleNotices([schedule('daily', [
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
  const notices = collectScheduleNotices([
    schedule('daily-a', [newer, fallback]),
    schedule('daily-b', [otherSchedule]),
  ], dismissed);

  assert.deepEqual(notices.map((notice) => notice.key), [
    JSON.stringify(['daily-b', 'same-run']),
    JSON.stringify(['daily-a', '2026-12-25T09:00:00.000Z']),
  ]);
});

test('completions require explicit opt-in both at dispatch and at display, and issues come first', () => {
  const first = { runId: 'run', scheduledFor: '2026-12-25T09:00:00.000Z', state: 'succeeded' };
  const optedIn = { ...first, notifySuccess: true };
  const current = { ...schedule('s', [optedIn]), notification: 'all', name: '资讯简报' };
  assert.deepEqual(collectScheduleNotices([{ ...current, occurrences: [first] }], new Set()), []);
  assert.deepEqual(collectScheduleNotices([{ ...current, notification: 'issues' }], new Set()), []);
  const failed = schedule('a', [{ ...first, scheduledFor: '2026-12-24T08:00:00Z', state: 'failed' }]);
  const result = collectScheduleNotices([current, failed], new Set());
  assert.deepEqual(result.map((notice) => notice.state), ['failed', 'succeeded']);
  assert.equal(result[1].title, '资讯简报');
});

test('reading a clarification or approval does not silence later requests or completion of that same run', () => {
  const read = new Set();
  const pending = (state, version) => collectScheduleNotices([{ ...schedule('s', [{
    runId: 'r', scheduledFor: '2026-12-25T09:00:00Z', state, notifySuccess: true, detailUpdatedAt: version,
  }]), notification: 'all' }], read);
  for (const [state, version] of [['waiting_for_input', '1'], ['waiting_for_input', '2'], ['waiting_for_approval', '3'], ['succeeded', '4']]) {
    const result = pending(state, version);
    assert.equal(result.length, 1);
    read.add(result[0].key);
    assert.deepEqual(pending(state, version), []);
  }
  assert.deepEqual(collectScheduleNotices([schedule('a', [{ state: 'interrupted', automaticRecoveryPending: true }])], read), []);
});
