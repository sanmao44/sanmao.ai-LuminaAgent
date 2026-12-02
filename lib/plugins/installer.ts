import { isIP } from 'node:net';
import { unzipSync, type UnzipFileInfo } from 'fflate';
import { pluginFetch } from '@/lib/plugins/fetch';
import { installSkillFromDocument, isSkillTextPath, normalizeSkillFilePath } from '@/lib/skills';
import { remoteCatalogEntries } from '@/lib/mcp/catalog';
import { upsertMcpServer } from '@/lib/mcp/store';
import type { PluginCatalogEntry, PluginComponentKind, PluginInstallResult, PluginSourceDescriptor } from '@/packages/contracts/plugin';

const MAX_DOWNLOAD_BYTES = 24 * 1024 * 1024;
const MAX_ARCHIVE_FILES = 1400;
const MAX_ARCHIVE_UNPACKED_BYTES = 48 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 30_000;
const GITHUB_API_TIMEOUT_MS = 20_000;
const GITHUB_API_BASE = 'https://api.github.com';
const GITHUB_TREE_MAX_BYTES = 8 * 1024 * 1024;
const MAX_GITHUB_TREE_ENTRIES = 50_000;
const GITHUB_TREE_CACHE_TTL_MS = 5 * 60_000;
const githubTreeCache = new Map<string, { files: readonly { path: string; size: number }[]; expiresAt: number }>();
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

async function readBounded(response: Response, maxBytes: number) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('下载响应没有可读取的内容');
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel('payload size limit exceeded').catch(() => undefined);
        throw new Error(`内容超过 ${Math.floor(maxBytes / (1024 * 1024))}MB 安全上限`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
}

async function readResponseBounded(response: Response, maxBytes: number) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('下载响应没有可读取的内容');
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel('payload size limit exceeded').catch(() => undefined);
        throw new Error(`内容超过 ${Math.floor(maxBytes / (1024 * 1024))}MB 安全上限`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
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

function githubRawUrl(owner: string, repo: string, ref: string, filePath: string) {
  const segments = [owner, repo, ...ref.split('/'), ...filePath.split('/')].map(encodeURIComponent);
  return `https://raw.githubusercontent.com/${segments.join('/')}`;
}

type GitHubTreeFile = { path: string; size: number };

function readTreeFiles(entries: unknown[], includeMode: boolean): GitHubTreeFile[] {
  if (entries.length > MAX_GITHUB_TREE_ENTRIES) throw new Error('GitHub 插件仓库目录超过 50000 项安全上限');
  return entries.flatMap((value) => {
    const entry = record(value);
    if (!entry || (includeMode && entry.type !== 'blob')) return [];
    if (includeMode && entry.mode !== '100644' && entry.mode !== '100755') return [];
    const rawPath = typeof entry.path === 'string' ? entry.path : typeof entry.name === 'string' ? entry.name : '';
    const path = safePath(rawPath.replace(/^\/+/, ''));
    const size = Number(entry.size);
    return path && Number.isSafeInteger(size) && size >= 0 ? [{ path, size }] : [];
  });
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

async function downloadRawGitHubFile(owner: string, repo: string, ref: string, path: string, declaredSize: number, signal?: AbortSignal) {
  if (declaredSize < 0 || declaredSize > MAX_DOWNLOAD_BYTES) throw new Error(`插件文件 ${path} 超过单文件安全上限`);
  const url = githubRawUrl(owner, repo, ref, path);
  const response = await pluginFetch(url, {
    headers: { accept: 'application/octet-stream', 'user-agent': 'sanmao-ai-plugin-market' },
    cache: 'no-store', redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]) : AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`插件文件下载失败（HTTP ${response.status}）：${path}`);
  const parsed = new URL(response.url || url);
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'raw.githubusercontent.com') throw new Error('插件文件来源不可信');
  const data = await readResponseBounded(response, MAX_DOWNLOAD_BYTES);
  if (declaredSize > 0 && data.byteLength !== declaredSize) throw new Error(`插件文件大小与 GitHub 清单不符：${path}`);
  return data;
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
  return readTreeFiles(root.files, false);
}

