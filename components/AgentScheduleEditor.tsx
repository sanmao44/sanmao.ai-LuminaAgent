'use client';

import { useEffect, useMemo, useState } from 'react';
import type { AgentSchedule, AgentScheduleDefinition, AgentScheduleList, AgentScheduleRule } from '@/packages/contracts/agent-schedule';
import { initialScheduleTime, scheduleInstant, scheduleWallTime } from '@/packages/task-runtime/agent-schedule';
import { isInternalIntentModel } from '@/lib/intent-classifier';
import { filterModelsByActiveProviders } from '@/lib/provider-availability';
import type { PublicState } from '@/lib/types';
import SelectMenu, { type SelectMenuOption } from './SelectMenu';
import AgentScheduleDateTimePicker from './AgentScheduleDateTimePicker';
import { dayNames, formatTime, isWorkweek, week, workdays, zoneLabel } from './agent-schedule-view';
import Icon from './WorkspaceIcon';
import styles from './AgentScheduleEditor.module.css';
import panel from './AgentScheduleManager.module.css';

type Frequency = AgentScheduleRule['kind'] | 'workdays';
type Draft = Omit<AgentScheduleDefinition, 'rule'> & {
  frequency: Frequency; time: string; onceAt: string; weekdays: readonly number[];
};
type Props = {
  source?: AgentSchedule;
  copy?: boolean;
  projects: AgentScheduleList['projects'];
  stale: boolean;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onSave: (definition: AgentScheduleDefinition) => void;
};

const frequencies: SelectMenuOption<Frequency>[] = [
  { value: 'once', label: '一次性' }, { value: 'daily', label: '每天' },
  { value: 'workdays', label: '周一至周五' }, { value: 'weekly', label: '每周自选' },
];
const templates = [
  { name: '资讯简报', frequency: 'daily', time: '11:00', mode: 'conversation', webMode: 'always',
    prompt: '整理运行前 24 小时内 AI 影像与创作工具的关键更新，最多 5 条。优先查阅官方发布，每条写明发布日期、原文链接和对创作者的实际影响。合并重复报道，没有可靠更新或联网失败时明确说明，不编造。' },
  { name: '参考片周报', frequency: 'weekly', time: '09:00', mode: 'conversation', webMode: 'always',
    prompt: '搜集过去 7 天发布的 3 部有参考价值的动画或广告短片。附原始链接、作者和发布日期，分别拆解镜头、转场及一个可练习的技巧。查不到可靠来源时如实说明。' },
  { name: '素材清点', frequency: 'workdays', time: '18:00', mode: 'work', webMode: 'off',
    prompt: '只读检查所选项目中最近 24 小时更新的素材，按视频、图片、音频和工程文件分类，列出可能缺失的关联文件和待核对项。不要改动、移动或删除任何文件。' },
] as const;

function startDraft(source?: AgentSchedule, copy?: boolean): Draft {
  const rule = source?.rule;
  const timeZone = source?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  return {
    name: source?.name ? (source.name + (copy ? ' 副本' : '')).slice(0, 80) : '', prompt: source?.prompt ?? '',
    frequency: rule && isWorkweek(rule) ? 'workdays' : rule?.kind ?? 'once', timeZone,
    time: rule && rule.kind !== 'once' ? rule.time : '09:00', weekdays: rule?.kind === 'weekly' ? rule.weekdays : [1],
    onceAt: scheduleWallTime(rule?.kind === 'once' ? Date.parse(rule.at) : Date.now() + 3_600_000, timeZone),
    notification: source ? source.notification ?? 'issues' : 'all', webMode: source?.webMode ?? 'auto',
    mode: source?.mode ?? 'conversation', projectDirectory: source?.projectDirectory, model: source?.model,
  };
}

function preview({ frequency, timeZone, weekdays, time, onceAt }: Draft, source?: AgentSchedule) {
  try {
    let rule: AgentScheduleRule;
    if (frequency === 'once') {
      // Preserve seconds and the original offset of an existing, untouched one-off instant.
      rule = source?.rule.kind === 'once' && source.timeZone === timeZone && scheduleWallTime(Date.parse(source.rule.at), timeZone) === onceAt
        ? source.rule : { kind: 'once', at: new Date(scheduleInstant(onceAt, timeZone)).toISOString() };
    } else if (frequency === 'daily') rule = { kind: 'daily', time };
    else rule = { kind: 'weekly', time, weekdays: frequency === 'workdays' ? workdays : weekdays };
    const at = initialScheduleTime(rule, timeZone, Date.now());
    return { rule, text: formatTime(new Date(at).toISOString(), timeZone) };
  } catch (error) {
    return { text: error instanceof Error ? error.message : '请选择有效的运行时间。' };
  }
}

