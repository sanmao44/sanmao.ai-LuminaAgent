import { isAuthorizedHostRequest } from '@/lib/auth';
import { pickFolder } from '@/lib/mcp/pick-folder';

export const runtime = 'nodejs';

/**
 * 叫出系统原生的「选择文件夹」框，把用户选中的绝对路径回给面板。
 *
 * 选择框弹在**跑服务的那台机器**上。主机本机和已登录的局域网管理员都可以发起；
 * 远端操作时，主机桌面需要有人完成选择，远端也可以直接填写主机绝对路径。
 */
export async function POST(request: Request) {
  if (!isAuthorizedHostRequest(request)) {
    return Response.json({ error: '请在主机本机或已登录的局域网页面使用系统文件夹选择框。' }, { status: 401 });
  }
  try {
    return Response.json(await pickFolder());
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : '打不开系统选择框' }, { status: 400 });
  }
}
