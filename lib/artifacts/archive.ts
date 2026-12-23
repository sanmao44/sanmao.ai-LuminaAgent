import { zipSync } from 'fflate';
import { ARCHIVE_MAX_BYTES, ARCHIVE_MAX_ENTRIES } from './limits';
import { dedupeName, forceArtifactExtension, sanitizeArchiveEntryName } from './sanitize';
import { assertArchiveParts } from './validate';
import type { ArtifactBuild } from './types';

export type ArchiveEntryInput = {
  name: string;
  data: Uint8Array;
};

export function buildZipArchive(entries: readonly ArchiveEntryInput[]): ArtifactBuild {
  if (!entries.length) throw new Error('ZIP 内容为空：请先指定要打包的文件');
  if (entries.length > ARCHIVE_MAX_ENTRIES) throw new Error(`打包文件超过 ${ARCHIVE_MAX_ENTRIES} 个上限，请拆分后重新打包`);
  const used = new Set<string>();
  const payload: Record<string, Uint8Array> = {};
  for (const entry of entries) {
    const name = sanitizeArchiveEntryName(entry?.name);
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
