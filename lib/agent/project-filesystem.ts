import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, realpath, stat, link, unlink } from 'node:fs/promises';
import path from 'node:path';
import type {
  AgentProjectArchiveFile,
  AgentProjectFilesystemPort,
  AgentProjectFilesystemRequest,
  AgentProjectFilesystemResult,
} from '@/packages/contracts/project-filesystem';
import { AGENT_PROJECT_DOWNLOAD_MAX_BYTES, AGENT_PROJECT_FILE_MAX_BYTES, AGENT_PROJECT_TREE_MAX_FILES, AGENT_PROJECT_TREE_MAX_TOTAL_BYTES } from '@/packages/contracts/project-filesystem';
import { ARCHIVE_MAX_BYTES, ARCHIVE_MAX_ENTRIES } from '@/lib/artifacts/limits';
import { filesystemApprovalReason, filesystemPathProblem, guardFilesystemCall } from '@/lib/mcp/filesystem-policy';
import { isPathInside } from '@/lib/mcp/filesystem-roots';
import { callFilesystemEdit } from '@/lib/mcp/filesystem-edit';
import { searchFilesystemText } from '@/lib/mcp/filesystem-search';
import { createPinnedPublicHttpsRequest } from '@/lib/mcp/public-remote';
import type { PinnedPublicHttpsRequestFactory } from '@/lib/mcp/public-remote';

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const MAX_LIST_ENTRIES = 200;
const MAX_READ_LINES = 400;
const SKIPPED_PROJECT_DIRECTORIES = new Set(['.git', 'node_modules', '.next', 'dist', 'build', 'coverage', '.turbo', 'vendor', '.venv', 'venv']);
const SKIPPED_ARCHIVE_DIRECTORIES = new Set(['.git', 'node_modules', '.next', 'coverage', '.turbo', 'vendor', '.venv', 'venv']);
const sha256 = (value: Uint8Array) => createHash('sha256').update(value).digest('hex');

export type AgentProjectFilesystemOptions = {
  listAuthorizedRoots: () => readonly string[];
  listAuthorizedWriteRoots: () => readonly string[];
  dataDir: string;
  requestPublicHttps?: PinnedPublicHttpsRequestFactory;
};

function result(operation: AgentProjectFilesystemRequest['operation'], text: string, extra: Partial<AgentProjectFilesystemResult> = {}): AgentProjectFilesystemResult {
  return { ok: false, operation, text, ...extra };
}

function relativePath(value: unknown, optional = false) {
  if (value === undefined && optional) return '.';
  if (typeof value !== 'string') throw new Error('项目路径必须是项目内相对路径。');
  const raw = value.trim();
  if ((!raw || raw === '.') && optional) return '.';
  if (!raw || raw.length > 1_024 || raw.includes('\0') || path.isAbsolute(raw) || /^[a-z]:/iu.test(raw)) {
    throw new Error('项目路径无效；请提供项目内相对路径。');
  }
  const segments = raw.split(/[\\/]+/u);
  if (segments.some((segment) => segment === '..' || segment === '.')) {
    throw new Error('项目路径不能包含 . 或 .. 路径跳转。');
  }
  return segments.join(path.sep);
}

function withinProject(directory: string, value: unknown, optional = false) {
  const relative = relativePath(value, optional);
  const target = path.resolve(directory, relative);
  if (!isPathInside(target, directory)) throw new Error('项目路径越界；本次没有访问文件。');
  return { relative, target };
}

async function validateProjectRoot(directory: string, roots: readonly string[]) {
  const resolved = await realpath(directory);
  const info = await stat(resolved);
  if (!info.isDirectory() || !roots.some((root) => isPathInside(resolved, root))) {
    throw new Error('当前项目目录没有有效的本地授权。');
  }
  const problem = filesystemPathProblem(resolved, { roots, dataDir: undefined });
  if (problem) throw new Error(problem);
  return resolved;
}

