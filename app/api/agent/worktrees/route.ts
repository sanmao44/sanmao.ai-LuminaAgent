import { listComposedAgentProjectWorktrees } from '@/apps/api/agent-entrypoint';
import { isTrustedAppRequest } from '@/lib/auth';
import { beginRuntimeRequest } from '@/lib/runtime-operation';
import { listFilesystemRoots } from '@/lib/mcp/filesystem-roots';
import { isSelectedProjectDirectory } from '@/lib/agent/project-typecheck';

export const runtime = 'nodejs';

const noStore = { 'Cache-Control': 'no-store' };

export async function GET(request: Request) {
  if (!isTrustedAppRequest(request)) return Response.json({ error: '非法请求来源。' }, { status: 403, headers: noStore });
  const directory = new URL(request.url).searchParams.get('directory')?.trim() || '';
  if (!directory || !isSelectedProjectDirectory(directory, listFilesystemRoots())) {
    return Response.json({ error: '隔离 worktree 列表只适用于当前已授权的项目根目录。' }, { status: 403, headers: noStore });
  }

  let release: (() => Promise<void>) | null = null;
  try { release = await beginRuntimeRequest('agent'); }
  catch { return Response.json({ error: '应用正在更新或维护，请稍后再试。' }, { status: 409, headers: noStore }); }
  try {
    const result = await listComposedAgentProjectWorktrees(directory, request.signal);
    return Response.json(result, { status: result.ok ? 200 : 400, headers: noStore });
  } catch {
    return Response.json({ ok: false, worktrees: [], truncated: false, errorCode: 'PROJECT_WORKTREE_LIST_FAILED', message: '读取隔离 worktree 状态失败；项目文件未修改。' }, { status: 500, headers: noStore });
  } finally {
    await release?.().catch(() => undefined);
  }
}
