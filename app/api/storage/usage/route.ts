import { isTrustedAppRequest } from '@/lib/auth';
import { getStorageUsage } from '@/lib/storage-maintenance';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  if (!isTrustedAppRequest(request)) return Response.json({ error: '需要管理员登录。' }, { status: 401 });
  try {
    return Response.json({ usage: await getStorageUsage() }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ error: '读取存储统计失败' }, { status: 500 });
  }
}
