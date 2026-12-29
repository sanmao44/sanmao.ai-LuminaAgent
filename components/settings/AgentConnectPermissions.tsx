'use client';

import { useEffect, useId, useState } from 'react';
import SelectMenu from '@/components/SelectMenu';
import { AGENT_CONNECT_MINUTES, type AgentConnectDecision, type AgentConnectMode, type AgentConnectSettingsState } from '@/packages/contracts/agent-connect';
import { connectPermissions } from './agentConnectClient';
import styles from './AgentConnectSettings.module.css';

const requestInstruction = '请调用 sanmao_request_access 申请 SANMAO.AI 扩展权限，把配对码发给我，等我本人确认。不要自行批准。';
type Connection = AgentConnectSettingsState['connections'][number];
const expiry = (value: number) => new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

function ConnectionRow({ connection, services, busy, decide }: {
  connection: Connection; services: AgentConnectSettingsState['services']; busy: boolean;
  decide: (input: AgentConnectDecision) => void;
}) {
  const groupId = useId();
  const [selected, setSelected] = useState<string[]>([]);
  const [chat, setChat] = useState(false);
  const [mediaModels, setMediaModels] = useState(false);
  const [history, setHistory] = useState(false);
  const [mode, setMode] = useState<AgentConnectMode>('read');
  const [minutes, setMinutes] = useState<typeof AGENT_CONNECT_MINUTES[number]>(60);
  const { requestId, code, client, expiresAt } = connection;
  const revoke = () => decide({ action: 'revoke', requestId });
  const chosen = services.filter(item => selected.includes(item.revision));
  const writable = chosen.some(service => service.allowWrite);
  const full = mode === 'full' && writable;
  const scopes = connection.state === 'active' ? [connection.chat && '对话模型', connection.mediaModels && '媒体模型', connection.history && '生成记录',
    ...connection.services.map(service => service.name)].filter(Boolean).join('、') : '';
  return <div className={styles.connection}>
    <div className={styles.rowHead}>
      <strong>{client} <code>{code}</code></strong>
      <span>{connection.state === 'pending' ? '等待核对' : '已授权'} · {expiry(expiresAt)} 到期</span>
    </div>
    {connection.state === 'active' ? <div className={styles.rowHead}>
      <p className={styles.note}>{scopes || '服务已停用或配置有变，请撤销后重新配对'}{connection.services.length > 0 && (connection.mode === 'full' ? ' · 完整操作' : ' · 只读')}</p>
      <button className={styles.secondary} type="button" disabled={busy} onClick={revoke} aria-label={'撤销授权 ' + code}>撤销授权</button>
    </div> : <fieldset className={styles.options} disabled={busy}>
      <legend>确认配对码与智能体展示的一致，再选择允许的能力</legend>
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
              setMode('read');
            }} />
            <span>{service.name}{!service.allowWrite && '（仅只读）'}</span>
          </label>)}
        </div>
      </> : <p className={styles.note}>尚无可授权的服务。请先在「MCP 服务」中启用所需连接器并设置写入范围。</p>}
      <div className={styles.actions}>
        {writable && <>
          <label><input type="radio" name={groupId} checked={!full} onChange={() => setMode('read')} />只读</label>
          <label><input type="radio" name={groupId} checked={full} onChange={() => setMode('full')} />完整操作</label>
        </>}
        <div className={styles.durationField}>
          <span>有效期</span>
          <SelectMenu ariaLabel="授权有效期" value={minutes} disabled={busy} onChange={setMinutes}
            options={AGENT_CONNECT_MINUTES.map(value => ({ value, label: `${value / 60} 小时` }))} />
        </div>
      </div>
      {full && <p className={styles.warning}>所选服务允许的写入、删除、提交或桌面操作将不再逐次询问。仅授权可信的智能体。文件服务仍受目录限制，已禁用工具仍不可用。</p>}
      <div className={styles.actions}>
        <button type="button" className={styles.primaryButton} disabled={!mediaModels && !history && !chat && !chosen.length} onClick={() => decide({
          action: 'approve', requestId, mode: full ? 'full' : 'read', minutes, chat, mediaModels, history,
          services: chosen.map(({ id, revision }) => ({ id, revision })),
        })}>{full ? '允许完整操作' : '授权所选能力'}</button>
        <button className={styles.secondary} type="button" onClick={revoke}>拒绝</button>
      </div>
    </fieldset>}
  </div>;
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
      setStatus(input.action === 'approve' ? '已授权，智能体无需重启。' : '已移除此连接的扩展权限。');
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
        <p>把配对指令发给智能体，核对配对码后再授权。权限仅限本次连接，撤销不会中止已提交的操作。</p>
      </div>
      <button type="button" className={styles.secondary} onClick={() => refresh(value => value + 1)} disabled={busy}>刷新授权</button>
    </div>
    <div className={styles.actions}>
      <button type="button" className={styles.secondary} onClick={copyRequest}>复制配对指令</button>
      <span role="status">{status || (data ? data.connections.length ? '请核对下方连接' : '暂无配对申请或授权' : '正在读取授权…')}</span>
    </div>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {data?.connections.map(connection => <ConnectionRow key={connection.requestId} connection={connection}
      services={data.services} busy={busy || Boolean(error)} decide={decide} />)}
  </section>;
}
