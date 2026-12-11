import { lstat, readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type {
  AgentAssetDiscoveryPort,
  AssetDiscoveryDirectorySelection,
  AssetDiscoveryItem,
  AssetDiscoveryKind,
  AssetDiscoveryReason,
  AssetDiscoveryResult,
  AssetVideoMetadata,
} from '@/packages/contracts/asset-discovery';
import { scanProjectPathMentions } from '@/packages/agent-core/local-project-check';
import { filesystemApprovalReason, filesystemPathProblem } from './mcp/filesystem-policy';

export const ASSET_DISCOVERY_LIMITS = {
  maxFiles: 200,
  maxDirectories: 300,
  maxDepth: 8,
  maxDirectoryEntries: 2_048,
  maxFileBytes: 128 * 1024 * 1024,
  maxTotalBytes: 512 * 1024 * 1024,
  maxScanMs: 20_000,
} as const;

const IMAGE_MIME_TYPES: Readonly<Record<string, string>> = {
  avif: 'image/avif',
  bmp: 'image/bmp',
  gif: 'image/gif',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  svg: 'image/svg+xml',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  webp: 'image/webp',
};

const VIDEO_MIME_TYPES: Readonly<Record<string, string>> = {
  avi: 'video/x-msvideo',
  m4v: 'video/x-m4v',
  mkv: 'video/x-matroska',
  mov: 'video/quicktime',
  mp4: 'video/mp4',
  ogv: 'video/ogg',
  webm: 'video/webm',
};

type AssetDiscoveryAdapterOptions = {
  listAuthorizedRoots: () => readonly string[];
  dataDir?: string;
  platform?: string;
  now?: () => number;
  probeVideo?: (filePath: string, signal: AbortSignal) => Promise<AssetVideoMetadata | null>;
};

type PendingDirectory = {
  filePath: string;
  relativePath: string;
  depth: number;
};

function extensionOf(filePath: string) {
  return path.extname(filePath).slice(1).toLowerCase();
}

function kindForExtension(extension: string): AssetDiscoveryKind {
  if (Object.prototype.hasOwnProperty.call(IMAGE_MIME_TYPES, extension)) return 'image';
  if (Object.prototype.hasOwnProperty.call(VIDEO_MIME_TYPES, extension)) return 'video';
  return 'other';
}

function mimeTypeFor(kind: AssetDiscoveryKind, extension: string) {
  if (kind === 'image') return IMAGE_MIME_TYPES[extension];
  if (kind === 'video') return VIDEO_MIME_TYPES[extension];
  return undefined;
}

function normalizeRelativePath(value: string) {
  return value.replaceAll('\\', '/');
}

function comparePaths(left: { relativePath: string }, right: { relativePath: string }) {
  return left.relativePath.localeCompare(right.relativePath, 'en', { sensitivity: 'base' });
}

function reason(code: AssetDiscoveryReason['code'], message: string): AssetDiscoveryReason {
  return { code, message };
}

function baseItem(input: {
  filePath: string;
  relativePath: string;
  entryKind: 'file' | 'directory';
  kind: AssetDiscoveryKind;
  sizeBytes?: number;
  modifiedAtMs?: number;
  metadataStatus: AssetDiscoveryItem['metadataStatus'];
  reason: AssetDiscoveryReason;
  mimeType?: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
}): AssetDiscoveryItem {
  return {
    path: path.resolve(input.filePath),
    relativePath: normalizeRelativePath(input.relativePath),
    name: path.basename(input.filePath),
    entryKind: input.entryKind,
    kind: input.kind,
    ...(input.sizeBytes === undefined ? {} : { sizeBytes: input.sizeBytes }),
    ...(input.modifiedAtMs === undefined ? {} : { modifiedAtMs: input.modifiedAtMs }),
    ...(input.mimeType ? { mimeType: input.mimeType } : {}),
    ...(input.width === undefined ? {} : { width: input.width }),
    ...(input.height === undefined ? {} : { height: input.height }),
    ...(input.durationSeconds === undefined ? {} : { durationSeconds: input.durationSeconds }),
    metadataStatus: input.metadataStatus,
    reason: input.reason,
  };
}

function resultFor(
  directory: string,
  overrides: Partial<AssetDiscoveryResult> = {},
): AssetDiscoveryResult {
  return {
    ok: true,
    directory,
    selected: [],
    excluded: [],
    unknown: [],
    scannedFiles: 0,
    scannedDirectories: 0,
    bytesInspected: 0,
    truncated: false,
    cancelled: false,
    ...overrides,
  };
}

function selectionFromInstruction(instruction: string, roots: readonly string[]) {
  const matches = process.platform === 'win32'
    ? instruction.match(/(?:[A-Za-z]:[\\/][^"'<>|?*\r\n]+|\\\\[^"'<>|?*\r\n]+)/g) || []
    : scanProjectPathMentions(instruction).candidates;
  const explicit = matches
    .map((value) => value.replace(/[，。！？?!；;]+$/u, '').trim())
    .find((value) => roots.some((root) => filesystemPathProblem(value, { roots: [root] }) === null));
  return explicit || '';
}

function pushItem(target: AssetDiscoveryResult, item: AssetDiscoveryItem, bucket: 'selected' | 'excluded' | 'unknown') {
  target[bucket].push(item);
}

function sortResult(result: AssetDiscoveryResult) {
  result.selected.sort(comparePaths);
  result.excluded.sort(comparePaths);
  result.unknown.sort(comparePaths);
  return result;
}

/**
 * Local, read-only asset discovery. Policy is checked before media parsers are
 * allowed to inspect a file, and the adapter never follows symlinks.
 */
export function createAssetDiscoveryPort(options: AssetDiscoveryAdapterOptions): AgentAssetDiscoveryPort {
  const now = options.now || Date.now;
  const scope = () => ({
    roots: options.listAuthorizedRoots(),
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    ...(options.platform ? { platform: options.platform } : {}),
  });

  const selectDirectory = (input: {
    instruction: string;
    cwd: string;
    authorizedRoots: readonly string[];
  }): AssetDiscoveryDirectorySelection => {
    const roots = input.authorizedRoots;
    if (!roots.length) {
      return { ok: false, reason: '还没有授权任何素材目录，先在「MCP 服务」面板里给「本地文件」添加一个目录。', errorCode: 'ASSET_DIRECTORY_REJECTED' };
    }
    const explicit = selectionFromInstruction(input.instruction, roots);
    if (explicit) return { ok: true, directory: explicit };
    if (roots.length === 1) return { ok: true, directory: roots[0] };
    return {
      ok: false,
      reason: `当前有多个已授权目录，无法自动判断素材目录；请在 asset_discovery 的 directory 参数中指定一个：${roots.join('、')}`,
      errorCode: 'ASSET_DIRECTORY_AMBIGUOUS',
    };
  };

  const scan = async (input: { directory: string; signal?: AbortSignal }): Promise<AssetDiscoveryResult> => {
    const directory = input.directory.trim();
    const signal = input.signal;
    const filesystemScope = scope();
    const rejected = filesystemPathProblem(directory, filesystemScope);
    if (rejected) {
      return sortResult(resultFor(directory, {
        ok: false,
        error: rejected,
        errorCode: 'ASSET_DIRECTORY_REJECTED',
      }));
    }

    let root = directory;
    let rootInfo;
    try {
      root = await realpath(directory);
      rootInfo = await stat(root);
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
      return sortResult(resultFor(directory, {
        ok: false,
        error: code === 'ENOENT' ? `素材目录不存在：${directory}` : `素材目录无法读取：${directory}`,
        errorCode: code === 'ENOENT' ? 'ASSET_DIRECTORY_NOT_FOUND' : 'ASSET_DIRECTORY_READ_FAILED',
      }));
    }
    if (!rootInfo.isDirectory()) {
      return sortResult(resultFor(directory, {
        ok: false,
        error: `素材盘点目标不是文件夹：${directory}`,
        errorCode: 'ASSET_DIRECTORY_REJECTED',
      }));
    }

    const startedAt = now();
    const result = resultFor(root);
    const pending: PendingDirectory[] = [{ filePath: root, relativePath: '', depth: 0 }];
    const markTruncated = (message: string) => {
      result.truncated = true;
      result.stoppedReason ||= message;
    };

    while (pending.length) {
      if (signal?.aborted) {
        result.cancelled = true;
        result.stoppedReason ||= '素材盘点已取消。';
        break;
      }
      if (now() - startedAt >= ASSET_DISCOVERY_LIMITS.maxScanMs) {
        markTruncated('素材盘点达到时间上限，结果可能不完整。');
        break;
      }
      if (result.scannedDirectories >= ASSET_DISCOVERY_LIMITS.maxDirectories) {
        markTruncated('素材盘点达到目录数量上限，结果可能不完整。');
        break;
      }

      const current = pending.shift()!;
      result.scannedDirectories += 1;
      let entries;
      try {
        entries = await readdir(current.filePath, { withFileTypes: true });
      } catch (error) {
        const item = baseItem({
          filePath: current.filePath,
          relativePath: current.relativePath || path.basename(current.filePath),
          entryKind: 'directory',
          kind: 'directory',
          metadataStatus: 'unknown',
          reason: reason('READ_FAILED', `目录无法读取：${error instanceof Error ? error.message : '未知读取错误'}`),
        });
        pushItem(result, item, 'unknown');
        result.truncated = true;
        result.stoppedReason ||= '部分目录无法读取，结果可能不完整。';
        continue;
      }

      entries.sort((left, right) => left.name.localeCompare(right.name, 'en', { sensitivity: 'base' }));
      if (entries.length > ASSET_DISCOVERY_LIMITS.maxDirectoryEntries) {
        markTruncated(`目录 ${current.relativePath || '.'} 的条目数量达到上限，结果可能不完整。`);
      }

      for (const entry of entries.slice(0, ASSET_DISCOVERY_LIMITS.maxDirectoryEntries)) {
        if (signal?.aborted) {
          result.cancelled = true;
          result.stoppedReason ||= '素材盘点已取消。';
          break;
        }
        if (now() - startedAt >= ASSET_DISCOVERY_LIMITS.maxScanMs) {
          markTruncated('素材盘点达到时间上限，结果可能不完整。');
          break;
        }
        if (result.scannedFiles >= ASSET_DISCOVERY_LIMITS.maxFiles) {
          markTruncated('素材盘点达到文件数量上限，结果可能不完整。');
          break;
        }

        const filePath = path.join(current.filePath, entry.name);
        const relativePath = current.relativePath ? path.join(current.relativePath, entry.name) : entry.name;
        let info;
        try {
          info = await lstat(filePath);
        } catch (error) {
          result.scannedFiles += 1;
          pushItem(result, baseItem({
            filePath,
            relativePath,
            entryKind: 'file',
            kind: 'other',
            metadataStatus: 'unknown',
            reason: reason('READ_FAILED', `文件元数据无法读取：${error instanceof Error ? error.message : '未知读取错误'}`),
          }), 'unknown');
          continue;
        }

        const entryKind = info.isDirectory() ? 'directory' : 'file';
        const kind = entryKind === 'directory' ? 'directory' : kindForExtension(extensionOf(filePath));
        const common = {
          filePath,
          relativePath,
          entryKind,
          kind,
          ...(entryKind === 'file' ? { sizeBytes: info.size, modifiedAtMs: info.mtimeMs } : {}),
          ...(entryKind === 'file' ? { mimeType: mimeTypeFor(kind, extensionOf(filePath)) } : {}),
        } as const;

        if (info.isSymbolicLink()) {
          if (entryKind === 'file') result.scannedFiles += 1;
          pushItem(result, baseItem({
            ...common,
            metadataStatus: 'unknown',
            reason: reason('SYMLINK_NOT_FOLLOWED', '符号链接或 junction 未跟随，避免素材目录越权。'),
          }), 'excluded');
          continue;
        }

        const pathProblem = filesystemPathProblem(filePath, filesystemScope);
        if (pathProblem) {
          if (entryKind === 'file') result.scannedFiles += 1;
          pushItem(result, baseItem({
            ...common,
            metadataStatus: 'unknown',
            reason: reason('PATH_REJECTED', pathProblem),
          }), 'excluded');
          continue;
        }

        const approvalReason = filesystemApprovalReason(filePath, filesystemScope);
        if (approvalReason) {
          if (entryKind === 'file') result.scannedFiles += 1;
          pushItem(result, baseItem({
            ...common,
            metadataStatus: 'unknown',
            reason: reason('SENSITIVE_PATH', `${approvalReason}；素材盘点不会默默读取敏感配置。`),
          }), 'excluded');
          continue;
        }

        if (info.isDirectory()) {
          if (current.depth + 1 > ASSET_DISCOVERY_LIMITS.maxDepth) {
            pushItem(result, baseItem({
              ...common,
              metadataStatus: 'unknown',
              reason: reason('SCAN_DEPTH_LIMIT', `目录深度超过 ${ASSET_DISCOVERY_LIMITS.maxDepth} 层，未继续读取。`),
            }), 'excluded');
            continue;
          }
          if (pending.length >= ASSET_DISCOVERY_LIMITS.maxDirectories) {
            markTruncated('素材盘点达到待处理目录上限，结果可能不完整。');
            break;
          }
          pending.push({ filePath, relativePath, depth: current.depth + 1 });
          continue;
        }

        result.scannedFiles += 1;
        if (!info.isFile()) {
          pushItem(result, baseItem({
            ...common,
            metadataStatus: 'unknown',
            reason: reason('UNSUPPORTED_FORMAT', '不是普通文件，未作为素材读取。'),
          }), 'excluded');
          continue;
        }

        const extension = extensionOf(filePath);
        if (kind === 'other') {
          pushItem(result, baseItem({
            ...common,
            metadataStatus: 'unknown',
            reason: reason('UNSUPPORTED_FORMAT', '扩展名不属于当前支持的图片或视频素材格式。'),
          }), 'excluded');
          continue;
        }
        if (info.size > ASSET_DISCOVERY_LIMITS.maxFileBytes) {
          pushItem(result, baseItem({
            ...common,
            metadataStatus: 'unknown',
            reason: reason('FILE_TOO_LARGE', `文件超过 ${ASSET_DISCOVERY_LIMITS.maxFileBytes / 1024 / 1024} MiB 单文件读取上限。`),
          }), 'excluded');
          continue;
        }
        if (result.bytesInspected + info.size > ASSET_DISCOVERY_LIMITS.maxTotalBytes) {
          markTruncated(`读取总量达到 ${ASSET_DISCOVERY_LIMITS.maxTotalBytes / 1024 / 1024} MiB 上限，结果可能不完整。`);
          pushItem(result, baseItem({
            ...common,
            metadataStatus: 'unknown',
            reason: reason('SCAN_LIMIT', '文件未读取：本轮素材读取总量已达到上限。'),
          }), 'excluded');
          break;
        }
        result.bytesInspected += info.size;

        if (kind === 'image') {
          try {
            const metadata = await sharp(filePath, { failOn: 'error' }).metadata();
            if (!metadata.width || !metadata.height || !metadata.format) {
              pushItem(result, baseItem({
                ...common,
                metadataStatus: 'unknown',
                reason: reason('MEDIA_METADATA_UNKNOWN', '图片文件已读取，但无法确认完整尺寸或格式。'),
              }), 'unknown');
              continue;
            }
            pushItem(result, baseItem({
              ...common,
              width: metadata.width,
              height: metadata.height,
              metadataStatus: 'complete',
              reason: reason('IMAGE_DECODED', '已通过图片格式和尺寸解析，可作为参考素材。'),
            }), 'selected');
          } catch (error) {
            pushItem(result, baseItem({
              ...common,
              metadataStatus: 'unknown',
              reason: reason('MEDIA_DECODE_FAILED', `图片无法解析，未把它冒充为可用素材：${error instanceof Error ? error.message : '未知解析错误'}`),
            }), 'unknown');
          }
          continue;
        }

        if (!options.probeVideo) {
          pushItem(result, baseItem({
            ...common,
            metadataStatus: 'unknown',
            reason: reason('MEDIA_METADATA_UNKNOWN', '当前环境没有视频探测器，未把扩展名直接当成可用视频。'),
          }), 'unknown');
          continue;
        }
        try {
          const metadata = await options.probeVideo(filePath, signal || new AbortController().signal);
          if (!metadata || (!metadata.durationSeconds && !metadata.width && !metadata.height)) {
            pushItem(result, baseItem({
              ...common,
              metadataStatus: 'unknown',
              reason: reason('MEDIA_METADATA_UNKNOWN', '视频文件可定位，但没有拿到可验证的轨道元数据。'),
            }), 'unknown');
            continue;
          }
          pushItem(result, baseItem({
            ...common,
            width: metadata.width,
            height: metadata.height,
            durationSeconds: metadata.durationSeconds,
            metadataStatus: metadata.width || metadata.height || metadata.durationSeconds ? 'partial' : 'unknown',
            reason: reason('VIDEO_PROBED', '已通过本地视频探测器读取基础轨道信息，可作为参考素材。'),
          }), 'selected');
        } catch (error) {
          pushItem(result, baseItem({
            ...common,
            metadataStatus: 'unknown',
            reason: reason('READ_FAILED', `视频探测失败，未把它冒充为可用素材：${error instanceof Error ? error.message : '未知探测错误'}`),
          }), 'unknown');
        }
      }
      if (result.truncated || result.cancelled) break;
    }

    return sortResult(result);
  };

  return {
    listAuthorizedRoots: options.listAuthorizedRoots,
    selectDirectory,
    scan,
  };
}
