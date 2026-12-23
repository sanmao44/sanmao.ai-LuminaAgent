import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdtemp, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { resolveGitHubPluginCommit } from './github-archive';

type GitPluginLimits = { files: number; fileBytes: number; unpackedBytes: number };
type GitTreeEntry = { path: string; sha: string };

const MAX_GIT_PACK_BYTES = 24 * 1024 * 1024;
const MAX_GIT_TREE_BYTES = 8 * 1024 * 1024;
const MAX_GIT_OUTPUT_BYTES = 48 * 1024 * 1024 + 1400 * 128;
const GIT_COMMAND_TIMEOUT_MS = 30_000;
const GIT_COMMIT_ID = /^[a-f0-9]{40}$/i;

function gitError(message: string): Error {
  return new Error(message);
}

function runGit(args: string[], cwd: string, options: { input?: Buffer; maxOutputBytes?: number; signal?: AbortSignal } = {}) {
  options.signal?.throwIfAborted();
  const maxOutputBytes = options.maxOutputBytes ?? MAX_GIT_TREE_BYTES;
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn('git', args, {
      cwd,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
      env: {
        ...process.env,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
      },
    });
    const chunks: Buffer[] = [];
    let total = 0;
    let failure: Error | undefined;
    let settled = false;
    const finish = (error?: Error, result?: Buffer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve(result || Buffer.alloc(0));
    };
    const abort = () => {
      failure = options.signal?.reason instanceof Error ? options.signal.reason : gitError('插件安装已取消');
      child.kill();
    };
    const timer = setTimeout(() => {
      failure = gitError('GitHub 轻量下载超时');
      child.kill();
    }, GIT_COMMAND_TIMEOUT_MS);
    options.signal?.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', (chunk: Buffer) => {
      total += chunk.byteLength;
      if (total > maxOutputBytes) {
        failure = gitError('GitHub 插件文件超过安全上限');
        child.kill();
        return;
      }
      chunks.push(Buffer.from(chunk));
    });
    child.on('error', (error: NodeJS.ErrnoException) => {
      finish(error.code === 'ENOENT'
        ? gitError('系统未安装 Git，轻量下载不可用')
        : gitError('无法启动 Git 轻量下载'));
    });
    child.on('close', (code) => {
      if (failure) return finish(failure);
      if (code !== 0) return finish(gitError('系统 Git 无法读取该 GitHub 提交'));
      finish(undefined, Buffer.concat(chunks, total));
    });
    if (options.input) child.stdin.end(options.input);
    else child.stdin.end();
  });
}

function validateGitPath(value: string) {
  if (!value || value.includes('\\') || value.includes('\0')) return '';
  const parts = value.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) return '';
  return value;
}

function parseTreeListing(output: Buffer, selectedPath: string, limits: GitPluginLimits): GitTreeEntry[] {
  if (output.byteLength > MAX_GIT_TREE_BYTES) throw gitError('GitHub 插件文件树超过安全上限');
  const prefix = `${selectedPath}/`;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const entries: GitTreeEntry[] = [];
  const seen = new Set<string>();
  let offset = 0;
  while (offset < output.byteLength) {
    const end = output.indexOf(0, offset);
    if (end < 0) throw gitError('GitHub 插件文件树不完整');
    const row = output.subarray(offset, end);
    offset = end + 1;
    const tab = row.indexOf(9);
    if (tab < 0) throw gitError('GitHub 插件文件树格式无效');
    const metadata = row.subarray(0, tab).toString('ascii');
    const match = /^(100644|100755) blob ([a-f0-9]{40})$/i.exec(metadata);
    if (!match) continue;
    const pluginPath = validateGitPath(decoder.decode(row.subarray(tab + 1)));
    if (!pluginPath.startsWith(prefix) || seen.has(pluginPath)) throw gitError('GitHub 插件文件树路径无效或重复');
    seen.add(pluginPath);
    entries.push({ path: pluginPath.slice(prefix.length), sha: match[2].toLowerCase() });
    if (entries.length > limits.files) throw gitError('插件目录文件数超过安全上限');
  }
  if (!entries.length) throw gitError('目录没有可导入文件');
  return entries;
}

function parseBlobBatch(output: Buffer, entries: readonly GitTreeEntry[], limits: GitPluginLimits) {
  const files: { path: string; data: Buffer }[] = [];
  let offset = 0;
  let total = 0;
  for (const entry of entries) {
    const headerEnd = output.indexOf(10, offset);
    if (headerEnd < 0) throw gitError('GitHub 插件文件内容不完整');
    const header = output.toString('ascii', offset, headerEnd);
    const match = /^([a-f0-9]{40}) blob (\d+)$/i.exec(header);
    if (!match || match[1].toLowerCase() !== entry.sha) throw gitError(`GitHub 插件文件校验失败：${entry.path}`);
    const size = Number(match[2]);
    if (!Number.isSafeInteger(size) || size < 0 || size > limits.fileBytes || total + size > limits.unpackedBytes) {
      throw gitError('插件目录未压缩总量超过安全上限');
    }
    const bodyStart = headerEnd + 1;
    const bodyEnd = bodyStart + size;
    if (bodyEnd >= output.byteLength || output[bodyEnd] !== 10) throw gitError(`GitHub 插件文件内容不完整：${entry.path}`);
    const data = output.subarray(bodyStart, bodyEnd);
    const digest = createHash('sha1').update(`blob ${size}\0`).update(data).digest('hex');
    if (digest !== entry.sha) throw gitError(`GitHub 插件文件校验失败：${entry.path}`);
    files.push({ path: entry.path, data: Buffer.from(data) });
    total += size;
    offset = bodyEnd + 1;
  }
  if (offset !== output.byteLength) throw gitError('GitHub 插件文件响应包含额外数据');
  return files;
}

