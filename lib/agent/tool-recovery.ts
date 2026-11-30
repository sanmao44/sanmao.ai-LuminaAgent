import type { ToolRuntimeFailure } from '@/packages/tool-runtime/runtime';

export type AgentToolFailureRecord = ToolRuntimeFailure & {
  toolName?: string;
  readOnly?: boolean;
};

export type AgentToolRecoveryPlan = {
  action: 'repair_arguments' | 'retry_readonly' | 'stop';
  category: ToolRuntimeFailure['category'];
  toolNames: string[];
  instruction: string;
  userMessage: string;
};

function failureSignature(failure: AgentToolFailureRecord) {
  return [failure.toolName || '', failure.category, failure.code, failure.message].join('\\u0000');
}

/**
 * Convert runtime failure evidence into one bounded recovery decision.
 *
 * The application deliberately gets one recovery attempt only. A second
 * failure, a policy/capability failure, or an unclassified result must be
 * surfaced instead of being handed back to an unconstrained tool loop.
 */
export function planAgentToolFailureRecovery(
  failures: readonly AgentToolFailureRecord[],
): AgentToolRecoveryPlan | null {
  if (!failures.length) return null;
  const unique = new Set(failures.map(failureSignature));
  const first = failures[0];
  if (failures.length !== 1 || unique.size > 1 || !first.toolName) {
    return {
      action: 'stop',
      category: first.category,
      toolNames: [...new Set(failures.map((failure) => failure.toolName).filter((name): name is string => Boolean(name)))],
      instruction: '工具本轮出现多个失败或同一失败重复出现。不要继续试探或重放调用；整理已确认的结果和失败证据，说明需要用户决定的下一步。',
      userMessage: '本轮出现重复或不同类型的工具失败，已停止自动重试，避免继续空转或重复产生外部副作用。请根据失败证据决定是否更换工具、补充权限或提供新线索。',
    };
  }
  const hasArgumentValidationEvidence = first.evidence.some((item) =>
    item.kind === 'arguments'
    && ((item.signal === 'json_parse' && item.value === 'invalid')
      || (item.signal === 'validation_code' && typeof item.value === 'string' && item.value.length > 0)));
  if (first.category === 'model_misuse' && first.recovery === 'repair_arguments' && hasArgumentValidationEvidence) {
    return {
      action: 'repair_arguments',
      category: first.category,
      toolNames: [first.toolName || ''],
      instruction: `工具 ${first.toolName} 的参数被运行时拒绝。只允许修正参数后重新调用同一个工具一次；不要重复原参数，不要改用写入工具，也不要把未成功的调用说成完成。`,
      userMessage: `工具 ${first.toolName} 的参数无效。Agent 已进入一次性参数修正，不会无限重试。`,
    };
  }
  const hasTransportEvidence = first.evidence.some((item) =>
    (item.kind === 'execution' || item.kind === 'result')
      && item.signal === 'network_error_code' && typeof item.value === 'string' && item.value.length > 0);
  if (first.category === 'environment' && first.recovery === 'inspect_and_retry' && first.retryable && first.readOnly === true && hasTransportEvidence) {
    return {
      action: 'retry_readonly',
      category: first.category,
      toolNames: [first.toolName || ''],
      instruction: `工具 ${first.toolName} 遇到有传输证据的环境故障。先依据该传输错误码判断，再对同一个只读工具重试一次；禁止改成写操作或重复提交可能产生副作用的请求。`,
      userMessage: `工具 ${first.toolName} 遇到可确认的环境故障。Agent 将对同一只读调用重试一次，若仍失败会停止并给出排除证据。`,
    };
  }
  const categoryMessage = first.category === 'policy_blocked'
    ? '权限或策略拦截，不能通过重复调用绕过。'
    : first.category === 'capability_missing'
      ? '当前没有可用的对应工具能力。'
      : '失败缺少足够的安全恢复证据，不能自动重放。';
  return {
    action: 'stop',
    category: first.category,
    toolNames: [first.toolName || ''],
    instruction: `${categoryMessage}整理已确认的失败证据并停止，不要继续试探工具。`,
    userMessage: `${categoryMessage}本轮已停止自动调用，避免把未确认的结果说成成功。`,
  };
}