function scopeFor(directory: string, roots: readonly string[], writeRoots: readonly string[], dataDir: string, fullAccessWrite = false) {
  const authorized = roots.filter((root) => isPathInside(directory, root));
  const writable = writeRoots.filter((root) => isPathInside(directory, root));
  return { roots: authorized.length ? [directory] : [], writeRoots: writable.length || fullAccessWrite ? [directory] : [], dataDir };
}

async function isExactAuthorizedProjectRoot(directory: string, roots: readonly string[]) {
  for (const root of roots) {
    try {
      if (await realpath(root) === directory) return true;
    } catch {
      // Stale roots cannot authorize a write.
    }
  }
  return false;
}

async function checkedTarget(target: string, scope: ReturnType<typeof scopeFor>, write = false) {
  const guard = guardFilesystemCall({ path: target }, {
    ...scope,
    ...(write ? { toolName: 'write_file' } : {}),
  });
  if (!guard.ok) throw new Error(guard.error);
  const approval = filesystemApprovalReason(target, scope);
  if (approval) throw new Error(`${approval}；项目文件工具不会读取或修改敏感配置。`);
  const problem = filesystemPathProblem(target, scope);
  if (problem) throw new Error(problem);
  return target;
}

async function readText(target: string, scope: ReturnType<typeof scopeFor>) {
  await checkedTarget(target, scope);
  const info = await lstat(target);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('只支持读取普通文本文件，不跟随符号链接。');
  if (info.size > MAX_FILE_BYTES) throw new Error('文件超过 2 MB；请用项目终端运行有针对性的只读命令。');
  const handle = await open(target, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK));
  try {
    const current = await handle.stat();
    if (!current.isFile() || current.size > MAX_FILE_BYTES) throw new Error('文件状态变化或文件过大，未读取。');
    const bounded = Buffer.allocUnsafe(MAX_FILE_BYTES + 1);
    let length = 0;
    while (length < bounded.length) {
      const { bytesRead } = await handle.read(bounded, length, bounded.length - length, null);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > MAX_FILE_BYTES) throw new Error('文件超过 2 MB；请用项目终端运行有针对性的只读命令。');
    const bytes = bounded.subarray(0, length);
    const text = bytes.toString('utf8');
    if (text.includes('\0') || !Buffer.from(text, 'utf8').equals(bytes)) throw new Error('该文件不是有效 UTF-8 文本，未读取。');
    return text;
  } finally {
    await handle.close();
  }
}

async function listDirectory(target: string, relative: string, scope: ReturnType<typeof scopeFor>, maxEntries: number) {
  await checkedTarget(target, scope);
  const info = await lstat(target);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('list 操作的 path 必须是项目内普通文件夹。');
  const entries = await readdir(target, { withFileTypes: true });
  const safe = entries.filter((entry) => !entry.isSymbolicLink()
    && !SKIPPED_PROJECT_DIRECTORIES.has(entry.name.toLowerCase())
    && !filesystemPathProblem(path.join(target, entry.name), scope)
    && !filesystemApprovalReason(path.join(target, entry.name), scope))
    .sort((left, right) => Number(right.isDirectory()) - Number(left.isDirectory()) || left.name.localeCompare(right.name));
  const selected = safe.slice(0, maxEntries);
  const base = relative === '.' ? '' : relative.replace(/[\\/]+$/u, '') + '/';
  const lines = selected.map((entry) => `${entry.isDirectory() ? 'dir' : 'file'}\t${base}${entry.name}`);
  return { text: lines.join('\n') || '(空目录)', truncated: safe.length > selected.length };
}