async function downloadGitHubSubdirectoryFromContents(owner: string, repo: string, ref: string, selectedPath: string, signal?: AbortSignal): Promise<GitHubTreeFile[]> {
  const encodedPath = selectedPath.split('/').map(encodeURIComponent).join('/');
  const contentsUrl = new URL(`${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}`);
  contentsUrl.searchParams.set('ref', ref);
  const payload = JSON.parse((await githubRequest(contentsUrl.toString(), GITHUB_TREE_MAX_BYTES, GITHUB_API_TIMEOUT_MS, signal)).toString('utf8')) as unknown;
  const entries = Array.isArray(payload) ? payload : [payload];
  if (!entries.length || entries.length > MAX_GITHUB_TREE_ENTRIES) throw new Error('GitHub 未返回有效的插件目录清单');

  const directFiles: GitHubTreeFile[] = [];
  const directories: Array<{ path: string; sha: string }> = [];
  for (const value of entries) {
    const entry = record(value);
    if (!entry) continue;
    const path = safePath(typeof entry.path === 'string' ? entry.path : '');
    if (!path || (path !== selectedPath && !path.startsWith(`${selectedPath}/`))) continue;
    if (entry.type === 'file' && entry.mode !== '120000' && entry.mode !== '160000') {
      const size = Number(entry.size);
      if (Number.isSafeInteger(size) && size >= 0) directFiles.push({ path, size });
    } else if (entry.type === 'dir' && typeof entry.sha === 'string' && /^[a-f\d]{40}$/i.test(entry.sha)) {
      directories.push({ path, sha: entry.sha });
    }
  }
  if (directories.length > 64) throw new Error('插件目录子目录过多，超过 64 项定向读取安全上限');

  const nestedFiles: GitHubTreeFile[] = [];
  for (let offset = 0; offset < directories.length; offset += 6) {
    const batch = directories.slice(offset, offset + 6);
    const trees = await Promise.all(batch.map(async (directory) => {
      const treeBytes = await githubRequest(githubTreeUrl(owner, repo, directory.sha), GITHUB_TREE_MAX_BYTES, GITHUB_API_TIMEOUT_MS, signal);
      const tree = record(JSON.parse(treeBytes.toString('utf8')));
      if (!Array.isArray(tree?.tree) || tree.truncated === true) throw new Error(`GitHub 插件子目录文件树不完整：${directory.path}`);
      return readTreeFiles(tree.tree, true).map((file) => ({ ...file, path: `${directory.path}/${file.path}` }));
    }));
    nestedFiles.push(...trees.flat());
    if (directFiles.length + nestedFiles.length > MAX_GITHUB_TREE_ENTRIES) throw new Error('GitHub 插件目录超过 50000 项安全上限');
  }
  return [...directFiles, ...nestedFiles];
}
async function downloadGitHubSubdirectory(source: PluginSourceDescriptor, signal?: AbortSignal): Promise<ArchiveFile[]> {
  if (source.kind !== 'github' || !source.owner || !source.repo || !source.path) throw new Error('插件来源目录不完整');
  const owner = source.owner;
  const repo = source.repo;
  const selectedPath = safePath(source.path);
  if (!selectedPath) throw new Error('插件来源目录路径无效');
  let ref = source.sha || source.ref || '';
  if (!ref || ref === 'HEAD') {
    const metadata = JSON.parse((await githubRequest(GITHUB_API_BASE + '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo), 1024 * 1024, GITHUB_API_TIMEOUT_MS, signal)).toString('utf8')) as { default_branch?: unknown };
    ref = text(metadata.default_branch, 200);
    if (!ref) throw new Error('GitHub 插件仓库没有可识别的默认分支');
  }
  const cacheKey = owner.toLowerCase() + '/' + repo.toLowerCase() + '/' + ref;
  const cached = githubTreeCache.get(cacheKey);
  let repoFiles = cached && cached.expiresAt > Date.now() ? [...cached.files] : [];
  let completeGitHubTree = Boolean(repoFiles.length);
  if (!repoFiles.length) {
    try {
      const payload = await githubRequest(githubTreeUrl(owner, repo, ref), GITHUB_TREE_MAX_BYTES, GITHUB_API_TIMEOUT_MS, signal);
      const tree = record(JSON.parse(payload.toString('utf8')));
      if (!Array.isArray(tree?.tree) || tree.truncated === true) throw new Error('GitHub 文件树不完整');
      repoFiles = readTreeFiles(tree.tree, true);
      completeGitHubTree = true;
    } catch (githubFailure) {
      try {
        repoFiles = await downloadJsDelivrFileList(owner, repo, ref, signal);
      } catch (fallbackFailure) {
        const first = githubFailure instanceof Error ? githubFailure.message : 'GitHub 目录读取失败';
        const second = fallbackFailure instanceof Error ? fallbackFailure.message : '备用目录读取失败';
        throw new Error(first + '；' + second);
      }
    }
    if (!repoFiles.length) throw new Error('GitHub 插件仓库没有可读取的常规文件');
    // jsDelivr's flat endpoint can lag or omit files. Never cache its partial inventory.
    if (completeGitHubTree) {
      githubTreeCache.set(cacheKey, { files: repoFiles, expiresAt: Date.now() + GITHUB_TREE_CACHE_TTL_MS });
      while (githubTreeCache.size > 32) githubTreeCache.delete(githubTreeCache.keys().next().value!);
    }
  }
  let files = selectSafePluginFiles(repoFiles, selectedPath);
  if (!files.length && !completeGitHubTree) {
    try {
      const targetedFiles = await downloadGitHubSubdirectoryFromContents(owner, repo, ref, selectedPath, signal);
      files = selectSafePluginFiles(targetedFiles, selectedPath);
    } catch (error) {
      const reason = error instanceof Error ? error.message : '未知错误';
      throw new Error(`备用目录未包含 ${selectedPath}；GitHub 定向读取 ${owner}/${repo}@${ref} 失败：${reason}`);
    }
  }
  if (!files.length) throw new Error(`插件目录 ${selectedPath}（${owner}/${repo}@${ref}）没有可导入文件，或来源路径已失效`);
  const downloaded: ArchiveFile[] = [];
  for (let offset = 0; offset < files.length; offset += 6) {
    const batch = files.slice(offset, offset + 6);
    const values = await Promise.all(batch.map(async (file) => ({
      path: file.path,
      data: await downloadRawGitHubFile(owner, repo, ref, file.path, file.size, signal),
    })));
    downloaded.push(...values);
  }
  return downloaded;
}

function githubRepositoryParts(value: string) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'github.com') return null;
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return null;
    return { owner: parts[0], repo: parts[1].replace(/\.git$/i, '') };
  } catch {
    return null;
  }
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
  const roots = [manifestPath];
  for (const value of declared) {
    const resolved = safePath([packageRoot, value].filter(Boolean).join('/'));
    if (resolved) roots.push(resolved);
  }
  if (!declared.length) {
    const skillPrefix = packageRoot ? packageRoot + '/' : '';
    roots.push(...[manifestPath].filter(Boolean));
    return { packageRoot, roots: [...new Set(roots)], skillPrefix };
  }
  return { packageRoot, roots: [...new Set(roots)], skillPrefix: packageRoot ? packageRoot + '/' : '' };
}

