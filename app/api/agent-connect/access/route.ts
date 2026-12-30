import { z } from 'zod';
import { agentConnectAccess, runAgentConnect } from '@/apps/api/agent-connect-application';
import { readConnectModels, saveConnectModels } from '@/apps/api/agent-connect-models';
import { AgentConnectError } from '@/apps/api/agent-connect-access';
import { isAuthorizedHostRequest, isLoopbackRequest } from '@/lib/auth';
import {
  AGENT_CONNECT_MINUTES, AGENT_CONNECT_MODEL_KINDS, AGENT_CONNECT_NEEDS, AGENT_CONNECT_SERVICE_LIMIT,
  type AgentConnectDecision, type AgentConnectOperation,
} from '@/packages/contracts/agent-connect';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'no-store' };
const error = (message: string, status: number) => Response.json({ error: message }, { status, headers });
const serverId = z.string().trim().min(1).max(128);
const offset = z.number().int().min(0).max(1_000_000).default(0);
const command: z.ZodType<AgentConnectOperation> = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('status') }),
  z.strictObject({ action: z.literal('request'),
    needs: z.array(z.enum(AGENT_CONNECT_NEEDS)).min(1).max(AGENT_CONNECT_NEEDS.length).optional(),
    client: z.string().trim().min(1).max(64).regex(/^[\p{L}\p{N} ._/@()+-]+$/u) }),
  z.strictObject({ action: z.literal('models'), kind: z.enum(AGENT_CONNECT_MODEL_KINDS).optional(),
    capability: z.string().trim().min(1).max(64).optional(), query: z.string().trim().max(256).optional(),
    limit: z.number().int().min(1).max(50).optional(), offset }),
  z.strictObject({ action: z.literal('videoSnapshot'), requestId: z.uuidv4() }),
  z.strictObject({ action: z.literal('chat'), prompt: z.string().trim().min(1).max(20000), modelId: z.string().trim().min(1).max(256).optional() }),
  z.strictObject({ action: z.literal('history'), limit: z.number().int().min(1).max(50).default(10), offset }),
  z.strictObject({ action: z.literal('list'), serverId: serverId.optional(), query: z.string().trim().max(120).optional(), offset }),
  z.strictObject({ action: z.literal('call'), serverId, tool: z.string().regex(/^[\w.-]{1,128}$/u), arguments: z.record(z.string(), z.unknown()) }),
]);
const modelId = z.string().trim().min(1).max(256);
const models = z.strictObject({ chat: modelId, image: modelId, video: modelId, audio: modelId });
const permissions = {
  requestId: z.uuid(), mode: z.enum(['read', 'full']), mediaModels: z.boolean(), history: z.boolean(), chat: z.boolean(),
  services: z.array(z.strictObject({ id: serverId, revision: z.string().regex(/^[a-f0-9]{64}$/u) })).max(AGENT_CONNECT_SERVICE_LIMIT),
};
const decision: z.ZodType<AgentConnectDecision> = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('revoke'), requestId: z.uuid() }),
  z.strictObject({ action: z.literal('approve'), ...permissions, minutes: z.literal(AGENT_CONNECT_MINUTES) }),
  z.strictObject({ action: z.literal('update'), ...permissions, revision: z.number().int().nonnegative() }),
]);

async function readBody(request: Request) {
  const limit = 128 * 1024;
  if (!request.body || request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => undefined);
      throw new AgentConnectError(413, '请求超过 128 KB。');
    }
    chunks.push(value);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown; } catch { return null; }
}

async function handle(request: Request) {
  try {
    const host = request.headers.get('host') || new URL(request.url).host;
    const forwarded = request.headers.get('x-forwarded-for');
    const forwardedHost = request.headers.get('x-forwarded-host');
    if (!isLoopbackRequest(request) || (forwardedHost && forwardedHost !== host)
      || (forwarded && !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(forwarded))) {
      return error('请在主机本机管理和使用智能体扩展权限。', 403);
    }
    if (request.method === 'POST') {
      // A stdio process can only request/check its own pairing and use previously granted scopes.
      const secret = /^Bearer ([a-f0-9]{64})$/u.exec(request.headers.get('authorization') ?? '')?.[1];
      if (!secret || request.headers.has('origin') || request.headers.has('sec-fetch-site')) return error('无效的本机智能体连接。', 403);
      const input = command.safeParse(await readBody(request));
      if (!input.success) return error('智能体请求参数无效。', 400);
      return Response.json(await runAgentConnect(secret, input.data, request.signal), { headers });
    }
    // The pairing code is for human verification, not an authorization credential.
    const origin = new URL(request.url).protocol + '//' + host;
    if (!isAuthorizedHostRequest(request) || request.headers.has('authorization')
      || request.headers.get('sec-fetch-site') !== 'same-origin'
      || (request.method !== 'GET' && request.headers.get('origin') !== origin)) {
      return error('请在主机本机的 SANMAO.AI 设置页管理授权。', 403);
    }
    if (new URL(request.url).searchParams.get('view') === 'models') {
      if (request.method === 'PATCH') {
        const selection = models.safeParse(await readBody(request));
        if (!selection.success || !await saveConnectModels(selection.data)) return error('模型已停用、未发布或类型不匹配，请刷新后重新选择。', 400);
      }
      return Response.json(await readConnectModels(), { headers });
    }
    if (request.method === 'PATCH') {
      const input = decision.safeParse(await readBody(request));
      if (!input.success) return error('授权设置无效。', 400);
      await agentConnectAccess.decide(input.data);
    }
    return Response.json(await agentConnectAccess.settings(), { headers });
  } catch (cause) {
    return cause instanceof AgentConnectError ? error(cause.message, cause.status) : error('无法处理智能体连接，请检查本机服务。', 503);
  }
}
export const GET = handle;
export const PATCH = handle;
export const POST = handle;