async function createFile(target: string, relative: string, content: string, scope: ReturnType<typeof scopeFor>, signal?: AbortSignal) {
  if (Buffer.byteLength(content, 'utf8') > MAX_FILE_BYTES) throw new Error('新文件不能超过 2 MB。');
  if (content.includes('\0')) throw new Error('文本文件不能包含 NUL 字符。');
  await checkedTarget(target, scope, true);
  const parent = path.dirname(target);
  const parentInfo = await lstat(parent);
  if (!parentInfo.isDirectory() || parentInfo.isSymbolicLink()) throw new Error('只能在项目内已存在的普通目录创建文件。');
  if (await lstat(target).then(() => true, () => false)) throw new Error('目标文件已存在；为避免覆盖，请使用 edit 操作。');
  signal?.throwIfAborted();
  const bytes = Buffer.from(content, 'utf8');
  const temporary = path.join(parent, `.sanmao-agent-${randomUUID()}.tmp`);
  const handle = await open(temporary, 'wx', 0o600);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    signal?.throwIfAborted();
    await link(temporary, target);
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
  const saved = await readText(target, scope);
  if (sha256(Buffer.from(saved, 'utf8')) !== sha256(bytes)) throw new Error('文件已创建，但读回校验未通过。请检查文件，勿重复创建。');
  return { text: `已创建并读回校验 ${relative}（${bytes.length} 字节，SHA-256 ${sha256(bytes)}）。`, verified: true as const };
}

function safeDownloadName(url: URL) {
  let name = url.pathname.split('/').filter(Boolean).at(-1) || 'download';
  try { name = decodeURIComponent(name); } catch { /* Keep the encoded path component. */ }
  name = name.normalize('NFKC').replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/gu, '_').replace(/[. ]+$/u, '').trim();
  if (!name || name === '.' || name === '..') return 'download';
  return name.slice(0, 180);
}

async function downloadFile(input: {
  root: string;
  url: string;
  requestedPath?: string;
  scope: ReturnType<typeof scopeFor>;
  allowedUrls: readonly string[];
  requestPublicHttps?: PinnedPublicHttpsRequestFactory;
  signal?: AbortSignal;
}) {
  let url: URL;
  try { url = new URL(input.url); }
  catch { throw new Error('下载地址格式无效；本次没有访问网络。'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) {
    throw new Error('只允许无凭据、无片段的公开 HTTPS 文件地址。');
  }
  const allowed = new Set(input.allowedUrls.flatMap((candidate) => {
    try { const parsed = new URL(candidate); return parsed.toString() === url.toString() ? [parsed.toString()] : []; }
    catch { return []; }
  }));
  if (!allowed.has(url.toString())) throw new Error('该地址不是用户本轮明确提供的下载地址；本次没有访问网络。');
  const relative = relativePath(input.requestedPath || safeDownloadName(url));
  const target = path.resolve(input.root, relative);
  if (!isPathInside(target, input.root)) throw new Error('项目路径越界；本次没有写入文件。');
  await checkedTarget(target, input.scope, true);
  const parent = path.dirname(target);
  const parentInfo = await lstat(parent);
  if (!parentInfo.isDirectory() || parentInfo.isSymbolicLink()) throw new Error('下载目录必须是项目内已存在的普通目录。');
  if (await lstat(target).then(() => true, () => false)) throw new Error('目标文件已存在；为避免覆盖，未下载。');
  input.signal?.throwIfAborted();
  const signal = input.signal
    ? AbortSignal.any([input.signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)])
    : AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
  const request = await (input.requestPublicHttps || createPinnedPublicHttpsRequest)(url, { method: 'GET', signal, headers: { 'user-agent': 'SANMAO.AI project file downloader' } });
  const temporary = path.join(parent, `.sanmao-agent-${randomUUID()}.tmp`);
  try {
    const response = request.response;
    if (!response.ok) throw new Error(`下载服务器返回 HTTP ${response.status}；本次没有保存文件。`);
    const lengthHeader = response.headers.get('content-length');
    const declaredLength = lengthHeader === null ? undefined : Number(lengthHeader);
    if (declaredLength !== undefined && (!Number.isSafeInteger(declaredLength) || declaredLength < 0)) {
      throw new Error('下载服务器返回的文件长度无效；本次没有保存文件。');
    }
    if (declaredLength !== undefined && declaredLength > AGENT_PROJECT_DOWNLOAD_MAX_BYTES) {
      throw new Error('文件超过 20 MB 限制；本次没有保存文件。');
    }
    if (!response.body) throw new Error('下载响应没有文件内容；本次没有保存文件。');
    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let size = 0;
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      size += value.byteLength;
      if (size > AGENT_PROJECT_DOWNLOAD_MAX_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error('文件超过 20 MB 限制；本次没有保存文件。');
      }
      chunks.push(Buffer.from(value));
    }
    if (declaredLength !== undefined && response.headers.get('content-encoding') === null && size !== declaredLength) {
      throw new Error('下载内容长度与服务器声明不一致；本次没有保存文件。');
    }
    if (!size) throw new Error('下载文件为空；本次没有保存文件。');
    const bytes = Buffer.concat(chunks, size);
    const digest = sha256(bytes);
    signal.throwIfAborted();
    const handle = await open(temporary, 'wx', 0o600);
    try { await handle.writeFile(bytes); await handle.sync(); }
    finally { await handle.close(); }
    signal.throwIfAborted();
    await link(temporary, target);
    await unlink(temporary).catch(() => undefined);
    const saved = await open(target, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK));
    try {
      const info = await saved.stat();
      if (!info.isFile() || info.size !== size) throw new Error('文件已下载，但读回大小校验未通过。');
      const readback = await saved.readFile();
      if (sha256(readback) !== digest) throw new Error('文件已下载，但 SHA-256 读回校验未通过。');
    } finally { await saved.close(); }
    return { ok: true as const, operation: 'download' as const, path: displayRelative(relative), sizeBytes: size, sha256: digest, verified: true,
      text: `已下载并核对 ${displayRelative(relative)}（${size} 字节，SHA-256 ${digest}）。` };
  } finally {
    await unlink(temporary).catch(() => undefined);
    await request.dispose();
  }
}