function ModelPicker({ value, onChange }: { value: string; onChange: (model: string) => void }) {
  const [models, setModels] = useState<SelectMenuOption<string>[]>([]);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/state', { cache: 'no-store', signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error();
      const state: PublicState = await response.json();
      setModels(filterModelsByActiveProviders(state.models, state.providers, { kind: 'chat' })
        .filter((model) => !isInternalIntentModel(model) && !model.capabilities.includes('generate') && !model.capabilities.includes('upscale'))
        .map((model) => ({ value: model.id, label: model.displayName + ' · ' + model.providerName })));
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, []);
  return <div className={styles.field}>对话模型
    <SelectMenu ariaLabel="对话模型" value={value} onChange={onChange} options={[
      { value: '', label: '跟随智能体默认设置' }, ...models,
      ...(value && !models.some((option) => option.value === value) ? [{ value, label: '原指定模型 · ' + value }] : []),
    ]} />
    {error && <small>模型列表读取失败，仍可保留当前选择。</small>}
  </div>;
}

function numberedOptions(count: number, unit: string): SelectMenuOption<string>[] {
  return Array.from({ length: count }, (_, number) => {
    const value = String(number).padStart(2, '0');
    return { value, label: value + ' ' + unit };
  });
}

const hourOptions = numberedOptions(24, '时');
const minuteOptions = numberedOptions(60, '分');

