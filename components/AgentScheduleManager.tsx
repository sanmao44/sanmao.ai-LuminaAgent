"use client";

import { useCallback, useEffect, useMemo, useState } from 'react';
import SelectMenu, { type SelectMenuOption } from '@/components/SelectMenu';
import AgentScheduleDateTimePicker from './AgentScheduleDateTimePicker';
import { isValidLocalDateTime, localDateTimeInput } from './agent-schedule-date-time';
import type { AgentSchedule, AgentScheduleList, AgentScheduleOccurrence } from '@/packages/contracts/agent-schedule';
import styles from './AgentScheduleManager.module.css';

const EMPTY_LIST: AgentScheduleList = { schedules: [], projects: [] };

const scheduleKindOptions: SelectMenuOption<'once' | 'daily'>[] = [
  { value: 'once', label: '一次性' },
  { value: 'daily', label: '每天' },
];

const scheduleModeOptions: SelectMenuOption<'conversation' | 'work'>[] = [
  { value: 'conversation', label: '对话' },
  { value: 'work', label: '项目工作' },
];

function numberedOptions(count: number, unit: string): SelectMenuOption<string>[] {
  return Array.from({ length: count }, (_, number) => {
    const value = String(number).padStart(2, '0');
    return { value, label: value + ' ' + unit };
  });
}

const hourOptions = numberedOptions(24, '时');
const minuteOptions = numberedOptions(60, '分');

const stateLabels: Record<AgentSchedule['state'], string> = {
  active: '运行中', paused: '已暂停', completed: '已完成', cancelled: '已取消',
};

const occurrenceLabels: Record<AgentScheduleOccurrence['state'], string> = {
  starting: '正在启动', running: '运行中', pausing: '正在暂停', paused: '已暂停',
  waiting_for_input: '等待补充信息', waiting_for_approval: '等待审批', executing_approval: '正在执行已批准操作',
  cancelling: '正在停止', succeeded: '成功', failed: '失败', cancelled: '已取消', interrupted: '已中断',
  skipped_overlap: '本次已跳过', unavailable: '运行记录暂不可读',
};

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

function localizedTimeZoneLabel(timeZone: string) {
  try {
    return new Intl.DateTimeFormat('zh-CN', { timeZone, timeZoneName: 'longGeneric' })
      .formatToParts(new Date())
      .find((part) => part.type === 'timeZoneName')?.value || '时区无效';
  } catch {
    return '时区无效';
  }
}

