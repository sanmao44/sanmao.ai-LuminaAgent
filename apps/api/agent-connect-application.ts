import { listGenerationLogsPage } from '@/lib/generation-log';
import { connectModelPolicy, visibleConnectModels } from './agent-connect-models';
import { agentVideoRequestKey, type AgentConnectOperation } from '@/packages/contracts/agent-connect';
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
  if (input.action === 'request') return agentConnectAccess.request(secret, input.client, input.needs);
  if (input.action === 'list' || input.action === 'call') return connectTools(agentConnectAccess, secret, input, signal);
  const grant = await agentConnectAccess.require(secret);
  const recheck = () => agentConnectAccess.require(secret, grant);
  if (input.action === 'models') {
    const catalog = await visibleConnectModels(grant.mediaModels, grant.chat, input);
    await recheck();
    const permitted = !input.kind ? grant.mediaModels || grant.chat : input.kind === 'chat' ? grant.chat : grant.mediaModels;
    return permitted ? catalog : {
      ...catalog, next: '查看模型需要对话或媒体模型权限，请用户在「智能体接入 → 调整权限」选择所需能力。',
    };
  }
  if (input.action === 'chat') {
    if (!grant.chat) throw new AgentConnectError(403, '此连接未获授权调用对话模型，请用户在「智能体接入 → 调整权限」开启对话模型调用。');
    const { connectChat } = await import('./agent-connect-chat');
    return connectChat(input, signal, recheck);
  }
  if (input.action === 'history' || input.action === 'videoSnapshot') {
    if (!grant.history) throw new AgentConnectError(403, '此连接未获授权查看媒体生成记录，请用户在「智能体接入 → 调整权限」开启生成记录。');
    if (input.action === 'videoSnapshot') {
      // Do not advance the poller: even a status refresh can claim a delayed submission.
      const { findVideoTaskByIdempotencyKey } = await import('@/lib/video-task-store');
      const task = await findVideoTaskByIdempotencyKey(agentVideoRequestKey(input.requestId));
      await recheck();
      if (task?.source !== 'agent' || !task.requestFingerprint) {
        throw new AgentConnectError(404, '暂未找到该请求的本地视频记录。请稍后用同一 requestId 再查，未查到不代表未提交，请勿自动重发。');
      }
      const { id, status, modelId, modelName, providerProgress, createdAt, completedAt, errorCode } = task;
      return { ok: status !== 'failed' && status !== 'cancelled', task: {
        id, status, modelId, modelName, providerProgress, createdAt, completedAt, errorCode, videoUrls: mediaLinks(task.videoUrls),
      } };
    }
    const page = await listGenerationLogsPage(input.limit, input.offset);
    await recheck();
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
