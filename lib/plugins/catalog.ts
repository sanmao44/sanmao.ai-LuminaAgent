import { pluginFetch } from '@/lib/plugins/fetch';
import type {
  PluginCatalogEntry,
  PluginComponentKind,
  PluginMarketplaceSnapshot,
  PluginMarketplaceSourceId,
  PluginManifestFormat,
  PluginSourceDescriptor,
} from '@/packages/contracts/plugin';

const OPENAI_MARKETPLACE_URL = 'https://raw.githubusercontent.com/openai/plugins/main/.agents/plugins/marketplace.json';
const OPENAI_API_MARKETPLACE_URL = 'https://raw.githubusercontent.com/openai/plugins/main/.agents/plugins/api_marketplace.json';
const CLAUDE_MARKETPLACE_URL = 'https://raw.githubusercontent.com/anthropics/claude-plugins-official/main/.claude-plugin/marketplace.json';
const FETCH_TIMEOUT_MS = 15_000;
const CACHE_TTL_MS = 5 * 60_000;
const ICON_CACHE_TTL_MS = 10 * 60_000;
const MAX_PLUGIN_MANIFEST_BYTES = 512 * 1024;
const MAX_PLUGIN_ICON_BYTES = 1024 * 1024;
const MANIFEST_CACHE_TTL_MS = 5 * 60_000;

export const PLUGIN_MARKETPLACE_SOURCES = [
  { id: 'codex-official', name: 'Codex 官方', description: 'OpenAI 维护的 Codex 插件目录（标准与 API 插件目录合并去重）。', url: OPENAI_MARKETPLACE_URL, additionalUrls: [OPENAI_API_MARKETPLACE_URL] },
  { id: 'claude-official', name: 'Claude 官方', description: 'Anthropic 维护的 Claude 插件目录。', url: CLAUDE_MARKETPLACE_URL },
  { id: 'doubao-compatible', name: '豆包兼容导入', description: '导入公开的 Skill / MCP 插件包；豆包桌面版没有公开可复用的统一市场协议。', url: '' },
] as const satisfies readonly { id: PluginMarketplaceSourceId; name: string; description: string; url: string; additionalUrls?: readonly string[] }[];

type RawEntry = Record<string, unknown>;
type RawSource = Record<string, unknown> | string;

let cache: { snapshot: PluginMarketplaceSnapshot; expiresAt: number } | null = null;
const iconCache = new Map<string, { result: { bytes: Uint8Array; contentType: string } | null; expiresAt: number }>();
const manifestCache = new Map<string, { manifest: RawEntry | null; expiresAt: number }>();

function text(value: unknown, max = 400) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function record(value: unknown): RawEntry | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as RawEntry : null;
}

function sourceRecord(value: unknown): RawSource | null {
  if (typeof value === 'string' && value.trim()) return value.trim();
  return record(value);
}

function githubParts(value: string) {
  try {
    const parsed = new URL(value);
    if (parsed.hostname.toLowerCase() !== 'github.com') return null;
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return null;
    return { owner: parts[0], repo: parts[1].replace(/\.git$/i, '') };
  } catch { return null; }
}

function githubSource(value: string, extra: RawEntry = {}): PluginSourceDescriptor | null {
  const parsed = githubParts(value);
  if (!parsed) return null;
  const ref = text(extra.ref) || text(extra.branch) || undefined;
  const sha = text(extra.sha, 80) || undefined;
  return {
    kind: 'github', url: `https://github.com/${parsed.owner}/${parsed.repo}`, owner: parsed.owner, repo: parsed.repo,
    ...(ref ? { ref } : {}), ...(sha ? { sha } : {}),
    ...(text(extra.path) ? { path: text(extra.path, 500) } : {}),
  };
}

function githubTreeSource(value: unknown): PluginSourceDescriptor | null {
  const url = text(value, 1000);
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.hostname.toLowerCase() !== 'github.com') return null;
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length < 5 || parts[2] !== 'tree') return null;
    const repo = parts[1].replace(/\.git$/i, '');
    return {
      kind: 'github', url: `https://github.com/${parts[0]}/${repo}`, owner: parts[0], repo,
      ref: parts[3], path: parts.slice(4).join('/'),
    };
  } catch { return null; }
}

