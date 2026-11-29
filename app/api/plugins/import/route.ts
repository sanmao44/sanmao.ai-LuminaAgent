import { randomUUID } from 'node:crypto';
import { isAdminRequest } from '@/lib/auth';
import { installPluginArchive } from '@/lib/plugins/installer';
import type { PluginCatalogEntry } from '@/packages/contracts/plugin';

export const runtime = 'nodejs';

const MAX_UPLOAD_BYTES = 24 * 1024 * 1024;

async function readUpload(request: Request) {
  const declaredLength = Number(request.headers.get('content-length') || 0);
  if (declaredLength > MAX_UPLOAD_BYTES) throw new Error('插件 ZIP 超过 24MB 安全上限。');
  if (!request.body) throw new Error('没有收到插件 ZIP。');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_UPLOAD_BYTES) {
        await reader.cancel('payload size limit exceeded').catch(() => undefined);
        throw new Error('插件 ZIP 超过 24MB 安全上限。');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new Uint8Array(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))));
}

function uploadLabel(value: string | null) {
  let decoded = '';
  try { decoded = decodeURIComponent(value || ''); } catch { decoded = ''; }
  const name = decoded.replace(/[\\/\u0000-\u001f\u007f]/g, '').replace(/\.zip$/i, '').trim().slice(0, 100);
  return name || '本地插件包';
}

export async function POST(request: Request) {
  if (!isAdminRequest(request)) return Response.json({ error: '需要管理员登录。' }, { status: 401 });
  if (!/^application\/(?:zip|x-zip-compressed|octet-stream)(?:;|$)/i.test(request.headers.get('content-type') || '')) {
    return Response.json({ error: '请以 ZIP 文件方式导入兼容插件包。' }, { status: 415 });
  }
  try {
    const label = uploadLabel(request.headers.get('x-plugin-filename'));
    const plugin: PluginCatalogEntry = {
      id: `doubao-compatible:${randomUUID()}`,
      name: label,
      displayName: label,
      description: '从本地 ZIP 导入的兼容插件包。',
      category: '本地导入',
      marketplace: 'doubao-compatible',
      format: 'portable',
      source: { kind: 'local' },
      capabilities: [],
      supportedCapabilities: [],
      unsupportedCapabilities: [],
      installable: true,
    };
    const result = await installPluginArchive(plugin, await readUpload(request), { allowSkillOnly: true });
    return Response.json({ ok: true, ...result });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : '导入插件 ZIP 失败。' }, { status: 400 });
  }
}
