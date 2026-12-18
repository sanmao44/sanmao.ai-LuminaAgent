import { agentTerminalApplication } from './agent-terminal-composition';
import { AgentTerminalApplicationError } from './agent-terminal-application';
import { browserBinding } from './agent-project-access-transport';
import { isAgentTerminalInput, isAgentTerminalSessionId, isAgentTerminalSize } from '@/packages/contracts/agent-terminal';
import { isAgentProjectDirectory } from '@/packages/contracts/project-command';

const noStore = { 'Cache-Control': 'no-store' };
const MAX_BODY_BYTES = 40 * 1024;

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return null;
  const contentLength = Number(request.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) return null;
  const text = await request.text().catch(() => '');
  if (!text || new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) return null;
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

function errorResponse(error: unknown) {
  if (error instanceof AgentTerminalApplicationError) {
    return Response.json({ error: error.message }, { status: error.status, headers: noStore });
  }
  return Response.json({ error: error instanceof Error ? error.message : '终端操作失败，请重试。' }, { status: 503, headers: noStore });
}

export async function handleAgentTerminalRequest(request: Request) {
  const binding = browserBinding(request);
  if (!binding) return Response.json({ error: '终端只允许从本机 SANMAO.AI 同源页面访问。' }, { status: 403, headers: noStore });

  if (request.method === 'GET') {
    const url = new URL(request.url);
    const sessionId = url.searchParams.get('sessionId');
    const afterText = url.searchParams.get('after') || '0';
    const after = Number(afterText);
    if (!isAgentTerminalSessionId(sessionId) || !Number.isSafeInteger(after) || after < 0) {
      return Response.json({ error: '终端会话编号或输出位置无效。' }, { status: 400, headers: noStore });
    }
    try { return Response.json(agentTerminalApplication.read({ owner: binding.owner, sessionId, after }), { headers: noStore }); }
    catch (error) { return errorResponse(error); }
  }

  if (request.method !== 'POST') return Response.json({ error: '终端请求方法无效。' }, { status: 405, headers: noStore });
  const body = await readJson(request);
  if (!body) return Response.json({ error: '终端请求内容无效或超出大小限制。' }, { status: 400, headers: noStore });

  try {
    if (body.action === 'start') {
      if (!isAgentProjectDirectory(body.directory) || !isAgentTerminalSize(body)) {
        return Response.json({ error: '请提供已授权项目目录和有效终端尺寸。' }, { status: 400, headers: noStore });
      }
      const session = await agentTerminalApplication.start({ owner: binding.owner, directory: body.directory, rows: body.rows, columns: body.columns });
      return Response.json(session, { status: 201, headers: noStore });
    }
    if (!isAgentTerminalSessionId(body.sessionId)) {
      return Response.json({ error: '终端会话编号无效。' }, { status: 400, headers: noStore });
    }
    const sessionId = body.sessionId;
    if (body.action === 'write') {
      if (!isAgentTerminalInput(body.data)) return Response.json({ error: '终端输入为空或超出大小限制。' }, { status: 400, headers: noStore });
      agentTerminalApplication.write({ owner: binding.owner, sessionId, data: body.data });
      return Response.json({ accepted: true }, { headers: noStore });
    }
    if (body.action === 'resize') {
      if (!isAgentTerminalSize(body)) return Response.json({ error: '终端尺寸无效。' }, { status: 400, headers: noStore });
      agentTerminalApplication.resize({ owner: binding.owner, sessionId, rows: body.rows, columns: body.columns });
      return Response.json({ resized: true }, { headers: noStore });
    }
    if (body.action === 'stop') {
      const session = await agentTerminalApplication.stop({ owner: binding.owner, sessionId });
      return Response.json(session, { headers: noStore });
    }
    return Response.json({ error: '终端操作类型无效。' }, { status: 400, headers: noStore });
  } catch (error) { return errorResponse(error); }
}
