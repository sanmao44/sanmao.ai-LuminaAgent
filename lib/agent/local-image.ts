import { open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { filesystemApprovalReason, filesystemPathProblem } from '../mcp/filesystem-policy';
import { MCP_IMAGE_LIMITS, validateMcpImage } from '../../packages/contracts/mcp';

const MAX_IMAGE_BYTES = 32 * 1024 * 1024;
const IMAGE_EXTENSIONS = /\.(?:png|jpe?g|webp|gif|bmp)$/i;

export function isLocalImageRead(tool: string, args: Record<string, unknown>) {
  return ['read_media_file', 'read_file'].includes(tool) && typeof args.path === 'string' && IMAGE_EXTENSIONS.test(args.path);
}

/** Pixels are returned only when explicitly requested by a vision-capable run. */
export async function importLocalImage(
  target: string,
  options: { roots: readonly string[]; dataDir?: string; includeModelImage?: boolean; signal?: AbortSignal },
  save: (bytes: Buffer, mimeType?: string) => Promise<{ url: string }>,
) {
  options.signal?.throwIfAborted();
  const resolved = await realpath(target);
  const problem = filesystemPathProblem(resolved, options) || filesystemApprovalReason(resolved, options);
  if (problem) throw new Error(problem);
  if (!IMAGE_EXTENSIONS.test(resolved)) throw new Error('只支持 PNG、JPEG、WebP、GIF 或 BMP 图片');
  const file = await open(resolved, 'r');
  try {
    const info = await file.stat();
    const limit = options.includeModelImage ? MCP_IMAGE_LIMITS.maxImageBytes : MAX_IMAGE_BYTES;
    if (!info.isFile() || info.size <= 0 || info.size > limit) throw new Error(options.includeModelImage ? '视觉输入图片必须是小于 2MB 的普通文件' : '图片必须是小于 32MB 的普通文件');
    const data = Buffer.alloc(info.size);
    let offset = 0;
    while (offset < data.length) {
      options.signal?.throwIfAborted();
      const { bytesRead } = await file.read(data, offset, data.length - offset, offset);
      if (!bytesRead) throw new Error('图片读取不完整，请重试');
      offset += bytesRead;
    }
    const mimeType = data.subarray(0, 8).equals(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1')) ? 'image/png'
      : data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff ? 'image/jpeg'
      : /^GIF8[79]a/.test(data.subarray(0, 6).toString('ascii')) ? 'image/gif'
      : data.subarray(0, 4).toString('ascii') === 'RIFF' && data.subarray(8, 12).toString('ascii') === 'WEBP' ? 'image/webp' : undefined;
    const image = options.includeModelImage ? validateMcpImage({ mimeType, data: data.toString('base64') }) : null;
    if (options.includeModelImage && !image) throw new Error('视觉输入仅支持二进制签名匹配的 PNG、JPEG、WebP 或 GIF 图片');
    options.signal?.throwIfAborted();
    const stored = await save(data, mimeType);
    options.signal?.throwIfAborted();
    return { url: stored.url, name: path.basename(resolved), size: data.length, ...(image ? { image } : {}) };
  } finally {
    await file.close();
  }
}