function normalizeSource(raw: unknown, marketplace: PluginMarketplaceSourceId, pluginName: string, homepage?: unknown): PluginSourceDescriptor {
  const source = sourceRecord(raw);
  if (!source) return { kind: 'unknown' };
  if (typeof source === 'string') {
    const treeSource = githubTreeSource(source);
    if (treeSource) return treeSource;
    const urlSource = githubSource(source);
    if (urlSource) return urlSource;
    if (source.startsWith('./')) {
      const linkedSource = githubTreeSource(homepage);
      if (linkedSource) return linkedSource;
      return marketplace === 'codex-official'
        ? { kind: 'github', url: 'https://github.com/openai/plugins', owner: 'openai', repo: 'plugins', ref: 'main', path: source.slice(2) }
        : marketplace === 'claude-official'
          ? { kind: 'github', url: 'https://github.com/anthropics/claude-plugins-official', owner: 'anthropics', repo: 'claude-plugins-official', path: source.slice(2) }
          : { kind: 'local', path: source.slice(2) };
    }
    return { kind: 'url', url: source };
  }
  const kind = text(source.source).toLowerCase();
  const url = text(source.url);
  const path = text(source.path, 500);
  const sha = text(source.sha, 80);
  if (kind === 'local') {
    const linkedSource = githubTreeSource(homepage);
    if (linkedSource) return linkedSource;
    const base = marketplace === 'codex-official'
      ? { url: 'https://github.com/openai/plugins', owner: 'openai', repo: 'plugins', ref: 'main' }
      : marketplace === 'claude-official'
        ? { url: 'https://github.com/anthropics/claude-plugins-official', owner: 'anthropics', repo: 'claude-plugins-official' }
        : {};
    return base.owner ? { kind: 'github', ...base, path } : { kind: 'local', path };
  }
  if (kind === 'git-subdir' || kind === 'url') {
    const parsed = githubSource(url, { ...source, path });
    if (parsed) return parsed;
    return { kind: 'url', ...(url ? { url } : {}), ...(path ? { path } : {}) };
  }
  if (kind === 'command') return { kind: 'command' };
  const parsed = githubSource(url, { ...source, path, sha });
  if (parsed) return parsed;
  return { kind: 'unknown', ...(url ? { url } : {}), ...(path ? { path } : {}) };
}

function inferFormat(marketplace: PluginMarketplaceSourceId, raw: RawEntry): PluginManifestFormat {
  if (marketplace === 'codex-official') return 'codex';
  if (marketplace === 'claude-official') return 'claude';
  if (raw.format === 'portable') return 'portable';
  return 'unknown';
}

function normalizedCategory(value: unknown) {
  const raw = text(value, 80);
  const key = raw.toLocaleLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const translated: Record<string, string> = {
    productivity: '办公效率', 'developer tools': '开发工具', 'developer tooling': '开发工具', development: '开发工具',
    design: '设计创作', creativity: '创意创作', creative: '创意创作', marketing: '营销增长', 'marketing growth': '营销增长',
    communication: '沟通协作', collaboration: '沟通协作', 'data analytics': '数据分析', analytics: '数据分析',
    security: '安全', engineering: '工程工具', finance: '金融', education: '教育科研',
    'education research': '教育科研', 'legal': '法律政务', ecommerce: '电商', healthcare: '医疗健康',
    lifestyle: '生活休闲', operations: '运营管理', 'content creation': '内容创作',
    'business operations': '运营管理', database: '数据管理', location: '地理位置', monitoring: '系统监控',
    migration: '数据迁移', deployment: '部署运维', automation: '自动化', learning: '教育科研',
    testing: '测试工具', math: '数学科研',
  };
  return raw ? translated[key] || raw : '';
}

function asCapabilities(value: unknown): PluginComponentKind[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is PluginComponentKind => ['skills', 'remote-mcp', 'host-app', 'local-runtime', 'hooks', 'agents', 'commands'].includes(String(item)));
}

