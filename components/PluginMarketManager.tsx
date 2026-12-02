'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useBodyScrollLock } from '@/lib/use-body-scroll-lock';
import type { PluginCatalogEntry, PluginInstalledComponents, PluginMarketplaceSourceId, PluginInstallResult } from '@/packages/contracts/plugin';
import { PLUGIN_COMPONENT_LABELS } from './PluginIcon';
import PluginCardIcon from './PluginCardIcon';
import styles from './PluginMarketManager.module.css';

type SourceView = { id: PluginMarketplaceSourceId; name: string; description: string; available: boolean; error?: string };
type PluginResponse = { sources?: SourceView[]; plugins?: PluginCatalogEntry[]; total?: number; fetchedAt?: number };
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

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const data = await response.json().catch(() => ({} as Record<string, unknown>));
  if (!response.ok) throw new Error(String((data as { error?: string }).error || '请求失败'));
  return data as Record<string, unknown>;
}

function sourceName(id: PluginMarketplaceSourceId) {
  return MARKET_LABELS[id] || id;
}

const SEARCH_AUTOFILL = ':is(:autofill, :-webkit-autofill)';

export function PluginMarketSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <form className={styles.search} role="search" autoComplete="off" onSubmit={(event) => event.preventDefault()}>
      <span aria-hidden="true">⌕</span>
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
      {value ? <button type="button" className={styles.clearSearch} onClick={() => onChange('')} aria-label="清除搜索词" title="清除搜索词">×</button> : null}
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
  const [sources, setSources] = useState<SourceView[]>([]);
  const [installed, setInstalled] = useState<PluginInstalledComponents | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadingInstalled, setLoadingInstalled] = useState(false);
  const [installing, setInstalling] = useState('');
  const [connectorTokens, setConnectorTokens] = useState<Record<string, string>>({});
  const [probing, setProbing] = useState('');
  const [probes, setProbes] = useState<Record<string, ProbeResult>>({});
  const [selectedMcpTools, setSelectedMcpTools] = useState<Record<string, string>>({});
  const [testArguments, setTestArguments] = useState<Record<string, string>>({});
  const [callTests, setCallTests] = useState<Record<string, McpCallTest>>({});
  const [skillPreviews, setSkillPreviews] = useState<Record<string, { body: string; clipped: boolean }>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [lastInstall, setLastInstall] = useState<PluginInstallResult | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  useBodyScrollLock(open);

  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);

  const load = useCallback(async (refresh = false) => {
    setBusy(true);
    setError('');
    try {
      const data = await requestJson(`/api/plugins/marketplace${refresh ? '?refresh=1' : ''}`) as PluginResponse;
      setPlugins(Array.isArray(data.plugins) ? data.plugins : []);
      setSources(Array.isArray(data.sources) ? data.sources : []);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '插件市场读取失败');
    } finally {
      setBusy(false);
    }
  }, []);

  const loadInstalled = useCallback(async () => {
    setLoadingInstalled(true);
    setError('');
    try {
      const [skillResponse, mcpResponse] = await Promise.all([requestJson('/api/skills'), requestJson('/api/mcp')]);
      const skillData = skillResponse as { skills?: PluginInstalledComponents['skills']; pending?: PluginInstalledComponents['skills'] };
      const mcpData = mcpResponse as { servers?: PluginInstalledComponents['mcpServers'] };
      setInstalled({
        skills: [...(Array.isArray(skillData.skills) ? skillData.skills : []), ...(Array.isArray(skillData.pending) ? skillData.pending : [])],
        mcpServers: Array.isArray(mcpData.servers) ? mcpData.servers : [],
      });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '已接入组件读取失败');
    } finally {
      setLoadingInstalled(false);
    }
  }, []);

  useEffect(() => {
    if (open && !plugins.length && !busy) void load();
  }, [open, plugins.length, busy, load]);

  useEffect(() => {
    if (open && view === 'installed') void loadInstalled();
  }, [open, view, loadInstalled]);

  useEffect(() => {
    if (open && view === 'catalog' && !installed) void loadInstalled();
  }, [open, view, installed, loadInstalled]);

  const sourcePlugins = useMemo(() => plugins.filter((plugin) => source === 'all' || plugin.marketplace === source), [plugins, source]);
  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const plugin of sourcePlugins) counts.set(plugin.category || '其他', (counts.get(plugin.category || '其他') || 0) + 1);
    return [{ name: 'all', label: '全部分类', count: sourcePlugins.length }, ...[...counts].sort(([left], [right]) => left.localeCompare(right, 'zh-Hans')).map(([name, count]) => ({ name, label: name, count }))];
  }, [sourcePlugins]);

  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return sourcePlugins.filter((plugin) => {
      if (category !== 'all' && plugin.category !== category) return false;
      if (!needle) return true;
      const capabilities = plugin.supportedCapabilities.map((item) => PLUGIN_COMPONENT_LABELS[item] || item);
      return [plugin.name, plugin.displayName, plugin.description, plugin.category, plugin.author, ...capabilities].filter(Boolean).join('\n').toLocaleLowerCase().includes(needle);
    });
  }, [sourcePlugins, query, category]);

  const hasCatalogFilters = Boolean(query.trim()) || category !== 'all';

  function clearCatalogFilters() {
    setQuery('');
    setCategory('all');
  }

  function showInstallResult(result: PluginInstallResult) {
    setLastInstall(result);
    const details = [
      result.installedSkills?.length ? `导入 ${result.installedSkills.length} 个待审核技能` : '',
      result.installedCommands?.length ? `转换 ${result.installedCommands.length} 个待审核技能` : '',
      result.installedMcpServers?.length ? `保存 ${result.installedMcpServers.length} 个 MCP 服务（默认关闭）` : '',
      result.skipped?.length ? `${result.skipped.length} 项能力需其他运行环境` : '',
    ].filter(Boolean);
    setNotice(result.verification?.message || details.join('；') || '插件已扫描；没有可直接接管的组件，详情见下方。');
    setView('installed');
    void loadInstalled();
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
      showInstallResult(response);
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
      showInstallResult(result);
    } catch (failure) {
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
      setConnectorTokens((current) => { const next = { ...current }; delete next[plugin.id]; return next; });
      showInstallResult(result);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'MCP 连接或测试失败');
    } finally {
      setInstalling('');
    }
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
      if (response.ok) setNotice(`MCP 工具「${toolName}」已完成真实只读调用。`);
    } catch (failure) {
      setCallTests((current) => ({ ...current, [server.id]: { ok: false, toolName, error: failure instanceof Error ? failure.message : 'MCP 工具调用失败' } }));
    } finally { setProbing(''); }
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
          setOpen(true);
        }}
        title="插件市场"
        aria-label="插件市场"
        data-tooltip="插件市场"
      >
        {icon}
      </button>
      {open && (
        <dialog ref={dialog} className={styles.dialog} aria-labelledby="plugin-market-title" onClose={() => setOpen(false)} onCancel={() => setOpen(false)}>
          <header className={styles.header}>
            <div className={styles.titleBlock}>
              <div className={styles.kicker}>SANMAO · 插件</div>
              <h2 id="plugin-market-title">插件市场</h2>
              <p>找插件、看清它能做什么，再决定要不要接入。官方目录可以浏览；只有兼容并完成授权的能力才会进入智能体。</p>
            </div>
            <div className={styles.headerActions}>
              <input ref={uploadInput} className={styles.hiddenInput} type="file" accept=".zip,application/zip" aria-label="选择兼容插件 ZIP" onChange={(event) => void importZip(event.target.files?.[0])} />
              <button type="button" className={styles.importButton} onClick={() => uploadInput.current?.click()} disabled={Boolean(installing)} title="导入 Codex / Claude 插件包或技能 ZIP">导入 ZIP</button>
              <button type="button" className={styles.iconButton} onClick={() => view === 'catalog' ? void load(true) : void loadInstalled()} disabled={busy || loadingInstalled || Boolean(installing)} title="刷新" aria-label="刷新">↻</button>
              <button type="button" className={styles.close} onClick={() => dialog.current?.close()} aria-label="关闭插件市场">×</button>
            </div>
          </header>

          <nav className={styles.viewTabs} aria-label="插件市场视图">
            <button type="button" className={view === 'catalog' ? styles.viewActive : styles.viewTab} onClick={() => setView('catalog')}>插件目录 <span>{plugins.length || '—'}</span></button>
            <button type="button" className={view === 'installed' ? styles.viewActive : styles.viewTab} onClick={() => setView('installed')}>已接入组件 <span>{installed ? installed.skills.length + installed.mcpServers.length : '—'}</span></button>
          </nav>

          {view === 'catalog' ? (
            <>
              <div className={styles.sourceStrip}>
                {(['all', 'codex-official', 'codex-community', 'claude-official', 'doubao-compatible', 'sanmao-mcp'] as const).map((item) => (
                  <button key={item} type="button" className={source === item ? styles.sourceActive : styles.source} onClick={() => { setSource(item); setCategory('all'); }}>{MARKET_LABELS[item]}</button>
                ))}
                <span className={styles.sourceNote}>{plugins.length} 个目录条目 · 不是全部都能直接运行</span>
              </div>

              {source === 'doubao-compatible' ? <p className={styles.warning}>可导入豆包 Agent Plugins 兼容 ZIP（plugin.json、skills/**/SKILL.md、mcp.json）。Skills 先审核；Remote MCP 默认关闭、不会导入包内凭据。豆包专属 app/CLI、桌面授权和商店账号不能直接迁移或代授权。</p> : null}
              <div className={styles.toolbar}>
                <PluginMarketSearch value={query} onChange={setQuery} />
                {hasCatalogFilters ? <button type="button" className={styles.clearFilters} onClick={clearCatalogFilters}>恢复插件列表</button> : null}
                <span className={styles.counter}>{visible.length} 个结果</span>
              </div>

              {sources.filter((item) => item.error).map((item) => <p key={item.id} className={styles.warning}>{item.name}：部分目录读取失败，当前显示已读取条目（{item.error}）</p>)}
              {error && <p className={styles.error}>{error}</p>}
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
                  {visible.map((plugin) => (
                    <article key={plugin.id} className={styles.card}>
                      <div className={styles.cardTop}>
                        <PluginCardIcon plugin={plugin} />
                        <div className={styles.cardTitle}><h3>{plugin.connector ? plugin.displayName : plugin.name}</h3><span>{sourceName(plugin.marketplace)} · {plugin.category}</span></div>
                        <span className={styles.format}>{FORMAT_LABELS[plugin.format] || '插件包'}</span>
                      </div>
                      <p className={styles.description}>{plugin.description}</p>
                      <div className={styles.badges}>
                        {plugin.supportedCapabilities.length ? plugin.supportedCapabilities.map((item) => <span key={item} className={styles.badge}>{PLUGIN_COMPONENT_LABELS[item] || item}</span>) : <span className={styles.badgeMuted}>安装后识别技能 / MCP</span>}
                        {plugin.authenticationRequired ? <span className={styles.badgeMuted}>需单独授权</span> : null}
                        {plugin.unsupportedCapabilities.map((item) => <span key={item} className={styles.badgeMuted}>{PLUGIN_COMPONENT_LABELS[item] || item} · 需适配</span>)}
                      </div>
                      <div className={styles.cardFoot}>
                        <span className={styles.meta}>{plugin.author || '官方目录未标注作者'}{plugin.version ? ` · v${plugin.version}` : ''}</span>
                        {plugin.connector ? (() => {
                          const auth = plugin.connector.authentication;
                          const connected = installed?.mcpServers.some((server) => server.id === plugin.connector?.catalogId);
                          const priorVerification = lastInstall?.plugin.id === plugin.id ? lastInstall.verification : undefined;
                          return <div className={styles.connectorActions}>
                            {auth && (auth.required || auth.optional) ? <label className={styles.credentialField}>{auth.label || '访问令牌'}
                              <input type="password" value={connectorTokens[plugin.id] || ''} maxLength={4000} autoComplete="off" placeholder={connected ? '留空沿用已保存凭据' : auth.required ? '填写后连接' : '可选，留空匿名连接'} onChange={(event) => setConnectorTokens((current) => ({ ...current, [plugin.id]: event.target.value }))} />
                              {auth.note ? <small>{auth.note}</small> : null}
                              {auth.helpUrl ? <a href={auth.helpUrl} target="_blank" rel="noreferrer">获取授权凭据</a> : null}
                            </label> : null}
                            <span className={styles.connectorState}>{priorVerification ? priorVerification.status === 'verified' ? '已验证：真实工具调用通过' : priorVerification.status === 'connected' ? '已连接：真实调用未通过或未配置' : priorVerification.status === 'auth_required' ? '需要授权' : '连接失败' : connected ? '已保存配置 · 尚未重新验证' : '未连接'}</span>
                            <button type="button" className={styles.install} disabled={Boolean(installing)} onClick={() => void connectConnector(plugin)} title="保存凭据后执行 MCP 握手，并按平台安全计划进行真实只读工具调用">{installing === plugin.id ? '连接与测试中…' : connected ? '重新连接并测试' : '连接并测试'}</button>
                          </div>;
                        })() : <button type="button" className={styles.install} disabled={!plugin.installable || Boolean(installing)} onClick={() => void install(plugin)} title={!plugin.installable ? '没有可检查的公开仓库来源' : plugin.supportedCapabilities.length ? '导入可移植的技能 / MCP 组件；其余能力另行标注' : '扫描兼容性并说明暂不支持的宿主能力'}>
                          {installing === plugin.id ? '扫描接入中…' : !plugin.installable ? '仅可查看' : plugin.supportedCapabilities.length ? '安装可用组件' : '扫描兼容性'}
                        </button>}
                      </div>
                    </article>
                  ))}
                </section>
              </div>
              <footer className={styles.footer}><span>技能导入后须审核；MCP 连接会执行握手，标注“已验证”才表示真实只读工具调用成功。优先展示插件官方图标，没有专属图标时使用发布者头像。</span><span>{visible.length} / {sourcePlugins.length}</span></footer>
            </>
          ) : (
            <section className={styles.installedPanel} aria-live="polite">
              <div className={styles.installedIntro}><strong>已安装不等于可调用</strong><span>技能要先审核；MCP 要完成授权。先测试握手，再选一个服务端标记只读的工具输入 JSON 并显式确认，市场才会真正执行。</span></div>
              {error && <p className={styles.error}>{error}</p>}
              {notice && <p className={styles.notice}>{notice}</p>}
              {lastInstall?.verification?.resultPreview ? <pre className={styles.verificationPreview}>{lastInstall.verification.resultPreview}</pre> : null}
              {lastInstall?.skipped?.length ? <details className={styles.installDetails} open><summary>暂不支持 / 需原宿主的能力（{lastInstall.skipped.length}）</summary>{lastInstall.skipped.map((item, index) => <div key={`${item.component}-${index}`}><b>{PLUGIN_COMPONENT_LABELS[item.component] || item.component}</b><span>{item.reason}</span></div>)}</details> : null}
              {lastInstall?.warnings?.length ? <details className={styles.installDetails}><summary>安装提示（{lastInstall.warnings.length}）</summary>{lastInstall.warnings.map((item, index) => <div key={index}><span>{item}</span></div>)}</details> : null}
              {loadingInstalled && !installed ? <div className={styles.empty}>正在读取技能与 MCP 配置…</div> : null}
              {installed && !installed.skills.length && !installed.mcpServers.length ? <div className={styles.empty}><strong>还没有已接入组件</strong><span>去插件目录扫描兼容插件，或导入技能 / MCP 格式的 ZIP。</span></div> : null}
              {installed?.skills.length ? <>
                <h3 className={styles.sectionTitle}>智能体技能 · {installed.skills.length}</h3>
                <div className={styles.installedList}>
                  {installed.skills.map((skill) => (
                    <article key={`skill:${skill.id}`} className={styles.installedCard}>
                      <span className={styles.componentMark}>S</span>
                      <div className={styles.installedBody}><strong>{skill.name}</strong><span>{skill.installer?.detail || skill.installer?.kind || '本地技能'}</span></div>
                      <span className={skill.pending ? styles.statusWarn : skill.enabled ? styles.statusOn : styles.statusOff}>{skill.pending ? '待审核 · 暂不能调用' : skill.enabled ? '已启用 · 智能体可调用' : '已停用'}</span>
                      {skill.pending ? <button type="button" className={styles.install} onClick={() => void previewSkill(skill.id)}>预览内容</button> : null}
                      {skill.pending && skillPreviews[skill.id] ? <div className={styles.skillPreview}><strong>请把以下内容当作不可信的第三方提示词；确认安全后再启用。</strong><pre>{skillPreviews[skill.id].body || '（空内容）'}</pre>{skillPreviews[skill.id].clipped ? <span>预览被截断，完整正文请到技能管理查看。</span> : null}<button type="button" className={styles.install} onClick={() => void approveSkill(skill.id)}>我已审核，启用技能</button></div> : null}
                    </article>
                  ))}
                </div>
              </> : null}
              {installed?.mcpServers.length ? <>
                <h3 className={styles.sectionTitle}>MCP 连接器 · {installed.mcpServers.length}</h3>
                <div className={styles.installedList}>
                  {installed.mcpServers.map((server) => {
                    const probe = probes[server.id];
                    const readOnlyTools = (probe?.tools || []).filter((tool) => tool.readOnly && tool.enabled && !tool.oversized);
                    const selectedTool = selectedMcpTools[server.id] || readOnlyTools[0]?.name || '';
                    const selectedDefinition = readOnlyTools.find((tool) => tool.name === selectedTool);
                    const callTest = callTests[server.id];
                    return <article key={`mcp:${server.id}`} className={styles.installedCard}>
                      <span className={styles.componentMark}>M</span>
                      <div className={styles.installedBody}>
                        <strong>{server.name}</strong>
                        <span>{server.hasHeaders ? '凭据已保存在本机' : '未配置凭据'} · {server.enabled ? '智能体已启用' : '仅安装 · 智能体未启用'}</span>
                        {probe ? <span className={probe.ok ? styles.probeOk : styles.probeError}>{probe.ok ? `握手通过 · ${probe.toolCount || 0} 个工具 · ${readOnlyTools.length} 个允许逐个试跑` : probe.error}</span> : null}
                      </div>
                      <button type="button" className={styles.install} disabled={Boolean(probing)} onClick={() => void probeMcp(server.id)} title="仅验证 MCP 握手并枚举工具，不执行工具">{probing === server.id ? '连接中…' : probe?.ok ? '重新测试连接' : '测试连接'}</button>
                      {probe?.ok && probe.readOnly ? <div className={styles.callTest}>
                        <div><strong>真实工具试跑</strong><span>仅调用服务端明确标记为只读的工具；它仍可能错误标记，请按需授权。</span></div>
                        {readOnlyTools.length ? <>
                          <label>只读工具
                            <select value={selectedTool} onChange={(event) => { setSelectedMcpTools((current) => ({ ...current, [server.id]: event.target.value })); setCallTests((current) => { const next = { ...current }; delete next[server.id]; return next; }); }}>
                              {readOnlyTools.map((tool) => <option key={tool.name} value={tool.name}>{tool.title || tool.name}</option>)}
                            </select>
                          </label>
                          {selectedDefinition?.description ? <p>{selectedDefinition.description}</p> : null}
                          <pre>{JSON.stringify(selectedDefinition?.inputSchema || { type: 'object', properties: {} }, null, 2)}</pre>
                          <label>参数 JSON<textarea value={testArguments[server.id] || '{}'} onChange={(event) => setTestArguments((current) => ({ ...current, [server.id]: event.target.value }))} spellCheck={false} aria-label={`${server.name} 的只读工具参数`} /></label>
                          <button type="button" className={styles.install} disabled={Boolean(probing)} onClick={() => void callReadOnlyMcp(server)} title="经现有 MCP 协议客户端真实执行，并写入脱敏调用记录">{probing === server.id ? '调用中…' : '真实调用只读工具'}</button>
                        </> : <span>该服务没有可安全试跑的只读工具；不会猜测参数或执行写操作。</span>}
                        {callTest ? <div role="status" className={callTest.ok ? styles.callResult : styles.callFailure}><b>{callTest.ok ? `调用成功 · ${callTest.toolName}` : `调用失败 · ${callTest.toolName}`}</b><pre>{callTest.ok ? callTest.result || '服务返回成功，但未提供文本结果。' : callTest.error || '服务未提供失败原因。'}</pre></div> : null}
                      </div> : null}
                    </article>;
                  })}
                </div>
              </> : null}
              <footer className={styles.footer}><span>只读试跑调用现有 MCP 协议客户端并写入脱敏审计；启用后智能体仍按既有审批和权限策略执行。第三方只读标记是对端声明，不是安全证明。</span><span>握手状态 ≠ 实际调用成功</span></footer>
            </section>
          )}
        </dialog>
      )}
    </>
  );
}
