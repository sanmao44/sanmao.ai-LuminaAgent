'use client';

import WorkspaceIcon from '@/components/WorkspaceIcon';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useBodyScrollLock } from '@/lib/use-body-scroll-lock';
import type { PluginCatalogEntry, PluginInstalledComponents, PluginMarketplaceSnapshot, PluginMarketplaceSourceId, PluginInstallResult } from '@/packages/contracts/plugin';
import { PLUGIN_COMPONENT_LABELS } from './PluginIcon';
import PluginCardIcon from './PluginCardIcon';
import { findCatalogInstallation, groupInstalledComponents, type InstalledMcpServer } from './plugin-market-grouping';
import styles from './PluginMarketManager.module.css';

type MarketView = 'catalog' | 'installed';
type ProbeTool = { name: string; title?: string; description?: string; readOnly: boolean; enabled: boolean; oversized?: boolean; inputSchema?: Record<string, unknown> };
type ProbeResult = { ok: boolean; toolCount?: number; readOnly?: number; tools?: ProbeTool[]; error?: string };
type McpCallTest = { ok: boolean; toolName: string; result?: string; error?: string };

const MARKET_LABELS: Record<PluginMarketplaceSourceId | 'all', string> = {
  all: '全部来源',
  'codex-official': 'Codex 官方',
  'codex-community': 'Codex 社区',
  'claude-official': 'Claude 官方',
  'doubao-compatible': '豆包兼容导入',
  'sanmao-mcp': 'SANMAO 工具连接器',
};

const FORMAT_LABELS: Record<string, string> = { codex: 'Codex 插件', claude: 'Claude 插件', portable: '通用插件', mcp: 'MCP 连接器', unknown: '插件包' };

class MarketRequestError extends Error {
  constructor(readonly data: Record<string, unknown>) {
    super(typeof data.error === 'string' ? data.error : '请求失败');
  }
}

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new MarketRequestError(data);
  return data;
}

function sourceName(id: PluginMarketplaceSourceId) {
  return MARKET_LABELS[id] || id;
}

const SEARCH_AUTOFILL = ':is(:autofill, :-webkit-autofill)';

export function PluginMarketSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <form className={styles.search} role="search" autoComplete="off" onSubmit={(event) => event.preventDefault()}>
      <span aria-hidden="true"><WorkspaceIcon name="search" size={16} /></span>
      <input
        type="search"
        name="plugin-market-query"
        value={value}
        placeholder="搜索名称、用途、能力或作者"
        aria-label="搜索插件"
        autoComplete="off"
        onChange={(event) => {
          const field = event.currentTarget;
          // Autofill can write before focus or fire a change even though the user did not edit this field.
          if (field.ownerDocument.activeElement !== field || !event.nativeEvent.isTrusted || field.matches(SEARCH_AUTOFILL)) {
            field.value = value;
            return;
          }
          onChange(field.value);
        }}
        onFocus={({ currentTarget: field }) => {
          if (field.value !== value) field.value = value;
        }}
        onAnimationStart={({ currentTarget: field }) => {
          // Restore the controlled value even if the browser autofills without a change event.
          if (field.matches(SEARCH_AUTOFILL)) field.value = value;
        }}
      />
      {value ? <button type="button" className={styles.clearSearch} onClick={() => onChange('')} aria-label="清除搜索词" title="清除搜索词"><WorkspaceIcon name="close" size={16} /></button> : null}
    </form>
  );
}

