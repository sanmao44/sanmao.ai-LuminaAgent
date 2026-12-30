import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const runtime = createTsRequire(process.cwd())('./packages/task-runtime/agent-schedule');

test('one-time schedules reject past and excessively distant times', () => {
  const now = Date.parse('2026-01-01T00:00:00.000Z');
  assert.equal(runtime.initialScheduleTime({ kind: 'once', at: '2026-01-01T00:01:00.000Z' }, 'UTC', now), now + 60_000);
  assert.throws(() => runtime.initialScheduleTime({ kind: 'once', at: '2025-12-31T23:59:59.000Z' }, 'UTC', now));
  assert.throws(() => runtime.initialScheduleTime({ kind: 'once', at: '2028-01-01T00:00:00.000Z' }, 'UTC', now));
});

test('daily schedules use the named timezone and run once at a fall-back wall time', () => {
  const beforeFirstOccurrence = Date.parse('2026-11-01T04:00:00.000Z');
  assert.equal(
    runtime.nextDailyOccurrenceAfter(beforeFirstOccurrence, 'America/New_York', '01:30'),
    Date.parse('2026-11-01T05:30:00.000Z'),
  );
  assert.equal(
    runtime.nextScheduleTimeAfterOccurrence(
      { kind: 'daily', time: '01:30' }, 'America/New_York', Date.parse('2026-11-01T05:30:01.000Z'),
    ),
    Date.parse('2026-11-02T06:30:00.000Z'),
  );
});

test('daily schedules advance to the first valid minute after a spring-forward gap', () => {
  assert.equal(
    runtime.nextDailyOccurrenceAfter(Date.parse('2026-03-08T05:00:00.000Z'), 'America/New_York', '02:30'),
    Date.parse('2026-03-08T07:00:00.000Z'),
  );
});

test('schedule runtime rejects malformed wall times and timezones', () => {
  assert.throws(() => runtime.nextDailyOccurrenceAfter(Date.now(), 'No/Such_Zone', '09:00'));
  assert.throws(() => runtime.nextDailyOccurrenceAfter(Date.now(), 'UTC', '24:00'));
  assert.equal(runtime.isScheduleRunActive('waiting_for_approval'), true);
  assert.equal(runtime.isScheduleRunActive('failed'), false);
});

test('weekly rules use the local weekday, skip weekends, allow Sunday and reject ambiguous sets', () => {
  const week = { kind: 'weekly', time: '09:00', weekdays: [1, 2, 3, 4, 5] };
  const friday = Date.parse('2026-01-02T01:00:00Z');
  assert.equal(runtime.initialScheduleTime(week, 'Asia/Shanghai', friday - 1), friday);
  assert.equal(runtime.nextScheduleTimeAfterOccurrence(week, 'Asia/Shanghai', friday), Date.parse('2026-01-05T01:00:00Z'));
  assert.equal(runtime.nextScheduleTimeAfterOccurrence(week, 'Asia/Shanghai', friday - 1), friday);
  assert.equal(runtime.initialScheduleTime({ ...week, weekdays: [0], time: '00:05' }, 'Asia/Shanghai', friday), Date.parse('2026-01-03T16:05:00Z'));
  for (const weekdays of [[], [0, 0], [1, 7], [-1], ['1'], [3.2], null]) {
    assert.throws(() => runtime.initialScheduleTime({ ...week, weekdays }, 'UTC', friday));
  }
});

test('the one-off editor and weekly scheduler agree across DST in the selected zone', () => {
  const zone = 'America/New_York';
  const spring = runtime.scheduleInstant('2026-03-08T02:30', zone);
  assert.equal(spring, Date.parse('2026-03-08T07:00:00Z'));
  assert.equal(runtime.scheduleWallTime(spring, zone), '2026-03-08T03:00');
  assert.equal(runtime.initialScheduleTime({ kind: 'weekly', time: '02:30', weekdays: [0] }, zone, spring - 3600000), spring);
  assert.equal(runtime.scheduleInstant('2026-11-01T01:30', zone), Date.parse('2026-11-01T05:30:00Z'));
  assert.throws(() => runtime.scheduleInstant('2026-02-30T01:30', zone));
  assert.throws(() => runtime.scheduleInstant('2026-11-01T25:30', zone));
});