export default function AgentScheduleEditor({ source, copy, busy, stale, projects, error, onCancel, onSave }: Props) {
  const [draft, setDraft] = useState(() => startDraft(source, copy));
  const [advanced, setAdvanced] = useState(false);
  const patch = (fields: Partial<Draft>) => setDraft((current) => ({ ...current, ...fields }));
  const { frequency, weekdays, time, timeZone, name, prompt, mode, projectDirectory, webMode, model, notification } = draft;
  const editing = !!source && !copy;
  const next = preview(draft, source);
  const projectMissing = mode === 'work' && !projects.some((project) => project.directory === projectDirectory);
  const zones = useMemo(() => {
    const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const available = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
    return [...new Set([local, source?.timeZone || local, 'UTC', ...available])].map((zone) => ({
      value: zone, label: zoneLabel(zone) + ' · ' + zone,
    }));
  }, [source]);

  return <form className={styles.form} aria-label={editing ? '编辑任务' : '新建任务'}
    onKeyDown={(event) => {
      if (event.key === 'Escape' && !busy && !event.defaultPrevented && !event.currentTarget.querySelector('[aria-expanded="true"]')) onCancel();
    }}
    onSubmit={(event) => {
      event.preventDefault();
      if (busy || stale || !next.rule || !prompt.trim() || projectMissing) return;
      onSave({ name: name?.trim(), prompt: prompt.trim(), rule: next.rule, timeZone, webMode, notification,
        mode, projectDirectory: mode === 'work' ? projectDirectory : undefined, model: model || undefined });
    }}>
    <div className={panel.row}>
      <h2 className={panel.title}>{editing ? '编辑任务' : copy ? '复制任务' : '新建任务'}</h2>
      <button className={panel.quiet} type="button" disabled={busy} onClick={onCancel}><Icon name="close" size={15} />取消</button>
    </div>
    {!source && <div className={styles.templates}>从模板开始
      {templates.map((template) => <button type="button" key={template.name} className={panel.button} onClick={() => {
        if ((prompt.trim() || name?.trim()) && !window.confirm('用模板替换当前名称、内容、运行方式、联网和时间设置？')) return;
        patch({ ...template, projectDirectory: undefined, weekdays: [1] });
      }}>{template.name}</button>)}
    </div>}
    <label className={styles.field}>任务名称（选填）
      <input autoFocus maxLength={80} value={name} onChange={(event) => patch({ name: event.target.value })} placeholder="留空时使用任务目标的首行" />
    </label>
    <label className={styles.field}>任务目标
      <textarea required rows={4} maxLength={8000} value={prompt} onChange={(event) => patch({ prompt: event.target.value })}
        placeholder="告诉智能体要做什么、关注哪些内容，以及希望收到什么格式的结果。" />
    </label>
    <div className={styles.fields}>
      <div className={styles.field}>运行频率
        <SelectMenu ariaLabel="运行频率" value={frequency} options={frequencies} onChange={(value) => patch({ frequency: value })} />
      </div>
      <div className={styles.field}>运行时间
        {frequency === 'once' ? <AgentScheduleDateTimePicker value={draft.onceAt} today={scheduleWallTime(Date.now(), timeZone).slice(0, 10)} onChange={(onceAt) => patch({ onceAt })} />
          : <div className={styles.timePicker}>
            <SelectMenu ariaLabel="运行小时" value={time.slice(0, 2)} options={hourOptions} onChange={(hour) => patch({ time: hour + time.slice(2) })} />
            <span aria-hidden="true">:</span>
            <SelectMenu ariaLabel="运行分钟" value={time.slice(3)} options={minuteOptions} onChange={(minute) => patch({ time: time.slice(0, 3) + minute })} />
          </div>}
      </div>
    </div>
    {frequency === 'weekly' && <div className={styles.week} role="group" aria-label="选择每周运行日">
      {week.map((day) => <button type="button" key={day} aria-pressed={weekdays.includes(day)} onClick={() => patch({
        weekdays: weekdays.includes(day) ? weekdays.filter((value) => value !== day) : [...weekdays, day],
      })}>周{dayNames[day]}</button>)}
    </div>}
    <div className={next.rule ? styles.preview : panel.error} role="status">
      <Icon name="calendar" size={16} />{next.rule ? `${editing && source.state === 'paused' ? '保持暂停，若现在恢复' : '下次运行'}：${next.text} · ${zoneLabel(timeZone)}` : next.text}
    </div>
    <div className={styles.fields}>
      <div className={styles.field}>运行方式
        <SelectMenu ariaLabel="运行方式" value={mode} options={[{ value: 'conversation', label: '对话' }, { value: 'work', label: '项目工作' }]} onChange={(value) => patch({ mode: value })} />
      </div>
      <div className={styles.field}>站内提醒
        <SelectMenu ariaLabel="站内提醒" value={notification ?? 'issues'} options={[{ value: 'all', label: '完成、异常和待处理' }, { value: 'issues', label: '仅异常和待处理' }]} onChange={(value) => patch({ notification: value })} />
      </div>
    </div>
    {mode === 'work' && <div className={styles.field}>已授权项目
      <SelectMenu ariaLabel="已授权项目" value={projectMissing ? '' : projectDirectory || ''} options={[
        { value: '', label: '选择项目目录', disabled: true },
        ...projects.map((project) => ({ value: project.directory, label: project.directory + (project.writable ? ' · 可写' : ' · 只读') })),
      ]} onChange={(value) => patch({ projectDirectory: value })} />
      {projectMissing && <small>{!projects.length ? '请先返回智能体工作区添加项目授权。' : '保存前请选择已授权的项目。'}</small>}
    </div>}
    <details className={styles.advanced} onToggle={(event) => setAdvanced(event.currentTarget.open)}>
      <summary>更多设置 · {webMode === 'always' ? '始终搜索' : webMode === 'off' ? '关闭搜索' : '自动联网'} · {model ? '指定模型' : '默认模型'} · 时区</summary>
      {advanced && <div className={styles.fields}>
        <div className={styles.field}>联网搜索
          <SelectMenu ariaLabel="联网搜索" value={webMode ?? 'auto'} options={[{ value: 'auto', label: '自动判断' }, { value: 'always', label: '始终搜索' }, { value: 'off', label: '关闭搜索' }]} onChange={(value) => patch({ webMode: value })} />
        </div>
        <ModelPicker value={model ?? ''} onChange={(value) => patch({ model: value })} />
        <div className={styles.field}>运行时区
          <SelectMenu ariaLabel="运行时区" value={timeZone} options={zones} onChange={(value) => patch({ timeZone: value })} />
        </div>
        <small>按所选时区执行。夏令时跳过的时间顺延至当天首个有效时刻，重复的时间只执行一次。</small>
      </div>}
    </details>
    <div className={panel.row + ' ' + styles.footer}>
      {stale ? <span className={panel.error} role="alert">计划已更新。请先复制要保留的内容，再取消并重新打开编辑。</span>
        : error ? <span className={panel.error} role="alert">{error}</span>
        : <small>沿用现有授权和审批策略，运行可能产生模型费用。</small>}
      <button type="submit" className={panel.primary} disabled={busy || stale || !prompt.trim() || !next.rule || projectMissing}>
        {busy ? '正在保存…' : editing ? '保存修改' : '创建任务'}
      </button>
    </div>
  </form>;
}
