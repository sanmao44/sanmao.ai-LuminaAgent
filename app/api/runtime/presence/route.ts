import { isTrustedAppRequest, networkMode } from '@/lib/auth';
import { countConnectedRuntimeDevices, touchRuntimePresence } from '@/lib/runtime-presence';
import type { RuntimePresenceRequest, RuntimePresenceStatus } from '@/packages/contracts/runtime-service';

export const runtime = 'nodejs';

const noStoreHeaders = { 'Cache-Control': 'no-store' };

export async function GET(request: Request) {
  if (!isTrustedAppRequest(request)) return Response.json({ error: '需要管理员登录。' }, { status: 401, headers: noStoreHeaders });
  const connectedDevices = networkMode() === 'lan' ? await countConnectedRuntimeDevices() : 0;
  return Response.json({ connectedDevices } satisfies RuntimePresenceStatus, { headers: noStoreHeaders });
}

export async function POST(request: Request) {
  if (!isTrustedAppRequest(request)) return Response.json({ error: '需要管理员登录。' }, { status: 401, headers: noStoreHeaders });
  if (networkMode() !== 'lan') return Response.json({ ok: true }, { headers: noStoreHeaders });
  const body = await request.json().catch(() => null) as Partial<RuntimePresenceRequest> | null;
  if (!body || typeof body.clientId !== 'string' || body.clientId.length > 96) {
    return Response.json({ error: '设备标识无效。' }, { status: 400, headers: noStoreHeaders });
  }
  try {
    if (!await touchRuntimePresence(body.clientId)) return Response.json({ error: '设备标识无效。' }, { status: 400, headers: noStoreHeaders });
    return Response.json({ ok: true }, { headers: noStoreHeaders });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : '在线状态更新失败。' }, { status: 500, headers: noStoreHeaders });
  }
}