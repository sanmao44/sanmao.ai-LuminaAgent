import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const {
  calendarDays,
  isValidLocalDateTime,
  localDateTimeInput,
  localDateTimeLabel,
  withLocalDate,
  withLocalHour,
  withLocalMinute,
} = createTsRequire(process.cwd())('./components/agent-schedule-date-time');

test('local date time values preserve the device local clock for a selected instant', () => {
  const instant = new Date(2026, 11, 26, 22, 47, 0, 0);
  const value = localDateTimeInput(instant.getTime());

  assert.equal(value, '2026-12-26T22:47');
  assert.equal(new Date(value).getTime(), instant.getTime());
  assert.equal(localDateTimeLabel(value), '2026年12月26日 22:47');
});

test('calendar contains six Sunday-first weeks and marks days outside its month', () => {
  const days = calendarDays(2026, 12);

  assert.equal(days.length, 42);
  assert.equal(days[0].date, '2026-11-29');
  assert.equal(days[0].inMonth, false);
  assert.equal(days[2].date, '2026-12-01');
  assert.equal(days[2].inMonth, true);
  assert.equal(days.filter((day) => day.inMonth).length, 31);
  assert.equal(days[41].date, '2027-01-09');
});

test('date, hour, and minute changes retain the other selected parts', () => {
  const value = '2026-12-26T08:35';

  assert.equal(withLocalDate(value, '2027-01-02'), '2027-01-02T08:35');
  assert.equal(withLocalHour(value, '19'), '2026-12-26T19:35');
  assert.equal(withLocalMinute(value, '04'), '2026-12-26T08:04');
});

test('local date time validation rejects impossible dates and out-of-range values', () => {
  assert.equal(isValidLocalDateTime('2026-02-28T23:59'), true);
  assert.equal(isValidLocalDateTime('2026-02-30T12:00'), false);
  assert.equal(isValidLocalDateTime('2026-12-26T24:00'), false);
  assert.equal(isValidLocalDateTime('2026-12-26T09:60'), false);
  assert.equal(isValidLocalDateTime(''), false);
});
