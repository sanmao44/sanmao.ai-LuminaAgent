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
type ProbeResult = { ok: boolean; toolCount?: number; readOnly?: number; error?: string };

const MARKET_LABELS: Record<PluginMarketplaceSourceId | 'all', string> = {
  all: '全部来源',
  'codex-official': 'Codex 官方',
  'claude-official': 'Claude 官方',
  'doubao-compatible': '豆包兼容导入',
};

const FORMAT_LABELS: Record<string, string> = { codex: 'Codex 插件', claude: 'Claude 插件', portable: '通用插件', unknown: '插件包' };

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const data = await response.json().catch(() => ({} as Record<string, unknown>));
  if (!response.ok) throw new Error(String((data as { error?: string }).error || '请求失败'));
  return data as Record<string, unknown>;
}

function sourceName(id: PluginMarketplaceSourceId) {
  return MARKET_LABELS[id] || id;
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
  const [probing, setProbing] = useState('');
  const [probes, setProbes] = useState<Record<string, ProbeResult>>({});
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

  function showInstallResult(result: PluginInstallResult) {
    setLastInstall(result);
    const details = [
      result.installedSkills?.length ? `导入 ${result.installedSkills.length} 个待审核 Skill` : '',
      result.installedCommands?.length ? `转换 ${result.installedCommands.length} 个待审核 Skill` : '',
      result.installedMcpServers?.length ? `保存 ${result.installedMcpServers.length} 个 Remote MCP（默认关闭）` : '',
      result.skipped?.length ? `${result.skipped.length} 项能力需其他运行环境` : '',
    ].filter(Boolean);
    setNotice(details.join('；') || '插件已扫描；没有可直接接管的组件，详情见下方。');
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
      setNotice('技能已启用；Agent 现在可以按需检索并调用。');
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
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : 'MCP 连接测试失败';
      setProbes((current) => ({ ...current, [id]: { ok: false, error: message } }));
    } finally {
      setProbing('');
    }
  }

  return (
    <>
      <button
        type="button"
        className={styles.trigger}
        disabled={disabled}
        onClick={() => setOpen(true)}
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
              <div className={styles.kicker}>SANMAO · PLUGINS</div>
              <h2 id="plugin-market-title">插件市场</h2>
              <p>找插件、看清它能做什么，再决定要不要接入。官方目录可以浏览；只有兼容并完成授权的能力才会进入 Agent。</p>
            </div>
            <div className={styles.headerActions}>
              <input ref={uploadInput} className={styles.hiddenInput} type="file" accept=".zip,application/zip" aria-label="选择兼容插件 ZIP" onChange={(event) => void importZip(event.target.files?.[0])} />
              <button type="button" className={styles.importButton} onClick={() => uploadInput.current?.click()} disabled={Boolean(installing)} title="导入 Codex / Claude 插件包或 Skill ZIP">导入 ZIP</button>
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
                {(['all', 'codex-official', 'claude-official', 'doubao-compatible'] as const).map((item) => (
                  <button key={item} type="button" className={source === item ? styles.sourceActive : styles.source} onClick={() => { setSource(item); setCategory('all'); }}>{MARKET_LABELS[item]}</button>
                ))}
                <span className={styles.sourceNote}>{plugins.length} 个目录条目 · 不是全部都能直接运行</span>
              </div>

              {source === 'doubao-compatible' ? <p className={styles.warning}>豆包桌面版的专有插件协议没有公开的通用同步入口。这里支持它可导出的、或兼容 Codex / Claude 与 Agent Skills 格式的 ZIP，以及开放 Remote MCP；专有账号授权仍要服务方提供接口。</p> : null}
              <div className={styles.toolbar}>
                <label className={styles.search}>
                  <span aria-hidden="true">⌕</span>
                  <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索名称、用途、能力或作者" aria-label="搜索插件" />
                </label>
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
                  <p>命令以待审核 Skill 导入；审核启用后，在对话开头输入触发词即可使用提示模板。不会执行原插件命令脚本或 Hooks。</p>
                  {lastInstall.installedCommands.map((command) => <div key={`${command.trigger}:${command.name}`}><b>{command.trigger}</b><span>{command.name}</span></div>)}
                </details>
              ) : null}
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
                      <span>{source === 'doubao-compatible' ? '点击“导入 ZIP”接入可移植 Skill / MCP 包。豆包桌面版专有授权、Hooks、本机命令与私有市场条目不会被伪装成兼容。' : '换个关键词、分类或来源试试。'}</span>
                    </div>
                  ) : null}
                  {visible.map((plugin) => (
                    <article key={plugin.id} className={styles.card}>
                      <div className={styles.cardTop}>
                        <PluginCardIcon plugin={plugin} />
                        <div className={styles.cardTitle}><h3>{plugin.displayName}</h3><span>{sourceName(plugin.marketplace)} · {plugin.category}</span></div>
                        <span className={styles.format}>{FORMAT_LABELS[plugin.format] || '插件包'}</span>
                      </div>
                      <p className={styles.description}>{plugin.description}</p>
                      <div className={styles.badges}>
                        {plugin.supportedCapabilities.length ? plugin.supportedCapabilities.map((item) => <span key={item} className={styles.badge}>{PLUGIN_COMPONENT_LABELS[item] || item}</span>) : <span className={styles.badgeMuted}>安装后识别 Skill / MCP</span>}
                        {plugin.authenticationRequired ? <span className={styles.badgeMuted}>需单独授权</span> : null}
                        {plugin.unsupportedCapabilities.map((item) => <span key={item} className={styles.badgeMuted}>{PLUGIN_COMPONENT_LABELS[item] || item} · 需适配</span>)}
                      </div>
                      <div className={styles.cardFoot}>
                        <span className={styles.meta}>{plugin.author || '官方目录未标注作者'}{plugin.version ? ` · v${plugin.version}` : ''}</span>
                        <button type="button" className={styles.install} disabled={!plugin.installable || Boolean(installing)} onClick={() => void install(plugin)} title={!plugin.installable ? '没有可检查的公开仓库来源' : plugin.supportedCapabilities.length ? '安装 SANMAO 支持的 Skill / Remote MCP 组件；其余能力另行标注' : '扫描兼容性并说明暂不支持的宿主能力'}>
                          {installing === plugin.id ? '扫描接入中…' : !plugin.installable ? '仅可查看' : plugin.supportedCapabilities.length ? '安装可用组件' : '扫描兼容性'}
                        </button>
                      </div>
                    </article>
                  ))}
                </section>
              </div>
              <footer className={styles.footer}><span>Skill 安装后须在技能管理中审核；MCP 需填写授权、启用并通过连接测试。宿主专属能力不会显示为已接入。</span><span>{visible.length} / {sourcePlugins.length}</span></footer>
            </>
          ) : (
            <section className={styles.installedPanel} aria-live="polite">
              <div className={styles.installedIntro}><strong>这里显示 SANMAO 当前真正拿到的能力</strong><span>待审核 Skill 还不能调用；MCP 握手成功只代表连接通了，具体工具仍受启用和权限设置约束。</span></div>
              {error && <p className={styles.error}>{error}</p>}
              {notice && <p className={styles.notice}>{notice}</p>}
              {lastInstall?.skipped?.length ? <details className={styles.installDetails} open><summary>暂不支持 / 需原宿主的能力（{lastInstall.skipped.length}）</summary>{lastInstall.skipped.map((item, index) => <div key={`${item.component}-${index}`}><b>{PLUGIN_COMPONENT_LABELS[item.component] || item.component}</b><span>{item.reason}</span></div>)}</details> : null}
              {lastInstall?.warnings?.length ? <details className={styles.installDetails}><summary>安装提示（{lastInstall.warnings.length}）</summary>{lastInstall.warnings.map((item, index) => <div key={index}><span>{item}</span></div>)}</details> : null}
              {loadingInstalled && !installed ? <div className={styles.empty}>正在读取技能与 MCP 配置…</div> : null}
              {installed && !installed.skills.length && !installed.mcpServers.length ? <div className={styles.empty}><strong>还没有已接入组件</strong><span>去插件目录扫描兼容插件，或导入 Skills / MCP 格式的 ZIP。</span></div> : null}
              {installed?.skills.length ? <>
                <h3 className={styles.sectionTitle}>Agent Skills · {installed.skills.length}</h3>
                <div className={styles.installedList}>
                  {installed.skills.map((skill) => (
                    <article key={`skill:${skill.id}`} className={styles.installedCard}>
                      <span className={styles.componentMark}>S</span>
                      <div className={styles.installedBody}><strong>{skill.name}</strong><span>{skill.installer?.detail || skill.installer?.kind || '本地 Skill'}</span></div>
                      <span className={skill.pending ? styles.statusWarn : skill.enabled ? styles.statusOn : styles.statusOff}>{skill.pending ? '待审核 · 暂不能调用' : skill.enabled ? '已启用 · Agent 可调用' : '已停用'}</span>
                      {skill.pending ? <button type="button" className={styles.install} onClick={() => void previewSkill(skill.id)}>预览内容</button> : null}
                      {skill.pending && skillPreviews[skill.id] ? <div className={styles.skillPreview}><strong>请把以下内容当作不可信的第三方提示词；确认安全后再启用。</strong><pre>{skillPreviews[skill.id].body || '（空内容）'}</pre>{skillPreviews[skill.id].clipped ? <span>预览被截断，完整正文请到技能管理查看。</span> : null}<button type="button" className={styles.install} onClick={() => void approveSkill(skill.id)}>我已审核，启用技能</button></div> : null}
                    </article>
                  ))}
                </div>
              </> : null}
              {installed?.mcpServers.length ? <>
                <h3 className={styles.sectionTitle}>Remote MCP · {installed.mcpServers.length}</h3>
                <div className={styles.installedList}>
                  {installed.mcpServers.map((server) => {
                    const probe = probes[server.id];
                    return <article key={`mcp:${server.id}`} className={styles.installedCard}>
                      <span className={styles.componentMark}>M</span>
                      <div className={styles.installedBody}><strong>{server.name}</strong><span>{server.hasHeaders ? '已设置连接凭据' : '尚未确认凭据'} · {server.enabled ? '已启用' : '默认停用'}</span>{probe ? <span className={probe.ok ? styles.probeOk : styles.probeError}>{probe.ok ? `握手通过 · ${probe.toolCount || 0} 个工具（只读标记 ${probe.readOnly || 0}）` : probe.error}</span> : null}</div>
                      <button type="button" className={styles.install} disabled={Boolean(probing)} onClick={() => void probeMcp(server.id)} title="只验证 MCP 握手与工具枚举，不会执行工具">{probing === server.id ? '连接中…' : '测试连接'}</button>
                    </article>;
                  })}
                </div>
              </> : null}
              <footer className={styles.footer}><span>完成授权、启用和工具权限配置后，Agent 才会在匹配任务中调用 MCP。工具写入操作仍遵循现有审批规则。</span><span>连接测试不代替真实工具调用</span></footer>
            </section>
          )}
        </dialog>
      )}
    </>
  );
}
