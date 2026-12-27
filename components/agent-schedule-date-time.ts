export type AgentScheduleCalendarDay = {
  date: string;
  day: number;
  inMonth: boolean;
};

function pad(value: number) {
  return String(value).padStart(2, '0');
}

export function localDateKey(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function localDateTimeInput(epochMs: number) {
  const date = new Date(epochMs);
  return `${localDateKey(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function isValidLocalDateTime(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return false;
  const [, yearText, monthText, dayText, hourText, minuteText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const date = new Date(year, month - 1, day, 12);
  return month >= 1 && month <= 12 && day >= 1 && day <= 31
    && hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59
    && date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

export function calendarDays(year: number, month: number): AgentScheduleCalendarDay[] {
  const firstDay = new Date(year, month - 1, 1, 12).getDay();
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(year, month - 1, 1 - firstDay + index, 12);
    return {
      date: localDateKey(date),
      day: date.getDate(),
      inMonth: date.getMonth() === month - 1,
    };
  });
}

export function withLocalDate(value: string, date: string) {
  const time = /^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2})$/.exec(value)?.[1] ?? '09:00';
  return `${date}T${time}`;
}

export function withLocalHour(value: string, hour: string) {
  const [date = '', time = '09:00'] = value.split('T');
  return `${date}T${hour}:${time.slice(3, 5) || '00'}`;
}

export function withLocalMinute(value: string, minute: string) {
  const [date = '', time = '09:00'] = value.split('T');
  return `${date}T${time.slice(0, 2) || '09'}:${minute}`;
}

export function localDateTimeLabel(value: string) {
  if (!isValidLocalDateTime(value)) return '选择日期和时间';
  const [date, time] = value.split('T');
  const [year, month, day] = date.split('-').map(Number);
  return `${year}年${month}月${day}日 ${time}`;
}
