import type { AgentSchedule, AgentScheduleOccurrence } from '@/packages/contracts/agent-schedule';
import { runKey, scheduleName } from './agent-schedule-view';

export type ScheduleNotice = {
  key: string;
  scheduleId: string;
  run: string;
  title: string;
  prompt: string;
  scheduledFor: string;
  timeZone: string;
  state: AgentScheduleOccurrence['state'];
};

export function noticeKey(id: string, occurrence: AgentScheduleOccurrence) {
  // Retain existing failure dismissals. Approval, clarification and completion are separate events.
  const followUp = occurrence.state === 'waiting_for_input' || occurrence.state === 'waiting_for_approval';
  return JSON.stringify([id, runKey(occurrence), ...(occurrence.state === 'failed' ? [] : [occurrence.state]),
    ...(followUp && occurrence.detailUpdatedAt ? [occurrence.detailUpdatedAt] : [])]);
}

export function collectScheduleNotices(schedules: readonly AgentSchedule[], dismissed: ReadonlySet<string>): ScheduleNotice[] {
  const notices = new Map<string, ScheduleNotice>();
  for (const schedule of schedules) {
    const retried = new Set(schedule.occurrences.map((item) => item.retryOfRunId).filter(Boolean));
    for (const item of schedule.occurrences) {
      const { state } = item;
      if (state === 'failed') {
        if (item.runId && retried.has(item.runId)) continue;
      } else if (state === 'succeeded') {
        if (!item.notifySuccess || schedule.notification !== 'all') continue;
      } else if (state !== 'waiting_for_input' && state !== 'waiting_for_approval'
        && !(state === 'interrupted' && !item.automaticRecoveryPending)) continue;
      const key = noticeKey(schedule.id, item);
      if (dismissed.has(key) || notices.has(key)) continue;
      notices.set(key, {
        key, scheduleId: schedule.id, run: runKey(item), title: scheduleName(schedule), state,
        prompt: (item.error || item.resultText || schedule.prompt).replace(/[#*`]/gu, '').slice(0, 150),
        scheduledFor: item.scheduledFor, timeZone: schedule.timeZone,
      });
    }
  }
  return [...notices.values()].sort((a, b) => Number(a.state === 'succeeded') - Number(b.state === 'succeeded')
    || Date.parse(b.scheduledFor) - Date.parse(a.scheduledFor) || a.key.localeCompare(b.key));
}
