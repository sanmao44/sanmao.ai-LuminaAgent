'use client';

import { createClientUuid } from '@/lib/client-id';
import { useEffect, useRef, useState } from 'react';
import type { AgentSchedule, AgentScheduleAction, AgentScheduleDefinition, AgentScheduleInput, AgentScheduleOccurrence } from '@/packages/contracts/agent-schedule';
import { useScheduleInbox } from './AgentScheduleInbox';
import { canDelete as canDeleteSchedule, currentRun, formatTime, occurrenceLabel, ruleLabel, runKey, scheduleName, stateLabels, zoneLabel } from './agent-schedule-view';
import AgentScheduleEditor from './AgentScheduleEditor';
import AgentScheduleResult from './AgentScheduleResult';
import SelectMenu from './SelectMenu';
import Icon from './WorkspaceIcon';
import styles from './AgentScheduleManager.module.css';

type Editor = { source?: AgentSchedule; copy?: boolean; requestId: string };
type Selection = { id: string; run?: string; history?: boolean };
const endpoint = '/api/agent/schedules';

function nextLabel(schedule: AgentSchedule) {
  if (schedule.state === 'paused') return '已暂停，不会定时触发';
  if (schedule.state !== 'active') return '不再自动运行';
  if (!schedule.nextRunAt) return '本次结束后不再运行';
  if (Date.parse(schedule.nextRunAt) <= Date.now() && currentRun(schedule)?.manual) return '已到计划时间，将在试跑结束后执行';
  return '下次运行：' + formatTime(schedule.nextRunAt, schedule.timeZone);
}

function History({ schedule, onSelect }: { schedule: AgentSchedule; onSelect: (run: string) => void }) {
  const { notices } = useScheduleInbox();
  return <div className={styles.history}>
    {schedule.occurrences.map((item) => {
      const id = runKey(item);
      const isNew = notices.some((notice) => notice.scheduleId === schedule.id && notice.run === id);
      return <button type="button" key={id} onClick={() => onSelect(id)}>
        <span className={styles.meta}>
          <time dateTime={item.scheduledFor}>{formatTime(item.scheduledFor, schedule.timeZone)}</time>
          <strong data-state={item.state}>{occurrenceLabel(item)}</strong>
          {item.retryOfRunId ? '重跑' : item.manual ? '试跑' : ''}
          {isNew && <span className={styles.unread}>未读</span>}
        </span>
        <span className={styles.ellipsis}>{item.error || item.note || item.resultText || '查看运行详情'}</span>
        <Icon name="right" size={16} />
      </button>;
    })}
  </div>;
}

function ScheduleInfo({ schedule, busy, onCopy, onCancel }: {
  schedule: AgentSchedule; busy: boolean; onCopy: () => void; onCancel: () => void;
}) {
  return <details className={styles.info}>
    <summary>任务设置</summary>
    <p>{schedule.prompt}</p>
    <div className={styles.meta}>{ruleLabel(schedule)} · {schedule.timeZone} · {schedule.mode === 'work' ? '项目工作：' + schedule.projectDirectory : '对话'}</div>
    <div className={styles.meta}>{schedule.model || '默认模型'} · {schedule.webMode === 'always' ? '始终搜索' : schedule.webMode === 'off' ? '关闭搜索' : '自动联网'} · {schedule.notification === 'all' ? '完成、异常和待处理时提醒' : '仅异常和待处理时提醒'}</div>
    <div className={styles.actions}>
      <button type="button" className={styles.button} disabled={busy} onClick={onCopy}><Icon name="copy" size={15} />复制为新任务</button>
      {(schedule.state === 'active' || schedule.state === 'paused') && <button type="button" className={styles.danger} disabled={busy} onClick={onCancel}>取消计划</button>}
    </div>
  </details>;
}