export default function PluginMarketManager({ disabled, icon }: { disabled: boolean; icon: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<MarketView>('catalog');
  const [source, setSource] = useState<PluginMarketplaceSourceId | 'all'>('all');
  const [category, setCategory] = useState('all');
  const [query, setQuery] = useState('');
  const [plugins, setPlugins] = useState<PluginCatalogEntry[]>([]);
  const [sources, setSources] = useState<PluginMarketplaceSnapshot['sources']>([]);
  const [installed, setInstalled] = useState<PluginInstalledComponents | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadingInstalled, setLoadingInstalled] = useState(false);
  const [installing, setInstalling] = useState('');
  const [manageTarget, setManageTarget] = useState('');
  const [authorizing, setAuthorizing] = useState('');
  const [incompleteInstalls, setIncompleteInstalls] = useState<ReadonlySet<string>>(() => new Set());
  const [connectorTokens, setConnectorTokens] = useState<Record<string, string>>({});
  const [probing, setProbing] = useState('');
  const [probes, setProbes] = useState<Record<string, ProbeResult>>({});
  const [selectedMcpTools, setSelectedMcpTools] = useState<Record<string, string>>({});
  const [testArguments, setTestArguments] = useState<Record<string, string>>({});
  const [callTests, setCallTests] = useState<Record<string, McpCallTest>>({});
  const [skillPreviews, setSkillPreviews] = useState<Record<string, { body: string; clipped: boolean }>>({});
  const [error, setError] = useState('');
  const [catalogError, setCatalogError] = useState('');
  const [installedError, setInstalledError] = useState('');
  const [notice, setNotice] = useState('');
  const [lastInstall, setLastInstall] = useState<PluginInstallResult | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  const installedRequest = useRef(0);
  useBodyScrollLock(open);

  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);

  const load = useCallback(async (refresh = false) => {
    setBusy(true);
    setCatalogError('');
    try {
      const data = await requestJson(`/api/plugins/marketplace${refresh ? '?refresh=1' : ''}`) as Partial<PluginMarketplaceSnapshot>;
      setPlugins(Array.isArray(data.plugins) ? data.plugins : []);
      setSources(Array.isArray(data.sources) ? data.sources : []);
    } catch (failure) {
      setCatalogError(failure instanceof Error ? failure.message : '插件市场读取失败');
    } finally {
      setBusy(false);
    }
  }, []);

  const loadInstalled = useCallback(async () => {
    const request = ++installedRequest.current;
    setLoadingInstalled(true);
    setInstalledError('');
    try {
      const [skillResponse, mcpResponse] = await Promise.all([requestJson('/api/skills'), requestJson('/api/mcp')]);
      const skillData = skillResponse as { skills?: PluginInstalledComponents['skills']; pending?: PluginInstalledComponents['skills'] };
      const mcpData = mcpResponse as { servers?: PluginInstalledComponents['mcpServers'] };
      const snapshot = {
        skills: [...(Array.isArray(skillData.skills) ? skillData.skills : []), ...(Array.isArray(skillData.pending) ? skillData.pending : [])],
        mcpServers: Array.isArray(mcpData.servers) ? mcpData.servers : [],
      };
      if (request === installedRequest.current) setInstalled(snapshot);
      return snapshot;
    } catch (failure) {
      if (request === installedRequest.current) setInstalledError(failure instanceof Error ? failure.message : '已接入组件读取失败');
      return null;
    } finally {
      if (request === installedRequest.current) setLoadingInstalled(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void load();
    void loadInstalled();
  }, [open, load, loadInstalled]);

  useEffect(() => {
    if (!open || view !== 'installed' || !manageTarget) return;
    const card = dialog.current?.querySelector<HTMLElement>(`[data-installation="${CSS.escape(manageTarget)}"]`);
    if (card instanceof HTMLDetailsElement) {
      card.open = true;
      card.querySelector('summary')?.focus({ preventScroll: true });
    } else card?.focus({ preventScroll: true });
    card?.scrollIntoView({ block: 'nearest' });
    setManageTarget('');
  }, [open, view, manageTarget]);

  const sourcePlugins = useMemo(() => plugins.filter((plugin) => source === 'all' || plugin.marketplace === source), [plugins, source]);
  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const plugin of sourcePlugins) counts.set(plugin.category || '其他', (counts.get(plugin.category || '其他') || 0) + 1);
    return [{ name: 'all', label: '全部分类', count: sourcePlugins.length }, ...[...counts].sort(([left], [right]) => left.localeCompare(right, 'zh-Hans')).map(([name, count]) => ({ name, label: name, count }))];
  }, [sourcePlugins]);

  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return sourcePlugins.filter((plugin) => {
      if (category !== 'all' && (plugin.category || '其他') !== category) return false;
      if (!needle) return true;
      const capabilities = plugin.supportedCapabilities.map((item) => PLUGIN_COMPONENT_LABELS[item] || item);
      return [plugin.name, plugin.displayName, plugin.description, plugin.category, plugin.author, ...capabilities].filter(Boolean).join('\n').toLocaleLowerCase().includes(needle);
    });
  }, [sourcePlugins, query, category]);

  const hasCatalogFilters = Boolean(query.trim()) || category !== 'all';
  const componentGroups = useMemo(() => groupInstalledComponents(installed?.skills || [], installed?.mcpServers || []), [installed]);
  const pluginGroups = componentGroups.filter((group) => group.kind === 'plugin');
  const standaloneSkills = componentGroups.filter((group) => group.kind === 'skill');
  const standaloneMcpServers = componentGroups.filter((group) => group.kind === 'mcp');
  const connectorByServer = useMemo(() => {
    const byServer = new Map<string, PluginCatalogEntry>();
    for (const plugin of plugins) {
      if (!plugin.connector) continue;
      const { server } = findCatalogInstallation(plugin, componentGroups, installed?.mcpServers || []);
      if (server) byServer.set(server.id, plugin);
    }
    return byServer;
  }, [plugins, componentGroups, installed]);
  const catalogByGroup = useMemo(() => {
    const byGroup = new Map<string, PluginCatalogEntry>();
    for (const plugin of plugins) {
      if (plugin.connector || !plugin.installable) continue;
      const { group } = findCatalogInstallation(plugin, componentGroups, []);
      if (group) byGroup.set(group.key, plugin);
    }
    return byGroup;
  }, [plugins, componentGroups]);

  function clearCatalogFilters() {
    setQuery('');
    setCategory('all');
  }

  function manageInstallation(target = '') {
    setManageTarget(target);
    setView('installed');
  }

  async function showInstallResult(result: PluginInstallResult) {
    setLastInstall(result);
    if (!result.plugin.connector && result.plugin.source.kind !== 'local') {
      setIncompleteInstalls((current) => {
        const next = new Set(current);
        if (result.incomplete) next.add(result.plugin.id);
        else next.delete(result.plugin.id);
        return next;
      });
    }
    setNotice(result.verification?.message || (result.incomplete ? '部分组件接入失败，可查看详情后补装。' : '插件检查完成。'));
    const hasComponents = Boolean(result.installedSkills.length || result.installedCommands.length || result.installedMcpServers.length);
    if (!hasComponents) return;
    const snapshot = await loadInstalled();
    if (!snapshot) return;
    const groups = groupInstalledComponents(snapshot.skills, snapshot.mcpServers);
    const { group, server } = findCatalogInstallation(result.plugin, groups, snapshot.mcpServers);
    if (view === 'catalog') manageInstallation(group?.key || (server ? (server.pluginOrigin?.key || `mcp:${server.id}`) : ''));
  }

  async function importZip(file?: File) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.zip')) {
      setError('只接受 .zip 文件。');
      return;
    }
    if (file.size > 24 * 1024 * 1024) {
      setError('ZIP 文件超过 24MB 安全上限。');
      return;
    }
    setInstalling('local-import');
    setError('');
    setNotice('');
    setLastInstall(null);
    try {
      const response = await requestJson('/api/plugins/import', {
        method: 'POST',
        headers: { 'content-type': 'application/zip', 'x-plugin-filename': encodeURIComponent(file.name) },
        body: file,
      }) as PluginInstallResult;
      await showInstallResult(response);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '插件 ZIP 导入失败');
    } finally {
      setInstalling('');
      if (uploadInput.current) uploadInput.current.value = '';
    }
  }

  async function install(plugin: PluginCatalogEntry) {
    setInstalling(plugin.id);
    setError('');
    setNotice('');
    setLastInstall(null);
    try {
      const result = await requestJson('/api/plugins/marketplace', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pluginId: plugin.id }) }) as PluginInstallResult & { ok?: boolean };
      await showInstallResult(result);
    } catch (failure) {
      if (failure instanceof MarketRequestError && failure.data.plugin) {
        await showInstallResult(failure.data as PluginInstallResult);
        setNotice('');
      }
      setError(failure instanceof Error ? failure.message : '插件安装失败');
    } finally {
      setInstalling('');
    }
  }

  async function connectConnector(plugin: PluginCatalogEntry) {
    const token = connectorTokens[plugin.id] || '';
    setInstalling(plugin.id);
    setError('');
    setNotice('');
    setLastInstall(null);
    try {
      const result = await requestJson('/api/plugins/marketplace', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pluginId: plugin.id, token }),
      }) as PluginInstallResult;
      await showInstallResult(result);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'MCP 连接或测试失败');
    } finally {
      setConnectorTokens((current) => { const next = { ...current }; delete next[plugin.id]; return next; });
      setInstalling('');
    }
  }

  async function setMcpEnabled(server: InstalledMcpServer, connector: PluginCatalogEntry | undefined, enabled: boolean) {
    if (enabled && connector) {
      await connectConnector(connector);
      return;
    }
    setInstalling(server.id);
    setError('');
    setNotice('');
    setLastInstall(null);
    try {
      const catalogId = connector?.connector?.catalogId;
      await requestJson(catalogId ? '/api/tools' : `/api/mcp/${encodeURIComponent(server.id)}`, {
        method: catalogId ? 'POST' : 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(catalogId ? { action: 'configure', id: catalogId, enabled } : { enabled }),
      });
      await loadInstalled();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '更新 MCP 状态失败');
    } finally {
      setInstalling('');
    }
  }

  function hasConnectorCredential(plugin: PluginCatalogEntry, server?: InstalledMcpServer) {
    const headerName = plugin.connector?.authentication?.headerName;
    return Boolean(headerName && server?.headerNames?.includes(headerName));
  }

  function renderConnectorForm(plugin: PluginCatalogEntry, server?: InstalledMcpServer) {
    const auth = plugin.connector?.authentication;
    const saved = hasConnectorCredential(plugin, server);
    const token = connectorTokens[plugin.id] || '';
    return (
      <form className={styles.connectorActions} onSubmit={(event) => { event.preventDefault(); void connectConnector(plugin); }}>
        {auth && (auth.required || auth.optional) ? <label className={styles.credentialField}>
          <span>{auth.label || '访问令牌'}</span>
          <input type="password" value={token} maxLength={2000} autoComplete="off" required={auth.required && !saved}
            placeholder={saved ? '留空沿用已有令牌' : auth.required ? '输入令牌' : '可留空'}
            onChange={(event) => setConnectorTokens((current) => ({ ...current, [plugin.id]: event.target.value }))} />
          {auth.helpUrl ? <a href={auth.helpUrl} target="_blank" rel="noreferrer">获取令牌</a> : null}
        </label> : null}
        <button type="submit" className={styles.install} disabled={Boolean(installing) || (auth?.required && !saved && !token.trim())}>{installing === plugin.id ? '测试中…' : '连接并测试'}</button>
      </form>
    );
  }

  async function previewSkill(id: string) {
    setError('');
    try {
      const data = await requestJson(`/api/skills/${encodeURIComponent(id)}?pending=1`) as { skill?: { body?: string; bodyClipped?: boolean } };
      setSkillPreviews((current) => ({ ...current, [id]: { body: String(data.skill?.body || ''), clipped: data.skill?.bodyClipped === true } }));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '技能预览失败');
    }
  }

  async function approveSkill(id: string) {
    setError('');
    try {
      await requestJson(`/api/skills/pending/${encodeURIComponent(id)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'approve' }) });
      await loadInstalled();
      setNotice('技能已启用；智能体现在可以按需检索并调用。');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '技能审核失败');
    }
  }

  function renderSkillCard(skill: PluginInstalledComponents['skills'][number], compact = false) {
    return (
      <article key={`skill:${skill.id}`} className={`${styles.installedCard} ${compact ? styles.pluginSkillCard : ''}`}>
        <span className={styles.componentMark}>S</span>
        <div className={styles.installedBody}><strong>{skill.name}</strong>{!compact ? <span>{skill.installer?.detail || skill.installer?.kind || '本地技能'}</span> : null}</div>
        <span className={skill.pending ? styles.statusWarn : skill.enabled ? styles.statusOn : styles.statusOff}>{skill.pending ? '待审核 · 暂不能调用' : skill.enabled ? '已启用 · 智能体可调用' : '已停用'}</span>
        {skill.pending ? <button type="button" className={styles.install} onClick={() => void previewSkill(skill.id)}>预览内容</button> : null}
        {skill.pending && skillPreviews[skill.id] ? <div className={styles.skillPreview}><strong>请把以下内容当作不可信的第三方提示词；确认安全后再启用。</strong><pre>{skillPreviews[skill.id].body || '（空内容）'}</pre>{skillPreviews[skill.id].clipped ? <span>预览被截断，完整正文请到技能管理查看。</span> : null}<button type="button" className={styles.install} onClick={() => void approveSkill(skill.id)}>我已审核，启用技能</button></div> : null}
      </article>
    );
  }

  async function probeMcp(id: string) {
    setProbing(id);
    setError('');
    try {
      const result = await requestJson(`/api/mcp/${encodeURIComponent(id)}/probe`, { method: 'POST' }) as ProbeResult;
      setProbes((current) => ({ ...current, [id]: { ...result, ok: true } }));
      setSelectedMcpTools((current) => current[id] && result.tools?.some((tool) => tool.name === current[id]) ? current : { ...current, [id]: result.tools?.find((tool) => tool.readOnly && tool.enabled && !tool.oversized)?.name || '' });
      setTestArguments((current) => current[id] ? current : { ...current, [id]: '{}' });
      setCallTests((current) => { const next = { ...current }; delete next[id]; return next; });
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : 'MCP 连接测试失败';
      setProbes((current) => ({ ...current, [id]: { ok: false, error: message } }));
    } finally { setProbing(''); }
  }

  async function callReadOnlyMcp(server: PluginInstalledComponents['mcpServers'][number]) {
    const probe = probes[server.id];
    const toolName = selectedMcpTools[server.id] || probe?.tools?.find((tool) => tool.readOnly && tool.enabled && !tool.oversized)?.name || '';
    const tool = probe?.tools?.find((item) => item.name === toolName);
    if (!tool || !tool.readOnly || !tool.enabled || tool.oversized) return;
    let args: unknown;
    try { args = JSON.parse(testArguments[server.id] || '{}'); }
    catch { setCallTests((current) => ({ ...current, [server.id]: { ok: false, toolName, error: '参数不是有效 JSON。' } })); return; }
    if (!args || typeof args !== 'object' || Array.isArray(args)) {
      setCallTests((current) => ({ ...current, [server.id]: { ok: false, toolName, error: '参数必须是 JSON 对象，例如 {}。' } }));
      return;
    }
    if (!window.confirm(`即将直接调用远端只读工具「${tool.title || tool.name}」。这是服务器自行声明的只读标记，仍有误标风险。继续？`)) return;
    setProbing(server.id);
    try {
      const response = await fetch(`/api/plugins/mcp/${encodeURIComponent(server.id)}/call`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ toolName, arguments: args }) });
      const result = await response.json().catch(() => ({} as Record<string, unknown>)) as { ok?: boolean; result?: string; error?: string };
      setCallTests((current) => ({ ...current, [server.id]: { ok: response.ok && result.ok === true, toolName, result: typeof result.result === 'string' ? result.result : undefined, error: typeof result.error === 'string' ? result.error : undefined } }));
      if (response.ok && result.ok === true) setNotice(`MCP 工具「${toolName}」已完成真实只读调用。`);
    } catch (failure) {
      setCallTests((current) => ({ ...current, [server.id]: { ok: false, toolName, error: failure instanceof Error ? failure.message : 'MCP 工具调用失败' } }));
    } finally { setProbing(''); }
  }

  function renderMcpCard(server: InstalledMcpServer, compact = false) {
    const probe = probes[server.id];
    const connector = connectorByServer.get(server.id);
    const auth = connector?.connector?.authentication;
    const needsCredential = connector && auth?.required && !hasConnectorCredential(connector, server);
    const editing = connector && authorizing === connector.id;
    const local = server.url.startsWith('stdio:');
    const readOnlyTools = (probe?.tools || []).filter((tool) => tool.readOnly && tool.enabled && !tool.oversized);
    const selectedTool = selectedMcpTools[server.id] || readOnlyTools[0]?.name || '';
    const selectedDefinition = readOnlyTools.find((tool) => tool.name === selectedTool);
    const callTest = callTests[server.id];
    return <article key={'mcp:' + server.id} data-installation={`mcp:${server.id}`} tabIndex={-1} className={styles.installedCard + (compact ? ' ' + styles.pluginSkillCard : '')}>
      <span className={styles.componentMark}>M</span>
      <div className={styles.installedBody}>
        <strong>{server.name}</strong>
        <span>{needsCredential ? '需要令牌' : server.enabled ? 'MCP 已启用' : 'MCP 已保存'}</span>
        {probe ? <span className={probe.ok ? styles.probeOk : styles.probeError}>{probe.ok ? '握手通过 · ' + (probe.toolCount || 0) + ' 个工具 · ' + readOnlyTools.length + ' 个允许逐个试跑' : probe.error}</span> : null}
      </div>
      {!local && <div className={styles.componentActions}>
        <button type="button" className={styles.install} disabled={Boolean(installing) || Boolean(probing)} onClick={() => {
          if (!server.enabled && needsCredential) setAuthorizing(editing ? '' : connector.id);
          else void setMcpEnabled(server, connector, !server.enabled);
        }}>{installing === server.id || installing === connector?.id ? '更新中…' : server.enabled ? '停用' : needsCredential ? '授权并启用' : '启用'}</button>
        <button type="button" className={styles.secondaryAction} disabled={Boolean(probing) || Boolean(installing)} onClick={() => void probeMcp(server.id)}>{probing === server.id ? '测试中…' : '测试连接'}</button>
        {connector && (auth?.required || auth?.optional) && !(!server.enabled && needsCredential) ? <button type="button" className={styles.secondaryAction} aria-expanded={Boolean(editing)} disabled={Boolean(installing)} onClick={() => setAuthorizing(editing ? '' : connector.id)}>{hasConnectorCredential(connector, server) ? '更换令牌' : '设置令牌'}</button> : null}
      </div>}
      {editing ? renderConnectorForm(connector, server) : null}
      {probe?.ok && readOnlyTools.length > 0 ? <details className={styles.callTest}>
        <summary>试跑只读工具</summary>
        {readOnlyTools.length ? <>
          <label>只读工具
            <select value={selectedTool} onChange={(event) => { setSelectedMcpTools((current) => ({ ...current, [server.id]: event.target.value })); setCallTests((current) => { const next = { ...current }; delete next[server.id]; return next; }); }}>
              {readOnlyTools.map((tool) => <option key={tool.name} value={tool.name}>{tool.title || tool.name}</option>)}
            </select>
          </label>
          {selectedDefinition?.description ? <p>{selectedDefinition.description}</p> : null}
          <pre>{JSON.stringify(selectedDefinition?.inputSchema || { type: 'object', properties: {} }, null, 2)}</pre>
          <label>参数 JSON<textarea value={testArguments[server.id] || '{}'} onChange={(event) => setTestArguments((current) => ({ ...current, [server.id]: event.target.value }))} spellCheck={false} aria-label={server.name + ' 的只读工具参数'} /></label>
          <button type="button" className={styles.install} disabled={Boolean(probing)} onClick={() => void callReadOnlyMcp(server)} title="经现有 MCP 协议客户端真实执行，并写入脱敏调用记录">{probing === server.id ? '调用中…' : '真实调用只读工具'}</button>
        </> : null}
        {callTest ? <div role="status" className={callTest.ok ? styles.callResult : styles.callFailure}><b>{(callTest.ok ? '调用成功 · ' : '调用失败 · ') + callTest.toolName}</b><pre>{callTest.ok ? callTest.result || '服务返回成功，但未提供文本结果。' : callTest.error || '服务未提供失败原因。'}</pre></div> : null}
      </details> : null}
    </article>;
  }

  return (
    <>
      <button
        type="button"
        className={styles.trigger}
        disabled={disabled}
        onClick={() => {
          // 搜索词只属于本次打开市场的临时筛选；避免上次的关键词让目录看起来像“消失”。
          clearCatalogFilters();
          setError('');
          setAuthorizing('');
          setConnectorTokens({});
          setOpen(true);
        }}
        title="插件市场"
        aria-label="插件市场"
        data-tooltip="插件市场"
      >
        {icon}
      </button>
      {open && (
        <dialog ref={dialog} className={styles.dialog} aria-labelledby="plugin-market-title" onClose={() => { setOpen(false); setConnectorTokens({}); }}>
          <header className={styles.header}>
            <div className={styles.titleBlock}>
              <h2 id="plugin-market-title">插件市场</h2>
            </div>
            <div className={styles.headerActions}>
              <input ref={uploadInput} className={styles.hiddenInput} type="file" accept=".zip,application/zip" aria-label="选择兼容插件 ZIP" onChange={(event) => void importZip(event.target.files?.[0])} />
              <button type="button" className={styles.importButton} onClick={() => uploadInput.current?.click()} disabled={Boolean(installing)} title="导入 Codex / Claude 插件包或技能 ZIP">导入 ZIP</button>
              <button type="button" className={styles.iconButton} onClick={() => { if (view === 'catalog') void load(true); void loadInstalled(); }} disabled={busy || loadingInstalled || Boolean(installing)} title="刷新" aria-label="刷新"><WorkspaceIcon name="retry" size={16} /></button>
              <button type="button" className={styles.close} onClick={() => dialog.current?.close()} aria-label="关闭插件市场"><WorkspaceIcon name="close" size={16} /></button>
            </div>
          </header>

          <nav className={styles.viewTabs} aria-label="插件市场视图">
            <button type="button" className={view === 'catalog' ? styles.viewActive : styles.viewTab} onClick={() => setView('catalog')}>插件目录 <span>{plugins.length || '—'}</span></button>
            <button type="button" className={view === 'installed' ? styles.viewActive : styles.viewTab} onClick={() => setView('installed')}>已安装 <span>{installed ? componentGroups.length : '—'}</span></button>
          </nav>

          {view === 'catalog' ? (
            <>
              <div className={styles.sourceStrip}>
                {(['all', 'codex-official', 'codex-community', 'claude-official', 'doubao-compatible', 'sanmao-mcp'] as const).map((item) => (
                  <button key={item} type="button" className={source === item ? styles.sourceActive : styles.source} onClick={() => { setSource(item); setCategory('all'); }}>{MARKET_LABELS[item]}</button>
                ))}
              </div>

              {source === 'doubao-compatible' ? <p className={styles.warning}>可导入豆包 Agent Plugins 兼容 ZIP（plugin.json、skills/**/SKILL.md、mcp.json）。Skills 先审核；Remote MCP 默认关闭、不会导入包内凭据。豆包专属 app/CLI、桌面授权和商店账号不能直接迁移或代授权。</p> : null}
              <div className={styles.toolbar}>
                <PluginMarketSearch value={query} onChange={setQuery} />
                {hasCatalogFilters ? <button type="button" className={styles.clearFilters} onClick={clearCatalogFilters}>恢复插件列表</button> : null}
                <span className={styles.counter}>{visible.length} 个结果</span>
              </div>

              {sources.filter((item) => item.error).map((item) => <p key={item.id} className={styles.warning}>{item.name}：部分目录读取失败，当前显示已读取条目（{item.error}）</p>)}
              {(catalogError || installedError) && <p className={styles.error} role="status">{[catalogError, installedError].filter(Boolean).join('。')}</p>}
              {error && <p className={styles.error} role="alert">{error}</p>}
              {notice && <p className={styles.notice}>{notice}</p>}
              {lastInstall?.skipped?.length ? (
                <details className={styles.installDetails} open>
                  <summary>暂不支持 / 需原宿主的能力（{lastInstall.skipped.length}）</summary>
                  {lastInstall.skipped.map((item, index) => <div key={`${item.component}-${index}`}><b>{PLUGIN_COMPONENT_LABELS[item.component] || item.component}</b><span>{item.reason}</span></div>)}
                </details>
              ) : null}
              {lastInstall?.installedCommands?.length ? (
                <details className={styles.installDetails}>
                  <summary>已转换的命令（{lastInstall.installedCommands.length}）</summary>
                  <p>命令以待审核技能导入；审核启用后，在对话开头输入触发词即可使用提示模板。不会执行原插件命令脚本或钩子。</p>
                  {lastInstall.installedCommands.map((command) => <div key={`${command.trigger}:${command.name}`}><b>{command.trigger}</b><span>{command.name}</span></div>)}
                </details>
              ) : null}
              {lastInstall?.verification ? <details className={styles.installDetails}><summary>{lastInstall.verification.status === 'verified' ? '真实工具调用通过' : lastInstall.verification.status === 'connected' ? '已连接但未验证成功' : lastInstall.verification.status === 'auth_required' ? '需要授权' : '连接或测试失败'}</summary><p>{lastInstall.verification.message}</p>{lastInstall.verification.resultPreview ? <pre className={styles.verificationPreview}>{lastInstall.verification.resultPreview}</pre> : null}</details> : null}
              {lastInstall?.warnings?.length ? (
                <details className={styles.installDetails}>
                  <summary>安装提示（{lastInstall.warnings.length}）</summary>
                  {lastInstall.warnings.map((item, index) => <div key={index}><span>{item}</span></div>)}
                </details>
              ) : null}

              <div className={styles.catalogLayout}>
                <aside className={styles.categoryRail} aria-label="插件分类">
                  {categories.map((item) => (
                    <button key={item.name} type="button" className={category === item.name ? styles.categoryActive : styles.category} onClick={() => setCategory(item.name)}>
                      <span>{item.label}</span><small>{item.count}</small>
                    </button>
                  ))}
                </aside>
                <section className={styles.grid} aria-live="polite">
                  {busy && !plugins.length ? <p className={styles.empty}>正在读取官方插件目录…</p> : null}
                  {!busy && !visible.length ? (
                    <div className={styles.empty}>
                      <strong>{source === 'doubao-compatible' ? '没有可直接列出的兼容包' : '没有匹配的插件'}</strong>
                      <span>{source === 'doubao-compatible' ? '导入豆包插件 ZIP：可接入 Skills 与 Remote MCP；专属 app/CLI、桌面授权及私有商店项目不会被伪装成已兼容。' : hasCatalogFilters ? `当前筛选词为“${query.trim() || '无关键词'}”，可点击“恢复插件列表”。` : '当前来源暂时没有可显示的插件。'}</span>
                      {hasCatalogFilters ? <button type="button" className={styles.clearFilters} onClick={clearCatalogFilters}>恢复插件列表</button> : null}
                    </div>
                  ) : null}
                  {visible.map((plugin) => {
                    const { group, server } = findCatalogInstallation(plugin, componentGroups, installed?.mcpServers || []);
                    const target = group?.key || (server ? (server.pluginOrigin?.key || `mcp:${server.id}`) : '');
                    const incomplete = incompleteInstalls.has(plugin.id);
                    const auth = plugin.connector?.authentication;
                    const editing = authorizing === plugin.id;
                    return (
                    <article key={plugin.id} className={styles.card}>
                      <div className={styles.cardTop}>
                        <PluginCardIcon plugin={plugin} />
                        <div className={styles.cardTitle}><h3>{plugin.connector ? plugin.displayName : plugin.name}</h3><span>{sourceName(plugin.marketplace)} · {plugin.category}</span></div>
                        <span className={styles.format}>{FORMAT_LABELS[plugin.format] || '插件包'}</span>
                      </div>
                      <p className={styles.description}>{plugin.description}</p>
                      <div className={styles.badges}>
                        {group?.skills.length ? <span className={styles.badge}>{group.skills.length} 个技能</span> : null}
                        {group?.pendingCount ? <span className={styles.statusWarn}>{group.pendingCount} 待审核</span> : null}
                        {group?.mcpServers.length ? <span className={styles.badge}>{group.enabledMcpCount}/{group.mcpServers.length} 个 MCP 已启用</span> : null}
                        {server ? <span className={server.enabled ? styles.badge : styles.statusOff}>{server.enabled ? 'MCP 已启用' : 'MCP 已保存'}</span> : null}
                        {incomplete ? <span className={styles.statusWarn}>部分组件待补装</span> : null}
                        {!target ? plugin.supportedCapabilities.map((item) => <span key={item} className={styles.badge}>{PLUGIN_COMPONENT_LABELS[item] || item}</span>) : null}
                        {!target && (plugin.authenticationRequired || auth?.required) ? <span className={styles.badgeMuted}>需要授权</span> : null}
                        {!target && plugin.unsupportedCapabilities.length ? <span className={styles.badgeMuted} title={plugin.unsupportedCapabilities.map((item) => PLUGIN_COMPONENT_LABELS[item] || item).join('、')}>部分能力需适配</span> : null}
                      </div>
                      <div className={styles.cardFoot}>
                        <span className={styles.meta}>{[plugin.author, plugin.version && `v${plugin.version}`].filter(Boolean).join(' · ')}</span>
                        {target ? <button type="button" className={styles.install} onClick={() => manageInstallation(target)}>管理</button>
                          : plugin.installable ? <button type="button" className={styles.install} disabled={Boolean(installing) || (loadingInstalled && !installed)} aria-expanded={auth?.required ? editing : undefined} onClick={() => {
                            if (!plugin.connector) void install(plugin);
                            else if (auth?.required) setAuthorizing(editing ? '' : plugin.id);
                            else void connectConnector(plugin);
                          }}>{installing === plugin.id ? '接入中…' : incomplete ? '补装' : plugin.connector ? (auth?.required ? '授权连接' : '连接') : (plugin.supportedCapabilities.length ? '安装' : '检查兼容性')}</button>
                          : <span className={styles.meta}>仅供查看</span>}
                      </div>
                      {!target && editing ? renderConnectorForm(plugin) : null}
                    </article>
                    );
                  })}
                </section>
              </div>
            </>
          ) : (
            <section className={styles.installedPanel} aria-live="polite">
              {installedError && <p className={styles.error} role="status">{installedError}</p>}
              {error && <p className={styles.error} role="alert">{error}</p>}
              {notice && <p className={styles.notice} role="status">{notice}</p>}
              {lastInstall?.verification?.resultPreview ? <pre className={styles.verificationPreview}>{lastInstall.verification.resultPreview}</pre> : null}
              {lastInstall?.skipped?.length ? <details className={styles.installDetails} open><summary>暂不支持 / 需原宿主的能力（{lastInstall.skipped.length}）</summary>{lastInstall.skipped.map((item, index) => <div key={`${item.component}-${index}`}><b>{PLUGIN_COMPONENT_LABELS[item.component] || item.component}</b><span>{item.reason}</span></div>)}</details> : null}
              {lastInstall?.warnings?.length ? <details className={styles.installDetails}><summary>安装提示（{lastInstall.warnings.length}）</summary>{lastInstall.warnings.map((item, index) => <div key={index}><span>{item}</span></div>)}</details> : null}
              {loadingInstalled && !installed ? <div className={styles.empty}>正在读取技能与 MCP 配置…</div> : null}
              {installed && !installed.skills.length && !installed.mcpServers.length ? <div className={styles.empty}><strong>还没有已安装项</strong><span>去插件目录扫描兼容插件，或导入技能 / MCP 格式的 ZIP。</span></div> : null}
              {pluginGroups.length ? <>
                <h3 className={styles.sectionTitle}>已安装插件 · {pluginGroups.length}</h3>
                <div className={styles.installedList}>
                  {pluginGroups.map((group) => {
                    const catalogPlugin = catalogByGroup.get(group.key);
                    return <details key={group.key} data-installation={group.key} className={styles.pluginGroup}>
                    <summary className={styles.pluginGroupSummary}>
                      {group.origin ? <PluginCardIcon plugin={{ id: group.origin.pluginId, name: group.name, displayName: group.name, iconUrl: group.origin.iconUrl }} /> : <span className={styles.pluginGroupMark}>{group.name.trim().slice(0, 1).toLocaleUpperCase() || 'P'}</span>}
                      <span className={styles.pluginGroupBody}>
                        <strong>{group.name}</strong>
                        <span>{[group.format, group.skills.length ? `${group.skills.length} 个技能` : '', group.mcpServers.length ? `${group.mcpServers.length} 个 MCP` : ''].filter(Boolean).join(' · ')}</span>
                      </span>
                      <span className={styles.pluginGroupStates}>
                        {group.pendingCount ? <span className={styles.statusWarn}>{group.pendingCount} 待审核</span> : null}
                        {group.enabledCount ? <span className={styles.statusOn}>{group.enabledCount} 技能可调用</span> : null}
                        {group.disabledCount ? <span className={styles.statusOff}>{group.disabledCount} 技能停用</span> : null}
                        {group.enabledMcpCount ? <span className={styles.statusOn}>{group.enabledMcpCount} MCP 已启用</span> : null}
                        {group.disabledMcpCount ? <span className={styles.statusOff}>{group.disabledMcpCount} MCP 已保存</span> : null}
                      </span>
                    </summary>
                    <div className={styles.pluginComponentList}>
                      {group.origin?.description ? <p className={styles.pluginDescription}>{group.origin.description}</p> : null}
                      {group.skills.map((skill) => renderSkillCard(skill, true))}
                      {group.mcpServers.map((server) => renderMcpCard(server, true))}
                      {catalogPlugin ? <button type="button" className={styles.secondaryAction} disabled={Boolean(installing)} onClick={() => void install(catalogPlugin)}>{installing === catalogPlugin.id ? '检查中…' : incompleteInstalls.has(catalogPlugin.id) ? '补装' : '检查组件'}</button> : null}
                    </div>
                  </details>;
                  })}
                </div>
              </> : null}
              {standaloneSkills.length ? <>
                <h3 className={styles.sectionTitle}>独立技能 · {standaloneSkills.length}</h3>
                <div className={styles.installedList}>{standaloneSkills.map((group) => group.kind === 'skill' ? renderSkillCard(group.skill) : null)}</div>
              </> : null}
              {standaloneMcpServers.length ? <>
                <h3 className={styles.sectionTitle}>独立 MCP 连接器 · {standaloneMcpServers.length}</h3>
                <div className={styles.installedList}>{standaloneMcpServers.map((group) => group.kind === 'mcp' ? renderMcpCard(group.server) : null)}</div>
              </> : null}
            </section>
          )}
        </dialog>
      )}
    </>
  );
}
