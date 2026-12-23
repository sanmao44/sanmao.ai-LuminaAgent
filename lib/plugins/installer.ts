import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { unzipSync, type UnzipFileInfo } from 'fflate';
import { pluginFetch, readResponseBounded } from '@/lib/plugins/fetch';
import { downloadGitHubSubtreeArchive, GITHUB_COMMIT_ID } from '@/lib/plugins/github-archive';
import { downloadGitHubPluginSubtree } from '@/lib/plugins/github-git';
import { installSkillFromDocument, isSkillTextPath, listSkills, normalizeSkillFilePath, parseSkillDocument } from '@/lib/skills';
import { remoteCatalogEntries } from '@/lib/mcp/catalog';
import { listMcpServers, upsertMcpServer } from '@/lib/mcp/store';
import { pluginInstallationIdentity, pluginPublisherRepository, pluginSourceUrl } from './identity';
import { matchesPluginInstallation } from '@/packages/contracts/plugin';
import type { PluginCatalogEntry, PluginComponentKind, PluginInstallResult, PluginOrigin, PluginSourceDescriptor } from '@/packages/contracts/plugin';

const MAX_DOWNLOAD_BYTES = 24 * 1024 * 1024;
const MAX_ARCHIVE_FILES = 1400;
const MAX_ARCHIVE_UNPACKED_BYTES = 48 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 30_000;
const GITHUB_API_TIMEOUT_MS = 20_000;
const GITHUB_API_BASE = 'https://api.github.com';
const GITHUB_TREE_MAX_BYTES = 8 * 1024 * 1024;
const MAX_GITHUB_TREE_ENTRIES = 50_000;
const ALLOWED_DOWNLOAD_HOSTS = new Set(['codeload.github.com', 'github.com']);

type ArchiveFile = { path: string; data: Uint8Array };
type PluginPackage = {
  files: readonly ArchiveFile[];
  root: string;
  manifest: Record<string, unknown>;
  manifestFormat: 'codex' | 'claude' | 'portable';
};
type McpServerCandidate = { name: string; value: Record<string, unknown> };

function text(value: unknown, max = 500) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function safePath(value: string) {
  const normalized = value.replace(/\\/g, '/').replace(/^\/+/, '').split('/').filter((part) => part && part !== '.').join('/');
  if (!normalized || normalized.split('/').some((part) => part === '..' || part.includes('\0'))) return '';
  return normalized;
}

function archiveRootPrefix(paths: readonly string[]) {
  const first = paths[0]?.split('/')[0] || '';
  if (!first || !paths.every((item) => item === first || item.startsWith(first + '/'))) return '';
  return first + '/';
}

function stripRoot(value: string, prefix: string) {
  return prefix && value.startsWith(prefix) ? value.slice(prefix.length) : value;
}

function parseJson(data: Uint8Array, label: string) {
  try {
    const value = JSON.parse(Buffer.from(data).toString('utf8'));
    return record(value) || {};
  } catch (error) {
    throw new Error(`${label} 不是有效 JSON：${error instanceof Error ? error.message : '解析失败'}`);
  }
}

function githubArchiveUrl(source: PluginSourceDescriptor) {
  if (source.kind !== 'github' || !source.owner || !source.repo) throw new Error('这个插件没有可下载的 GitHub 来源');
  const ref = encodeURIComponent(source.sha || source.ref || 'HEAD');
  return `https://codeload.github.com/${encodeURIComponent(source.owner)}/${encodeURIComponent(source.repo)}/zip/${ref}`;
}

async function githubRequest(url: string, maxBytes: number, timeoutMs = GITHUB_API_TIMEOUT_MS, signal?: AbortSignal) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'api.github.com') throw new Error('插件来源不是 GitHub API');
  const response = await pluginFetch(url, {
    headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'sanmao-ai-plugin-market' },
    cache: 'no-store', redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`GitHub 插件源返回 HTTP ${response.status}`);
  const length = Number(response.headers.get('content-length') || 0);
  if (length > maxBytes) throw new Error('GitHub 插件源响应超过安全上限');
  return readResponseBounded(response, maxBytes);
}

function githubTreeUrl(owner: string, repo: string, ref: string) {
  return GITHUB_API_BASE + '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) + '/git/trees/' + encodeURIComponent(ref) + '?recursive=1';
}

type GitHubTreeFile = { path: string; size: number; digest: string; format: 'git-blob' | 'sha256' };
const BASE64_SHA256 = /^[A-Za-z0-9+/]{43}=$/;

function readTreeFiles(entries: unknown[], format: GitHubTreeFile['format']): GitHubTreeFile[] {
  if (entries.length > MAX_GITHUB_TREE_ENTRIES) throw new Error('GitHub 插件仓库目录超过 50000 项安全上限');
  return entries.flatMap((value) => {
    const entry = record(value);
    if (!entry) return [];
    const git = format === 'git-blob';
    if (git && (entry.type !== 'blob' || (entry.mode !== '100644' && entry.mode !== '100755'))) return [];
    const rawPath = git ? entry.path : entry.name;
    const path = typeof rawPath === 'string' ? safePath(rawPath) : '';
    if (!path) return [];
    const size = Number(entry.size);
    const digest = git ? entry.sha : entry.hash;
    if (!Number.isSafeInteger(size) || size < 0 || typeof digest !== 'string' || !(git ? GITHUB_COMMIT_ID : BASE64_SHA256).test(digest)) {
      throw new Error(`插件目录缺少文件大小或校验值：${path}`);
    }
    return [{ path, size, digest, format }];
  });
}