function Detail({ schedule, selection, busy, select, edit, act }: {
  schedule: AgentSchedule; selection: Selection; busy: boolean; select: (next: Selection) => void;
  edit: (copy?: boolean) => void; act: (action: AgentScheduleAction) => void;
}) {
  const { id, state, occurrences } = schedule;
  const active = currentRun(schedule);
  const mutable = state === 'active' || state === 'paused';
  const latest = occurrences[0];
  const open = (item: AgentScheduleOccurrence) => select({ id, run: runKey(item) });
  const item = selection.run ? occurrences.find((entry) => runKey(entry) === selection.run) : latest;
  const past = selection.run && item !== latest;
  const showHistory = () => select({ id, history: true });
  const canStart = !active && schedule.nextRunAt && Date.parse(schedule.nextRunAt) > Date.now();
  const blockedReason = active?.state === 'unavailable' ? '上次运行记录暂不可读，请稍后刷新' : '本次运行结束后可编辑';
  const execute = (runId?: string) => {
    const title = runId ? '使用这条失败记录原来的任务内容、模型和项目设置重跑？' : '立即试跑一次？';
    if (!window.confirm(title + '\n这会真实执行任务，可能产生费用或改动项目，仍需遵守现有权限和审批。下次定时时间不变。')) return;
    act(runId ? { action: 'retry', runId } : { action: 'runNow', requestId: createClientUuid(), expectedUpdatedAt: schedule.updatedAt });
  };
  const remove = () => {
    if (window.confirm('确定删除此定时任务？任务记录和运行历史会从清单中移除，已产生的运行结果不会删除。此操作不可恢复。')) {
      act({ action: 'delete', expectedUpdatedAt: schedule.updatedAt });
    }
  };
  return <>
    <div className={styles.head}>
      <div className={styles.heading}>
        <div className={styles.actions}>
          <h2 className={styles.title}>{scheduleName(schedule)}</h2>
          <span className={styles.state} data-state={state}>{stateLabels[state]}</span>
        </div>
        <div className={styles.meta}>{nextLabel(schedule)} · {zoneLabel(schedule.timeZone)}</div>
      </div>
      <div className={styles.actions}>
        {mutable && schedule.nextRunAt && <button type="button" className={styles.button} onClick={() => edit()} disabled={busy || !!active}
          title={active ? blockedReason : undefined}><Icon name="edit" size={15} />编辑</button>}
        {mutable ? <button type="button" className={styles.button} disabled={busy} onClick={() => act({ action: state === 'paused' ? 'resume' : 'pause' })}>
          <Icon name={state === 'paused' ? 'play' : 'pause'} size={15} />{state === 'paused' ? '恢复' : '暂停'}
        </button> : <>
          <button type="button" className={styles.button} disabled={busy} onClick={() => edit(true)}><Icon name="copy" size={15} />复制任务</button>
          {canDeleteSchedule(schedule) && !active && <button type="button" className={styles.danger} disabled={busy} onClick={remove}>删除任务</button>}
        </>}
      </div>
    </div>
    <ScheduleInfo schedule={schedule} busy={busy} onCopy={() => edit(true)} onCancel={() => {
      if (window.confirm('确定取消此计划？将停止后续触发并请求停止当前运行。历史记录会保留，取消后无法恢复。')) act({ action: 'cancel' });
    }} />
    <div className={styles.tabs} role="group" aria-label="选择内容">
      <button type="button" aria-pressed={!selection.history && !past} onClick={() => select({ id })}>最新结果</button>
      <button type="button" aria-pressed={!!selection.history || !!past} onClick={showHistory}>运行记录 {occurrences.length || ''}</button>
      {state === 'active' && canStart && <button type="button" className={styles.quiet} disabled={busy} onClick={() => execute()}><Icon name="play" size={14} />立即试跑</button>}
    </div>
    {active && item !== active && !selection.history && <button type="button" className={styles.callout} onClick={() => open(active)}>
      {occurrenceLabel(active)} · 查看进行中的任务 <Icon name="right" size={14} />
    </button>}
    {selection.history && latest ? <History schedule={schedule} onSelect={(run) => select({ id, run })} /> : item ? <>
      {past && <button className={styles.quiet} type="button" onClick={showHistory}><Icon name="leftArrow" size={14} />返回运行记录</button>}
      <AgentScheduleResult key={runKey(item) + ':' + item.state + (item.state.startsWith('waiting') ? item.detailUpdatedAt || '' : '')}
        schedule={schedule} item={item} busy={busy} onRetry={execute} />
    </> : <div className={styles.empty}>
      <Icon name="history" size={28} />
      <strong>{selection.run ? '这条运行记录已不在最近的记录中' : '还没有运行记录'}</strong>
      <span>{selection.run ? '请查看最新结果或运行记录。' : state === 'active' ? '运行后，结果会自动显示在这里。' : '该任务目前不会自动运行。'}</span>
    </div>}
  </>;
}

