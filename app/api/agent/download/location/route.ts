import { isTrustedAppRequest } from '@/lib/auth';
import { revealLocalDeviceDelivery } from '@/lib/agent/local-device-delivery';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  if (!isTrustedAppRequest(request)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return Response.json({ error: '打开交付位置请求必须使用 JSON。' }, { status: 400 });
  }
  const input = await request.json().catch(() => null) as { path?: unknown } | null;
  try {
    const delivery = await revealLocalDeviceDelivery(input?.path);
    return Response.json({ ok: true, name: delivery.name });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : '打开文件位置失败' }, { status: 400 });
  }
}
