import { AGENT_PLAN_UPDATE_TOOL_NAME, parseAgentPlanUpdateRequest, type AgentPlanUpdatePort } from '../contracts/agent-plan-update';
import type { ChatMessage } from '../contracts/chat';

export function executeAgentPlanUpdateCapability(input: {
  callId?: string;
  args: Record<string, unknown>;
  signal: AbortSignal;
  port?: AgentPlanUpdatePort;
}): { message: ChatMessage } {
  const message = (payload: unknown): ChatMessage => ({
    role: 'tool',
    tool_call_id: input.callId,
    content: JSON.stringify(payload),
  });
  if (input.signal.aborted) throw input.signal.reason || new Error('计划更新已取消');
  const request = parseAgentPlanUpdateRequest(input.args);
  if (!request) return { message: message({ ok: false, error: '计划更新参数无效；请仅提交有限的未完成步骤。', errorCode: 'INVALID_TOOL_ARGUMENTS' }) };
  if (!input.port) return { message: message({ ok: false, error: '当前 AgentRun 没有可更新的执行计划。', errorCode: 'CAPABILITY_MISSING' }) };
  const result = input.port.updatePlan(request);
  if (!result.ok) return { message: message({ ok: false, error: result.error, errorCode: 'INVALID_TOOL_ARGUMENTS' }) };
  if (result.revision < 1) return { message: message({ ok: false, error: '计划更新没有返回有效版本。', errorCode: 'INVALID_TOOL_ARGUMENTS' }) };
  return { message: message({ ok: true, tool: AGENT_PLAN_UPDATE_TOOL_NAME, revision: result.revision, steps: result.steps }) };
}