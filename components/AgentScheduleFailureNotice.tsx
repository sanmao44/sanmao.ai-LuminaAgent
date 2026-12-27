"use client";

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentSchedule } from '@/packages/contracts/agent-schedule';
import {
  collectPendingAgentScheduleFailureNotices,
  type AgentScheduleFailureNoticeItem,
} from './agent-schedule-failure-notices';
import styles from './AgentScheduleFailureNotice.module.css';

const DISMISSED_STORAGE_KEY = 'sanmao-agent-schedule-failure-notices-v1';
const MAX_DISMISSED_NOTICES = 2_500;
const POLL_INTERVAL_MS = 30_000;

function readDismissedKeys() {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(DISMISSED_STORAGE_KEY) || '[]');
    if (!Array.isArray(stored)) return new Set<string>();
    return new Set(stored.filter((value): value is string => typeof value === 'string').slice(-MAX_DISMISSED_NOTICES));
  } catch {
    return new Set<string>();
  }
}

function formatTime(value: string, timeZone: string) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return '时间无效';
  try {
    return new Intl.DateTimeFormat('zh-CN', { timeZone, dateStyle: 'medium', timeStyle: 'short' }).format(timestamp);
  } catch {
    return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(timestamp);
  }
}

export default function AgentScheduleFailureNotice() {
  const [notices, setNotices] = useState<AgentScheduleFailureNoticeItem[]>([]);
  const dismissedKeysRef = useRef<Set<string>>(new Set());
  const requestInFlightRef = useRef(false);
  const controllerRef = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    if (requestInFlightRef.current) return;
    requestInFlightRef.current = true;
    const controller = new AbortController();
    controllerRef.current = controller;
    try {
      const response = await fetch('/api/agent/schedules', { cache: 'no-store', signal: controller.signal });
      if (!response.ok) return;
      const data = await response.json() as { schedules?: unknown };
      if (!Array.isArray(data.schedules)) return;
      setNotices(collectPendingAgentScheduleFailureNotices(
        data.schedules as readonly AgentSchedule[], dismissedKeysRef.current,
      ));
    } catch {
      // Schedule notices are opportunistic; the records page remains available after transient errors.
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        requestInFlightRef.current = false;
      }
    }
  }, []);

  useEffect(() => {
    dismissedKeysRef.current = readDismissedKeys();
    void refresh();
    const timer = window.setInterval(() => void refresh(), POLL_INTERVAL_MS);
    const onStorage = (event: StorageEvent) => {
      if (event.key !== DISMISSED_STORAGE_KEY) return;
      dismissedKeysRef.current = readDismissedKeys();
      setNotices((current) => current.filter((notice) => !dismissedKeysRef.current.has(notice.key)));
      void refresh();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('storage', onStorage);
      controllerRef.current?.abort();
      controllerRef.current = null;
      requestInFlightRef.current = false;
    };
  }, [refresh]);

  function dismiss(notice: AgentScheduleFailureNoticeItem) {
    const next = new Set(dismissedKeysRef.current);
    next.add(notice.key);
    const boundedKeys = [...next].slice(-MAX_DISMISSED_NOTICES);
    dismissedKeysRef.current = new Set(boundedKeys);
    try {
      window.localStorage.setItem(DISMISSED_STORAGE_KEY, JSON.stringify(boundedKeys));
    } catch {
      // The in-memory dismissal still applies until the next page load.
    }
    setNotices((current) => current.filter((item) => item.key !== notice.key));
  }

  const notice = notices[0];
  if (!notice) return null;

  return (
    <aside className={styles.card} role="status" aria-live="polite" aria-atomic="true">
      <div className={styles.heading}>
        <div>
          <p className={styles.eyebrow}>定时任务提醒{notices.length > 1 ? ` · ${notices.length} 条待查看` : ''}</p>
          <h2>Agent 运行失败</h2>
        </div>
        <button type="button" className={styles.close} onClick={() => dismiss(notice)} aria-label="关闭这条失败提醒">×</button>
      </div>
      <p className={styles.prompt}>{notice.prompt || '定时任务'}</p>
      <time className={styles.time} dateTime={notice.scheduledFor}>{formatTime(notice.scheduledFor, notice.timeZone)}</time>
      <Link className={styles.link} href="/agent/schedules">查看运行记录</Link>
    </aside>
  );
}
