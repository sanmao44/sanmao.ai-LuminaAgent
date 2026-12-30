import type { AgentAssistantRunReply } from '../contracts/agent';
import type { AgentScheduleRule } from '../contracts/agent-schedule';

type CivilTime = { year: number; month: number; day: number; hour: number; minute: number };
type CivilDate = Pick<CivilTime, 'year' | 'month' | 'day'>;

function formatter(timeZone: string) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
}

function partsAt(epochMs: number, format: Intl.DateTimeFormat): CivilTime {
  const values = Object.fromEntries(format.formatToParts(new Date(epochMs))
    .filter((part) => part.type !== 'literal')
    .map((part) => [part.type, Number(part.value)]));
  return {
    year: values.year, month: values.month, day: values.day,
    hour: values.hour, minute: values.minute,
  };
}

function dateKey(value: CivilDate) {
  return `${String(value.year).padStart(4, '0')}-${String(value.month).padStart(2, '0')}-${String(value.day).padStart(2, '0')}`;
}

function addDays(value: CivilDate, amount: number): CivilDate {
  const date = new Date(Date.UTC(value.year, value.month - 1, value.day + amount));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

function localScalar(value: CivilTime) {
  return Date.UTC(value.year, value.month - 1, value.day, value.hour, value.minute);
}

function resolveCivilTime(date: CivilDate, hour: number, minute: number, format: Intl.DateTimeFormat): number | null {
  const target: CivilTime = { ...date, hour, minute };
  const targetScalar = localScalar(target);
  const offsets = new Set<number>();
  for (let hours = -36; hours <= 36; hours += 3) {
    const sample = targetScalar + hours * 60 * 60_000;
    const local = partsAt(sample, format);
    offsets.add(localScalar(local) - Math.floor(sample / 60_000) * 60_000);
  }

  const candidates = [...offsets].map((offset) => targetScalar - offset);
  const exact = candidates.filter((candidate) => {
    const local = partsAt(candidate, format);
    return dateKey(local) === dateKey(date) && local.hour === hour && local.minute === minute;
  });
  if (exact.length) return Math.min(...exact); // A repeated fall-back time runs at its earlier instant.

  // A spring-forward gap runs at the first valid wall-clock minute after the requested time.
  let best: { wallMinute: number; epoch: number } | undefined;
  for (const center of candidates) {
    for (let delta = -180; delta <= 180; delta += 1) {
      const epoch = center + delta * 60_000;
      const local = partsAt(epoch, format);
      const wallMinute = local.hour * 60 + local.minute;
      if (dateKey(local) !== dateKey(date) || wallMinute < hour * 60 + minute) continue;
      if (!best || wallMinute < best.wallMinute || (wallMinute === best.wallMinute && epoch < best.epoch)) {
        best = { wallMinute, epoch };
      }
    }
  }
  return best?.epoch ?? null;
}

function parseDailyTime(value: string) {
  const match = /^(\d{2}):(\d{2})$/u.exec(value);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour <= 23 && minute <= 59 ? { hour, minute } : null;
}

export function isValidScheduleTimeZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(0);
    return true;
  } catch {
    return false;
  }
}

export function isValidScheduleTime(value: string) {
  return parseDailyTime(value) !== null;
}

export function isScheduleWeekdays(value: unknown): value is number[] {
  return Array.isArray(value) && value.length >= 1 && value.length <= 7 && new Set(value).size === value.length
    && value.every((day) => Number.isInteger(day) && day >= 0 && day <= 6);
}

/** Translate a date picker wall clock using the same DST policy as recurring rules. */
export function scheduleInstant(wallTime: string, timeZone: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})$/u.exec(wallTime);
  const time = match && parseDailyTime(match[4]);
  if (!match || !time || !isValidScheduleTimeZone(timeZone)) throw new Error('请选择有效的日期、时间和时区。');
  const date = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  if (dateKey(addDays(date, 0)) !== dateKey(date)) throw new Error('请选择有效的日期。');
  const at = resolveCivilTime(date, time.hour, time.minute, formatter(timeZone));
  if (at === null) throw new Error('该日期在所选时区不存在。');
  return at;
}

export function scheduleWallTime(epoch: number, timeZone: string) {
  const value = partsAt(epoch, formatter(timeZone));
  return `${dateKey(value)}T${String(value.hour).padStart(2, '0')}:${String(value.minute).padStart(2, '0')}`;
}

export function nextDailyOccurrenceAfter(now: number, timeZone: string, time: string, futureDayOnly = false, weekdays?: readonly number[]): number {
  if (weekdays !== undefined && !isScheduleWeekdays(weekdays)) throw new Error('请至少选择一个有效的星期。');
  const parsed = parseDailyTime(time);
  if (!Number.isFinite(now) || !parsed || !isValidScheduleTimeZone(timeZone)) throw new Error('Invalid daily schedule');
  const format = formatter(timeZone);
  const current = partsAt(now, format);
  const firstDay = futureDayOnly ? 1 : 0;
  for (let day = firstDay; day <= 370; day += 1) {
    const date = addDays(current, day);
    if (weekdays && !weekdays.includes(new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay())) continue;
    const occurrence = resolveCivilTime(date, parsed.hour, parsed.minute, format);
    if (occurrence !== null && occurrence > now) return occurrence;
  }
  throw new Error('Unable to find the next daily occurrence');
}

export function initialScheduleTime(rule: AgentScheduleRule, timeZone: string, now: number): number {
  if (rule.kind === 'once') {
    const at = Date.parse(rule.at);
    if (!Number.isFinite(at) || at <= now || at > now + 366 * 24 * 60 * 60_000) throw new Error('一次性任务时间必须在未来一年内。');
    return at;
  }
  return nextDailyOccurrenceAfter(now, timeZone, rule.time, false, rule.kind === 'weekly' ? rule.weekdays : undefined);
}

export function nextScheduleTimeAfterOccurrence(rule: AgentScheduleRule, timeZone: string, now: number): number | null {
  if (rule.kind === 'once') return null;
  // A weekly catch-up on another selected weekday must not consume a later slot today.
  return nextDailyOccurrenceAfter(now, timeZone, rule.time, rule.kind === 'daily', rule.kind === 'weekly' ? rule.weekdays : undefined);
}

export function scheduleResultText(reply: AgentAssistantRunReply) {
  const result = reply.result;
  const final = typeof result?.message === 'string' && result.message ? result.message
    : typeof result?.text === 'string' ? result.text : '';
  return final || reply.partialText || '';
}

export function isScheduleRunActive(state: string | undefined) {
  return state === 'running' || state === 'pausing' || state === 'paused' || state === 'waiting_for_input'
    || state === 'waiting_for_approval' || state === 'executing_approval' || state === 'cancelling';
}
