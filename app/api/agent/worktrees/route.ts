import { listComposedAgentProjectWorktrees, readComposedAgentProjectWorktreeDiff } from '@/apps/api/agent-entrypoint';
import { isTrustedAppRequest } from '@/lib/auth';
import { beginRuntimeRequest } from '@/lib/runtime-operation';

export const runtime = 'nodejs';

const noStore = { 'Cache-Control': 'no-store' };

export async function GET(request: Request) {
  if (!isTrustedAppRequest(request)) return Response.json({ error: '非法请求来源。' }, { status: 403, headers: noStore });
  const params = new URL(request.url).searchParams;
  const directory = params.get('directory')?.trim() || '';
  if (!directory) return Response.json({ error: '请先选择一个授权项目。' }, { status: 400, headers: noStore });
  const hasWorktreeKey = params.has('worktreeKey');
  const worktreeKey = params.get('worktreeKey')?.trim() || '';
  if (hasWorktreeKey && !/^[a-f\d]{24}$/iu.test(worktreeKey)) {
    return Response.json({ error: 'worktree 标识无效。' }, { status: 400, headers: noStore });
  }

  let release: (() => Promise<void>) | null = null;
  try { release = await beginRuntimeRequest('agent'); }
  catch { return Response.json({ error: '应用正在更新或维护，请稍后再试。' }, { status: 409, headers: noStore }); }
  try {
    const result = hasWorktreeKey
      ? await readComposedAgentProjectWorktreeDiff(directory, worktreeKey, request.signal)
      : await listComposedAgentProjectWorktrees(directory, request.signal);
    const status = result.ok ? 200 : result.errorCode === 'PROJECT_PATH_REJECTED' ? 403 : 400;
    return Response.json(result, { status, headers: noStore });
  } catch {
    return Response.json({ ok: false, worktrees: [], truncated: false, errorCode: 'PROJECT_WORKTREE_LIST_FAILED', message: '读取隔离 worktree 状态失败；项目文件未修改。' }, { status: 500, headers: noStore });
  } finally {
    await release?.().catch(() => undefined);
  }
}