function missingPath(error: unknown) {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT');
}

function existingPath(error: unknown) {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST');
}

function displayRelative(value: string) {
  return value.split(path.sep).join('/');
}

async function ensureProjectDirectory(root: string, target: string, scope: ReturnType<typeof scopeFor>) {
  const relative = path.relative(root, target);
  if (!relative || relative === '.') return;
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('项目目录路径越界；本次没有继续写入。');
  }
  let current = root;
  for (const segment of relative.split(path.sep)) {
    current = path.join(current, segment);
    await checkedTarget(current, scope, true);
    let info;
    try { info = await lstat(current); }
    catch (error) {
      if (!missingPath(error)) throw error;
      try { await mkdir(current, { mode: 0o700 }); }
      catch (createError) { if (!existingPath(createError)) throw createError; }
      info = await lstat(current);
    }
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('项目目录树中只允许普通文件夹，不跟随符号链接。');
  }
}

async function collectProjectArchiveFiles(input: {
  target: string;
  scope: ReturnType<typeof scopeFor>;
  signal?: AbortSignal;
}): Promise<{ files: AgentProjectArchiveFile[]; totalBytes: number }> {
  const files: AgentProjectArchiveFile[] = [];
  let totalBytes = 0;
  const visit = async (directory: string, relativeDirectory: string): Promise<void> => {
    input.signal?.throwIfAborted();
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('项目交付包中发现符号链接或非普通目录，已停止打包。');
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      input.signal?.throwIfAborted();
      if (entry.isSymbolicLink()) throw new Error('项目交付包中发现符号链接，已停止打包以避免读取项目外文件。');
      if (SKIPPED_ARCHIVE_DIRECTORIES.has(entry.name.toLowerCase())) continue;
      const target = path.join(directory, entry.name);
      const relative = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
      if (filesystemPathProblem(target, input.scope) || filesystemApprovalReason(target, input.scope)) continue;
      const current = await lstat(target);
      if (current.isDirectory()) {
        await visit(target, relative);
        continue;
      }
      if (!current.isFile()) continue;
      if (files.length >= ARCHIVE_MAX_ENTRIES) throw new Error(`项目文件超过 ${ARCHIVE_MAX_ENTRIES} 个，暂时无法创建完整 ZIP。`);
      if (current.size < 0 || current.size > ARCHIVE_MAX_BYTES || totalBytes + current.size > ARCHIVE_MAX_BYTES) {
        throw new Error(`项目文件总大小超过 ${Math.round(ARCHIVE_MAX_BYTES / 1024 / 1024)} MB，暂时无法创建 ZIP。`);
      }
      const resolved = await realpath(target);
      if (!isPathInside(resolved, input.target)) throw new Error('项目文件解析后越出本轮项目目录，已停止打包。');
      const handle = await open(target, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK));
      try {
        const opened = await handle.stat();
        if (!opened.isFile() || opened.size !== current.size || opened.size > ARCHIVE_MAX_BYTES) {
          throw new Error('项目文件在打包期间发生变化，已停止打包。');
        }
        const data = await handle.readFile();
        if (data.length !== opened.size) throw new Error('项目文件未能完整读取，已停止打包。');
        totalBytes += data.length;
        files.push({ path: relative.replace(/\\/gu, '/'), data: new Uint8Array(data) });
      } finally {
        await handle.close();
      }
    }
  };
  await visit(input.target, '');
  if (!files.length) throw new Error('项目目录中没有可安全打包的文件。');
  return { files, totalBytes };
}
function validateTreeFiles(files: Array<{ path: string; content: string }>) {
  if (!files.length || files.length > AGENT_PROJECT_TREE_MAX_FILES) {
    throw new Error(`完整项目目录树需要 1 到 ${AGENT_PROJECT_TREE_MAX_FILES} 个文件。`);
  }
  const selected: Array<{ path: string; key: string; content: string; bytes: number }> = [];
  let totalBytes = 0;
  for (const file of files) {
    const relative = relativePath(file.path);
    const segments = relative.split(path.sep);
    if (segments.slice(0, -1).some((segment) => SKIPPED_PROJECT_DIRECTORIES.has(segment.toLowerCase()))) {
      throw new Error('项目目录树不能写入依赖缓存、构建产物或版本控制目录。');
    }
    if (file.content.includes('\0')) throw new Error(`文本文件 ${displayRelative(relative)} 不能包含 NUL 字符。`);
    const bytes = Buffer.byteLength(file.content, 'utf8');
    if (bytes > AGENT_PROJECT_FILE_MAX_BYTES) throw new Error(`文件 ${displayRelative(relative)} 超过 2 MB。`);
    totalBytes += bytes;
    if (totalBytes > AGENT_PROJECT_TREE_MAX_TOTAL_BYTES) throw new Error('项目目录树总大小超过 8 MB。');
    const normalized = displayRelative(relative);
    const key = process.platform === 'win32' || process.platform === 'darwin' ? normalized.toLowerCase() : normalized;
    if (selected.some((item) => item.key === key || item.key.startsWith(`${key}/`) || key.startsWith(`${item.key}/`))) {
      throw new Error(`项目目录树存在重复路径或文件/目录冲突：${normalized}。`);
    }
    selected.push({ path: relative, key, content: file.content, bytes });
  }
  return { files: selected, totalBytes };
}

