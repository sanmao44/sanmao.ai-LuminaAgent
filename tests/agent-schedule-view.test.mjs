import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const { canDelete, currentRun, canRetry, isWorkweek, ruleLabel, scheduleName } = createTsRequire(process.cwd())('./components/agent-schedule-view');

test('list labels preserve old prompts and distinguish weekdays, selected days and one-off local dates', () => {
  const schedule = { prompt: '  旧任务\n第二行 ', timeZone: 'Asia/Shanghai' };
  assert.equal(scheduleName(schedule), '旧任务');
  assert.equal(scheduleName({ ...schedule, name: '新名称' }), '新名称');
  const rule = { kind: 'weekly', weekdays: [3, 2, 4, 1, 5], time: '11:00' };
  assert.equal(isWorkweek(rule), true);
  assert.equal(ruleLabel({ ...schedule, rule }), '周一至周五 11:00');
  assert.equal(ruleLabel({ ...schedule, rule: { ...rule, weekdays: [0, 1, 3] } }), '每周一、三、日 11:00');
  assert.match(ruleLabel({ ...schedule, rule: { kind: 'once', at: '2026-12-30T03:00:00Z' } }), /11:00/u);
});

test('only terminal schedules expose the delete action', () => {
  assert.equal(canDelete({ state: 'cancelled' }), true);
  assert.equal(canDelete({ state: 'completed' }), true);
  assert.equal(canDelete({ state: 'active' }), false);
  assert.equal(canDelete({ state: 'paused' }), false);
});

test('a skipped period does not hide pending approval, recovery or an unreadable run from action guards', () => {
  const failed = { runId: 'prior', state: 'failed' };
  for (const run of [{ state: 'waiting_for_approval' }, { state: 'interrupted', automaticRecoveryPending: true }, { state: 'unavailable' }]) {
    const current = { runId: 'current', ...run };
    const schedule = { state: 'active', occurrences: [{ state: 'skipped_overlap' }, current, failed] };
    assert.equal(currentRun(schedule), current);
    assert.equal(canRetry(schedule, failed), false);
  }
  assert.equal(canRetry({ state: 'active', occurrences: [failed] }, failed), true);
  assert.equal(canRetry({ state: 'cancelled', occurrences: [failed] }, failed), false);
});
