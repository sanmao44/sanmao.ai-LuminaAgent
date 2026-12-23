import { crc32 } from 'node:zlib';
import { unzipSync } from 'fflate';
import { pluginFetch, readResponseBounded } from './fetch';

export const GITHUB_COMMIT_ID = /^[a-f0-9]{40}$/i;
const MAX_REPOSITORY_ARCHIVE_BYTES = 48 * 1024 * 1024;
const GIT_SERVICE_HEADER = '001e# service=git-upload-pack\n0000';
const DOWNLOAD_HEADERS = { 'user-agent': 'sanmao-ai-plugin-market' };

type SubtreeLimits = { files: number; fileBytes: number; unpackedBytes: number };

function withDeadline(milliseconds: number, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(milliseconds);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

async function resolveArchiveCommit(repository: string, ref: string, signal?: AbortSignal) {
  if (GITHUB_COMMIT_ID.test(ref)) return ref.toLowerCase();
  // Git's public ref advertisement is independent of the REST API quota.
  const response = await pluginFetch(`https://github.com/${repository}.git/info/refs?service=git-upload-pack`, {
    headers: { ...DOWNLOAD_HEADERS, accept: 'application/x-git-upload-pack-advertisement' },
    cache: 'no-store', redirect: 'error', signal: withDeadline(15_000, signal),
  });
  if (!response.ok) throw new Error(`GitHub 版本索引返回 HTTP ${response.status}`);
  const data = await readResponseBounded(response, 2 * 1024 * 1024);
  if (data.toString('ascii', 0, GIT_SERVICE_HEADER.length) !== GIT_SERVICE_HEADER) throw new Error('GitHub 版本索引格式无效');
  const refs = new Map<string, string>();
  for (let offset = GIT_SERVICE_HEADER.length; offset < data.length;) {
    const header = data.toString('ascii', offset, offset + 4);
    const size = /^[a-f0-9]{4}$/.test(header) ? Number.parseInt(header, 16) : NaN;
    if (size === 0 && offset + 4 === data.length) break;
    if (!(size >= 4 && offset + size <= data.length)) throw new Error('GitHub 版本索引不完整');
    const line = data.toString('utf8', offset + 4, offset + size).split('\0', 1)[0].trimEnd();
    const match = /^([a-f0-9]{40}) (HEAD|refs\/[^\s]+)$/i.exec(line);
    if (match) refs.set(match[2], match[1].toLowerCase());
    offset += size;
  }
  const tag = ref.startsWith('refs/tags/') ? ref : `refs/tags/${ref}`;
  const sha = (ref === 'HEAD' || ref.startsWith('refs/heads/') ? refs.get(ref) : refs.get(`refs/heads/${ref}`))
    || refs.get(`${tag}^{}`) || refs.get(tag);
  if (!sha || /^0+$/.test(sha)) throw new Error('GitHub 版本索引没有返回该来源的提交');
  return sha;
}

export function resolveGitHubPluginCommit(owner: string, repo: string, ref: string, signal?: AbortSignal) {
  const repository = [owner, repo].map(encodeURIComponent).join('/');
  return resolveArchiveCommit(repository, ref, signal);
}

function unpackPinnedSubtree(archive: Buffer, repo: string, sha: string, selectedPath: string, limits: SubtreeLimits) {
  // GitHub's commit ZIP puts the full commit in the ZIP comment. This also
  // rules out accidentally consuming a branch archive or a different commit.
  const end = archive.length - 22 - sha.length;
  const invalid = () => new Error('GitHub 官方归档的提交或目录校验失败');
  if (end < 0 || archive.readUInt32LE(end) !== 0x06054b50 || archive.readUInt16LE(end + 20) !== sha.length
    || archive.toString('ascii', end + 22) !== sha || archive.readUInt32LE(end + 4) !== 0) throw invalid();
  const count = archive.readUInt16LE(end + 10);
  let offset = archive.readUInt32LE(end + 16);
  if (count !== archive.readUInt16LE(end + 8) || count === 0xffff || offset + archive.readUInt32LE(end + 12) !== end) throw invalid();
  const archiveRoot = `${repo}-${sha}/`.toLowerCase();
  const prefix = `${selectedPath}/`;
  const selected = new Map<string, { path: string; size: number; crc: number }>();
  let total = 0;
  // Read central-directory metadata before inflation; fflate only unpacks the
  // selected regular files. Unrelated entries do not consume plugin limits.
  for (let i = 0; i < count; i++) {
    const start = offset;
    if (start + 46 > end || archive.readUInt32LE(start) !== 0x02014b50) throw invalid();
    const nameEnd = start + 46 + archive.readUInt16LE(start + 28);
    offset = nameEnd + archive.readUInt16LE(start + 30) + archive.readUInt16LE(start + 32);
    if (offset > end) throw invalid();
    const name = archive.toString('utf8', start + 46, nameEnd);
    if (name.slice(0, archiveRoot.length).toLowerCase() !== archiveRoot) throw invalid();
    const path = name.slice(archiveRoot.length);
    if (!path.startsWith(prefix) || path.endsWith('/')) continue;
    const attributes = archive.readUInt32LE(start + 38);
    const mode = (attributes >>> 16) & 0xf000;
    if ((attributes & 0x10) || (mode && mode !== 0x8000)) continue;
    if (/[\\\0]/.test(path) || path.split('/').some((part) => !part || part === '.' || part === '..') || selected.has(name)) throw invalid();
    const size = archive.readUInt32LE(start + 24);
    total += size;
    if (selected.size >= limits.files || size > limits.fileBytes || total > limits.unpackedBytes) {
      throw new Error('官方归档中的插件文件超过解压安全上限');
    }
    selected.set(name, { path, size, crc: archive.readUInt32LE(start + 16) });
  }
  if (offset !== end) throw invalid();
  if (!selected.size) throw new Error('官方归档未包含该插件目录');
  const files = unzipSync(archive, { filter: ({ name }) => selected.has(name) });
  return Array.from(selected, ([name, item]) => {
    const data = Object.hasOwn(files, name) ? files[name] : undefined;
    if (!data || data.byteLength !== item.size || crc32(data) !== item.crc) throw new Error(`官方归档文件校验失败：${item.path}`);
    return { path: item.path, data };
  });
}

export async function downloadGitHubSubtreeArchive(owner: string, repo: string, ref: string, selectedPath: string, limits: SubtreeLimits, signal?: AbortSignal) {
  const repository = [owner, repo].map(encodeURIComponent).join('/');
  const sha = await resolveArchiveCommit(repository, ref, signal);
  const response = await pluginFetch(`https://codeload.github.com/${repository}/zip/${sha}`, {
    headers: { ...DOWNLOAD_HEADERS, accept: 'application/zip' },
    cache: 'no-store', redirect: 'error', signal: withDeadline(90_000, signal),
  });
  if (!response.ok) throw new Error(`GitHub 官方归档返回 HTTP ${response.status}`);
  if (Number(response.headers.get('content-length')) > MAX_REPOSITORY_ARCHIVE_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error('GitHub 官方仓库归档超过 48MB 下载上限');
  }
  const archive = await readResponseBounded(response, MAX_REPOSITORY_ARCHIVE_BYTES);
  signal?.throwIfAborted();
  return { sha, files: unpackPinnedSubtree(archive, repo, sha, selectedPath, limits) };
}
