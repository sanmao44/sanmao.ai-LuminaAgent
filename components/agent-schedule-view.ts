import type { AgentSchedule, AgentScheduleOccurrence, AgentScheduleRule, AgentScheduleState } from '@/packages/contracts/agent-schedule';
import { isScheduleRunActive } from '@/packages/task-runtime/agent-schedule';

export const stateLabels: Record<AgentScheduleState, string> = {
  active: '已启用', paused: '已暂停', completed: '已结束', cancelled: '已取消',
};

export const occurrenceLabels: Record<AgentScheduleOccurrence['state'], string> = {
  starting: '正在启动', running: '运行中', pausing: '正在暂停', paused: '已暂停',
  waiting_for_input: '待补充信息', waiting_for_approval: '待审批', executing_approval: '正在执行已批准操作',
  cancelling: '正在停止', succeeded: '成功', failed: '失败', cancelled: '已取消', interrupted: '已中断',
  skipped_overlap: '本次已跳过', unavailable: '记录暂不可读',
};

export function occurrenceLabel(item: AgentScheduleOccurrence) {
  return item.automaticRecoveryPending ? '正在恢复' : occurrenceLabels[item.state];
}

export function scheduleName(schedule: AgentSchedule) {
  return schedule.name || schedule.prompt.trim().split(/\r?\n/u)[0].slice(0, 80) || '定时任务';
}

export function formatTime(value: string, timeZone: string) {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return '时间无效';
  try {
    return new Intl.DateTimeFormat('zh-CN', { timeZone, dateStyle: 'medium', timeStyle: 'short' }).format(parsed);
  } catch { return '时区无效'; }
}

export function zoneLabel(timeZone: string) {
  try {
    const label = new Intl.DateTimeFormat('zh-CN', { timeZone, timeZoneName: 'longGeneric' })
      .formatToParts(new Date()).find((part) => part.type === 'timeZoneName')?.value;
    return label || timeZone;
  } catch { return timeZone; }
}

export const workdays = [1, 2, 3, 4, 5];
export const week = [...workdays, 6, 0];
export const dayNames = '日一二三四五六';
export function isWorkweek(rule: AgentScheduleRule) {
  return rule.kind === 'weekly' && rule.weekdays.length === 5 && workdays.every((day) => rule.weekdays.includes(day));
}

export function ruleLabel({ rule, timeZone }: AgentSchedule) {
  if (rule.kind === 'once') return '一次 · ' + formatTime(rule.at, timeZone);
  if (rule.kind === 'daily') return '每天 ' + rule.time;
  const days = week.filter((day) => rule.weekdays.includes(day)).map((day) => dayNames[day]);
  return (isWorkweek(rule) ? '周一至周五' : '每周' + days.join('、')) + ' ' + rule.time;
}

export function runKey(item: AgentScheduleOccurrence) {
  return item.runId || item.scheduledFor;
}

export function currentRun(schedule: AgentSchedule) {
  // The worker also blocks a second run if the most recent execution can't be read.
  const last = schedule.occurrences.find((item) => item.runId);
  return last && (last.state === 'starting' || last.state === 'unavailable' || last.automaticRecoveryPending || isScheduleRunActive(last.state))
    ? last : undefined;
}

export function canRetry(schedule: AgentSchedule, item: AgentScheduleOccurrence) {
  return item.state === 'failed' && item.runId && schedule.state !== 'cancelled' && !currentRun(schedule)
    && !schedule.occurrences.some((other) => other.retryOfRunId === item.runId);
}

export function canDelete(schedule: Pick<AgentSchedule, 'state'>) {
  return schedule.state === 'completed' || schedule.state === 'cancelled';
}
