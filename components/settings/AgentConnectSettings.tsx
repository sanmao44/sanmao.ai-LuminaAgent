'use client';

import { useEffect, useState } from 'react';
import SelectMenu from '@/components/SelectMenu';
import { AGENT_CONNECT_MODEL_KINDS, type AgentConnectModelKind, type AgentConnectModelSettings, type AgentConnectModels } from '@/packages/contracts/agent-connect';
import { connectModels } from './agentConnectClient';
import AgentConnectPermissions from './AgentConnectPermissions';
import styles from './AgentConnectSettings.module.css';

const installInstruction = [
  '请在当前这台电脑上，把 SANMAO.AI 安装到我正在使用的智能体里，并验证连接。',
  '仅授权你为本次接入检查本机运行状态、配置 sanmao MCP 和安装配套 Skill。不得操作授权页或调整模型设置。',
  '',
  '先在本机发现正在运行的 SANMAO.AI：',
  '1. 优先检查当前桌面或浏览器中已打开的 SANMAO.AI 页面，读取它的本机地址；若无法读取，依次检查 127.0.0.1 的 3210–3220 端口及旧版 3000–3010 端口的 /api/health。仍未找到时，检查本机运行中的 SANMAO.AI 启动器或进程配置，发现自定义端口后再验证 /api/health。',
  '2. 只接受 health JSON 中 service 为 sanmao-ai-studio 的本机地址。不要使用远程主机或其他电脑的路径。',
  '3. 对确认的同一地址读取 /api/agent-connect/setup；使用返回的 command、args、skillPath、port，按原值配置，不要猜测安装目录。',
  '',
  'MCP 名称为 sanmao，使用客户端支持的本机 stdio；把 SANMAO_AGENT_PORT 设为返回的 port，调用超时设为 900 秒。模型以用户在「智能体接入」中保存的设置为准，未指定时使用自动选择。',
  '读取返回的 skillPath，并按当前客户端约定安装到用户级 Skill 目录。',
  '只新增或更新 sanmao 配置，保留其他设置。无需下载额外软件；完成后按需重载客户端，并调用 sanmao_platform_status 验证连接。',
  '如需额外权限，调用 sanmao_request_access，用 needs 说明所需能力。告诉我配对码、用途和具体服务，等我本人在 SANMAO.AI 设置中确认。不要替我批准。',
  '如果找不到本机健康检查，报告需要先在这台电脑启动 SANMAO.AI；如果客户端不能访问本机终端/文件或不支持 stdio，说明具体限制并停止。不要让我手动编辑文件或执行命令，也不要声称未验证的安装已成功。',
].join('\n');

const labels: Record<AgentConnectModelKind, string> = { chat: '对话', image: '图片', video: '视频', audio: '配音' };

export function AgentConnectModelGrid({ options, selection, disabled, onChange }: AgentConnectModelSettings & {
  disabled: boolean;
  onChange: (next: AgentConnectModels) => void;
}) {
  return <div className={styles.modelGrid}>
    {AGENT_CONNECT_MODEL_KINDS.map(kind => {
      const label = labels[kind] + '模型';
      const models = options.filter(item => item.kind === kind);
      const current = selection[kind];
      const selected = models.find(item => item.id === current);
      const missing = current !== 'off' && current !== 'auto' && !selected;
      return <div key={kind} className={styles.modelField}>
        <span>{label}</span>
        <SelectMenu
          ariaLabel={label}
          value={current}
          disabled={disabled}
          menuClassName={styles.modelMenu}
          triggerLabel={selected && `${selected.displayName} · ${selected.providerName}`}
          options={[
            { value: 'auto', label: '自动选择' },
            { value: 'off', label: '关闭此类调用' },
            ...(missing ? [{ value: current, label: '原模型已不可用，请重新选择', disabled: true }] : []),
            ...models.map(model => ({ value: model.id, label: model.displayName, description: model.providerName })),
          ]}
          onChange={value => onChange({ ...selection, [kind]: value })}
        />
      </div>;
    })}
  </div>;
}