async function createProjectTree(input: {
  root: string;
  relative: string;
  target: string;
  files: Array<{ path: string; content: string }>;
  scope: ReturnType<typeof scopeFor>;
  signal?: AbortSignal;
}) {
  const tree = validateTreeFiles(input.files);
  if (displayRelative(input.relative).split('/').some((segment) => SKIPPED_PROJECT_DIRECTORIES.has(segment.toLowerCase()))) {
    throw new Error('项目目录树不能创建在依赖缓存、构建产物或版本控制目录中。');
  }
  for (const file of tree.files) {
    const target = path.resolve(input.target, file.path);
    if (!isPathInside(target, input.target)) throw new Error('项目目录树中的文件路径越界。');
    await checkedTarget(target, input.scope, true);
  }

  const parent = path.dirname(input.target);
  await ensureProjectDirectory(input.root, parent, input.scope);
  const requestedName = path.basename(input.target);
  let target: string | undefined;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    input.signal?.throwIfAborted();
    const name = attempt === 0 ? requestedName : `${requestedName}-${attempt + 1}`;
    const candidate = path.join(parent, name);
    await checkedTarget(candidate, input.scope, true);
    try { await mkdir(candidate, { mode: 0o700 }); target = candidate; break; }
    catch (error) { if (!existingPath(error)) throw error; }
  }
  if (!target) throw new Error('无法在 100 次尝试内找到未占用的项目目录名。');

  const actualPath = displayRelative(path.relative(input.root, target));
  const createdFiles: string[] = [];
  try {
    for (const file of tree.files) {
      input.signal?.throwIfAborted();
      const fileTarget = path.resolve(target, file.path);
      const fileParent = path.dirname(fileTarget);
      await ensureProjectDirectory(input.root, fileParent, input.scope);
      const relative = displayRelative(path.relative(input.root, fileTarget));
      await createFile(fileTarget, relative, file.content, input.scope, input.signal);
      createdFiles.push(displayRelative(file.path));
    }
  } catch (error) {
    if (input.signal?.aborted) throw error;
    const message = error instanceof Error ? error.message : '未知写入错误';
    return {
      ok: false as const,
      operation: 'create_tree' as const,
      path: actualPath,
      createdFiles,
      text: `项目目录已创建，但文件写入未完成：${message}。已创建并逐个读回校验 ${createdFiles.length}/${tree.files.length} 个文件；请从该目录继续，不要覆盖已有文件。`,
    };
  }
  return {
    ok: true as const,
    operation: 'create_tree' as const,
    path: actualPath,
    createdFiles,
    verified: true,
    text: `已创建项目目录 ${actualPath}，共 ${createdFiles.length} 个文件、${tree.totalBytes} 字节；每个文件均已读回校验。`,
  };
}

