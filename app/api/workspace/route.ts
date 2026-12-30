import { CanvasCollaboration } from '@/apps/api/canvas-collaboration';
import { createHash, randomUUID } from 'node:crypto';
import { isTrustedAppRequest, isLoopbackRequest, networkMode } from '@/lib/auth';
import { ensureMediaLibrary } from '@/lib/media-library';
import { validateWorkspaceShape } from '@/lib/workspace-format';
import { ensureDataFoundation } from '@/lib/data-foundation';
import { serverWorkspaceRepository, type StoredWorkspaceSnapshot } from '@/lib/repositories/server-workspace-repository';

export const runtime = 'nodejs';

const collaboration = new CanvasCollaboration(serverWorkspaceRepository, randomUUID);
const maxWorkspaceBytes = 80 * 1024 * 1024;
let workspaceMutationChain: Promise<unknown> = Promise.resolve();

function revisionOf(workspace: StoredWorkspaceSnapshot | null) {
  const value = Number(workspace?.revision || 0);
  return Number.isInteger(value) && value >= 0 ? value : 0;
}

function contentHashOf(workspace: StoredWorkspaceSnapshot | null) {
  if (!workspace) return null;
  const { revision: _revision, ...content } = workspace;
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}

function runWorkspaceMutation<T>(operation: () => Promise<T>) {
  const result = workspaceMutationChain.then(operation, operation);
  workspaceMutationChain = result.then(() => undefined, () => undefined);
  return result;
}

export async function GET(request: Request) {
  if (!isTrustedAppRequest(request)) return Response.json({ error: '需要管理员登录后访问工作区。' }, { status: 401 });
  if (new URL(request.url).searchParams.get('meta') === '1') {
    try {
      const metadata = await serverWorkspaceRepository.metadata();
      return Response.json({
        ok: true,
        workspace: null,
        updatedAt: metadata?.updatedAt || null,
        revision: metadata?.revision || 0,
      }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      return Response.json({ error: error instanceof Error ? error.message : '读取工作区元数据失败' }, { status: 500 });
    }
  }
  // 工作区会立刻触发画布素材请求；必须先完成历史素材并入，避免迁移期间返回 404。
  try {
    await ensureDataFoundation();
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : '本地数据迁移失败，已保留原数据' }, { status: 503 });
  }
  await ensureMediaLibrary();
  try {
    const workspace = await serverWorkspaceRepository.read();
    return Response.json({
      ok: true,
      workspace,
      updatedAt: workspace?.updatedAt || null,
      revision: revisionOf(workspace),
      contentHash: contentHashOf(workspace),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : '读取工作区失败' }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  if (!isTrustedAppRequest(request)) return Response.json({ error: '需要管理员登录后保存工作区。' }, { status: 401 });
  try {
    await ensureDataFoundation();
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : '本地数据迁移失败，已保留原数据' }, { status: 503 });
  }
  try {
    const contentLength = Number(request.headers.get('content-length') || 0);
    if (contentLength > maxWorkspaceBytes + 4096) throw new Error('工作区数据超过 80MB');
    const body = await request.json();
    const hasExpectedRevision = Boolean(body && typeof body === 'object' && Object.prototype.hasOwnProperty.call(body, 'expectedRevision'));
    const expectedRevision = hasExpectedRevision && Number.isInteger(Number(body.expectedRevision))
      ? Math.max(0, Number(body.expectedRevision))
      : 0;
    const result = await runWorkspaceMutation(async () => {
      const workspace = validateWorkspaceShape(body?.workspace) as unknown as StoredWorkspaceSnapshot;
      const previous = await serverWorkspaceRepository.read();
      const currentRevision = revisionOf(previous);
      // Requests from pre-CAS clients did not carry expectedRevision. Keep
      // those clients writable; only new clients opt into conflict detection.
      if (hasExpectedRevision && expectedRevision !== currentRevision) {
        return Response.json({ ok: false, code: 'WORKSPACE_CONFLICT', error: '工作区已被其他窗口更新，请刷新后再保存', revision: currentRevision, updatedAt: previous?.updatedAt || null, contentHash: contentHashOf(previous) }, { status: 409, headers: { 'Cache-Control': 'no-store' } });
      }
      collaboration.protect(previous, workspace);
      workspace.updatedAt = Math.max(
        Date.now(),
        Number(workspace.updatedAt),
        Number(previous?.updatedAt || 0) + 1,
      );
      workspace.revision = currentRevision + 1;
      if (Buffer.byteLength(JSON.stringify(workspace, null, 2), 'utf8') > maxWorkspaceBytes) throw new Error('工作区数据超过 80MB');
      await serverWorkspaceRepository.write(workspace);
      return Response.json({ ok: true, updatedAt: workspace.updatedAt, revision: workspace.revision, contentHash: contentHashOf(workspace) }, { headers: { 'Cache-Control': 'no-store' } });
    });
    return result;
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : '保存工作区失败' }, { status: 400 });
  }
}

/** Keep collaboration commits on the exact same CAS writer as snapshot PUTs. */
export async function POST(request: Request) {
  const headers = { 'Cache-Control': 'no-store' };
  if (!isTrustedAppRequest(request)) return Response.json({ error: '需要重新登录' }, { status: 401, headers });
  if (networkMode() !== 'lan') return Response.json({ lan: false, host: false }, { headers });
  try {
    if (Number(request.headers.get('content-length')) > maxWorkspaceBytes) throw new Error('协作操作过大');
    const input = await request.json();
    if (input?.action === 'start' || input?.action === 'join') await ensureDataFoundation();
    const host = isLoopbackRequest(request);
    const result = await runWorkspaceMutation(() => collaboration.exchange(input, host));
    return Response.json(result, { headers });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : '协作同步失败' }, { status: 400, headers });
  }
}