function ModelSettings({ active }: { active: boolean }) {
  const [saved, setSaved] = useState<AgentConnectModelSettings | null>(null);
  const [draft, setDraft] = useState<AgentConnectModels | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [revision, refresh] = useState(0);
  useEffect(() => {
    if (!active || saving) return;
    const controller = new AbortController();
    connectModels(undefined, controller.signal).then(value => {
      if (!controller.signal.aborted) { setSaved(value); setLoadError(''); }
    }).catch(cause => { if (!controller.signal.aborted) setLoadError(cause.message); });
    return () => controller.abort();
  }, [active, revision, saving]);

  async function save() {
    if (!draft || saving) return;
    setSaving(true);
    setError('');
    try {
      setSaved(await connectModels(draft));
      setDraft(null);
      setMessage('已保存，下次调用生效');
    } catch (cause) { setError(cause instanceof Error ? cause.message : '保存失败，请重试。'); }
    finally { setSaving(false); }
  }

  const selection = draft ?? saved?.selection;
  const changed = selection && AGENT_CONNECT_MODEL_KINDS.some(kind => saved?.selection[kind] !== selection[kind]);
  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <div>
          <h3>智能体可用模型</h3>
          <p>仅影响本机外部智能体，不改变工作台默认模型。固定的模型不可用时停止调用。可先在模型库添加并启用、发布自定义模型。</p>
        </div>
        <button type="button" className={styles.secondary} disabled={saving} onClick={() => refresh(value => value + 1)}>刷新列表</button>
      </div>
      {saved && selection ? <AgentConnectModelGrid
        options={saved.options} selection={selection} disabled={saving}
        onChange={next => { setDraft(next); setMessage(''); setError(''); }}
      /> : !loadError && <p className={styles.note}>正在读取模型库…</p>}
      <p className={styles.note}>自动选择时，获授权的智能体可指定同类模型。对话需单独授权，不会更换外部客户端的主模型。</p>
      {(error || loadError) && <p role="alert" className={styles.error}>{error || loadError}</p>}
      <div className={styles.actions}>
        <button type="button" className={styles.primaryButton} disabled={!changed || saving} onClick={save}>{saving ? '保存中…' : '保存模型'}</button>
        {changed && <button className={styles.secondary} type="button" disabled={saving} onClick={() => { setDraft(null); setError(''); }}>放弃更改</button>}
        <span role="status">{message}</span>
      </div>
    </section>
  );
}

export default function AgentConnectSettings({ active }: { active: boolean }) {
  const [copyState, setCopyState] = useState('');
  async function copyInstruction() {
    try {
      await navigator.clipboard.writeText(installInstruction);
      setCopyState('已复制，发送给本机智能体即可');
    } catch { setCopyState('复制失败，请检查浏览器剪贴板权限。'); }
    window.setTimeout(() => setCopyState(''), 2400);
  }
  return (
    <div className={styles.connect}>
      <section className={styles.card}>
        <div className={styles.cardHead}>
          <div>
            <h3>接入本机智能体</h3>
            <p>复制指令发给能配置本机文件的智能体。已安装的客户端请重启 MCP 服务，重新加载工具列表。</p>
          </div>
          <span className={styles.badge}>MCP · stdio</span>
        </div>
        <p className={styles.note}>默认支持生图与改图、视频生成与任务查询、文字配音。模型调用可能计费，超时后请先核对生成记录。</p>
        <div className={styles.actions}>
          <button type="button" className={styles.primaryButton} onClick={copyInstruction}>复制一键安装指令</button>
          <span role="status">{copyState}</span>
        </div>
        <details className={styles.instructionPreview}>
          <summary>预览通用安装指令</summary>
          <pre className={styles.config}><code>{installInstruction}</code></pre>
        </details>
      </section>
      <AgentConnectPermissions active={active} />
      <ModelSettings active={active} />
    </div>
  );
}
