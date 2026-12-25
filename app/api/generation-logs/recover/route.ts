import { recoverAccepted65535ImageTask } from '@/apps/api/accepted-65535-image-task-recovery-composition';
import { isTrustedAppRequest } from '@/lib/auth';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  if (!isTrustedAppRequest(request)) return Response.json({ error: '需要管理员登录。' }, { status: 401 });
  const body = await request.json().catch(() => null);
  const input = body && typeof body === 'object' && !Array.isArray(body)
    ? body as Record<string, unknown>
    : {};
  const logId = String(input.logId || '').trim();
  const providerTaskId = String(input.providerTaskId || '').trim();
  const rawProviderResultUrls = input.providerResultUrls;
  let providerResultUrls: string[] | undefined;
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(logId)) {
    return Response.json({ error: '任务记录编号无效。' }, { status: 400 });
  }
  if (providerTaskId && !/^[a-zA-Z0-9_-]{1,100}$/.test(providerTaskId)) {
    return Response.json({ error: '服务商任务编号无效。' }, { status: 400 });
  }
  if (rawProviderResultUrls !== undefined) {
    if (!Array.isArray(rawProviderResultUrls) || !rawProviderResultUrls.every((url) => typeof url === 'string')) {
      return Response.json({ error: '服务商结果地址格式无效。' }, { status: 400 });
    }
    providerResultUrls = rawProviderResultUrls as string[];
  }
  try {
    const result = await recoverAccepted65535ImageTask({
      logId,
      ...(providerTaskId ? { providerTaskId } : {}),
      ...(providerResultUrls ? { providerResultUrls } : {}),
      signal: request.signal,
    });
    const status = result.status === 'error' ? result.log ? 409 : 404 : 200;
    return Response.json({ status: result.status, message: result.message }, {
      status,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    return Response.json({
      error: error instanceof Error ? error.message : '查询 65535 图片任务失败。',
    }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
}