async function listGitPluginSubtree(directory: string, commit: string, selectedPath: string, limits: GitPluginLimits, signal?: AbortSignal) {
  if (!GIT_COMMIT_ID.test(commit)) throw gitError('GitHub 插件提交版本无效');
  const root = validateGitPath(selectedPath);
  if (!root) throw gitError('插件来源目录路径无效');
  const tree = await runGit(['ls-tree', '-r', '-z', '--full-tree', commit, '--', root], directory, { signal });
  return parseTreeListing(tree, root, limits);
}

async function readGitPluginBlobs(directory: string, entries: readonly GitTreeEntry[], limits: GitPluginLimits, signal?: AbortSignal) {
  const input = Buffer.from(entries.map((entry) => entry.sha).join('\n') + '\n');
  const blobs = await runGit(['cat-file', '--batch'], directory, { input, maxOutputBytes: MAX_GIT_OUTPUT_BYTES, signal });
  return parseBlobBatch(blobs, entries, limits);
}

export async function readGitPluginSubtree(directory: string, commit: string, selectedPath: string, limits: GitPluginLimits, signal?: AbortSignal) {
  const entries = await listGitPluginSubtree(directory, commit, selectedPath, limits, signal);
  return readGitPluginBlobs(directory, entries, limits, signal);
}

async function assertPackSize(directory: string) {
  const packDirectory = path.join(directory, 'objects', 'pack');
  let items;
  try {
    items = await readdir(packDirectory, { withFileTypes: true });
  } catch {
    throw gitError('GitHub 轻量下载没有生成有效对象包');
  }
  let total = 0;
  for (const item of items) {
    if (!item.isFile() || !/^pack-[a-f0-9]{40}\.pack$/i.test(item.name)) continue;
    const metadata = await lstat(path.join(packDirectory, item.name));
    if (!metadata.isFile()) throw gitError('GitHub 轻量下载对象包无效');
    total += metadata.size;
    if (total > MAX_GIT_PACK_BYTES) throw gitError('GitHub 插件目录对象包超过 24MB 安全上限');
  }
  if (!total) throw gitError('GitHub 轻量下载没有生成有效对象包');
}

export async function downloadGitHubPluginSubtree(
  owner: string,
  repo: string,
  ref: string,
  selectedPath: string,
  limits: GitPluginLimits,
  signal?: AbortSignal,
) {
  if (!/^[A-Za-z0-9_.-]{1,100}$/.test(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(repo)) {
    throw gitError('插件 GitHub 来源路径无效');
  }
  const normalizedPath = validateGitPath(selectedPath);
  if (!normalizedPath) throw gitError('插件来源目录路径无效');
  const sha = await resolveGitHubPluginCommit(owner, repo, ref, signal);
  const directory = await mkdtemp(path.join(tmpdir(), 'sanmao-plugin-git-'));
  try {
    const repository = `https://github.com/${owner}/${repo}.git`;
    await runGit(['init', '--quiet', '--bare'], directory, { signal });
    await runGit(['remote', 'add', 'origin', repository], directory, { signal });
    await runGit([
      '-c', 'protocol.version=0', '-c', 'fetch.fsckObjects=true', '-c', 'credential.helper=',
      'fetch', '--quiet', '--filter=blob:none', '--depth=1', '--no-tags', 'origin', sha,
    ], directory, { maxOutputBytes: 64 * 1024, signal });
    const observedCommit = (await runGit(['rev-parse', 'FETCH_HEAD^{commit}'], directory, { signal })).toString('ascii').trim().toLowerCase();
    if (observedCommit !== sha) throw gitError('GitHub 轻量下载提交与插件目录版本不符');
    await assertPackSize(directory);
    const entries = await listGitPluginSubtree(directory, sha, normalizedPath, limits, signal);
    for (let offset = 0; offset < entries.length; offset += 160) {
      const refs = entries.slice(offset, offset + 160).map((entry) => `${entry.sha}:refs/sanmao/plugin-blobs/${entry.sha}`);
      await runGit([
        '-c', 'protocol.version=0', '-c', 'fetch.fsckObjects=true', '-c', 'credential.helper=',
        'fetch', '--quiet', '--no-tags', '--no-write-fetch-head', 'origin', ...refs,
      ], directory, { maxOutputBytes: 64 * 1024, signal });
    }
    await assertPackSize(directory);
    const files = await readGitPluginBlobs(directory, entries, limits, signal);
    return { sha, files: files.map((file) => ({ ...file, path: `${normalizedPath}/${file.path}` })) };
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}