export function createAgentProjectFilesystemPort(options: AgentProjectFilesystemOptions): AgentProjectFilesystemPort {
  return {
    async execute(input) {
      const operation = input.request.operation;
      try {
        input.signal?.throwIfAborted();
        const roots = options.listAuthorizedRoots();
        const directory = await validateProjectRoot(input.directory, roots);
        const fullAccessWrite = input.writeAuthorization === 'full-access-selected-project'
          && await isExactAuthorizedProjectRoot(directory, roots);
        const scope = scopeFor(directory, roots, options.listAuthorizedWriteRoots(), options.dataDir, fullAccessWrite);
        if (operation === 'download') {
          if (input.writeAuthorization !== 'full-access-selected-project' && !scope.writeRoots.length) {
            throw new Error('当前项目没有本地写入授权；本次没有下载或创建文件。');
          }
          return await downloadFile({
            root: directory,
            url: input.request.url,
            requestedPath: input.request.path,
            scope,
            allowedUrls: input.allowedPublicDownloadUrls || [],
            requestPublicHttps: options.requestPublicHttps,
            signal: input.signal,
          });
        }
        if (operation === 'create_tree') {
          const relative = relativePath(input.request.path);
          const { target } = withinProject(directory, relative);
          return await createProjectTree({
            root: directory,
            relative,
            target,
            files: input.request.files,
            scope,
            signal: input.signal,
          });
        }
        const { relative, target } = withinProject(directory, 'path' in input.request ? input.request.path : undefined, operation === 'list' || operation === 'search');
        if (operation === 'list') {
          const maxEntries = Math.max(1, Math.min(200, Math.floor(input.request.maxEntries || 100)));
          const listed = await listDirectory(target, relative, scope, maxEntries);
          return { ok: true, operation, path: relative, ...listed };
        }
        if (operation === 'read') {
          const text = await readText(target, scope);
          const lines = text.split(/\r?\n/u);
          const start = Math.max(1, Math.floor(input.request.startLine || 1));
          const maxLines = Math.max(1, Math.min(MAX_READ_LINES, Math.floor(input.request.maxLines || 200)));
          const excerpt = lines.slice(start - 1, start - 1 + maxLines);
          const truncated = start + excerpt.length <= lines.length;
          return { ok: true, operation, path: relative, text: `--- ${relative}:${start} ---\n${excerpt.map((line, index) => `${start + index}: ${line}`).join('\n')}${truncated ? '\n[内容已截断；可用 startLine 继续读取]' : ''}`, truncated };
        }
        if (operation === 'search') {
          const query = input.request.query.trim();
          if (!query || query.length > 120 || /[\r\n\0]/u.test(query)) throw new Error('search 需要 1 到 120 个字符的单行文本。');
          await checkedTarget(target, scope);
          const searched = await searchFilesystemText({ path: target, query }, scope, { signal: input.signal });
          const normalized = searched.text.split(directory).join('.');
          return { ok: !searched.isError, operation, path: relative, text: normalized, ...(searched.isError ? { errorCode: 'PROJECT_FILE_SEARCH_FAILED' } : {}) };
        }
        if (operation === 'create') {
          if (typeof input.request.content !== 'string') throw new Error('create 操作缺少文本 content。');
          const created = await createFile(target, relative, input.request.content, scope, input.signal);
          return { ok: true, operation, path: relative, ...created };
        }
        const edits = input.request.edits;
        if (!Array.isArray(edits) || edits.length < 1 || edits.length > 100) throw new Error('edit 操作需要 1 到 100 组精确替换。');
        const source = await readText(target, scope);
        for (const edit of edits) {
          if (!edit.oldText || source.split(edit.oldText).length !== 2) throw new Error('每组 oldText 必须在文件中恰好出现一次；请重新读取后按唯一原文编辑。');
        }
        const applied = await callFilesystemEdit({ path: target, edits }, scope, { signal: input.signal });
        if (applied.isError || !applied.editVerified) throw new Error(applied.text || '编辑结果读回校验失败。');
        return { ok: true, operation, path: relative, text: `${applied.text}\n已读回校验修改结果。`, verified: true };
      } catch (error) {
        if (input.signal?.aborted) throw error;
        return result(operation, error instanceof Error ? error.message : '项目文件操作失败。', {
          path: 'path' in input.request && typeof input.request.path === 'string' ? input.request.path : undefined,
          errorCode: 'PROJECT_FILESYSTEM_OPERATION_FAILED',
        });
      }
    },
    async collectArtifactFiles(input) {
      try {
        input.signal?.throwIfAborted();
        const roots = options.listAuthorizedRoots();
        const directory = await validateProjectRoot(input.directory, roots);
        const scope = scopeFor(directory, roots, options.listAuthorizedWriteRoots(), options.dataDir);
        const { relative, target } = withinProject(directory, input.path);
        await checkedTarget(target, scope);
        const collected = await collectProjectArchiveFiles({ target, scope, signal: input.signal });
        return { ok: true, path: relative.replace(/\\/gu, '/'), ...collected };
      } catch (error) {
        if (input.signal?.aborted) throw error;
        return {
          ok: false,
          path: typeof input.path === 'string' ? input.path.replace(/\\/gu, '/').slice(0, 1_024) : undefined,
          error: error instanceof Error ? error.message : '无法读取项目交付文件。',
        };
      }
    },
  };
}
