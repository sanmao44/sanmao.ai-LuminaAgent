import { isAuthorizedHostRequest } from '@/lib/auth';
import { pickFolder } from '@/lib/mcp/pick-folder';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  if (!isAuthorizedHostRequest(request)) {
    return Response.json({ error: '请在主机本机或已登录的局域网页面使用系统文件夹选择框。' }, { status: 401 });
  }
  try {
    return Response.json(await pickFolder({ purpose: 'media' }));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : '选择目录失败' }, { status: 400 });
  }
}
