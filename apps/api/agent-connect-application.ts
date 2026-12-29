import { listGenerationLogsPage } from '@/lib/generation-log';
import { connectModelPolicy, visibleConnectModels } from './agent-connect-models';
import type { AgentConnectOperation } from '@/packages/contracts/agent-connect';
import { AgentConnectError, createAgentConnectAccess } from './agent-connect-access';
import { connectTools } from './agent-connect-tools';

export const agentConnectAccess = createAgentConnectAccess();

// Return only local media handles. No prompts, reference images, raw errors, provider URLs or signed query strings.
function mediaLinks(items: readonly string[] = []) {
  return items.flatMap(value => {
    if (!/^\/api\/storage\/(?:file|audio|video)\?/u.test(value)) return [];
    const url = new URL(value, 'http://localhost');
    const name = url.searchParams.get('name');
    return name ? [url.pathname + '?name=' + encodeURIComponent(name)] : [];
  });
}

export async function runAgentConnect(secret: string, input: AgentConnectOperation, signal: AbortSignal) {
  if (input.action === 'status') return { ...await agentConnectAccess.status(secret), modelPolicy: await connectModelPolicy() };
  if (input.action === 'request') return agentConnectAccess.request(secret, input.client);
  if (input.action === 'list' || input.action === 'call') return connectTools(agentConnectAccess, secret, input, signal);
  const grant = await agentConnectAccess.require(secret);
  if (input.action === 'models') return visibleConnectModels(grant.mediaModels, grant.chat);
  if (input.action === 'chat') {
    if (!grant.chat) throw new AgentConnectError(403, '此连接未获授权调用对话模型。');
    const { connectChat } = await import('./agent-connect-chat');
    return connectChat(input, signal, () => agentConnectAccess.require(secret, grant.requestId));
  }
  if (input.action === 'history') {
    if (!grant.history) throw new AgentConnectError(403, '此连接未获授权查看媒体生成记录。');
    const page = await listGenerationLogsPage(input.limit, input.offset);
    return {
      logs: page.logs.filter(log => log.taskKind !== 'llm' && log.mode !== 'llm' && (log.mediaKind || log.mode !== 'agent' || log.imageUrls?.length || log.videoUrls?.length || log.audioUrl))
        .map(log => ({ id: log.id, createdAt: log.createdAt, status: log.status, mode: log.mode,
          model: log.modelName, ...(log.mode === 'video' ? { taskId: log.taskId || log.id } : {}),
          urls: mediaLinks([...(log.imageUrls ?? []), ...(log.videoUrls ?? []), log.audioUrl ?? '']),
        })),
      nextOffset: page.hasMore ? page.offset + page.limit : null,
    };
  }
  throw new AgentConnectError(400, '未知的智能体操作。');
}
