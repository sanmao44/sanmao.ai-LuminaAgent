'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import SelectMenu, { type SelectMenuOption } from '@/components/SelectMenu';
import {
  calendarDays,
  isValidLocalDateTime,
  localDateKey,
  localDateTimeLabel,
  withLocalDate,
  withLocalHour,
  withLocalMinute,
} from './agent-schedule-date-time';
import styles from './AgentScheduleManager.module.css';

type Props = {
  value: string;
  onChange: (value: string) => void;
};

type CalendarMonth = { year: number; month: number };

const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
const hours: SelectMenuOption<string>[] = Array.from({ length: 24 }, (_, hour) => {
  const value = String(hour).padStart(2, '0');
  return { value, label: `${value} 时` };
});
const minutes: SelectMenuOption<string>[] = Array.from({ length: 60 }, (_, minute) => {
  const value = String(minute).padStart(2, '0');
  return { value, label: `${value} 分` };
});

function monthForDate(date: string): CalendarMonth {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(date);
  const year = Number(match?.[1]);
  const month = Number(match?.[2]);
  if (match && month >= 1 && month <= 12) return { year, month };
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

function moveMonth(current: CalendarMonth, amount: number): CalendarMonth {
  const date = new Date(current.year, current.month - 1 + amount, 1, 12);
  return { year: date.getFullYear(), month: date.getMonth() + 1 };
}

function monthStartDate(month: CalendarMonth) {
  return `${month.year}-${String(month.month).padStart(2, '0')}-01`;
}

export default function AgentScheduleDateTimePicker({ value, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [visibleMonth, setVisibleMonth] = useState<CalendarMonth>(() => monthForDate(value.slice(0, 10)));
  const [activeDate, setActiveDate] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dayRefs = useRef(new Map<string, HTMLButtonElement>());
  const date = value.slice(0, 10);
  const time = /^\d{2}:\d{2}$/.test(value.slice(11, 16)) ? value.slice(11, 16) : '09:00';
  const today = localDateKey(new Date());

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  function showPicker() {
    const nextDate = isValidLocalDateTime(value) ? date : today;
    setVisibleMonth(monthForDate(nextDate));
    setActiveDate(nextDate);
    setOpen((current) => !current);
  }

  function selectDate(nextDate: string) {
    onChange(withLocalDate(value, nextDate));
    setActiveDate(nextDate);
    setVisibleMonth(monthForDate(nextDate));
  }

  function navigateMonth(amount: number) {
    const next = moveMonth(visibleMonth, amount);
    setVisibleMonth(next);
    setActiveDate(monthStartDate(next));
  }

  function focusDate(nextDate: string) {
    setActiveDate(nextDate);
    setVisibleMonth(monthForDate(nextDate));
    window.requestAnimationFrame(() => dayRefs.current.get(nextDate)?.focus());
  }

  function handleDayKeyDown(event: KeyboardEvent<HTMLButtonElement>, currentDate: string) {
    const [year, month, day] = currentDate.split('-').map(Number);
    const dateAtNoon = new Date(year, month - 1, day, 12);
    let offset: number | undefined;
    if (event.key === 'ArrowLeft') offset = -1;
    else if (event.key === 'ArrowRight') offset = 1;
    else if (event.key === 'ArrowUp') offset = -7;
    else if (event.key === 'ArrowDown') offset = 7;
    else if (event.key === 'Home') offset = -dateAtNoon.getDay();
    else if (event.key === 'End') offset = 6 - dateAtNoon.getDay();
    if (offset === undefined) return;
    event.preventDefault();
    dateAtNoon.setDate(dateAtNoon.getDate() + offset);
    focusDate(localDateKey(dateAtNoon));
  }

  const days = calendarDays(visibleMonth.year, visibleMonth.month);

  return <div ref={rootRef} className={`${styles.dateTimePicker} ${open ? styles.dateTimePickerOpen : ''}`}>
    <button
      ref={triggerRef}
      type="button"
      className={styles.dateTimeTrigger}
      aria-label={`运行时间（本机时区）：${localDateTimeLabel(value)}`}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={showPicker}
    >
      <span>{localDateTimeLabel(value)}</span>
      <span className={styles.dateTimeChevron} aria-hidden="true">{open ? '收起' : '选择时间'}</span>
    </button>
    {open && <div className={styles.dateTimePanel} role="dialog" aria-label="选择运行日期和时间">
      <div className={styles.calendarHeader}>
        <button type="button" className={styles.calendarNav} aria-label="上个月" onClick={() => navigateMonth(-1)}>‹</button>
        <strong aria-live="polite">{visibleMonth.year}年{visibleMonth.month}月</strong>
        <button type="button" className={styles.calendarNav} aria-label="下个月" onClick={() => navigateMonth(1)}>›</button>
      </div>
      <div className={styles.calendarGrid} role="group" aria-label={`${visibleMonth.year}年${visibleMonth.month}月`}>
        {weekdays.map((weekday) => <span className={styles.weekday} key={weekday}>{weekday}</span>)}
        {days.map((cell) => <button
          key={cell.date}
          ref={(node) => {
            if (node) dayRefs.current.set(cell.date, node);
            else dayRefs.current.delete(cell.date);
          }}
          type="button"
          className={`${styles.calendarDay} ${cell.inMonth ? '' : styles.calendarDayOutside} ${cell.date === date ? styles.calendarDaySelected : ''} ${cell.date === today ? styles.calendarDayToday : ''}`}
          aria-label={cell.date.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$1年$2月$3日')}
          aria-pressed={cell.date === date}
          aria-current={cell.date === today ? 'date' : undefined}
          tabIndex={cell.date === activeDate ? 0 : -1}
          onFocus={() => setActiveDate(cell.date)}
          onKeyDown={(event) => handleDayKeyDown(event, cell.date)}
          onClick={() => selectDate(cell.date)}
        >{cell.day}</button>)}
      </div>
      <div className={styles.dateTimeControls}>
        <span className={styles.dateTimeControlsLabel}>运行时间</span>
        <div className={styles.timePicker}>
          <SelectMenu ariaLabel="运行小时" className={styles.formSelect} value={time.slice(0, 2)} options={hours} onChange={(hour) => onChange(withLocalHour(value, hour))} />
          <span className={styles.timeSeparator} aria-hidden="true">:</span>
          <SelectMenu ariaLabel="运行分钟" className={styles.formSelect} value={time.slice(3, 5)} options={minutes} onChange={(minute) => onChange(withLocalMinute(value, minute))} />
        </div>
      </div>
      <div className={styles.dateTimeFooter}>
        <button type="button" className={styles.todayButton} onClick={() => selectDate(today)}>今天</button>
        <button type="button" className={styles.doneButton} onClick={() => setOpen(false)}>完成</button>
      </div>
    </div>}
  </div>;
}