async function downloadGitHubRepositoryPlugin(plugin: PluginCatalogEntry, signal?: AbortSignal) {
  const repository = githubRepositoryParts(plugin.repositoryUrl || plugin.homepage || '');
  if (!repository) throw new Error('插件没有可回读的 GitHub 发布仓库');
  const refs = [...new Set([plugin.source.ref || 'main', 'main', 'master'])];
  let lastError: unknown;
  for (const ref of refs) {
    try {
      const inventory = await downloadJsDelivrFileList(repository.owner, repository.repo, ref, signal);
      const manifestPath = ['.codex-plugin/plugin.json', '.claude-plugin/plugin.json', 'plugin.json']
        .map((candidate) => safePath(candidate))
        .find((candidate) => inventory.some((file) => file.path === candidate));
      if (!manifestPath) throw new Error('发布仓库没有可识别的插件清单');
      const manifestFile = inventory.find((file) => file.path === manifestPath)!;
      const manifestBytes = await downloadRawGitHubFile(repository.owner, repository.repo, ref, manifestPath, manifestFile.size, signal);
      const manifest = parseJson(manifestBytes, manifestPath);
      const { roots } = repositoryManifestRoots(manifest, manifestPath);
      const files = selectSafePluginFilesByRoots(inventory, roots);
      if (!files.some((file) => file.path === manifestPath)) throw new Error('发布仓库清单不在可导入文件范围内');
      const downloaded: ArchiveFile[] = [];
      for (let offset = 0; offset < files.length; offset += 6) {
        const batch = files.slice(offset, offset + 6);
        const values = await Promise.all(batch.map(async (file) => ({
          path: file.path,
          data: file.path === manifestPath ? manifestBytes : await downloadRawGitHubFile(repository.owner, repository.repo, ref, file.path, file.size, signal),
        })));
        downloaded.push(...values);
      }
      return { source: { kind: 'github' as const, url: `https://github.com/${repository.owner}/${repository.repo}`, owner: repository.owner, repo: repository.repo, ref }, files: downloaded };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('发布仓库读取失败');
}

function canFallbackToRepository(plugin: PluginCatalogEntry, error: unknown) {
  if (plugin.source.kind !== 'github' || !plugin.repositoryUrl) return false;
  const repository = githubRepositoryParts(plugin.repositoryUrl);
  if (!repository || repository.owner.toLowerCase() === plugin.source.owner?.toLowerCase() && repository.repo.toLowerCase() === plugin.source.repo?.toLowerCase()) return false;
  const message = error instanceof Error ? error.message : String(error);
  return /没有可导入文件|来源路径已失效|备用目录|GitHub .*目录|GitHub .*文件树|jsDelivr|插件清单/.test(message);
}

async function downloadPlugin(source: PluginSourceDescriptor, signal?: AbortSignal): Promise<ArchiveFile[]> {
  if (signal?.aborted) throw signal.reason || new Error('插件安装已取消');
  if (source.path) return downloadGitHubSubdirectory(source, signal);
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
  const documentPath = `${root ? root + '/' : ''}skill.md`.toLowerCase();
  const document = pkg.files.find((file) => file.path.toLowerCase() === documentPath);
  if (!document) throw new Error(`技能目录 ${root} 缺少 SKILL.md`);
  const files = pkg.files.flatMap((file) => {
    if (!file.path.startsWith(root + '/') || file.path.toLowerCase() === `${root}/skill.md`.toLowerCase()) return [];
    const relative = normalizeSkillFilePath(file.path.slice(root.length + 1));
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

async function installPluginFiles(plugin: PluginCatalogEntry, files: readonly ArchiveFile[], options: { overwrite?: boolean; allowSkillOnly?: boolean } = {}): Promise<PluginInstallResult> {
  const pkg = findPluginPackage(files, plugin.source, { allowSkillOnly: options.allowSkillOnly });
  const sourceUrl = plugin.repositoryUrl || plugin.source.url || '';
  const installedSkills: string[] = [];
  const installedCommands: Array<{ name: string; trigger: string }> = [];
  const installedMcpServers: string[] = [];
  const skipped: Array<{ component: PluginComponentKind; reason: string }> = [];
  const warnings: string[] = [];
  const roots = skillRoots(pkg);
  for (const root of roots) {
    try {
      const parsed = skillFiles(pkg, root);
      const skill = installSkillFromDocument({ text: parsed.document, description: plugin.description, tags: pluginSkillTags(plugin), files: parsed.files, source: 'zip', sourceUrl, sourceDir: relativeTo(root, pkg.root), installer: { kind: 'import', detail: `${plugin.displayName}（${pkg.manifestFormat} 插件）` }, pending: true, overwrite: options.overwrite === true });
      installedSkills.push(skill.name);
    } catch (error) {
      warnings.push(`技能 ${relativeTo(root, pkg.root)} 安装失败：${error instanceof Error ? error.message : '未知错误'}`);
    }
  }

  const availableCommands = commandFiles(pkg);
  for (const file of availableCommands.slice(0, 100)) {
    try {
      const command = commandDetails(plugin, pkg, file);
      const skill = installSkillFromDocument({
        text: command.text,
        name: command.name,
        description: plugin.description,
        tags: [command.trigger, ...pluginSkillTags(plugin)],
        source: 'zip',
        sourceUrl,
        sourceDir: relativeTo(file.path, pkg.root),
        installer: { kind: 'import', detail: `${plugin.displayName}（${pkg.manifestFormat} 命令转 Skill）` },
        pending: true,
        overwrite: options.overwrite === true,
      });
      installedCommands.push({ name: skill.name, trigger: command.trigger });
    } catch (error) {
      warnings.push(`命令 ${relativeTo(file.path, pkg.root)} 转换失败：${error instanceof Error ? error.message : '未知错误'}`);
    }
  }
  if (availableCommands.length > 100) warnings.push(`插件包含 ${availableCommands.length} 个命令，本次最多转换前 100 个。`);

  const mcpCandidates = [
    ...manifestMcpServers(pkg),
    ...mcpConfigFiles(pkg).flatMap((file) => {
      try { return extractMcpServers(file.data, file.path); }
      catch (error) { warnings.push(`MCP 配置 ${file.path} 解析失败：${error instanceof Error ? error.message : '未知错误'}`); return []; }
    }),
  ];
  const seenMcp = new Set<string>();
  for (const server of mcpCandidates) {
    const identity = server.name.toLowerCase();
    if (seenMcp.has(identity)) continue;
    seenMcp.add(identity);
    const url = mcpUrl(server.value);
    if (!url) {
      skipped.push({ component: 'local-runtime', reason: `MCP ${server.name} 不是可安全导入的公开 HTTPS 服务；不会从插件包启动本机命令，也不会保存本机/内网地址。` });
      continue;
    }
    try {
      const curatedRemote = remoteCatalogEntries().find((entry) => entry.url === url);
      const saved = upsertMcpServer({
        name: `${plugin.displayName} · ${server.name}`,
        url,
        ...(curatedRemote ? { catalogId: curatedRemote.id } : {}),
        networkPolicy: 'public-https-only',
        enabled: false,
        allowWrite: false,
        lazy: true,
      }, { allowPublicRemote: true, ...(curatedRemote ? { allowCatalogId: true } : {}) });
      installedMcpServers.push(saved.name);
      if (mcpOAuthConfigured(server.value)) {
        warnings.push(`MCP ${server.name} 需要交互式 OAuth，但 SANMAO 目前尚不支持该授权流程；连接保持关闭。若服务同时支持静态 API Token，可在 MCP 面板单独配置，否则暂不能连接。`);
      } else if (mcpCredentialsConfigured(server.value)) {
        warnings.push(`MCP ${server.name} 的凭据未从插件包导入，连接保持关闭；请在 MCP 面板单独配置。`);
      }
    } catch (error) {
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
  }, supported, unsupported);
  return { plugin: actualPlugin, installedSkills, installedCommands, installedMcpServers, skipped, warnings };
}

export async function installPluginArchive(plugin: PluginCatalogEntry, archive: Uint8Array, options: { overwrite?: boolean; allowSkillOnly?: boolean } = {}): Promise<PluginInstallResult> {
  return installPluginFiles(plugin, unpack(archive), options);
}

export async function installPluginFromCatalogEntry(plugin: PluginCatalogEntry, options: { signal?: AbortSignal; overwrite?: boolean } = {}): Promise<PluginInstallResult> {
  try {
    return installPluginFiles(plugin, await downloadPlugin(plugin.source, options.signal), options);
  } catch (error) {
    if (!canFallbackToRepository(plugin, error)) throw error;
    const fallback = await downloadGitHubRepositoryPlugin(plugin, options.signal);
    return installPluginFiles({ ...plugin, source: fallback.source }, fallback.files, options);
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
