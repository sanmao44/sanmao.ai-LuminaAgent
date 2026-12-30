'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import type { AgentScheduleList } from '@/packages/contracts/agent-schedule';
import { collectScheduleNotices, type ScheduleNotice } from './agent-schedule-notices';
import { formatTime, occurrenceLabels } from './agent-schedule-view';
import Icon from './WorkspaceIcon';
import styles from './AgentScheduleInbox.module.css';

const DISMISSED_STORAGE_KEY = 'sanmao-agent-schedule-failure-notices-v1';
const MAX_DISMISSED_NOTICES = 2_500;

function readDismissedKeys() {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(DISMISSED_STORAGE_KEY) || '[]');
    if (!Array.isArray(stored)) return new Set<string>();
    return new Set(stored.filter((value): value is string => typeof value === 'string').slice(-MAX_DISMISSED_NOTICES));
  } catch {
    return new Set<string>();
  }
}

type InboxValue = {
  data: AgentScheduleList | null;
  notices: readonly ScheduleNotice[];
  error: string;
  refresh: () => Promise<AgentScheduleList | null>;
  dismiss: (key: string) => void;
};

const Inbox = createContext<InboxValue | null>(null);
const UnreadCount = createContext(0);
export const useScheduleUnreadCount = () => useContext(UnreadCount);
export function useScheduleInbox() {
  const value = useContext(Inbox);
  if (!value) throw new Error('Missing AgentScheduleInbox');
  return value;
}

/** One poll for both the schedule page and the sidebar; only read marks are local UI preferences. */
export default function AgentScheduleInbox({ children }: { children: ReactNode }) {
  const onPage = usePathname() === '/agent/schedules';
  const [data, setData] = useState<AgentScheduleList | null>(null);
  const [error, setError] = useState('');
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const current = useRef<AbortController | null>(null);
  const refresh = useCallback(async (): Promise<AgentScheduleList | null> => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    try {
      const response = await fetch('/api/agent/schedules', { cache: 'no-store', signal: controller.signal });
      if (!response.ok) {
        if (!controller.signal.aborted && (response.status === 401 || response.status === 403)) setData(null);
        throw new Error('无法加载定时任务。');
      }
      const next: AgentScheduleList = await response.json();
      if (controller.signal.aborted || !Array.isArray(next.schedules)) return null;
      setData(next);
      setError('');
      return next;
    } catch {
      if (!controller.signal.aborted) setError('暂时无法更新定时任务，请检查服务连接。');
      return null;
    } finally {
      if (current.current === controller) current.current = null;
    }
  }, []);

  useEffect(() => {
    setDismissed(readDismissedKeys());
    const onStorage = (event: StorageEvent) => {
      if (event.key === DISMISSED_STORAGE_KEY) setDismissed(readDismissedKeys());
    };
    const poll = () => { if (!current.current && !document.hidden) void refresh(); };
    void refresh();
    const timer = window.setInterval(poll, onPage ? 15_000 : 30_000);
    document.addEventListener('visibilitychange', poll);
    window.addEventListener('storage', onStorage);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
      window.removeEventListener('storage', onStorage);
      current.current?.abort();
    };
  }, [onPage, refresh]);

  const dismiss = useCallback((key: string) => {
    if (dismissed.has(key)) return;
    const keys = [...new Set([...dismissed, ...readDismissedKeys(), key])].slice(-MAX_DISMISSED_NOTICES);
    setDismissed(new Set(keys));
    try { window.localStorage.setItem(DISMISSED_STORAGE_KEY, JSON.stringify(keys)); }
    catch { /* Keep the current tab's read marks when the browser blocks storage. */ }
  }, [dismissed]);
  const notices = useMemo(() => collectScheduleNotices(data?.schedules ?? [], dismissed), [data, dismissed]);
  const notice = notices[0];
  return <UnreadCount.Provider value={notices.length}>
    <Inbox.Provider value={{ data, notices, refresh, error, dismiss }}>
      {children}
      {!onPage && notice && <aside className={styles.card} role="status" aria-live="polite" aria-atomic="true">
        <div className={styles.heading}>
          <div>
            <p className={styles.eyebrow} data-state={notice.state}>定时任务 · {occurrenceLabels[notice.state]}{notices.length > 1 ? ` · ${notices.length} 条未读` : ''}</p>
            <h2>{notice.title}</h2>
          </div>
          <button type="button" className={styles.close} onClick={() => dismiss(notice.key)} aria-label="标记已读"><Icon name="close" size={16} /></button>
        </div>
        <p className={styles.prompt}>{notice.prompt}</p>
        <time className={styles.time} dateTime={notice.scheduledFor}>{formatTime(notice.scheduledFor, notice.timeZone)}</time>
        <a className={styles.link} href={`/agent/schedules?${new URLSearchParams({ schedule: notice.scheduleId, run: notice.run })}`}>查看本次结果</a>
      </aside>}
    </Inbox.Provider>
  </UnreadCount.Provider>;
}
