import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, realpath, stat, link, unlink } from 'node:fs/promises';
import path from 'node:path';
import type {
  AgentProjectFilesystemPort,
  AgentProjectFilesystemRequest,
  AgentProjectFilesystemResult,
} from '@/packages/contracts/project-filesystem';
import { filesystemApprovalReason, filesystemPathProblem, guardFilesystemCall } from '@/lib/mcp/filesystem-policy';
import { isPathInside } from '@/lib/mcp/filesystem-roots';
import { callFilesystemEdit } from '@/lib/mcp/filesystem-edit';
import { searchFilesystemText } from '@/lib/mcp/filesystem-search';

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_LIST_ENTRIES = 200;
const MAX_READ_LINES = 400;
const SKIPPED_DIRECTORIES = new Set(['.git', 'node_modules', '.next', 'dist', 'build', 'coverage', '.turbo', 'vendor', '.venv', 'venv']);
const sha256 = (value: Uint8Array) => createHash('sha256').update(value).digest('hex');

export type AgentProjectFilesystemOptions = {
  listAuthorizedRoots: () => readonly string[];
  listAuthorizedWriteRoots: () => readonly string[];
  dataDir: string;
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
  return raw;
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

function scopeFor(directory: string, roots: readonly string[], writeRoots: readonly string[], dataDir: string) {
  const authorized = roots.filter((root) => isPathInside(directory, root));
  const writable = writeRoots.filter((root) => isPathInside(directory, root));
  return { roots: authorized.length ? [directory] : [], writeRoots: writable.length ? [directory] : [], dataDir };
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
    && !SKIPPED_DIRECTORIES.has(entry.name.toLowerCase())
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

export function createAgentProjectFilesystemPort(options: AgentProjectFilesystemOptions): AgentProjectFilesystemPort {
  return {
    async execute(input) {
      const operation = input.request.operation;
      try {
        input.signal?.throwIfAborted();
        const roots = options.listAuthorizedRoots();
        const directory = await validateProjectRoot(input.directory, roots);
        const scope = scopeFor(directory, roots, options.listAuthorizedWriteRoots(), options.dataDir);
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
  };
}