async function resolveGitHubCommit(owner: string, repo: string, ref: string, signal?: AbortSignal) {
  if (GITHUB_COMMIT_ID.test(ref)) return ref.toLowerCase();
  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(ref)}`;
  const payload = await githubRequest(url, GITHUB_TREE_MAX_BYTES, GITHUB_API_TIMEOUT_MS, signal);
  const sha = record(JSON.parse(payload.toString('utf8')))?.sha;
  if (typeof sha !== 'string' || !GITHUB_COMMIT_ID.test(sha)) throw new Error('GitHub 没有返回有效的提交版本');
  return sha.toLowerCase();
}

async function downloadGitHubTree(owner: string, repo: string, treeRef: string, signal?: AbortSignal) {
  const payload = await githubRequest(githubTreeUrl(owner, repo, treeRef), GITHUB_TREE_MAX_BYTES, GITHUB_API_TIMEOUT_MS, signal);
  const tree = record(JSON.parse(payload.toString('utf8')));
  if (!Array.isArray(tree?.tree) || tree.truncated === true) throw new Error('GitHub 插件文件树不完整');
  return readTreeFiles(tree.tree, 'git-blob');
}

function selectSafePluginFiles(files: readonly GitHubTreeFile[], selectedPath: string) {
  const prefix = selectedPath + '/';
  const selected = selectedPath ? files.filter((file) => file.path.startsWith(prefix)) : files;
  return validateSafePluginFiles(selected);
}

function validateSafePluginFiles(selected: readonly GitHubTreeFile[]) {
  let totalDeclared = 0;
  if (selected.length > MAX_ARCHIVE_FILES) throw new Error('插件目录文件数超过 1400 项安全上限');
  for (const file of selected) {
    if (file.size > MAX_DOWNLOAD_BYTES || totalDeclared + file.size > MAX_ARCHIVE_UNPACKED_BYTES) {
      throw new Error('插件目录未压缩总量超过 48MB 安全上限');
    }
    totalDeclared += file.size;
  }
  return selected;
}

function selectSafePluginFilesByRoots(files: readonly GitHubTreeFile[], roots: readonly string[]) {
  const normalizedRoots = [...new Set(roots.map((root) => safePath(root)).filter(Boolean))];
  const selected = files.filter((file) => normalizedRoots.some((root) => file.path === root || file.path.startsWith(root + '/')));
  return validateSafePluginFiles(selected);
}

function pluginDownloadError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

async function downloadGitHubFile(owner: string, repo: string, ref: string, file: GitHubTreeFile, signal?: AbortSignal) {
  const repository = [owner, repo].map(encodeURIComponent).join('/');
  const filePath = file.path.split('/').map(encodeURIComponent).join('/');
  const rawRef = ref.split('/').map(encodeURIComponent).join('/');
  const raw = `https://raw.githubusercontent.com/${repository}/${rawRef}/${filePath}`;
  const cdn = `https://cdn.jsdelivr.net/gh/${repository}@${encodeURIComponent(ref)}/${filePath}`;
  const urls = file.format === 'git-blob' ? [raw, cdn] : [cdn, raw];
  const failures: string[] = [];
  for (const url of urls) {
    signal?.throwIfAborted();
    const host = new URL(url).hostname;
    try {
      const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
      const response = await pluginFetch(url, {
        headers: { accept: 'application/octet-stream', 'user-agent': 'sanmao-ai-plugin-market' },
        cache: 'no-store', redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const finalUrl = new URL(response.url || url);
      if (finalUrl.protocol !== 'https:' || finalUrl.hostname !== host) throw new Error('插件文件来源不可信');
      const data = await readResponseBounded(response, MAX_DOWNLOAD_BYTES);
      if (data.byteLength !== file.size) throw new Error('文件大小与清单不符');
      const digest = file.format === 'git-blob'
        ? createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex')
        : createHash('sha256').update(data).digest('base64');
      if (digest !== (file.format === 'git-blob' ? file.digest.toLowerCase() : file.digest)) throw new Error('文件内容与清单校验值不符');
      return { path: file.path, data };
    } catch (error) {
      signal?.throwIfAborted();
      failures.push(`${host} ${pluginDownloadError(error)}`);
    }
  }
  throw new Error(`插件文件下载失败：${file.path}（${failures.join('；')}）`);
}

async function downloadGitHubFiles(owner: string, repo: string, ref: string, files: readonly GitHubTreeFile[], signal?: AbortSignal) {
  const downloaded: ArchiveFile[] = [];
  for (let offset = 0; offset < files.length; offset += 6) {
    const batch = files.slice(offset, offset + 6);
    downloaded.push(...await Promise.all(batch.map((file) => downloadGitHubFile(owner, repo, ref, file, signal))));
  }
  return downloaded;
}

async function downloadJsDelivrFileList(owner: string, repo: string, ref: string, signal?: AbortSignal) {
  const url = 'https://data.jsdelivr.com/v1/package/gh/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) + '@' + encodeURIComponent(ref) + '/flat';
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'data.jsdelivr.com') throw new Error('插件备用目录来源不可信');
  const response = await pluginFetch(url, {
    headers: { accept: 'application/json', 'user-agent': 'sanmao-ai-plugin-market' },
    cache: 'no-store', redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(GITHUB_API_TIMEOUT_MS)]) : AbortSignal.timeout(GITHUB_API_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error('jsDelivr 备用目录返回 HTTP ' + response.status);
  const payload = await readResponseBounded(response, GITHUB_TREE_MAX_BYTES);
  const root = record(JSON.parse(payload.toString('utf8')));
  if (!Array.isArray(root?.files)) throw new Error('jsDelivr 未返回完整文件目录');
  return readTreeFiles(root.files, 'sha256');
}

class GitHubSubdirectoryReadError extends Error {
  constructor(
    readonly owner: string,
    readonly repo: string,
    readonly ref: string,
    readonly selectedPath: string,
    githubError: unknown,
    mirrorError: unknown,
  ) {
    super(`无法读取 GitHub 插件目录 ${owner}/${repo}@${ref}/${selectedPath}：${pluginDownloadError(githubError)}；${pluginDownloadError(mirrorError)}`);
    this.name = 'GitHubSubdirectoryReadError';
  }
}

async function downloadGitHubSubdirectory(plugin: PluginCatalogEntry, signal?: AbortSignal) {
  const { source } = plugin;
  if (source.kind !== 'github' || !source.owner || !source.repo || !source.path) throw new Error('插件来源目录不完整');
  const { owner, repo } = source;
  const selectedPath = safePath(source.path);
  if (!selectedPath) throw new Error('插件来源目录路径无效');
  const ref = source.sha || source.ref || 'HEAD';
  let sha: string | undefined;
  let selected: readonly GitHubTreeFile[];
  try {
    sha = await resolveGitHubCommit(owner, repo, ref, signal);
    // GitHub accepts commit:path as a tree selector. The response SHA names the subtree.
    const tree = await downloadGitHubTree(owner, repo, `${sha}:${selectedPath}`, signal);
    selected = tree.map((file) => ({ ...file, path: `${selectedPath}/${file.path}` }));
    if (!selected.length) throw new Error('目录没有可导入文件');
  } catch (githubError) {
    signal?.throwIfAborted();
    try {
      const mirror = await downloadJsDelivrFileList(owner, repo, sha || ref, signal);
      selected = selectSafePluginFiles(mirror, selectedPath);
      if (!selected.length) throw new Error('备用目录未包含该插件');
    } catch (mirrorError) {
      signal?.throwIfAborted();
      throw new GitHubSubdirectoryReadError(owner, repo, sha || ref, selectedPath, githubError, mirrorError);
    }
  }
  const files = await downloadGitHubFiles(owner, repo, sha || ref, validateSafePluginFiles(selected), signal);
  return { source: sha ? { ...source, sha } : source, files };
}

function validateDownloadedPluginSubtree(
  plugin: PluginCatalogEntry,
  source: PluginSourceDescriptor,
  selectedPath: string,
  files: readonly ArchiveFile[],
  transport: string,
) {
  const pkg = findPluginPackage(files, source);
  if (pkg.root !== selectedPath || text(pkg.manifest.name).toLowerCase() !== plugin.name.toLowerCase()) {
    throw new Error(`${transport}的插件目录或名称与市场目录不符`);
  }
  if (plugin.version && text(pkg.manifest.version) !== plugin.version) {
    throw new Error(`${transport}插件版本与市场目录不符（市场 ${plugin.version}，来源 ${text(pkg.manifest.version, 80) || '未声明'}）`);
  }
}

async function downloadGitHubSubtreeFallback(
  plugin: PluginCatalogEntry,
  failure: GitHubSubdirectoryReadError,
  signal?: AbortSignal,
) {
  const { owner, repo, ref, selectedPath } = failure;
  const { source } = plugin;
  let downloaded: Awaited<ReturnType<typeof downloadGitHubPluginSubtree>>;
  try {
    downloaded = await downloadGitHubPluginSubtree(owner, repo, ref, selectedPath, {
      files: MAX_ARCHIVE_FILES, fileBytes: MAX_DOWNLOAD_BYTES, unpackedBytes: MAX_ARCHIVE_UNPACKED_BYTES,
    }, signal);
  } catch (gitError) {
    signal?.throwIfAborted();
    const gitMessage = pluginDownloadError(gitError);
    if (/轻量下载超时/u.test(gitMessage)) throw new Error(`GitHub 轻量回退失败：${gitMessage}`);
    try {
      const archive = await downloadGitHubSubtreeArchive(owner, repo, ref, selectedPath, {
        files: MAX_ARCHIVE_FILES, fileBytes: MAX_DOWNLOAD_BYTES, unpackedBytes: MAX_ARCHIVE_UNPACKED_BYTES,
      }, signal);
      const archiveSource = { ...source, sha: archive.sha };
      validateDownloadedPluginSubtree(plugin, archiveSource, selectedPath, archive.files, '官方归档');
      return { source: archiveSource, files: archive.files };
    } catch (archiveError) {
      signal?.throwIfAborted();
      throw new Error(`GitHub 轻量回退失败：${gitMessage}；官方归档回退失败：${pluginDownloadError(archiveError)}`);
    }
  }
  const gitSource = { ...source, sha: downloaded.sha };
  validateDownloadedPluginSubtree(plugin, gitSource, selectedPath, downloaded.files, 'GitHub 轻量下载');
  return { source: gitSource, files: downloaded.files };
}

function packageRootFromManifestPath(manifestPath: string) {
  const normalized = safePath(manifestPath);
  const separator = normalized.lastIndexOf('/');
  if (separator < 0) return '';
  const directory = normalized.slice(0, separator);
  const markerSeparator = directory.lastIndexOf('/');
  const marker = directory.slice(markerSeparator + 1);
  return /^(?:\.codex-plugin|\.claude-plugin)$/i.test(marker)
    ? markerSeparator < 0 ? '' : directory.slice(0, markerSeparator)
    : directory;
}

function repositoryManifestRoots(manifest: Record<string, unknown>, manifestPath: string) {
  const packageRoot = packageRootFromManifestPath(manifestPath);
  const declared = [
    ...declaredPaths(manifest.skills),
    ...declaredPaths(manifest.skill),
    ...declaredPaths(manifest.commands),
    ...declaredPaths(manifest.agents),
    ...declaredPaths(manifest.hooks),
    ...declaredPaths(manifest.mcpServers),
    ...declaredPaths(manifest.mcp),
  ];
  return [manifestPath, ...declared.map((value) => safePath([packageRoot, value].filter(Boolean).join('/'))).filter(Boolean)];
}

async function downloadGitHubRepositoryPlugin(plugin: PluginCatalogEntry, signal?: AbortSignal) {
  const repository = pluginPublisherRepository(plugin);
  if (!repository) throw new Error('插件没有可回读的 GitHub 发布仓库');
  const { owner, repo } = repository;
  const sha = await resolveGitHubCommit(owner, repo, 'HEAD', signal);
  const inventory = await downloadGitHubTree(owner, repo, sha, signal);
  const manifests = ['.codex-plugin/plugin.json', '.claude-plugin/plugin.json', 'plugin.json'];
  const manifestFile = manifests.map((path) => inventory.find((file) => file.path === path)).find((file) => file);
  if (!manifestFile) throw new Error('发布仓库没有可识别的插件清单');
  validateSafePluginFiles([manifestFile]);
  const manifestDownload = await downloadGitHubFile(owner, repo, sha, manifestFile, signal);
  const manifest = parseJson(manifestDownload.data, manifestFile.path);
  if (text(manifest.name).toLowerCase() !== plugin.name.toLowerCase()) throw new Error('发布仓库插件名称与市场目录不符');
  if (plugin.version && text(manifest.version) !== plugin.version) {
    throw new Error(`发布仓库插件版本与市场目录不符（市场 ${plugin.version}，发布仓库 ${text(manifest.version, 80) || '未声明'}）`);
  }
  const selected = selectSafePluginFilesByRoots(inventory, repositoryManifestRoots(manifest, manifestFile.path));
  const files = await downloadGitHubFiles(owner, repo, sha, selected.filter((file) => file.path !== manifestFile.path), signal);
  return { source: { kind: 'github' as const, url: `https://github.com/${owner}/${repo}`, owner, repo, sha }, files: [manifestDownload, ...files] };
}

function canFallbackToRepository(plugin: PluginCatalogEntry, error: unknown) {
  if (!pluginPublisherRepository(plugin)) return false;
  const message = pluginDownloadError(error);
  if (/HTTP (?:403|429)\b|rate limit exceeded/iu.test(message)) return false;
  return /无法读取 GitHub 插件目录|插件包缺少 .*plugin\.json/.test(message);
}

async function downloadPlugin(source: PluginSourceDescriptor, signal?: AbortSignal): Promise<ArchiveFile[]> {
  if (signal?.aborted) throw signal.reason || new Error('插件安装已取消');
  const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let url = githubArchiveUrl(source);
  for (let redirectCount = 0; redirectCount <= 3; redirectCount += 1) {
    const response = await pluginFetch(url, {
      headers: { accept: 'application/zip', 'user-agent': 'sanmao-ai-plugin-market' },
      cache: 'no-store', redirect: 'manual', signal: requestSignal,
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location || redirectCount === 3) throw new Error('插件包下载重定向无效或过多');
      const next = new URL(location, url);
      if (next.protocol !== 'https:' || !isAllowedDownloadHost(next.hostname)) throw new Error('插件包重定向目标不在 GitHub 下载域名中');
      url = next.toString();
      continue;
    }
    if (!response.ok) throw new Error(`插件包下载失败（HTTP ${response.status}）`);
    if (!isAllowedDownloadHost(new URL(response.url || url).hostname)) throw new Error('插件包下载来源不可信');
    const length = Number(response.headers.get('content-length') || 0);
    if (length > MAX_DOWNLOAD_BYTES) throw new Error('插件包超过 24MB 安全上限');
    return unpack(new Uint8Array(await readResponseBounded(response, MAX_DOWNLOAD_BYTES)));
  }
  throw new Error('插件包下载失败');
}

function isAllowedDownloadHost(hostname: string) {
  const host = hostname.toLowerCase();
  return ALLOWED_DOWNLOAD_HOSTS.has(host) || host.endsWith('.githubusercontent.com');
}

function unpack(data: Uint8Array) {
  if (data.byteLength > MAX_DOWNLOAD_BYTES) throw new Error('插件包超过 24MB 安全上限');
  let total = 0;
  let scannedFiles = 0;
  const unzipped = unzipSync(data, {
    filter: (file: UnzipFileInfo) => {
      const relative = safePath(file.name);
      if (!relative || file.name.endsWith('/')) return false;
      if (file.originalSize > MAX_DOWNLOAD_BYTES || total + file.originalSize > MAX_ARCHIVE_UNPACKED_BYTES) throw new Error('插件 ZIP 解压内容超过 48MB 安全上限，拒绝不完整导入');
      if (scannedFiles >= MAX_ARCHIVE_FILES) throw new Error('插件 ZIP 文件数超过 1400 项安全上限，拒绝不完整导入');
      scannedFiles += 1;
      total += file.originalSize;
      return true;
    },
  });
  const entries = Object.entries(unzipped).map(([rawPath, bytes]) => ({ path: safePath(rawPath), data: bytes })).filter((item) => item.path);
  const prefix = archiveRootPrefix(entries.map((entry) => entry.path));
  return entries.map((entry) => ({ ...entry, path: stripRoot(entry.path, prefix) }));
}

function manifestFiles(files: readonly ArchiveFile[], wantedPrefix: string) {
  const candidates = files.filter((file) => !wantedPrefix || file.path === wantedPrefix || file.path.startsWith(wantedPrefix + '/'));
  const scoped = candidates.length ? candidates : files;
  const markers = [
    { match: /(?:^|\/)\.codex-plugin\/plugin\.json$/i, format: 'codex' as const },
    { match: /(?:^|\/)\.claude-plugin\/plugin\.json$/i, format: 'claude' as const },
  ];
  const standard = markers.flatMap(({ match, format }) => scoped.filter((file) => match.test(file.path)).map((file) => ({ file, format })));
  const portable = scoped
    .filter((file) => /(?:^|\/)plugin\.json$/i.test(file.path) && !/(?:^|\/)\.(?:codex-plugin|claude-plugin)\/plugin\.json$/i.test(file.path))
    .map((file) => ({ file, format: 'portable' as const }));
  return [...standard, ...portable];
}

function findPluginPackage(files: readonly ArchiveFile[], source: PluginSourceDescriptor, options: { allowSkillOnly?: boolean } = {}): PluginPackage {
  const wantedPrefix = safePath(source.path || '').replace(/\/$/, '');
  const manifests = manifestFiles(files, wantedPrefix);
  if (manifests.length > 1) {
    const exact = manifests.filter(({ file }) => wantedPrefix && file.path.startsWith(wantedPrefix + '/'));
    if (exact.length === 1) manifests.splice(0, manifests.length, ...exact);
    else throw new Error('压缩包里包含多个插件清单；请为每个插件单独打包后再导入');
  }
  const selected = manifests[0];
  if (!selected) {
    if (!options.allowSkillOnly) throw new Error('插件包缺少 .codex-plugin/plugin.json、.claude-plugin/plugin.json 或 plugin.json');
    return { files, root: wantedPrefix, manifest: {}, manifestFormat: 'portable' };
  }
  const manifestSeparator = selected.file.path.lastIndexOf('/');
  const manifestDirectory = manifestSeparator < 0 ? '' : selected.file.path.slice(0, manifestSeparator);
  const root = selected.format === 'portable'
    ? manifestDirectory
    : (() => {
      const markerSeparator = manifestDirectory.lastIndexOf('/');
      const marker = manifestDirectory.slice(markerSeparator + 1);
      return /^\.(?:codex-plugin|claude-plugin)$/i.test(marker)
        ? markerSeparator < 0 ? '' : manifestDirectory.slice(0, markerSeparator)
        : manifestDirectory;
    })();
  return {
    files,
    root,
    manifest: parseJson(selected.file.data, selected.file.path),
    manifestFormat: selected.format,
  };
}

function underRoot(filePath: string, root: string) {
  return !root || filePath === root || filePath.startsWith(root + '/');
}

function relativeTo(filePath: string, root: string) {
  return root ? filePath.slice(root.length).replace(/^\//, '') : filePath;
}

function declaredPaths(value: unknown) {
  const values = typeof value === 'string' ? [value] : Array.isArray(value) ? value : record(value) ? [value] : [];
  return values.flatMap((item) => {
    const pathValue = typeof item === 'string' ? item : text(record(item)?.path);
    const normalized = safePath(pathValue);
    return normalized ? [normalized.replace(/\/$/, '')] : [];
  });
}

function skillRoots(pkg: PluginPackage) {
  const skillDocument = `${pkg.root ? pkg.root + '/' : ''}skill.md`.toLowerCase();
  const roots = pkg.files
    .filter((file) => underRoot(file.path, pkg.root) && (file.path.toLowerCase() === skillDocument || file.path.toLowerCase().endsWith('/skill.md')))
    .map((file) => file.path.toLowerCase() === skillDocument ? pkg.root : file.path.slice(0, -'skill.md'.length).replace(/\/$/, ''))
    .filter((root, index, all) => all.indexOf(root) === index)
    .sort((a, b) => a.localeCompare(b));
  const declared = declaredPaths(pkg.manifest.skills);
  if (!declared.length) return roots;
  return roots.filter((root) => {
    const relative = relativeTo(root, pkg.root);
    return declared.some((item) => relative === item || relative.startsWith(item + '/') || item.startsWith(relative + '/'));
  });
}

function commandFiles(pkg: PluginPackage) {
  const declared = declaredPaths(pkg.manifest.commands);
  return pkg.files
    .filter((file) => {
      if (!underRoot(file.path, pkg.root) || !/\.md$/i.test(file.path)) return false;
      const relative = relativeTo(file.path, pkg.root);
      if (/(?:^|\/)(?:readme|agents)\.md$/i.test(relative)) return false;
      if (declared.length) return declared.some((item) => relative === item || relative.startsWith(item + '/') || item.startsWith(relative));
      return /^commands\//i.test(relative);
    })
    .sort((left, right) => left.path.localeCompare(right.path));
}

function commandDetails(plugin: PluginCatalogEntry, pkg: PluginPackage, file: ArchiveFile) {
  const relative = relativeTo(file.path, pkg.root);
  const commandPath = relative.replace(/^commands\//i, '').replace(/\.md$/i, '') || relative.replace(/\.md$/i, '');
  const pluginName = text(pkg.manifest.name, 80) || plugin.name;
  const pluginSlug = pluginName.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'plugin';
  const commandSlug = commandPath.replace(/\\/g, '/').replace(/\//g, ':');
  const qualified = `/${pluginSlug}:${commandSlug}`;
  const short = `/${commandPath.split('/').pop() || 'command'}`;
  const trigger = qualified.length <= 24 ? qualified : short.slice(0, 24);
  const suffix = commandPath.slice(-56);
  const name = `${plugin.displayName.slice(0, Math.max(1, 80 - suffix.length - 3))} · ${suffix}`;
  const raw = Buffer.from(file.data).toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const frontmatter = /^---\n([\s\S]*?)\n---[ \t]*\n?/.exec(raw);
  const metadata = frontmatter?.[1] || '';
  const body = (frontmatter ? raw.slice(frontmatter[0].length) : raw).trim();
  const argumentHint = /^argument-hint\s*:\s*(.+)$/im.exec(metadata)?.[1]?.trim().replace(/^['"]|['"]$/g, '');
  const description = argumentHint
    ? `来自 ${plugin.displayName} 的插件命令 ${commandPath}；参数格式：${argumentHint}`
    : `来自 ${plugin.displayName} 的插件命令 ${commandPath}，已转换为可审核的 Skill 提示。`;
  const skillText = [
    `# ${plugin.displayName} · ${commandPath}`,
    `使用触发词 ${trigger} 调用此提示模板。${argumentHint ? ` 参数格式：${argumentHint}。` : ''}`,
    '将触发词后面的用户文本作为命令参数，并据此填写原提示中的 $ARGUMENTS、$1 等占位符。',
    '此内容只作为提示文本；不会执行原宿主的 Hooks、本机命令或插件脚本。',
    '## 插件命令提示',
    body,
  ].filter(Boolean).join('\n\n');
  return { name, trigger, description, text: skillText };
}

function skillFiles(pkg: PluginPackage, root: string) {
  const prefix = root ? `${root}/` : '';
  const document = pkg.files.find((file) => file.path.startsWith(prefix) && file.path.slice(prefix.length).toLowerCase() === 'skill.md');
  if (!document) throw new Error(`技能目录 ${root} 缺少 SKILL.md`);
  const files = pkg.files.flatMap((file) => {
    if (!file.path.startsWith(prefix) || file === document) return [];
    const relative = normalizeSkillFilePath(file.path.slice(prefix.length));
    if (!relative || relative.toLowerCase() === 'skill.md') return [];
    return [isSkillTextPath(relative) ? { path: relative, text: Buffer.from(file.data).toString('utf8') } : { path: relative, base64: Buffer.from(file.data).toString('base64') }];
  });
  return { document: Buffer.from(document.data).toString('utf8'), files };
}

function mcpConfigFiles(pkg: PluginPackage) {
  return pkg.files.filter((file) => underRoot(file.path, pkg.root) && /(?:^|\/)(?:\.mcp|mcp)\.json$/i.test(file.path));
}

function extractMcpServers(data: Uint8Array, label: string): McpServerCandidate[] {
  const root = parseJson(data, label);
  const container = record(root.mcpServers || root.servers || root);
  if (!container) return [];
  return Object.entries(container).flatMap(([name, value]) => {
    const entry = record(value);
    return entry ? [{ name: text(name, 80) || 'plugin-mcp', value: entry }] : [];
  });
}

function mcpOAuthConfigured(value: Record<string, unknown>) {
  return Boolean(value.oauth || value.oauth_resource || value.oauthResource || value.authorizationServer);
}

function mcpCredentialsConfigured(value: Record<string, unknown>) {
  if (record(value.headers) || record(value.env)) return true;
  return Object.keys(value).some((key) => /(?:auth|token|secret|api[_-]?key|credential)/i.test(key));
}

function manifestMcpServers(pkg: PluginPackage): McpServerCandidate[] {
  const value = pkg.manifest.mcpServers;
  const direct = record(value);
  if (direct) return Object.entries(direct).flatMap(([name, config]) => {
    const item = record(config);
    return item ? [{ name: text(name, 80) || 'plugin-mcp', value: item }] : [];
  });
  const pathValue = typeof value === 'string' ? safePath(value) : '';
  if (!pathValue) return [];
  const file = pkg.files.find((item) => underRoot(item.path, pkg.root) && relativeTo(item.path, pkg.root) === pathValue);
  return file ? extractMcpServers(file.data, file.path) : [];
}

function mcpUrl(value: Record<string, unknown>) {
  const raw = text(value.url || value.serverUrl || value.endpoint, 500);
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const ipVersion = isIP(host);
    if (ipVersion === 4) {
      const octets = host.split('.').map(Number);
      if (octets[0] === 0 || octets[0] === 10 || octets[0] === 127 || octets[0] >= 224
        || (octets[0] === 169 && octets[1] === 254) || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31)
        || (octets[0] === 192 && octets[1] === 168)) return '';
    }
    if (ipVersion === 6 && (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:'))) return '';
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return '';
    if ([...url.searchParams.keys()].some((key) => /token|secret|password|api[_-]?key|authorization/i.test(key))) return '';
    return url.toString();
  } catch { return ''; }
}

function declaredUnsupported(pkg: PluginPackage): PluginComponentKind[] {
  const result = new Set<PluginComponentKind>();
  const manifest = pkg.manifest;
  if (manifest.hooks || pkg.files.some((file) => underRoot(file.path, pkg.root) && /(?:^|\/)hooks\//i.test(file.path))) result.add('hooks');
  if (manifest.agents || pkg.files.some((file) => underRoot(file.path, pkg.root) && /(?:^|\/)agents\//i.test(file.path))) result.add('agents');
  if (manifest.commands || pkg.files.some((file) => underRoot(file.path, pkg.root) && /(?:^|\/)commands\//i.test(file.path))) result.add('commands');
  if (manifest.apps || manifest.connectors || pkg.files.some((file) => underRoot(file.path, pkg.root) && /(?:^|\/)com\.doubao\/app(?:\/|$)/i.test(file.path))) result.add('host-app');
  if (manifest.runtime === 'local' || pkg.files.some((file) => underRoot(file.path, pkg.root) && /(?:^|\/)com\.doubao\/cli\.json$/i.test(file.path)) || (manifestMcpServers(pkg).length > 0 && !manifestMcpServers(pkg).some((server) => mcpUrl(server.value)))) result.add('local-runtime');
  return [...result];
}

function pluginWithDetectedCapabilities(plugin: PluginCatalogEntry, supported: PluginComponentKind[], unsupported: PluginComponentKind[]) {
  const capabilities = [...new Set([...supported, ...unsupported])];
  return { ...plugin, capabilities, supportedCapabilities: supported, unsupportedCapabilities: unsupported };
}

const CATEGORY_SKILL_TAGS: Readonly<Record<string, readonly string[]>> = {
  '创意创作': ['视频', '动画', '剪辑', '字幕', '配音', '音频', '转场', '视觉'],
  '开发工具': ['开发', '代码', '编程', '软件', '工程'],
  '办公效率': ['办公', '文档', '效率', '协作'],
  '商业与运营': ['商业', '运营', '营销', '数据'],
  '教育科研': ['教育', '科研', '研究', '论文'],
  '安全': ['安全', '审计', '漏洞', '防护'],
};

function pluginSkillTags(plugin: PluginCatalogEntry) {
  const tags = new Set<string>([...(CATEGORY_SKILL_TAGS[plugin.category] || []), plugin.category, plugin.name, plugin.displayName]);
  for (const run of plugin.description.match(/[㐀-鿿豈-﫿]{2,}/gu) || []) {
    for (let index = 0; index + 2 <= run.length && tags.size < 12; index += 1) tags.add(run.slice(index, index + 2));
  }
  return [...tags].filter(Boolean).slice(0, 12);
}

function pluginArchiveContentDigest(files: readonly ArchiveFile[]) {
  const entries = files.map((file) => ({
    path: file.path,
    bytes: file.data.byteLength,
    sha256: createHash('sha256').update(file.data).digest('hex'),
  })).sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
  return createHash('sha256').update(JSON.stringify(entries)).digest('hex');
}

function makePluginOrigin(plugin: PluginCatalogEntry, format: PluginOrigin['format'], key: string): PluginOrigin {
  return {
    key,
    pluginId: plugin.id,
    marketplace: plugin.marketplace,
    name: text(plugin.displayName, 120) || text(plugin.name, 120),
    format,
    ...(pluginSourceUrl(plugin) ? { sourceUrl: pluginSourceUrl(plugin) } : {}),
    ...(plugin.author ? { author: plugin.author } : {}),
    ...(plugin.description ? { description: plugin.description } : {}),
    ...(plugin.iconUrl ? { iconUrl: plugin.iconUrl } : {}),
  };
}

type PluginFileInstallOptions = { overwrite?: boolean; allowSkillOnly?: boolean; packageDigest?: string; catalogEntry?: PluginCatalogEntry };

async function installPluginFiles(plugin: PluginCatalogEntry, files: readonly ArchiveFile[], options: PluginFileInstallOptions = {}): Promise<PluginInstallResult> {
  const pkg = findPluginPackage(files, plugin.source, { allowSkillOnly: options.allowSkillOnly });
  const sourceUrl = plugin.repositoryUrl || plugin.source.url || '';
  const catalogEntry = options.catalogEntry || plugin;
  const identity = pluginInstallationIdentity(catalogEntry, options.packageDigest);
  const existingSkills = listSkills();
  const legacyOrigin = identity.legacyPublisherKey && [...existingSkills, ...listMcpServers()]
    .find(({ pluginOrigin }) => pluginOrigin?.key === identity.legacyPublisherKey
      && matchesPluginInstallation(pluginOrigin, identity, catalogEntry.id))?.pluginOrigin;
  const pluginOrigin = makePluginOrigin(catalogEntry, pkg.manifestFormat, legacyOrigin ? legacyOrigin.key : identity.key);
  pluginOrigin.name = text(pkg.manifest.displayName, 120) || text(pkg.manifest.name, 120) || pluginOrigin.name;
  function existingComponent(componentId: string) {
    return existingSkills.find((skill) => skill.pluginOrigin?.componentId === componentId && skill.pluginOrigin.key === identity.key)
      || existingSkills.find((skill) => skill.pluginOrigin?.componentId === componentId && matchesPluginInstallation(skill.pluginOrigin, identity, catalogEntry.id));
  }
  const installedSkills: string[] = [];
  const installedCommands: Array<{ name: string; trigger: string }> = [];
  const installedMcpServers: string[] = [];
  const skipped: Array<{ component: PluginComponentKind; reason: string }> = [];
  const warnings: string[] = [];
  let incomplete = false;
  const roots = skillRoots(pkg);
  for (const root of roots) {
    const sourceDir = relativeTo(root, pkg.root);
    const componentId = `skill:${sourceDir}`;
    const skillOrigin = { ...pluginOrigin, componentId };
    const existing = existingComponent(componentId);
    try {
      const parsed = skillFiles(pkg, root);
      if (existing && (!options.overwrite || !existing.pending)) {
        installedSkills.push(existing.name);
        if (options.overwrite && !existing.pending) warnings.push(`技能 ${existing.name} 已审核启用；为避免覆盖已授权内容，本次保留原版本。`);
        continue;
      }
      const skill = installSkillFromDocument({ text: parsed.document, id: existing?.id, description: parseSkillDocument(parsed.document).description || plugin.description, tags: pluginSkillTags(plugin), files: parsed.files, source: 'zip', sourceUrl, sourceDir, pluginOrigin: { ...skillOrigin, key: existing?.pluginOrigin?.key || skillOrigin.key }, installer: { kind: 'import', detail: `${plugin.displayName}（${pkg.manifestFormat} 插件）` }, pending: true, overwrite: options.overwrite === true });
      installedSkills.push(skill.name);
      const existingIndex = existingSkills.findIndex((item) => item.id === skill.id);
      if (existingIndex >= 0) existingSkills[existingIndex] = skill;
      else existingSkills.push(skill);
    } catch (error) {
      incomplete = true;
      warnings.push(`技能 ${sourceDir} 安装失败：${error instanceof Error ? error.message : '未知错误'}`);
    }
  }

  const availableCommands = commandFiles(pkg);
  for (const file of availableCommands.slice(0, 100)) {
    try {
      const command = commandDetails(plugin, pkg, file);
      const sourceDir = relativeTo(file.path, pkg.root);
      const componentId = `command:${sourceDir}`;
      const skillOrigin = { ...pluginOrigin, componentId };
      const existing = existingComponent(componentId);
      if (existing && (!options.overwrite || !existing.pending)) {
        installedCommands.push({ name: existing.name, trigger: command.trigger });
        if (options.overwrite && !existing.pending) warnings.push(`命令技能 ${existing.name} 已审核启用；为避免覆盖已授权内容，本次保留原版本。`);
        continue;
      }
      const skill = installSkillFromDocument({
        text: command.text,
        id: existing?.id,
        name: command.name,
        description: plugin.description,
        tags: [command.trigger, ...pluginSkillTags(plugin)],
        source: 'zip',
        sourceUrl,
        sourceDir,
        pluginOrigin: { ...skillOrigin, key: existing?.pluginOrigin?.key || skillOrigin.key },
        installer: { kind: 'import', detail: `${plugin.displayName}（${pkg.manifestFormat} 命令转 Skill）` },
        pending: true,
        overwrite: options.overwrite === true,
      });
      installedCommands.push({ name: skill.name, trigger: command.trigger });
      const existingIndex = existingSkills.findIndex((item) => item.id === skill.id);
      if (existingIndex >= 0) existingSkills[existingIndex] = skill;
      else existingSkills.push(skill);
    } catch (error) {
      incomplete = true;
      warnings.push(`命令 ${relativeTo(file.path, pkg.root)} 转换失败：${error instanceof Error ? error.message : '未知错误'}`);
    }
  }
  if (availableCommands.length > 100) warnings.push(`插件包含 ${availableCommands.length} 个命令，本次最多转换前 100 个。`);

  const mcpCandidates = [
    ...manifestMcpServers(pkg),
    ...mcpConfigFiles(pkg).flatMap((file) => {
      try { return extractMcpServers(file.data, file.path); }
      catch (error) {
        incomplete = true;
        warnings.push(`MCP 配置 ${file.path} 解析失败：${error instanceof Error ? error.message : '未知错误'}`);
        return [];
      }
    }),
  ];
  const seenMcp = new Set<string>();
  for (const server of mcpCandidates) {
    if (seenMcp.has(server.name)) continue;
    seenMcp.add(server.name);
    const url = mcpUrl(server.value);
    if (!url) {
      skipped.push({ component: 'local-runtime', reason: `MCP ${server.name} 不是可安全导入的公开 HTTPS 服务；不会从插件包启动本机命令，也不会保存本机/内网地址。` });
      continue;
    }
    try {
      const curatedRemote = remoteCatalogEntries().find((entry) => new URL(entry.url).href === url);
      const saved = upsertMcpServer({
        name: `${plugin.displayName} · ${server.name}`,
        url,
        ...(curatedRemote ? { catalogId: curatedRemote.id } : {}),
        networkPolicy: 'public-https-only',
        enabled: false,
        allowWrite: false,
        lazy: true,
        pluginOrigin: { ...pluginOrigin, componentId: `mcp:${server.name}` },
      }, {
        allowPublicRemote: true,
        allowPluginOrigin: true,
        ...(identity.legacyPublisherKey ? { pluginInstallationIdentity: identity } : {}),
        ...(curatedRemote ? { allowCatalogId: true } : {}),
      });
      installedMcpServers.push(saved.name);
      if (!saved.enabled && !saved.headers && mcpOAuthConfigured(server.value)) {
        warnings.push(`MCP ${server.name} 需要交互式 OAuth，但 SANMAO 目前尚不支持该授权流程；连接保持关闭。若服务同时支持静态 API Token，可在 MCP 面板单独配置，否则暂不能连接。`);
      } else if (!saved.enabled && !saved.headers && mcpCredentialsConfigured(server.value)) {
        warnings.push(`MCP ${server.name} 的凭据未从插件包导入，连接保持关闭；请在 MCP 面板单独配置。`);
      }
    } catch (error) {
      incomplete = true;
      warnings.push(`MCP ${server.name} 配置失败：${error instanceof Error ? error.message : '未知错误'}`);
    }
  }

  const supported: PluginComponentKind[] = [];
  if (installedSkills.length || installedCommands.length) supported.push('skills');
  if (installedCommands.length) supported.push('commands');
  if (installedMcpServers.length) supported.push('remote-mcp');
  const unsupported = [...new Set([...plugin.unsupportedCapabilities, ...declaredUnsupported(pkg)])].filter((component) => !supported.includes(component));
  for (const component of unsupported) {
    const reason = component === 'host-app'
      ? '这是原宿主应用连接器，SANMAO 不会伪造 Codex、Claude 或豆包的专有连接能力。'
      : component === 'hooks'
        ? '插件声明了 Hooks；SANMAO 目前不执行第三方生命周期脚本，避免静默运行代码。'
        : component === 'local-runtime'
          ? '插件依赖本机运行时/命令；需在独立、受限的插件执行沙箱落地后才能启用。'
          : component === 'agents'
            ? '插件声明了专属 Agents；目前仅导入 Skills / Remote MCP，不会覆盖平台 Agent 配置。'
            : component === 'commands'
              ? '插件声明了斜杠命令；命令面板接入尚未实现，未将其伪装成可用。'
              : '当前安装器不支持该组件。';
    skipped.push({ component, reason });
  }
  if (roots.length && !installedSkills.length) skipped.push({ component: 'skills', reason: '发现 Skill 文件，但未能通过平台的技能内容校验或安装限制。' });
  if (!roots.length && pkg.manifest.skills) skipped.push({ component: 'skills', reason: '清单声明了 Skills，但插件包中没有找到对应的 SKILL.md。' });
  if (mcpCandidates.length && !installedMcpServers.length && !skipped.some((item) => item.component === 'local-runtime')) {
    skipped.push({ component: 'remote-mcp', reason: '插件声明了 MCP，但没有发现可安全接入的 Remote HTTPS endpoint。' });
  }

  const manifestName = text(pkg.manifest.name, 120);
  const actualPlugin = pluginWithDetectedCapabilities({
    ...plugin,
    ...(manifestName ? { name: manifestName, displayName: text(pkg.manifest.displayName, 120) || manifestName } : {}),
    format: pkg.manifestFormat,
    installationIdentity: identity,
  }, supported, unsupported);
  return { plugin: actualPlugin, installedSkills, installedCommands, installedMcpServers, skipped, warnings, ...(incomplete ? { incomplete } : {}) };
}

export async function installPluginArchive(plugin: PluginCatalogEntry, archive: Uint8Array, options: { overwrite?: boolean; allowSkillOnly?: boolean } = {}): Promise<PluginInstallResult> {
  const files = unpack(archive);
  const packageDigest = pluginArchiveContentDigest(files);
  return installPluginFiles(plugin, files, { ...options, packageDigest });
}

export async function installPluginFromCatalogEntry(plugin: PluginCatalogEntry, options: { signal?: AbortSignal; overwrite?: boolean } = {}): Promise<PluginInstallResult> {
  if (!plugin.source.path) return installPluginFiles(plugin, await downloadPlugin(plugin.source, options.signal), options);
  options.signal?.throwIfAborted();
  try {
    const downloaded = await downloadGitHubSubdirectory(plugin, options.signal);
    return await installPluginFiles({ ...plugin, source: downloaded.source }, downloaded.files, { ...options, catalogEntry: plugin });
  } catch (error) {
    options.signal?.throwIfAborted();
    let failure: unknown = error;
    if (error instanceof GitHubSubdirectoryReadError) {
      try {
        const fallback = await downloadGitHubSubtreeFallback(plugin, error, options.signal);
        return await installPluginFiles({ ...plugin, source: fallback.source }, fallback.files, { ...options, catalogEntry: plugin });
      } catch (fallbackError) {
        options.signal?.throwIfAborted();
        failure = new Error(`${pluginDownloadError(error)}；${pluginDownloadError(fallbackError)}`);
      }
    }
    if (!canFallbackToRepository(plugin, failure)) throw failure;
    try {
      const fallback = await downloadGitHubRepositoryPlugin(plugin, options.signal);
      return await installPluginFiles({ ...plugin, source: fallback.source }, fallback.files, { ...options, catalogEntry: plugin });
    } catch (fallbackError) {
      options.signal?.throwIfAborted();
      throw new Error(`${pluginDownloadError(failure)}；发布仓库回退失败：${pluginDownloadError(fallbackError)}`);
    }
  }
}

export function inspectPluginArchive(data: Uint8Array, source: PluginSourceDescriptor, options: { allowSkillOnly?: boolean } = {}) {
  const pkg = findPluginPackage(unpack(data), source, options);
  return {
    root: pkg.root,
    manifestFormat: pkg.manifestFormat,
    manifest: pkg.manifest,
    skills: skillRoots(pkg).map((root) => relativeTo(root, pkg.root)),
    mcpFiles: mcpConfigFiles(pkg).map((file) => relativeTo(file.path, pkg.root)),
  };
}