export default function AgentScheduleManager() {
  const { data, notices, refresh, error } = useScheduleInbox();
  const [selection, setSelection] = useState<Selection>();
  const [editor, setEditor] = useState<Editor>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [feedback, setFeedback] = useState('');
  const pane = useRef<HTMLDivElement>(null);
  const schedules = data?.schedules ?? [];
  const selected = schedules.find((entry) => entry.id === selection?.id);

  useEffect(() => {
    if (!data || selection) return;
    const query = new URLSearchParams(window.location.search);
    const target = query.get('schedule');
    const requested = data.schedules.find((entry) => entry.id === target);
    if (target && !requested) setProblem('链接中的任务已不可用。');
    setSelection(requested ? { id: requested.id, run: query.get('run') || undefined } : { id: notices[0]?.scheduleId || data.schedules[0]?.id || '' });
  }, [data, selection, notices]);

  useEffect(() => {
    pane.current?.scrollTo(0, 0);
  }, [selection, editor]);

  useEffect(() => {
    if (feedback) {
      const timer = window.setTimeout(() => setFeedback(''), 3500);
      return () => window.clearTimeout(timer);
    }
  }, [feedback]);

  function select(next: Selection) {
    setProblem('');
    setFeedback('');
    setSelection(next);
    const query = new URLSearchParams({ schedule: next.id });
    if (next.run) query.set('run', next.run);
    window.history.replaceState(window.history.state, '', '?' + query);
  }
  function showEditor(source?: AgentSchedule, copy?: boolean) {
    setProblem('');
    setFeedback('');
    setEditor({ source, copy, requestId: createClientUuid() });
  }
  async function submit(body: AgentScheduleAction | AgentScheduleInput, id?: string) {
    if (busy) return;
    setBusy(true);
    setProblem('');
    setFeedback('');
    try {
      const action = 'action' in body ? body.action : undefined;
      const response = await fetch(id ? endpoint + '/' + encodeURIComponent(id) : endpoint, {
        method: id ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      if (!response.ok) {
        const failure = await response.json().catch(() => null);
        if (response.status === 409) await refresh();
        throw new Error(failure?.error || '操作失败，请刷新后重试。');
      }
      const refreshed = await refresh();
      setEditor(undefined);
      if (action === 'delete') {
        const next = refreshed?.schedules[0];
        if (next) select({ id: next.id });
        else {
          setSelection({ id: '' });
          window.history.replaceState(window.history.state, '', window.location.pathname);
        }
        setFeedback('定时任务已删除');
        return;
      }
      const saved: AgentSchedule = await response.json();
      select({ id: saved.id });
      setFeedback(!action ? '任务已创建' : ({ edit: '修改已保存', pause: '计划已暂停', resume: '计划已恢复',
        cancel: '计划已取消', runNow: '试跑已提交，下次运行时间不变', retry: '已提交重跑' })[action]);
    } catch (reason) {
      setProblem(reason instanceof Error && !(reason instanceof TypeError) ? reason.message : '操作结果未确认，请刷新任务后再试。');
    } finally { setBusy(false); }
  }
  function save(definition: AgentScheduleDefinition) {
    if (!editor) return;
    if (editor.source && !editor.copy) void submit({ action: 'edit', definition, expectedUpdatedAt: editor.source.updatedAt }, editor.source.id);
    else void submit({ ...definition, requestId: editor.requestId });
  }
  const locked = busy || !!editor;
  const unread = (id: string) => notices.filter((notice) => notice.scheduleId === id).length;
  return <main className={styles.page + ' settings-page'}>
    <a className={styles.back} href="/"><Icon name="leftArrow" size={14} />返回智能体</a>
    <header className={styles.row}>
      <div className={styles.actions}><Icon name="calendar" size={23} /><h1>定时任务</h1><span className={styles.local}>本机执行</span></div>
      <button type="button" className={styles.primary} disabled={locked || !data} onClick={() => showEditor()}><Icon name="plus" size={16} />新建任务</button>
    </header>
    {error && <div className={styles.error} role="alert">{error}<button className={styles.button} type="button" onClick={() => void refresh()}>重试</button></div>}
    <section className={styles.workspace}>
      <aside className={styles.sidebar} aria-label="我的任务">
        <div className={styles.listHead}>
          <strong>我的任务 {schedules.length || ''}</strong>
          {!!notices.length && <span className={styles.unread}>{notices.length} 未读</span>}
          <button type="button" className={styles.quiet} aria-label="刷新任务" onClick={() => void refresh()}><Icon name="retry" size={16} /></button>
        </div>
        <nav className={styles.list} aria-label="选择任务">
          {schedules.map((schedule) => {
            const active = currentRun(schedule);
            const count = unread(schedule.id);
            const last = active || schedule.occurrences[0];
            const showRun = last && schedule.state !== 'cancelled' && (active || ['failed', 'interrupted', 'unavailable'].includes(last.state));
            return <button type="button" key={schedule.id} className={styles.job} disabled={locked}
              aria-current={!editor && schedule.id === selected?.id} onClick={() => select({ id: schedule.id })}>
              <span className={styles.row}><strong className={styles.ellipsis}>{scheduleName(schedule)}</strong>
                {!!count && <span className={styles.unread}>{count} 未读</span>}
              </span>
              <span className={styles.ellipsis}>{ruleLabel(schedule)}</span>
              <span data-state={showRun ? last.state : schedule.state}>{showRun ? occurrenceLabel(last) : stateLabels[schedule.state]}</span>
            </button>;
          })}
        </nav>
        {!!schedules.length && <div className={styles.mobilePicker}>
          <SelectMenu ariaLabel="切换任务" disabled={locked} value={selected?.id || ''}
            options={schedules.map((entry) => ({ value: entry.id, label: scheduleName(entry) + (unread(entry.id) ? ' · 未读' : '') }))}
            onChange={(id) => select({ id })} />
        </div>}
        <div className={styles.offline}><Icon name="info" size={15} />本机服务需保持运行。错过多次，恢复后最多补跑一次。上次运行未结束则跳过本次周期。</div>
      </aside>
      <div className={styles.pane} ref={pane} aria-label="任务详情" role="region">
        {!editor && problem && <p className={styles.error} role="alert">{problem}</p>}
        {feedback && <p className={styles.feedback} role="status">{feedback}</p>}
        {editor && data ? <AgentScheduleEditor {...editor} projects={data.projects} busy={busy} error={problem}
          stale={!!editor.source && !editor.copy && editor.source.updatedAt !== selected?.updatedAt}
          onCancel={() => { setEditor(undefined); setProblem(''); }} onSave={save} />
          : selected && selection ? <Detail key={selected.id} schedule={selected} selection={selection} busy={busy} select={select}
            edit={(copy) => showEditor(selected, copy)} act={(body) => void submit(body, selected.id)} />
          : <div className={styles.empty}>
            <Icon name="calendar" size={32} />
            {!data || !selection ? (error ? '暂时无法读取任务' : '正在加载任务…') : <>
              <strong>{schedules.length ? '请选择一个任务' : '还没有定时任务'}</strong>
              {!schedules.length && <><span>让智能体定时整理资讯、搜集参考片或清点项目素材。</span>
                <button type="button" className={styles.button} onClick={() => showEditor()}>从模板开始</button></>}
            </>}
          </div>}
      </div>
    </section>
  </main>;
}
