import { getRuntimeModel } from '@/lib/store';
import { beginRuntimeRequest } from '@/lib/runtime-operation';
import { noteAgentModelFailure, noteAgentModelSuccess, orderAgentModelCandidates } from '@/lib/agent/model-health';
import type { AgentConnectOperation } from '@/packages/contracts/agent-connect';
import { createAgentApplicationComposition } from './agent-composition';
import { AgentConnectError } from './agent-connect-access';
import { resolveConnectModel } from './agent-connect-models';

/** One text completion, not an AgentRun: no tool loop, local memory, project grant or conversation history. */
export async function connectChat(input: Extract<AgentConnectOperation, { action: 'chat' }>, signal: AbortSignal,
  checkAccess: () => Promise<{ chat: boolean }>) {
  const choice = await resolveConnectModel('chat', input.modelId);
  if ('error' in choice) throw new AgentConnectError(403, choice.error);
  const selected = await getRuntimeModel(choice.id, 'chat');
  if (!selected || (choice.exact && selected.model.id !== choice.id)) throw new AgentConnectError(409, '所选对话模型不可用，请检查模型库。');
  const release = await beginRuntimeRequest('agent-connect-chat');
  try {
    let attempt = 0;
    const runtime = createAgentApplicationComposition({
      requestedModelId: choice.id, candidates: [selected], signal, operationIdPrefix: 'agent-connect-chat',
      nextAttempt: () => ++attempt, timeoutMs: 120_000, failoverTimeoutMs: 120_000, idleTimeoutMs: null,
      timeoutError: () => new Error('对话模型响应超时。'), orderCandidates: orderAgentModelCandidates,
      onModelHealthSuccess: noteAgentModelSuccess, onModelHealthFailure: noteAgentModelFailure,
    });
    if (!(await checkAccess()).chat) throw new AgentConnectError(403, '对话授权已撤销。');
    const reply = await runtime.invokeSpecificChatModel(selected, { messages: [{ role: 'user', content: input.prompt }] }, signal)
      .catch(() => { throw new AgentConnectError(502, '对话模型调用失败，请检查所选模型和服务商状态。'); });
    const text: unknown = reply?.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) throw new AgentConnectError(502, '该模型未返回文字。');
    return { modelId: selected.model.id, model: selected.model.displayName, text };
  } finally { await release(); }
}