function componentCapabilities(raw: RawEntry, source: PluginSourceDescriptor): PluginComponentKind[] {
  const result: PluginComponentKind[] = [];
  if (raw.skills || raw.skill || raw.skillsPath) result.push('skills');
  if (raw.mcpServers || raw.mcp || raw.mcpServersPath) result.push('remote-mcp');
  if (raw.apps || raw.connectors) result.push('host-app');
  if (raw.hooks) result.push('hooks');
  if (raw.agents) result.push('agents');
  if (raw.commands) result.push('commands');
  if (source.kind === 'command' || raw.runtime === 'local') result.push('local-runtime');
  // Codex/Claude plugin indexes often omit component paths; standard packages still expose skills. 
  return [...new Set(result)];
}

export function normalizePluginEntry(rawInput: unknown, marketplace: PluginMarketplaceSourceId): PluginCatalogEntry | null {
  const raw = record(rawInput);
  if (!raw) return null;
  const name = text(raw.name, 120);
  if (!name) return null;
  const source = normalizeSource(raw.source, marketplace, name, raw.homepage);
  const capabilities = [...new Set([...asCapabilities(raw.capabilities), ...componentCapabilities(raw, source)])];
  const supported: PluginComponentKind[] = capabilities.filter((item) => item === 'skills' || item === 'remote-mcp');
  const unsupported = capabilities.filter((item) => !supported.includes(item));
  const displayName = text(raw.displayName, 120) || text(record(raw.interface)?.displayName, 120) || name;
  const description = text(raw.description, 700) || text(record(raw.interface)?.longDescription, 700) || text(record(raw.interface)?.shortDescription, 400) || '未提供描述。';
  const repositoryUrl = text(raw.repository, 500) || (source.kind === 'github' ? `https://github.com/${source.owner}/${source.repo}` : '');
  const homepage = text(raw.homepage, 500) || text(record(raw.interface)?.websiteURL, 500);
  const authorRecord = record(raw.author);
  const author = text(authorRecord?.name, 120) || text(raw.author, 120) || text(record(raw.interface)?.developerName, 120);
  const category = normalizedCategory(raw.category) || normalizedCategory(record(raw.interface)?.category) || '其他';
  const version = text(raw.version, 80);
  const license = text(raw.license, 160);
  const authenticationPolicy = text(record(raw.policy)?.authentication, 40).toUpperCase();
  return {
    id: `${marketplace}:${name}`,
    name,
    displayName,
    description,
    category,
    marketplace,
    format: inferFormat(marketplace, raw),
    source,
    ...(repositoryUrl ? { repositoryUrl } : {}),
    ...(homepage ? { homepage } : {}),
    ...(author ? { author } : {}),
    ...(version ? { version } : {}),
    ...(license ? { license } : {}),
    ...(authenticationPolicy === 'ON_INSTALL' || authenticationPolicy === 'REQUIRED' ? { authenticationRequired: true } : {}),
    capabilities,
    supportedCapabilities: supported,
    unsupportedCapabilities: unsupported,
    // A marketplace entry only tells us where to inspect the package; component support
    // can be confirmed only after reading its manifest and archive contents.
    installable: source.kind === 'github',
    ...(source.kind === 'github' ? { iconUrl: `/api/plugins/icon?pluginId=${encodeURIComponent(`${marketplace}:${name}`)}` } : {}),
  };
}

function rawPlugins(value: unknown) {
  const root = record(value);
  return Array.isArray(root?.plugins) ? root.plugins : [];
}

function pluginSourceKey(plugin: PluginCatalogEntry) {
  const source = plugin.source;
  return source.kind === 'github' && source.owner && source.repo
    ? `${source.owner}/${source.repo}/${source.path || ''}`.toLocaleLowerCase()
    : `${plugin.marketplace}:${plugin.name}`.toLocaleLowerCase();
}

