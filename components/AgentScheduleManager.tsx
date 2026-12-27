"use client";

import { useCallback, useEffect, useState } from 'react';
import type { AgentSchedule, AgentScheduleList, AgentScheduleOccurrence } from '@/packages/contracts/agent-schedule';
import styles from './AgentScheduleManager.module.css';

const EMPTY_LIST: AgentScheduleList = { schedules: [], projects: [] };

const stateLabels: Record<AgentSchedule['state'], string> = {
  active: '运行中', paused: '已暂停', completed: '已完成', cancelled: '已取消',
};

const occurrenceLabels: Record<AgentScheduleOccurrence['state'], string> = {
  starting: '正在启动', running: '运行中', pausing: '正在暂停', paused: '已暂停',
  waiting_for_input: '等待补充信息', waiting_for_approval: '等待审批', executing_approval: '正在执行已批准操作',
  cancelling: '正在停止', succeeded: '成功', failed: '失败', cancelled: '已取消', interrupted: '已中断',
  skipped_overlap: '本次已跳过', unavailable: '运行记录暂不可读',
};

function localDateTimeInput(epochMs: number) {
  const local = new Date(epochMs - new Date(epochMs).getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function formatTime(value: string | undefined, timeZone: string) {
  if (!value) return '';
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return '时间无效';
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone, dateStyle: 'medium', timeStyle: 'short',
    }).format(parsed);
  } catch {
    return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(parsed);
  }
}

function ruleLabel(schedule: AgentSchedule) {
  return schedule.rule.kind === 'daily'
    ? `每天 ${schedule.rule.time} · ${schedule.timeZone}`
    : `一次性 · ${formatTime(schedule.rule.at, schedule.timeZone)} · ${schedule.timeZone}`;
}

async function responseError(response: Response) {
  const body: unknown = await response.json().catch(() => null);
  return body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string'
    ? (body as { error: string }).error : `请求失败（${response.status}）`;
}

