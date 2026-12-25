import { CANGYUAN_DEEPSEEK_OCR_MAX_BYTES, isCangyuanOcrPurpose, type CangyuanOcrInput, type CangyuanOcrResult } from '@/packages/contracts/cangyuan-tools';

const SUPPORTED_OCR_EXTENSIONS = new Set(['pdf', 'doc', 'docx', 'ppt', 'pptx', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff']);

export class CangyuanToolsInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CangyuanToolsInputError';
  }
}

export type CangyuanToolsApplicationPorts = {
  recognizeDocument(input: CangyuanOcrInput, signal?: AbortSignal): Promise<CangyuanOcrResult>;
};

function parseOcrInput(value: unknown): CangyuanOcrInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new CangyuanToolsInputError('OCR 请求格式无效。');
  const input = value as Record<string, unknown>;
  const providerId = typeof input.providerId === 'string' ? input.providerId.trim() : '';
  if (!providerId || providerId.length > 180) throw new CangyuanToolsInputError('请选择有效的沧元算力连接。');
  if (!isCangyuanOcrPurpose(input.purpose)) throw new CangyuanToolsInputError('请选择有效的 OCR 识别模式。');
  const file = input.file && typeof input.file === 'object' && !Array.isArray(input.file)
    ? input.file as Record<string, unknown>
    : {};
  const name = typeof file.name === 'string' ? file.name.replace(/\\/g, '/').split('/').pop()?.trim() || '' : '';
  const extension = name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() || '';
  if (!name || name.length > 240 || !SUPPORTED_OCR_EXTENSIONS.has(extension)) {
    throw new CangyuanToolsInputError('OCR 支持 PDF、Word、PowerPoint、PNG、JPEG、WebP、GIF、BMP 和 TIFF 文件。');
  }
  const mimeType = typeof file.mimeType === 'string' ? file.mimeType.split(';', 1)[0].trim().toLowerCase() : '';
  const bytes = file.bytes;
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) throw new CangyuanToolsInputError('请选择非空文件。');
  if (bytes.byteLength > CANGYUAN_DEEPSEEK_OCR_MAX_BYTES) throw new CangyuanToolsInputError('OCR 文件不能超过 100 MiB。');
  return { providerId, purpose: input.purpose, file: { name, mimeType, bytes } };
}

export function createCangyuanToolsApplication(ports: CangyuanToolsApplicationPorts) {
  return {
    async recognizeDocument(value: unknown, signal?: AbortSignal) {
      return ports.recognizeDocument(parseOcrInput(value), signal);
    },
  };
}
