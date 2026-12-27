import type { AgentSchedule } from '@/packages/contracts/agent-schedule';

export type AgentScheduleFailureNoticeItem = {
  key: string;
  scheduleId: string;
  prompt: string;
  scheduledFor: string;
  timeZone: string;
};

export function collectPendingAgentScheduleFailureNotices(
  schedules: readonly AgentSchedule[],
  dismissedKeys: ReadonlySet<string>,
): AgentScheduleFailureNoticeItem[] {
  const notices = new Map<string, AgentScheduleFailureNoticeItem>();
  for (const schedule of schedules) {
    for (const occurrence of schedule.occurrences) {
      if (occurrence.state !== 'failed') continue;
      if (occurrence.runId && schedule.occurrences.some((item) => item.retryOfRunId === occurrence.runId)) continue;
      const key = JSON.stringify([schedule.id, occurrence.runId ?? occurrence.scheduledFor]);
      if (dismissedKeys.has(key) || notices.has(key)) continue;
      notices.set(key, {
        key,
        scheduleId: schedule.id,
        prompt: schedule.prompt,
        scheduledFor: occurrence.scheduledFor,
        timeZone: schedule.timeZone,
      });
    }
  }
  return [...notices.values()].sort((left, right) => {
    const leftAt = Date.parse(left.scheduledFor);
    const rightAt = Date.parse(right.scheduledFor);
    if (Number.isFinite(leftAt) && Number.isFinite(rightAt) && rightAt !== leftAt) return rightAt - leftAt;
    return left.key.localeCompare(right.key);
  });
}
