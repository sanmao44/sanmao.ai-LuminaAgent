import { isTrustedAppRequest } from '@/lib/auth';
import { buildArtifactResponse } from '@/lib/artifacts/download';
import { buildArtifactPreviewResponse } from '@/lib/artifacts/preview';
import { saveAgentProjectArtifact } from '@/apps/api/agent-project-artifact-application';
import { projectArtifactDelivery } from '@/lib/agent/project-artifact-delivery';
import type { AgentProjectArtifactSaveRequest } from '@/packages/contracts/project-artifact';

export const runtime = 'nodejs';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!isTrustedAppRequest(request)) return new Response('Unauthorized', { status: 401 });
  const { id } = await context.params;
  // 预览走同一份产物：只有显式带 preview=1 才解析内容，默认仍然是原样下载。
  const url = new URL(request.url);
  if (url.searchParams.has('preview')) {
    return buildArtifactPreviewResponse(String(id || ''), { theme: url.searchParams.get('theme') || '' });
  }
  return buildArtifactResponse(String(id || ''), undefined, { inline: url.searchParams.get('inline') === '1' });
}


const saveStatus = (code: string) => code === 'INVALID_ARTIFACT_ID' || code === 'INVALID_DIRECTORY' ? 400
  : code === 'PROJECT_NOT_AUTHORIZED' || code === 'PROJECT_READ_ONLY' ? 403
    : code === 'ARTIFACT_NOT_FOUND' ? 404
      : code === 'FILE_ALREADY_EXISTS' ? 409 : 500;

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!isTrustedAppRequest(request)) return new Response('Unauthorized', { status: 401 });
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return Response.json({ error: '项目文件保存请求必须使用 JSON。' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }
  const { id } = await context.params;
  const input = await request.json().catch(() => null) as AgentProjectArtifactSaveRequest | null;
  if (!input || typeof input.directory !== 'string') {
    return Response.json({ error: '请选择要保存到的项目目录。' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }
  const result = await saveAgentProjectArtifact({ artifactId: String(id || ''), directory: input.directory }, projectArtifactDelivery);
  return Response.json(result, { status: result.ok ? 200 : saveStatus(result.errorCode), headers: { 'Cache-Control': 'no-store' } });
}