function ruleLabel(schedule: AgentSchedule) {
  const zone = localizedTimeZoneLabel(schedule.timeZone);
  return schedule.rule.kind === 'daily'
    ? '每天 ' + schedule.rule.time + ' · ' + zone
    : '一次性 · ' + formatTime(schedule.rule.at, schedule.timeZone) + ' · ' + zone;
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

  const timeZoneOptions = useMemo(() => {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    return timeZones.map((zone) => ({
      value: zone,
      label: localizedTimeZoneLabel(zone),
    })).sort((left, right) => left.value === detected ? -1 : right.value === detected ? 1
      : String(left.label).localeCompare(String(right.label), 'zh-CN'));
  }, [timeZones]);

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
    if (kind === 'once' && !isValidLocalDateTime(onceAt)) {
      setError('请选择有效的运行日期和时间。');
      return;
    }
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
    <main className={styles.page + ' settings-page'}>
      <header className={styles.header}>
  <div>
    <a className={styles.back} href="/">返回智能体</a>
    <h1>定时任务</h1>
    <p className={styles.subtitle}>安排智能体按指定时间执行目标，并查看每次运行结果。</p>
  </div>
</header>

      <section className={styles.createCard + ' settings-card surface'} aria-labelledby="schedule-create-title">
        <div className={styles.sectionHeading}>
          <div><h2 id="schedule-create-title">新建计划</h2><p>计划触发时沿用当前模型和权限设置。</p></div>
        </div>
        <form className={styles.form} onSubmit={createSchedule}>
          <label className={styles.fullField}>
            <span>任务目标</span>
            <textarea required maxLength={8_000} value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="例如：每天早上整理 AI 开发工具的重要更新，附上来源和简短判断。" />
          </label>
          <div className={styles.field}>
            <span>运行频率</span>
            <SelectMenu ariaLabel="运行频率" className={styles.formSelect} value={kind} options={scheduleKindOptions} onChange={setKind} />
          </div>
          {kind === 'once' ? <div className={styles.field}><span>运行时间（本机时区）</span><AgentScheduleDateTimePicker value={onceAt} onChange={setOnceAt} /></div>
            : <div className={styles.timeField} role="group" aria-label="每天运行时间">
              <span>每天运行时间</span>
              <div className={styles.timePicker}>
                <SelectMenu ariaLabel="运行小时" className={styles.formSelect} value={dailyTime.slice(0, 2)} options={hourOptions} onChange={(hour) => setDailyTime(hour + ':' + dailyTime.slice(3, 5))} />
                <span className={styles.timeSeparator} aria-hidden="true">:</span>
                <SelectMenu ariaLabel="运行分钟" className={styles.formSelect} value={dailyTime.slice(3, 5)} options={minuteOptions} onChange={(minute) => setDailyTime(dailyTime.slice(0, 2) + ':' + minute)} />
              </div>
              <small>按所选时区的当地时间执行；夏令时跳过的时间顺延到当天第一个有效时刻。</small>
            </div>}
          <div className={styles.field}>
            <span>时区</span>
            <SelectMenu ariaLabel="运行时区" className={styles.formSelect} menuClassName={styles.timeZoneMenu} value={timeZone} options={timeZoneOptions} onChange={setTimeZone} />
          </div>
          <div className={styles.field}>
            <span>运行方式</span>
            <SelectMenu ariaLabel="运行方式" className={styles.formSelect} value={mode} options={scheduleModeOptions} onChange={setMode} />
          </div>
          {mode === 'work' && <label className={styles.fullField}>
            <span>授权项目</span>
            <SelectMenu
              ariaLabel="授权项目"
              className={styles.formSelect}
              value={projectDirectory}
              options={[
                { value: '', label: '选择已授权项目' },
                ...data.projects.map((project) => ({
                  value: project.directory,
                  label: project.directory + (project.writable ? ' · 可写' : ' · 只读'),
                })),
              ]}
              onChange={setProjectDirectory}
            />
            {!data.projects.length && <small>当前没有可供智能体使用的已授权项目。请先返回智能体工作区添加项目授权。</small>}
          </label>}
          <div className={styles.formFooter}>
            <p>计划触发时沿用当前模型与权限；服务重启后最多补跑一次，前次运行未结束则跳过。</p>
            <button type="submit" disabled={creating || !timeZone || (kind === 'once' && !isValidLocalDateTime(onceAt)) || (mode === 'work' && !projectDirectory)}>{creating ? '正在创建…' : '创建定时任务'}</button>
          </div>
        </form>
      </section>

      {error && <div className={styles.errorBanner} role="alert">{error}</div>}
      <section className={styles.listSection + ' settings-card surface'} aria-labelledby="schedule-list-title">
        <div className={styles.sectionHeading}>
          <div><h2 id="schedule-list-title">计划列表</h2><p>查看计划状态、下次运行时间和执行记录。</p></div>
          <button type="button" className={styles.refreshButton} onClick={() => void refresh()} disabled={loading}>刷新</button>
        </div>
        {loading ? <p className={styles.empty}>正在读取定时任务…</p> : data.schedules.length === 0
          ? <p className={styles.empty}>还没有计划。创建后，系统会按设定时间启动智能体任务。</p>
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
                    {occurrence.runId && <small className={styles.runId}>运行编号 · {occurrence.runId}</small>}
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
      <p className={styles.policyNote}>需要审批的步骤仍会按现有策略等待处理；计划执行不会继承临时浏览器设备绑定或项目授权凭据。</p>
    </main>
  );
}
