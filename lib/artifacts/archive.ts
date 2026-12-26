import { zipSync } from 'fflate';
import { ARCHIVE_MAX_BYTES, ARCHIVE_MAX_ENTRIES } from './limits';
import { dedupeName, forceArtifactExtension, sanitizeArchiveEntryName } from './sanitize';
import { assertArchiveParts } from './validate';
import type { ArtifactBuild } from './types';

export type ArchiveEntryInput = {
  name: string;
  data: Uint8Array;
};
export type BuildZipArchiveOptions = { preservePaths?: boolean };

function safeArchivePath(rawName: unknown) {
  if (typeof rawName !== 'string' || !rawName.trim()) throw new Error('ZIP 条目路径为空。');
  const raw = rawName.replace(/\\/gu, '/');
  if (raw.startsWith('/') || /^[a-z]:/iu.test(raw) || raw.startsWith('//')) {
    throw new Error('ZIP 条目必须使用归档内的相对路径。');
  }
  const segments = raw.split('/');
  if (segments.some((segment) => segment === '..')) {
    throw new Error('ZIP 条目不能包含上级目录。');
  }
  if (segments.some((segment) => !segment || segment === '.'
    || /[<>:"|?*\u0000-\u001f\u007f]/u.test(segment)
    || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(segment))) {
    throw new Error('ZIP 条目路径含有不安全的目录名。');
  }
  return segments.join('/');
}

export function buildZipArchive(entries: readonly ArchiveEntryInput[], options: BuildZipArchiveOptions = {}): ArtifactBuild {
  if (!entries.length) throw new Error('ZIP 内容为空：请先指定要打包的文件');
  if (entries.length > ARCHIVE_MAX_ENTRIES) throw new Error(`打包文件超过 ${ARCHIVE_MAX_ENTRIES} 个上限，请拆分后重新打包`);
  const used = new Set<string>();
  const payload: Record<string, Uint8Array> = Object.create(null) as Record<string, Uint8Array>;
  for (const entry of entries) {
    const name = options.preservePaths ? safeArchivePath(entry?.name) : sanitizeArchiveEntryName(entry?.name);
    if (!(entry?.data instanceof Uint8Array)) throw new Error(`无法读取「${name}」的数据，已取消打包`);
    const safeName = dedupeName(name === '__proto__' ? `_${name}` : name, used);
    payload[safeName] = entry.data;
  }
  const buffer = Buffer.from(zipSync(payload, { level: 6 }));
  if (buffer.length > ARCHIVE_MAX_BYTES) throw new Error(`打包结果超过 ${Math.round(ARCHIVE_MAX_BYTES / 1024 / 1024)}MB 上限`);
  assertArchiveParts(buffer, Object.keys(payload), 'ZIP 压缩包');
  return { buffer, warnings: [] };
}

export function resolveArchiveFileName(rawName: unknown) {
  const base = typeof rawName === 'string' && rawName.trim() ? rawName.trim() : 'SANMAO-资料包.zip';
  return forceArtifactExtension(base, '.zip');
}
