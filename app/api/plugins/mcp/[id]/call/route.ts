import { isAdminRequest } from '@/lib/auth';
import { testPluginMarketplaceMcpTool } from '@/apps/api/plugin-marketplace-mcp-application';

export const runtime = 'nodejs';
const MAX_TEST_ARGUMENTS_BYTES = 24 * 1024;

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function decode(value: string) {
  try { return decodeURIComponent(value); } catch { return value; }
}

/** Explicit, opt-in tool test. Only tools the live server marks read-only are eligible. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!isAdminRequest(request)) return Response.json({ error: '需要管理员登录。' }, { status: 401 });
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > MAX_TEST_ARGUMENTS_BYTES) return Response.json({ error: '工具测试参数超过 24KB。' }, { status: 413 });

  let body: Record<string, unknown>;
  try {
    if (!request.body) throw new Error('empty request');
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let byteLength = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        byteLength += value.byteLength;
        if (byteLength > MAX_TEST_ARGUMENTS_BYTES) {
          await reader.cancel('marketplace test body limit exceeded').catch(() => undefined);
          return Response.json({ error: '工具测试参数超过 24KB。' }, { status: 413 });
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const bytes = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), byteLength);
    body = object(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))) || {};
  } catch {
    return Response.json({ error: '工具测试参数不是有效 JSON。' }, { status: 400 });
  }
  const toolName = typeof body.toolName === 'string' ? body.toolName.trim() : '';
  const args = object(body.arguments);
  if (!toolName || toolName.length > 128 || !args) return Response.json({ error: '请提供工具名称和 JSON 对象参数。' }, { status: 400 });

  const { id } = await context.params;
  const result = await testPluginMarketplaceMcpTool({ serverId: decode(id), toolName, arguments: args });
  return Response.json(result.body, { status: result.status });
}
