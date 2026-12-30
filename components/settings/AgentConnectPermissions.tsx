'use client';

import { useEffect, useId, useState } from 'react';
import SelectMenu from '@/components/SelectMenu';
import {
  AGENT_CONNECT_MINUTES, AGENT_CONNECT_SERVICE_LIMIT,
  type AgentConnectDecision, type AgentConnectMode, type AgentConnectNeed, type AgentConnectSettingsState,
  type AgentConnectPermissions as PermissionSelection,
} from '@/packages/contracts/agent-connect';
import { connectPermissions } from './agentConnectClient';
import styles from './AgentConnectSettings.module.css';

const requestInstruction = '请调用 sanmao_request_access，用 needs 说明本次任务需要的能力。把配对码、用途和具体服务发给我，等我本人确认。不要自行批准。';
type Connection = AgentConnectSettingsState['connections'][number];
const expiry = (value: number) => new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

const needLabels: Record<AgentConnectNeed, string> = {
  chat: '对话模型', mediaModels: '选择媒体模型', history: '生成记录', mcpRead: '读取 MCP 服务', mcpWrite: 'MCP 完整操作',
};

type ConnectionProps = {
  connection: Connection;
  services: AgentConnectSettingsState['services'];
  busy: boolean;
  decide: (input: AgentConnectDecision) => void;
};

function ConnectionRow(props: ConnectionProps) {
  const { connection, busy, decide } = props;
  const { requestId, code, client, expiresAt, needs } = connection;
  const [editing, setEditing] = useState(false);
  const scopes = connection.state === 'active' ? [
    connection.chat && '对话模型', connection.mediaModels && '选择媒体模型', connection.history && '生成记录',
    ...connection.services.map(service => service.name + (connection.mode === 'full' && service.allowWrite ? '（完整操作）' : '（只读）')),
  ].filter(Boolean).join('、') : '';
  return <div className={styles.connection}>
    <div className={styles.rowHead}>
      <strong>{client} <code>{code}</code></strong>
      <span>{connection.state === 'pending' ? '等待核对' : '已授权'} · {expiry(expiresAt)} 到期</span>
    </div>
    {needs?.length ? <p className={styles.requestNote}>
      <strong>智能体申请：</strong>{needs.map(need => needLabels[need]).join('、')}。仅供核对，不会自动授权。
    </p> : null}
    {connection.state === 'active' && <div className={styles.rowHead}>
      <p className={styles.note}>当前权限：{scopes || '服务已停用或配置有变，请调整权限并重新选择'}</p>
      <div className={styles.actions}>
        <button type="button" className={styles.secondary} disabled={busy} aria-expanded={editing}
          onClick={() => setEditing(value => !value)}>{editing ? '取消调整' : '调整权限'}</button>
        <button type="button" className={styles.secondary} disabled={busy} onClick={() => decide({ action: 'revoke', requestId })}
          aria-label={'撤销授权 ' + code}>撤销授权</button>
      </div>
    </div>}
    {(connection.state === 'pending' || editing) && <AgentConnectPermissionForm {...props} />}
  </div>;
}