export function mergePluginCatalogEntries(entries: readonly PluginCatalogEntry[]) {
  const seen = new Set<string>();
  return entries.filter((plugin) => {
    const key = pluginSourceKey(plugin);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function fetchJson(url: string, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const response = await pluginFetch(url, { headers: { accept: 'application/json', 'user-agent': 'sanmao-ai-plugin-market' }, cache: 'no-store', redirect: 'error', signal: requestSignal });
  if (!response.ok) throw new Error(`市场源返回 HTTP ${response.status}`);
  const reader = response.body?.getReader();
  if (!reader) throw new Error('市场源没有返回可读取的内容');
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 4 * 1024 * 1024) throw new Error('插件目录超过 4MB 安全上限');
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const data = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
  try { return JSON.parse(data.toString('utf8')) as unknown; }
  catch { throw new Error('插件目录不是有效 JSON'); }
}

export async function loadPluginMarketplace(options: { signal?: AbortSignal; force?: boolean } = {}): Promise<PluginMarketplaceSnapshot> {
  if (!options.force && cache && cache.expiresAt > Date.now()) return cache.snapshot;
  const sourceResults = await Promise.all(PLUGIN_MARKETPLACE_SOURCES.map(async (source) => {
    if (!source.url) return { source, entries: [] as PluginCatalogEntry[], error: undefined };
    const entries: PluginCatalogEntry[] = [];
    const errors: string[] = [];
    const extraUrls = 'additionalUrls' in source ? source.additionalUrls : [];
    for (const url of [source.url, ...extraUrls]) {
      try {
        const raw = await fetchJson(url, options.signal);
        entries.push(...rawPlugins(raw).map((item) => normalizePluginEntry(item, source.id)).filter((item): item is PluginCatalogEntry => Boolean(item)));
      } catch (error) {
        errors.push(error instanceof Error ? error.message : '市场源读取失败');
      }
    }
    return { source, entries: mergePluginCatalogEntries(entries), ...(errors.length ? { error: [...new Set(errors)].join('；') } : {}) };
  }));
  const plugins = (await enrichCodexPlugins(sourceResults.flatMap((result) => result.entries)))
    .sort((a, b) => a.category.localeCompare(b.category) || a.displayName.localeCompare(b.displayName));
  const snapshot: PluginMarketplaceSnapshot = {
    sources: sourceResults.map(({ source, entries, error }) => ({ id: source.id, name: source.name, description: source.description, available: entries.length > 0, ...(error ? { error } : {}) })),
    plugins,
    total: plugins.length,
    fetchedAt: Date.now(),
  };
  cache = { snapshot, expiresAt: Date.now() + CACHE_TTL_MS };
  return snapshot;
}

export function filterPluginMarketplace(snapshot: PluginMarketplaceSnapshot, options: { query?: string; marketplace?: PluginMarketplaceSourceId | 'all'; category?: string } = {}) {
  const query = text(options.query, 100).toLocaleLowerCase();
  return snapshot.plugins.filter((plugin) => {
    if (options.marketplace && options.marketplace !== 'all' && plugin.marketplace !== options.marketplace) return false;
    if (options.category && options.category !== 'all' && plugin.category !== options.category) return false;
    if (!query) return true;
    return [plugin.name, plugin.displayName, plugin.description, plugin.category, plugin.author, plugin.repositoryUrl].filter(Boolean).join('\n').toLocaleLowerCase().includes(query);
  });
}

export function resetPluginMarketplaceCache() {
  cache = null;
}

type PluginFetch = (input: string | URL, init?: RequestInit) => Promise<Response>;

function sourceRawUrl(plugin: PluginCatalogEntry, filePath: string) {
  const { owner, repo, sha, ref, path } = plugin.source;
  if (!owner || !repo || !filePath || filePath.split('/').some((part) => !part || part === '.' || part === '..')) return '';
  const parts = [owner, repo, ...(sha || ref || 'main').split('/'), ...(path || '').split('/').filter(Boolean), ...filePath.split('/')];
  return `https://raw.githubusercontent.com/${parts.map(encodeURIComponent).join('/')}`;
}

async function fetchOfficialPluginManifest(plugin: PluginCatalogEntry, fetcher: PluginFetch = pluginFetch) {
  if (plugin.source.kind !== 'github' || !plugin.source.owner || !plugin.source.repo || !plugin.source.path) return null;
  const cacheKey = `${plugin.source.owner}/${plugin.source.repo}/${plugin.source.sha || plugin.source.ref || 'main'}/${plugin.source.path}`.toLocaleLowerCase();
  const cached = manifestCache.get(cacheKey);
  if (fetcher === pluginFetch && cached && cached.expiresAt > Date.now()) return cached.manifest;
  const controller = AbortSignal.timeout(5000);
  for (const manifestPath of ['.codex-plugin/plugin.json', '.claude-plugin/plugin.json', 'plugin.json']) {
    try {
      const url = sourceRawUrl(plugin, manifestPath);
      if (!url) continue;
      const response = await fetcher(url, { headers: { accept: 'application/json', 'user-agent': 'sanmao-ai-plugin-market' }, cache: 'no-store', redirect: 'error', signal: controller });
      if (!response.ok) continue;
      const bytes = await boundedBody(response, MAX_PLUGIN_MANIFEST_BYTES);
      if (!bytes) continue;
      const manifest = record(JSON.parse(bytes.toString('utf8')));
      if (!manifest) continue;
      if (fetcher === pluginFetch) manifestCache.set(cacheKey, { manifest, expiresAt: Date.now() + MANIFEST_CACHE_TTL_MS });
      return manifest;
    } catch {
      if (controller.aborted) break;
    }
  }
  if (fetcher === pluginFetch) manifestCache.set(cacheKey, { manifest: null, expiresAt: Date.now() + 60_000 });
  return null;
}

function capabilityHintsFromManifest(manifest: RawEntry, plugin: PluginCatalogEntry) {
  const supported = new Set<PluginComponentKind>(plugin.supportedCapabilities);
  const unsupported = new Set<PluginComponentKind>(plugin.unsupportedCapabilities);
  if (manifest.skills || manifest.skill) supported.add('skills');
  if (manifest.mcpServers || manifest.mcp) supported.add('remote-mcp');
  if (manifest.apps || manifest.connectors) unsupported.add('host-app');
  if (manifest.hooks) unsupported.add('hooks');
  if (manifest.agents) unsupported.add('agents');
  if (manifest.commands) unsupported.add('commands');
  if (manifest.runtime === 'local') unsupported.add('local-runtime');
  for (const value of supported) unsupported.delete(value);
  const supportedCapabilities = [...supported];
  const unsupportedCapabilities = [...unsupported];
  return { capabilities: [...new Set([...supportedCapabilities, ...unsupportedCapabilities])], supportedCapabilities, unsupportedCapabilities };
}

function enrichCodexPlugin(plugin: PluginCatalogEntry, manifest: RawEntry | null): PluginCatalogEntry {
  if (!manifest) return plugin;
  const ui = record(manifest.interface);
  const description = text(ui?.longDescription, 700) || text(manifest.description, 700) || text(ui?.shortDescription, 400) || plugin.description;
  const authorRecord = record(manifest.author);
  const author = text(authorRecord?.name, 120) || text(manifest.author, 120) || plugin.author;
  const homepage = text(manifest.homepage, 500) || text(ui?.websiteURL, 500) || plugin.homepage;
  const repositoryUrl = text(manifest.repository, 500) || plugin.repositoryUrl;
  const category = normalizedCategory(manifest.category) || normalizedCategory(ui?.category) || plugin.category;
  const metadata = capabilityHintsFromManifest(manifest, plugin);
  return {
    ...plugin,
    ...(description ? { description } : {}),
    category,
    ...((text(manifest.name, 120) || plugin.name) ? { name: text(manifest.name, 120) || plugin.name } : {}),
    ...(text(ui?.displayName, 120) ? { displayName: text(ui?.displayName, 120) } : {}),
    ...(author ? { author } : {}),
    ...(text(manifest.version, 80) ? { version: text(manifest.version, 80) } : {}),
    ...(text(manifest.license, 160) ? { license: text(manifest.license, 160) } : {}),
    ...(homepage ? { homepage } : {}),
    ...(repositoryUrl ? { repositoryUrl } : {}),
    ...metadata,
  };
}

async function enrichCodexPlugins(plugins: readonly PluginCatalogEntry[]) {
  const codex = plugins.filter((plugin) => plugin.marketplace === 'codex-official');
  const results = new Map<string, PluginCatalogEntry>();
  let cursor = 0;
  const workers = Array.from({ length: Math.min(6, codex.length) }, async () => {
    while (cursor < codex.length) {
      const plugin = codex[cursor++];
      results.set(plugin.id, enrichCodexPlugin(plugin, await fetchOfficialPluginManifest(plugin)));
    }
  });
  await Promise.all(workers);
  return plugins.map((plugin) => results.get(plugin.id) || plugin);
}

async function boundedBody(response: Response, maxBytes: number) {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel('plugin icon size limit exceeded').catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
}

function safeManifestIcon(value: unknown, plugin: PluginCatalogEntry) {
  const raw = text(value, 700);
  if (!raw) return '';
  if (/^https:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      if (url.hostname.toLowerCase() === 'raw.githubusercontent.com' && url.pathname.startsWith(`/${plugin.source.owner}/${plugin.source.repo}/`)) {
        const parts = url.pathname.split('/').filter(Boolean);
        const refEnd = parts.indexOf(plugin.source.sha || plugin.source.ref || 'main', 2);
        if (refEnd >= 0) {
          const sourceBase = (plugin.source.path || '').split('/').filter(Boolean);
          const suffix = parts.slice(refEnd + 1);
          if (sourceBase.every((part, index) => suffix[index] === part)) return suffix.slice(sourceBase.length).join('/');
        }
      }
      if (url.hostname.toLowerCase() === 'github.com') {
        const parts = url.pathname.split('/').filter(Boolean);
        if (parts[0]?.toLowerCase() === plugin.source.owner?.toLowerCase() && parts[1]?.toLowerCase() === plugin.source.repo?.toLowerCase() && parts[2] === 'blob') {
          return parts.slice(4).join('/');
        }
      }
    } catch { return ''; }
    return '';
  }
  const safe = raw.replace(/^\.\//, '').replace(/\\/g, '/');
  if (!safe || safe.startsWith('/') || safe.split('/').some((part) => !part || part === '.' || part === '..')) return '';
  return safe;
}

async function readOfficialIcon(plugin: PluginCatalogEntry, fetcher: PluginFetch) {
  if (plugin.source.kind !== 'github' || !plugin.source.owner || !plugin.source.repo || !plugin.source.path) return null;
  const manifest = await fetchOfficialPluginManifest(plugin, fetcher);
  if (!manifest) return null;
  const request = async (filePath: string) => {
    const url = sourceRawUrl(plugin, filePath);
    if (!url) return null;
    const response = await fetcher(url, { headers: { accept: 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml', 'user-agent': 'sanmao-ai-plugin-market' }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000) });
    return response.ok ? response : null;
  };
  const ui = record(manifest.interface);
  const logo = safeManifestIcon(ui?.logoDark, plugin) || safeManifestIcon(ui?.logo, plugin)
    || safeManifestIcon(ui?.composerIcon, plugin) || safeManifestIcon(ui?.icon, plugin)
    || safeManifestIcon(manifest.logo, plugin) || safeManifestIcon(manifest.icon, plugin);
  if (!logo) return null;
  const image = await request(logo);
  if (!image) return null;
  const contentType = (image.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml'].includes(contentType)) return null;
  const imageBytes = await boundedBody(image, MAX_PLUGIN_ICON_BYTES);
  return imageBytes?.byteLength ? { bytes: new Uint8Array(imageBytes), contentType } : null;
}

export async function loadOfficialPluginIcon(plugin: PluginCatalogEntry, fetcher: PluginFetch = pluginFetch) {
  const cached = iconCache.get(plugin.id);
  if (cached && cached.expiresAt > Date.now()) return cached.result;
  const result = await readOfficialIcon(plugin, fetcher).catch(() => null);
  iconCache.set(plugin.id, { result, expiresAt: Date.now() + (result ? ICON_CACHE_TTL_MS : 60_000) });
  return result;
}

export function pluginCapabilityLabel(value: PluginComponentKind) {
  return ({ skills: 'Skills', 'remote-mcp': 'Remote MCP', 'host-app': '宿主连接器', 'local-runtime': '本机运行时', hooks: 'Hooks', agents: 'Agents', commands: 'Commands' } as const)[value];
}

export function pluginFormatLabel(value: PluginManifestFormat) {
  return ({ codex: 'Codex', claude: 'Claude', portable: 'Portable', unknown: '通用' } as const)[value];
}