export default function AgentScheduleManager() {
  const [data, setData] = useState<AgentScheduleList>(EMPTY_LIST);
  const [prompt, setPrompt] = useState('');
  const [kind, setKind] = useState<'once' | 'daily'>('once');
  const [onceAt, setOnceAt] = useState('');
  const [dailyTime, setDailyTime] = useState('09:00');
  const [timeZone, setTimeZone] = useState('UTC');
  const [timeZones, setTimeZones] = useState<string[]>(['UTC']);
  const [mode, setMode] = useState<'conversation' | 'work'>('conversation');
  const [projectDirectory, setProjectDirectory] = useState('');
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [busyScheduleId, setBusyScheduleId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const refresh = useCallback(async (quiet = false) => {
    try {
      const response = await fetch('/api/agent/schedules', { cache: 'no-store' });
      if (!response.ok) throw new Error(await responseError(response));
      setData(await response.json() as AgentScheduleList);
      setError('');
    } catch (reason) {
      if (!quiet) setError(reason instanceof Error ? reason.message : '无法读取定时任务。');
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    setTimeZone(detected);
    setOnceAt(localDateTimeInput(Date.now() + 60 * 60_000));
    const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['UTC', detected];
    setTimeZones([...new Set([detected, 'UTC', ...zones])].sort((left, right) => left === detected ? -1 : right === detected ? 1 : left.localeCompare(right)));
    void refresh();
    const timer = window.setInterval(() => void refresh(true), 15_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  async function createSchedule(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setCreating(true);
    try {
      const rule = kind === 'daily'
        ? { kind: 'daily' as const, time: dailyTime }
        : { kind: 'once' as const, at: new Date(onceAt).toISOString() };
      const response = await fetch('/api/agent/schedules', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId: crypto.randomUUID(), prompt, rule, timeZone, mode,
          ...(mode === 'work' ? { projectDirectory } : {}),
        }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      setPrompt('');
      await refresh(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '无法创建定时任务。');
    } finally {
      setCreating(false);
    }
  }

  async function changeSchedule(schedule: AgentSchedule, action: 'pause' | 'resume' | 'cancel') {
    if (action === 'cancel' && !window.confirm('取消这个计划，并停止正在运行的本次任务？')) return;
    setBusyScheduleId(schedule.id);
    setError('');
    try {
      const response = await fetch(`/api/agent/schedules/${encodeURIComponent(schedule.id)}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      await refresh(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '定时任务操作失败。');
    } finally {
      setBusyScheduleId(null);
    }
  }

  async function retryOccurrence(schedule: AgentSchedule, occurrence: AgentScheduleOccurrence) {
    if (!occurrence.runId) return;
    setBusyScheduleId(schedule.id);
    setError('');
    try {
      const response = await fetch(`/api/agent/schedules/${encodeURIComponent(schedule.id)}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'retry', runId: occurrence.runId }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      await refresh(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '定时任务重跑失败。');
    } finally {
      setBusyScheduleId(null);
    }
  }

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <a className={styles.back} href="/">← 返回 Agent</a>
          <p className={styles.eyebrow}>AGENT WORKFLOWS</p>
          <h1>定时任务</h1>
          <p className={styles.subtitle}>把一个目标交给 Agent，在指定时间启动一次，或每天按时运行。</p>
        </div>
        <span className={styles.headerMark} aria-hidden="true">◷</span>
      </header>

      <section className={styles.createCard} aria-labelledby="schedule-create-title">
        <div className={styles.sectionHeading}>
          <div><p className={styles.eyebrow}>NEW SCHEDULE</p><h2 id="schedule-create-title">安排一个 Agent 任务</h2></div>
        </div>
        <form className={styles.form} onSubmit={createSchedule}>
          <label className={styles.fullField}>
            <span>任务目标</span>
            <textarea required maxLength={8_000} value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="例如：每天早上整理 AI 开发工具的重要更新，附上来源和简短判断。" />
          </label>
          <label>
            <span>运行频率</span>
            <select value={kind} onChange={(event) => setKind(event.target.value as 'once' | 'daily')}>
              <option value="once">一次性</option><option value="daily">每天</option>
            </select>
          </label>
          {kind === 'once' ? <label><span>运行时间（本机时区）</span><input required type="datetime-local" value={onceAt} onChange={(event) => setOnceAt(event.target.value)} /></label>
            : <label><span>每天运行时间</span><input required type="time" value={dailyTime} onChange={(event) => setDailyTime(event.target.value)} />
              <small>按所选时区的当地时间执行；夏令时跳过的时间顺延到当天第一个有效时刻。</small></label>}
          <label>
            <span>时区</span>
            <select value={timeZone} onChange={(event) => setTimeZone(event.target.value)}>
              {timeZones.map((zone) => <option key={zone} value={zone}>{zone}</option>)}
            </select>
          </label>
          <label>
            <span>Agent 模式</span>
            <select value={mode} onChange={(event) => setMode(event.target.value as 'conversation' | 'work')}>
              <option value="conversation">对话</option><option value="work">项目工作</option>
            </select>
          </label>
          {mode === 'work' && <label className={styles.fullField}>
            <span>授权项目</span>
            <select required value={projectDirectory} onChange={(event) => setProjectDirectory(event.target.value)}>
              <option value="">选择已授权项目</option>
              {data.projects.map((project) => <option key={project.directory} value={project.directory}>{project.directory}{project.writable ? ' · 可写' : ' · 只读'}</option>)}
            </select>
            {!data.projects.length && <small>当前没有可供 Agent 使用的已授权项目。先回到 Agent 添加项目授权。</small>}
          </label>}
          <div className={styles.formFooter}>
            <p>触发时使用当前模型和权限设置。服务重启最多补跑一次；上次运行未结束时会跳过本次。</p>
            <button type="submit" disabled={creating || !timeZone || (mode === 'work' && !projectDirectory)}>{creating ? '正在创建…' : '创建定时任务'}</button>
          </div>
        </form>
      </section>

      {error && <div className={styles.errorBanner} role="alert">{error}</div>}
      <section className={styles.listSection} aria-labelledby="schedule-list-title">
        <div className={styles.sectionHeading}>
          <div><p className={styles.eyebrow}>SCHEDULES</p><h2 id="schedule-list-title">已安排的任务</h2></div>
          <button type="button" className={styles.refreshButton} onClick={() => void refresh()} disabled={loading}>刷新</button>
        </div>
        {loading ? <p className={styles.empty}>正在读取定时任务…</p> : data.schedules.length === 0
          ? <p className={styles.empty}>还没有定时任务。创建后，服务会在后台按计划启动 AgentRun。</p>
          : <div className={styles.scheduleList}>{data.schedules.map((schedule) => (
            <article className={styles.scheduleCard} key={schedule.id}>
              <div className={styles.scheduleTop}>
                <div className={styles.scheduleTitle}>
                  <span className={`${styles.stateDot} ${styles[`state_${schedule.state}`]}`} />
                  <span className={styles.stateText}>{stateLabels[schedule.state]}</span>
                  <span className={styles.rule}>{ruleLabel(schedule)}</span>
                </div>
                <div className={styles.actions}>
                  {schedule.state === 'active' && <button type="button" disabled={busyScheduleId === schedule.id} onClick={() => void changeSchedule(schedule, 'pause')}>暂停</button>}
                  {schedule.state === 'paused' && <button type="button" disabled={busyScheduleId === schedule.id} onClick={() => void changeSchedule(schedule, 'resume')}>恢复</button>}
                  {(schedule.state === 'active' || schedule.state === 'paused') && <button type="button" className={styles.cancelButton} disabled={busyScheduleId === schedule.id} onClick={() => void changeSchedule(schedule, 'cancel')}>取消计划</button>}
                </div>
              </div>
              <p className={styles.prompt}>{schedule.prompt}</p>
              {schedule.nextRunAt && <p className={styles.nextRun}>下次运行：{formatTime(schedule.nextRunAt, schedule.timeZone)}</p>}
              <div className={styles.occurrences}>
                <h3>运行记录</h3>
                {schedule.occurrences.length ? schedule.occurrences.map((occurrence) => (
                  <div className={styles.occurrence} key={`${schedule.id}-${occurrence.runId || occurrence.scheduledFor}`}>
                    <div className={styles.occurrenceMeta}>
                      <time>{formatTime(occurrence.scheduledFor, schedule.timeZone)}</time>
                      <strong>{occurrenceLabels[occurrence.state]}</strong>
                    </div>
                    {occurrence.note && <p className={styles.note}>{occurrence.note}</p>}
                    {occurrence.error && <p className={styles.runError}>{occurrence.error}</p>}
                    {occurrence.resultText && <p className={styles.result}>{occurrence.resultText}</p>}
                    {occurrence.runId && <small className={styles.runId}>Run · {occurrence.runId}</small>}
                    {occurrence.state === 'failed' && occurrence.runId && schedule.state !== 'cancelled'
                      && !schedule.occurrences.some((item) => item.retryOfRunId === occurrence.runId)
                      && <button type="button" className={styles.retryButton} disabled={busyScheduleId === schedule.id}
                        onClick={() => void retryOccurrence(schedule, occurrence)}>
                        {busyScheduleId === schedule.id ? '正在重跑…' : '重跑'}
                      </button>}
                  </div>
                )) : <p className={styles.noRuns}>还没有触发记录。</p>}
              </div>
            </article>
          ))}</div>}
      </section>
      <p className={styles.policyNote}>需要审批的步骤会按现有 AgentRun 策略等待处理；计划执行不会继承临时浏览器设备绑定或项目授权凭据。</p>
    </main>
  );
}