export function AgentConnectPermissionForm({ connection, services, busy, decide }: ConnectionProps) {
  const groupId = useId();
  const { requestId } = connection;
  const current = connection.state === 'active' ? connection : null;
  // Only an existing grant can populate this draft; request hints are display-only.
  const [selected, setSelected] = useState(() => services.filter(service => current?.services.some(item => item.id === service.id))
    .map(service => service.revision));
  const [chat, setChat] = useState(current?.chat ?? false);
  const [mediaModels, setMediaModels] = useState(current?.mediaModels ?? false);
  const [history, setHistory] = useState(current?.history ?? false);
  const [mode, setMode] = useState<AgentConnectMode>(current?.mode ?? 'read');
  const [minutes, setMinutes] = useState<typeof AGENT_CONNECT_MINUTES[number]>(60);
  const chosen = services.filter(item => selected.includes(item.revision));
  const writable = chosen.some(service => service.allowWrite);
  const full = mode === 'full' && writable;
  const empty = !mediaModels && !history && !chat && !chosen.length;
  const overLimit = chosen.length > AGENT_CONNECT_SERVICE_LIMIT;
  const stale = selected.length !== chosen.length;
  const unchanged = current && current.chat === chat && current.history === history && current.mediaModels === mediaModels
    && (current.mode === 'full') === full && current.services.length === chosen.length
    && current.services.every(item => chosen.some(service => service.id === item.id));
  const submitLabel = current ? (full ? '保存并允许完整操作' : '保存调整') : (full ? '允许完整操作' : '授权所选能力');
  function submit() {
    const permissions: PermissionSelection = {
      mode: full ? 'full' : 'read', chat, mediaModels, history,
      services: chosen.map(({ id, revision }) => ({ id, revision })),
    };
    decide(current ? { ...permissions, requestId, action: 'update', revision: current.revision }
      : { ...permissions, requestId, action: 'approve', minutes });
  }
  return (
    <fieldset className={styles.options} disabled={busy}>
      <legend>{current ? '勾选要保留或新增的能力，取消勾选即可收回。到期时间不变。' : '确认配对码与智能体展示的一致，再选择允许的能力'}</legend>
      <div className={styles.checkGrid}>
        <label><input type="checkbox" checked={chat} onChange={event => setChat(event.target.checked)} />对话模型调用（可能计费）</label>
        <label><input type="checkbox" checked={mediaModels} onChange={event => setMediaModels(event.target.checked)} />查看并选择可用媒体模型</label>
        <label><input type="checkbox" checked={history} onChange={event => setHistory(event.target.checked)} />查看媒体生成记录与结果</label>
      </div>
      {services.length ? <>
        <div className={styles.rowHead}>
          <strong>已启用的 MCP 服务</strong>
          <button type="button" className={styles.secondary} onClick={() => {
            setSelected(chosen.length === services.length ? [] : services.map(item => item.revision));
            setMode('read');
          }}>{chosen.length === services.length ? '清空选择' : '全选服务'}</button>
        </div>
        <div className={styles.checkGrid}>
          {services.map(service => <label key={service.revision}>
            <input type="checkbox" checked={selected.includes(service.revision)} onChange={event => {
              setSelected(event.target.checked ? [...selected, service.revision] : selected.filter(key => key !== service.revision));
              if (event.target.checked && service.allowWrite) setMode('read');
            }} />
            <span>{service.name}{!service.allowWrite && '（仅只读）'}</span>
          </label>)}
        </div>
      </> : <p className={styles.note}>尚无可授权的服务。请先在「MCP 服务」中启用所需连接器并设置写入范围。</p>}
      {(writable || !current) && <div className={styles.actions}>
        {writable && <>
          <label><input type="radio" name={groupId} checked={!full} onChange={() => setMode('read')} />只读</label>
          <label><input type="radio" name={groupId} checked={full} onChange={() => setMode('full')} />完整操作</label>
        </>}
        {!current && <div className={styles.durationField}>
          <span>有效期</span>
          <SelectMenu ariaLabel="授权有效期" value={minutes} disabled={busy} onChange={setMinutes}
            options={AGENT_CONNECT_MINUTES.map(value => ({ value, label: `${value / 60} 小时` }))} />
        </div>}
      </div>}
      {stale && <div className={styles.actions}>
        <span role="alert" className={styles.error}>所选服务已变化，请核对当前列表。</span>
        <button type="button" className={styles.secondary} onClick={() => {
          setSelected(chosen.map(service => service.revision)); setMode('read');
        }}>移除失效项</button>
      </div>}
      {overLimit && <p role="alert" className={styles.error}>每个连接最多选择 {AGENT_CONNECT_SERVICE_LIMIT} 个服务。</p>}
      {current && empty && <p className={styles.note}>如需移除全部权限，请点击「撤销授权」。</p>}
      {full && <p className={styles.warning}>所选服务允许的写入、删除、提交或桌面操作将不再逐次询问。仅授权可信的智能体。文件服务仍受目录限制，已禁用工具仍不可用。</p>}
      <div className={styles.actions}>
        <button type="button" className={styles.primaryButton} disabled={empty || stale || overLimit || Boolean(unchanged)} onClick={submit}>
          {submitLabel}
        </button>
        {!current && <button className={styles.secondary} type="button" onClick={() => decide({ action: 'revoke', requestId })}>拒绝</button>}
      </div>
    </fieldset>
  );
}

export default function AgentConnectPermissions({ active }: { active: boolean }) {
  const [data, setData] = useState<AgentConnectSettingsState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [revision, refresh] = useState(0);
  useEffect(() => {
    if (!active || busy) return;
    const controller = new AbortController();
    let timer: number;
    const load = async () => {
      if (!document.hidden) {
        try {
          const next = await connectPermissions(undefined, controller.signal);
          if (!controller.signal.aborted) { setData(next); setError(''); }
        } catch (cause) {
          if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '读取授权失败。');
        }
      }
      if (!controller.signal.aborted) timer = window.setTimeout(load, 5000);
    };
    void load();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [active, busy, revision]);

  async function decide(input: AgentConnectDecision) {
    setBusy(true);
    setStatus('');
    try {
      setData(await connectPermissions(input));
      setStatus(input.action === 'approve' ? '已授权，智能体无需重启。'
        : input.action === 'update' ? '权限已更新，配对码和到期时间不变。' : '已移除此连接的扩展权限。');
    } catch (cause) { setStatus(cause instanceof Error ? cause.message : '操作失败，请刷新重试。'); }
    finally { setBusy(false); }
  }
  async function copyRequest() {
    try { await navigator.clipboard.writeText(requestInstruction); setStatus('已复制，请发送给已接入的智能体。'); }
    catch { setStatus('复制失败，请让智能体调用 sanmao_request_access。'); }
  }
  return <section className={styles.card}>
    <div className={styles.cardHead}>
      <div>
        <h3>扩展权限</h3>
        <p>核对配对码后按需授权。同一连接可随时调整权限，无需重新配对。收回权限不会中止已提交的操作。</p>
      </div>
      <button type="button" className={styles.secondary} onClick={() => refresh(value => value + 1)} disabled={busy}>刷新授权</button>
    </div>
    <div className={styles.actions}>
      <button type="button" className={styles.secondary} onClick={copyRequest}>复制配对指令</button>
      <span role="status">{status || (data ? data.connections.length ? '请核对下方连接' : '暂无配对申请或授权' : '正在读取授权…')}</span>
    </div>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {data?.connections.map(connection => <ConnectionRow key={connection.requestId + ':' + connection.revision} connection={connection}
      services={data.services} busy={busy || Boolean(error)} decide={decide} />)}
  </section>;
}
