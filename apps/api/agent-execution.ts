import { isDeepStrictEqual } from 'node:util';
import type { ChatMessage } from '@/lib/providers';
import { isArchiveToolCall } from '@/lib/tools';
import { SKILL_TOOL_MAX_CALLS } from '@/lib/skills';
import { stripToolCallMarkup } from '@/lib/skills';
import type { ToolLoopTraceStep, ToolLoopCall, ToolLoopMessage, ToolLoopReply } from '@/packages/tool-runtime/tool-loop';
import type { ToolRuntime, ToolRuntimeBatchExecution, ToolRuntimeCall, ToolRuntimeFailure } from '@/packages/tool-runtime/runtime';
import { planAgentToolFailureRecovery, type AgentToolRecoveryPlan } from '@/lib/agent/tool-recovery';
import { parseInlineToolCalls } from '@/lib/agent/inline-tool-calls';
import type { ModelToolSchema } from '@/lib/tools/registry';

type ToolReply = { content?: unknown; tool_calls?: unknown; reasoning_content?: unknown } | null;

export type CapabilityFollowupOptions = {
  messages: ChatMessage[];
  contextMaxChars?: number;
  signal: AbortSignal;
  now?: () => number;
  toolRuntime: Pick<ToolRuntime, 'runLoop' | 'executeCalls'>;
  boundAgentContext?: (messages: ToolLoopMessage[], maxChars: number) => ToolLoopMessage[];
  boundToolResult: (content: string) => string;
  callModel: (input: { messages: ChatMessage[]; tools: unknown[]; step: number }) => Promise<ToolReply>;
  maxSteps?: number;
  maxCalls?: number;
  deadlineMs?: number;
  skillTools: readonly unknown[];
  artifactTools: readonly unknown[];
  skillToolCalls: number;
  artifactRequested: boolean;
  skipArtifactFollowup?: boolean;
  continueAfterImage?: boolean;
  imageAttemptUnavailable?: boolean;
  initialToolCalls: readonly ToolLoopCall[];
  hasGenerated: boolean;
  hasGeneratedFiles: boolean;
  hasWebSearch: boolean;
  setDeferredCalls?: (calls: ToolRuntimeCall[]) => void;
};

export type CapabilityFollowupResult = {
  skillText: string;
  artifactText: string;
  trace: ToolLoopTraceStep[];
};

function modelToolName(tool: unknown) {
  if (!tool || typeof tool !== 'object') return '';
  const functionValue = (tool as { function?: unknown }).function;
  if (!functionValue || typeof functionValue !== 'object') return '';
  const name = (functionValue as { name?: unknown }).name;
  return typeof name === 'string' ? name : '';
}

/** Select a real offered call from a second model response. Execution still goes through Tool Runtime. */
export function recoverInitialToolCalls(reply: ToolReply, tools: readonly ModelToolSchema[]): ToolRuntimeCall[] {
  const offered = new Set(tools.map((tool) => tool.function.name));
  const calls: ToolLoopCall[] = Array.isArray(reply?.tool_calls) ? reply.tool_calls : [];
  const valid = calls.filter((call): call is ToolRuntimeCall => typeof call?.function?.name === 'string' && offered.has(call.function.name));
  return valid.length ? valid : parseInlineToolCalls(reply?.content, tools).slice(0, 1);
}

function rejectedToolResult(call: ToolLoopCall, error = '本轮续轮只允许调用当前下发的工具；请不要调用文件、图片或其他未提供的工具，直接根据已有结果继续回答用户。'): ToolLoopMessage {
  return { role: 'tool', tool_call_id: String(call.id || ''), content: JSON.stringify({ ok: false, error }) };
}

export type McpCapabilityFollowupOptions = {
  messages: ChatMessage[];
  contextMaxChars?: number;
  signal: AbortSignal;
  now?: () => number;
  toolRuntime: Pick<ToolRuntime, 'runLoop' | 'executeCalls'>;
  boundAgentContext?: (messages: ToolLoopMessage[], maxChars: number) => ToolLoopMessage[];
  boundToolResult: (content: string) => string;
  mcpTools: readonly unknown[];
  recoveryFallbackTools?: readonly unknown[];
  fallbackToolNames?: readonly string[];
  beforeRecoveryExecution?: (toolNames: readonly string[]) => void;
  maxSteps: number;
  maxCalls: number;
  deadlineMs?: number;
  callModel: (messages: ChatMessage[], options?: { toolNames: readonly string[] }) => Promise<ToolLoopReply | null>;
  failureRecovery?: boolean;
  priorBatch?: { calls: readonly ToolRuntimeCall[]; execution: ToolRuntimeBatchExecution };
  shouldContinue: () => boolean;
  continueOnEmpty?: () => string | false;
  continueOnText?: (input: { text: string }) => string | false;
  setDeferredCalls?: (calls: ToolRuntimeCall[]) => void;
  onExecutedResults?: (results: ToolLoopMessage[]) => void;
  allowedToolNames?: readonly string[];
  /** Tools explicitly marked read-only by the active MCP capability catalog. */
  readOnlyToolNames?: readonly string[];
};

export type McpCapabilityFollowupResult = {
  text: string;
  trace: ToolLoopTraceStep[];
  stopReason: string;
  stepMessages: ChatMessage[];
  stepReply: ToolLoopReply | null;
  deferredCalls: ToolRuntimeCall[];
  recoveredCalls: { failedCallId: string; successfulCallId: string }[];
};

/**
 * A bounded MCP continuation without a final model answer must be reported as
 * incomplete. Keeping this mapping outside the HTTP application makes the
 * fallback behavior testable without starting a provider or MCP service.
 */
export function mcpFollowupStopMessage(stopReason: string, steps: number) {
  const reason = {
    max_steps: `达到工具续轮上限（${steps} 轮）`,
    max_calls: '达到工具调用次数上限',
    context_budget: '本轮内容超过模型上下文预算',
    deadline: '达到工具执行时限',
    stopped: '工具续轮被提前停止',
    signal: '工具续轮已取消',
    no_tool_calls: '模型停止调用工具但未提供最终文字答复',
    tool_failure: '工具调用失败后已停止自动重试',
  }[stopReason];
  return reason || '';
}

export function mcpFollowupIncompleteMessage(stopReason: string, steps: number, toolCalls: number, providerFailed = false) {
  const reason = providerFailed ? '模型续轮请求失败' : mcpFollowupStopMessage(stopReason, steps);
  return reason ? `任务未完成：${reason}。已执行 ${toolCalls} 次工具调用，尚未得到最终答案。` : '';
}

export function mcpFollowupSummaryPrompt(stopReason: string, steps: number) {
  const reason = mcpFollowupStopMessage(stopReason, steps);
  return reason
    ? `工具续轮已停止：${reason}。请只根据此前已经返回的工具结果，概括可确认的事实和证据，并明确说明用户请求仍未完成、哪些步骤尚未执行或核验。不要调用工具，也不要把未确认的操作说成成功。`
    : '';
}

export function mcpFollowupPartialMessage(stopReason: string, steps: number, toolCalls: number, summary: string) {
  const reason = mcpFollowupStopMessage(stopReason, steps);
  const evidence = summary.trim();
  return reason && evidence
    ? `任务未完成：${reason}。以下整理只依据已返回的 ${toolCalls} 次工具结果，未执行或未核验的步骤仍未完成。\n\n${evidence}`
    : '';
}
/**
 * Application execution lifecycle for capability follow-ups.
 *
 * The HTTP application supplies model and ToolRuntime ports; this module owns
 * the ordering, bounded rounds and trace semantics for Skill and Artifact
 * continuation. No provider, route or persistence implementation is embedded.
 */
export async function runCapabilityFollowups(options: CapabilityFollowupOptions): Promise<CapabilityFollowupResult> {
  const trace: ToolLoopTraceStep[] = [];
  let skillText = '';
  let artifactText = '';
  let skillToolCalls = options.skillToolCalls;
  let artifactDelivered = false;
  const artifactToolNames = new Set(options.artifactTools.map(modelToolName));

  const runCalls = async (calls: ToolLoopCall[], allowedTools: readonly unknown[]) => {
    const allowedNames = new Set(allowedTools.map(modelToolName).filter(Boolean));
    const runtimeCalls = calls.filter((call): call is ToolRuntimeCall => Boolean(call?.function?.name) && allowedNames.has(String(call.function?.name || '')));
    const rejectedCalls = calls.filter((call) => Boolean(call?.function?.name) && !allowedNames.has(String(call.function?.name || '')));
    const execution = runtimeCalls.length
      ? await options.toolRuntime.executeCalls(runtimeCalls)
      : { results: [], deferredCalls: [], stalled: false };
    for (const result of execution.results) {
      const call = runtimeCalls.find((candidate) => candidate.id === result.tool_call_id);
      if (!call || !artifactToolNames.has(String(call.function?.name || ''))) continue;
      try {
        const outcome = JSON.parse(String(result.content || '')) as { ok?: unknown; file?: unknown; files?: unknown };
        if (outcome.ok === true && (outcome.file || (Array.isArray(outcome.files) && outcome.files.length > 0))) artifactDelivered = true;
      } catch { /* A malformed artifact result does not establish delivery. */ }
    }
    if (runtimeCalls.length && runtimeCalls.every((call) => String(call.function.name).startsWith('skill_'))) {
      skillToolCalls += runtimeCalls.length;
    }
    if (execution.deferredCalls.length) options.setDeferredCalls?.(execution.deferredCalls);
    return [...rejectedCalls.map((call) => rejectedToolResult(call)), ...execution.results];
  };

  if (options.skillToolCalls > 0 && options.skillTools.length && !options.hasGenerated && !options.hasGeneratedFiles && !options.hasWebSearch) {
    const outcome = await options.toolRuntime.runLoop({
      messages: options.messages,
      contextMaxChars: options.contextMaxChars,
      boundAgentContext: options.boundAgentContext,
      boundToolResult: options.boundToolResult,
      maxSteps: options.maxSteps,
      maxCalls: options.maxCalls,
      deadlineMs: options.deadlineMs,
      signal: options.signal,
      now: options.now,
      callModel: async ({ step, messages }) => options.callModel({ step, messages: messages as ChatMessage[], tools: [...options.skillTools] }),
      runCalls: async (calls) => runCalls(calls, options.skillTools),
      shouldContinue: () => skillToolCalls < SKILL_TOOL_MAX_CALLS,
      finalText: (reply) => stripToolCallMarkup(String(reply?.content || '')).trim(),
    });
    skillText = outcome.text;
    trace.push(...outcome.trace);
  }

  const initialArtifactCall = options.initialToolCalls.some((call) => isArchiveToolCall(call) || String(call?.function?.name || '').startsWith('document_') || String(call?.function?.name || '').startsWith('spreadsheet_') || String(call?.function?.name || '').startsWith('presentation_'));
  const initialFileCall = options.initialToolCalls.some((call) => String(call?.function?.name || '') === 'file_generate');
  const repairFileOnly = initialFileCall && !initialArtifactCall;
  const followupArtifactTools = repairFileOnly
    ? options.artifactTools.filter((tool) => modelToolName(tool) === 'file_generate')
    : options.artifactTools;
  const generatedImageCall = options.initialToolCalls.some((call) => String(call?.function?.name || '').startsWith('image_'));
  const continueAfterGeneratedImage = Boolean(options.continueAfterImage && options.hasGenerated && generatedImageCall);
  const continueAfterUnavailableImage = Boolean(options.continueAfterImage && options.imageAttemptUnavailable && generatedImageCall);
  if (!options.skipArtifactFollowup && options.artifactRequested && followupArtifactTools.length
    && (continueAfterGeneratedImage || continueAfterUnavailableImage || ((initialArtifactCall || initialFileCall) && !options.hasGenerated && !options.hasGeneratedFiles))
    && (!options.hasWebSearch || continueAfterGeneratedImage || continueAfterUnavailableImage)) {
    const outcome = await options.toolRuntime.runLoop({
      messages: options.messages,
      contextMaxChars: options.contextMaxChars,
      boundAgentContext: options.boundAgentContext,
      boundToolResult: options.boundToolResult,
      maxSteps: repairFileOnly ? 1 : options.maxSteps,
      maxCalls: options.maxCalls,
      deadlineMs: options.deadlineMs,
      signal: options.signal,
      now: options.now,
      callModel: async ({ step, messages }) => options.callModel({ step, messages: messages as ChatMessage[], tools: [...followupArtifactTools] }),
      runCalls: async (calls) => runCalls(calls, followupArtifactTools),
      orderCalls: (calls) => [...calls].sort((left, right) => Number(isArchiveToolCall(left)) - Number(isArchiveToolCall(right))),
      shouldContinue: () => !artifactDelivered,
      finalText: (reply) => stripToolCallMarkup(String(reply?.content || '')).trim(),
    });
    artifactText = outcome.text;
    trace.push(...outcome.trace);
  }

  return { skillText, artifactText, trace };
}

function sameToolArguments(left: ToolLoopCall, right: ToolLoopCall): boolean {
  if (left.function?.name !== right.function?.name) return false;
  const leftArgs = left.function?.arguments?.trim() || '{}';
  const rightArgs = right.function?.arguments?.trim() || '{}';
  if (leftArgs === rightArgs) return true;
  try {
    return isDeepStrictEqual(JSON.parse(leftArgs), JSON.parse(rightArgs));
  } catch {
    return false;
  }
}

function mcpReceiptStatus(callId: string | undefined, results: readonly ToolLoopMessage[]): boolean | null {
  if (!callId) return null;
  const matching = results.filter((result) => result.role === 'tool' && result.tool_call_id === callId);
  if (matching.length !== 1) return null;
  try {
    const receipt: unknown = JSON.parse(String(matching[0].content || ''));
    return receipt && typeof receipt === 'object' && 'ok' in receipt && typeof receipt.ok === 'boolean'
      ? receipt.ok
      : null;
  } catch {
    return null;
  }
}

function hasSuccessfulMcpReceipt(call: ToolLoopCall, results: readonly ToolLoopMessage[]): boolean {
  return mcpReceiptStatus(call.id, results) === true;
}

const MAX_MCP_RECOVERIES_PER_TURN = 8;
const MAX_MCP_RECOVERIES_PER_CATEGORY = 3;

/** MCP/browser continuation lifecycle. Transport, policy and approval remain injected by the application. */
export async function runMcpCapabilityFollowup(options: McpCapabilityFollowupOptions): Promise<McpCapabilityFollowupResult> {
  let stepMessages: ChatMessage[] = [];
  let stepReply: ToolLoopReply | null = null;
  let deferredCalls: ToolRuntimeCall[] = [];
  let recoveryPlan: AgentToolRecoveryPlan | null = null;
  let failedCall: ToolRuntimeCall | undefined;
  const recovery: { state: 'none' | 'repairing' | 'reflecting' | 'stopped' } = { state: 'none' };
  let pendingRecoveryPrompt = '';
  const recoveredCalls: McpCapabilityFollowupResult['recoveredCalls'] = [];
  const recoveryAttempts = new Map<AgentToolRecoveryPlan['category'], number>();
  const attemptedFailedCalls: ToolRuntimeCall[] = [];
  const attemptedReflectionToolNames = new Set<string>();
  let reflectionCallAttempts = 0;
  const failedToolNames = new Set<string>();
  const failedCallsToAvoid: ToolRuntimeCall[] = [];
  const readOnlyToolNames = new Set(options.readOnlyToolNames || []);
  const fallbackToolNames = new Set(options.fallbackToolNames || []);
  const recoveryToolSchemas = [...options.mcpTools, ...(options.recoveryFallbackTools || [])];
  const pendingRecoveries: Array<{ call: ToolRuntimeCall; plan: AgentToolRecoveryPlan }> = [];
  const seenCallIds = new Set<string>();
  const completedCalls: ToolRuntimeCall[] = [];
  const allowedNames = new Set(options.allowedToolNames ?? recoveryToolSchemas.map(modelToolName));
  let stopAfterRecoveries = false;
  const scheduleNextRecovery = () => {
    if (recovery.state !== 'none') return;
    const next = pendingRecoveries.shift();
    if (!next) {
      if (stopAfterRecoveries) recovery.state = 'stopped';
      return;
    }
    recoveryPlan = next.plan;
    failedCall = next.call;
    recovery.state = next.plan.action === 'reflection' ? 'reflecting' : 'repairing';
    pendingRecoveryPrompt = next.plan.instruction;
  };
  const scheduleReflection = (failures: readonly ToolRuntimeFailure[], callsById: Map<string, ToolRuntimeCall>) => {
    if (!failures.length || failures.some((failure) => failure.category === 'policy_blocked')) {
      recovery.state = 'stopped';
      return;
    }
    for (const failure of failures) if (failure.toolName) failedToolNames.add(failure.toolName);
    const category = failures[0].category;
    const categoryAttempts = recoveryAttempts.get(category) ?? 0;
    const queuedCategoryAttempts = pendingRecoveries.filter((entry) => entry.plan.category === category).length;
    const readOnlyCandidates = [...readOnlyToolNames].filter((name) => allowedNames.has(name)
      && !failedToolNames.has(name) && !attemptedReflectionToolNames.has(name));
    const terminalFallbackCandidates = failures.every((failure) => failure.readOnly === true || failure.category === 'capability_missing')
      ? [...fallbackToolNames].filter((name) => allowedNames.has(name)
        && !failedToolNames.has(name) && !attemptedReflectionToolNames.has(name))
      : [];
    const candidates = readOnlyCandidates.length ? readOnlyCandidates : terminalFallbackCandidates;
    const totalRecoveries = attemptedFailedCalls.length + reflectionCallAttempts + pendingRecoveries.length;
    if (totalRecoveries >= MAX_MCP_RECOVERIES_PER_TURN
      || categoryAttempts + queuedCategoryAttempts >= MAX_MCP_RECOVERIES_PER_CATEGORY
      || !candidates.length) {
      recovery.state = 'stopped';
      return;
    }
    const base = planAgentToolFailureRecovery(failures);
    const failed = failures[0].callId ? callsById.get(failures[0].callId) : undefined;
    if (!base || !failed) {
      recovery.state = 'stopped';
      return;
    }
    const remaining = Math.min(
      MAX_MCP_RECOVERIES_PER_TURN - totalRecoveries,
      MAX_MCP_RECOVERIES_PER_CATEGORY - categoryAttempts - queuedCategoryAttempts,
    );
    pendingRecoveries.push({
      call: failed,
      plan: {
        ...base,
        action: 'reflection',
        category,
        toolNames: candidates,
        instruction: terminalFallbackCandidates.length
          ? base.instruction + ' 本轮也提供了本地 project_terminal 兜底：优先选择能直接完成原目标的只读工具；若没有匹配的只读工具，再检查当前授权项目的脚本、依赖或已安装 CLI，并只提出最小必要命令。不得把本机命令冒充远端服务结果或扩大项目范围；终端命令仍走既有授权和审批。剩余恢复尝试 ' + remaining + ' 次。'
          : base.instruction + ' 剩余恢复尝试 ' + remaining + ' 次。',
      },
    });
  };
  const observeBatch = (calls: readonly ToolRuntimeCall[], execution: ToolRuntimeBatchExecution) => {
    for (const call of calls) {
      if (call.id) seenCallIds.add(call.id);
      if (hasSuccessfulMcpReceipt(call, execution.results)) completedCalls.push(call);
    }
    if (!execution.failures.length) return;
    if ((recovery.state !== 'none' && recovery.state !== 'repairing' && recovery.state !== 'reflecting')
      || execution.deferredCalls.length || execution.stalled || !calls.length) {
      recovery.state = 'stopped';
      return;
    }
    if (recovery.state === 'repairing' || recovery.state === 'reflecting') {
      for (const failure of execution.failures) if (failure.toolName) failedToolNames.add(failure.toolName);
      recovery.state = 'none';
      recoveryPlan = null;
      failedCall = undefined;
    }
    const callsById = new Map<string, ToolRuntimeCall>();
    for (const call of calls) {
      if (!call.id || callsById.has(call.id)) {
        recovery.state = 'stopped';
        return;
      }
      callsById.set(call.id, call);
    }
    const failuresById = new Map<string, ToolRuntimeFailure>();
    for (const failure of execution.failures) {
      if (!failure.callId || failuresById.has(failure.callId)) {
        recovery.state = 'stopped';
        return;
      }
      failuresById.set(failure.callId, failure);
    }
    const fullySettled = calls.every((call) => {
      const status = mcpReceiptStatus(call.id, execution.results);
      const failure = call.id ? failuresById.get(call.id) : undefined;
      return status === true ? !failure : status === false && Boolean(failure?.toolName === call.function.name);
    }) && failuresById.size === execution.failures.length
      && execution.results.filter((result) => result.role === 'tool').length === calls.length;
    if (!fullySettled || [...failuresById.keys()].some((id) => !callsById.has(id))) {
      recovery.state = 'stopped';
      return;
    }
    for (const failure of execution.failures) {
      const failed = failure.callId ? callsById.get(failure.callId) : undefined;
      if (failed && !failedCallsToAvoid.some((call) => sameToolArguments(call, failed))) failedCallsToAvoid.push(failed);
    }
    const planned: Array<{ call: ToolRuntimeCall; plan: AgentToolRecoveryPlan }> = [];
    const reflectionFailures: ToolRuntimeFailure[] = [];
    for (const failure of execution.failures) {
      const failed = failure.callId ? callsById.get(failure.callId) : undefined;
      const plan = planAgentToolFailureRecovery([failure]);
      const safeArgumentRepair = plan?.action === 'repair_arguments';
      const safeReadOnlyRetry = plan?.action === 'retry_readonly' && failure.readOnly === true;
      const reserved = [...pendingRecoveries, ...planned];
      const categoryAttempts = recoveryAttempts.get(failure.category) ?? 0;
      const pendingCategoryAttempts = reserved.filter((entry) => entry.plan.category === failure.category).length;
      const repeated = failed && (attemptedFailedCalls.some((call) => sameToolArguments(call, failed))
        || reserved.some((entry) => sameToolArguments(entry.call, failed)));
      if (!failed || failed.function.name !== failure.toolName || !plan || plan.action === 'stop') {
        recovery.state = 'stopped';
        return;
      }
      if (plan.action === 'reflection' || ((safeArgumentRepair || safeReadOnlyRetry) && repeated)) {
        reflectionFailures.push(failure);
        continue;
      }
      if ((!safeArgumentRepair && !safeReadOnlyRetry)
        || attemptedFailedCalls.length + reflectionCallAttempts + reserved.length >= MAX_MCP_RECOVERIES_PER_TURN
        || categoryAttempts + pendingCategoryAttempts >= MAX_MCP_RECOVERIES_PER_CATEGORY) {
        recovery.state = 'stopped';
        return;
      }
      planned.push({ call: failed, plan });
    }
    pendingRecoveries.push(...planned);
    if (reflectionFailures.length) scheduleReflection(reflectionFailures, callsById);
    scheduleNextRecovery();
  };
  if (options.failureRecovery && options.priorBatch) observeBatch(options.priorBatch.calls, options.priorBatch.execution);
  if (options.failureRecovery && recovery.state === 'stopped') {
    return { text: '', trace: [], stopReason: 'tool_failure', stepMessages, stepReply, deferredCalls, recoveredCalls };
  }
  const outcome = await options.toolRuntime.runLoop({
    messages: options.messages,
    contextMaxChars: options.contextMaxChars,
    boundAgentContext: options.boundAgentContext,
    boundToolResult: options.boundToolResult,
    maxSteps: options.maxSteps,
    maxCalls: options.maxCalls,
    deadlineMs: options.deadlineMs,
    signal: options.signal,
    now: options.now,
    callModel: async ({ messages }) => {
      if (pendingRecoveryPrompt) {
        (messages as ChatMessage[]).push({ role: 'user', content: pendingRecoveryPrompt });
        pendingRecoveryPrompt = '';
      }
      const toolOptions = (recovery.state === 'repairing' || recovery.state === 'reflecting') && recoveryPlan
        ? { toolNames: recoveryPlan.toolNames }
        : undefined;
      stepMessages = [...(messages as ChatMessage[])];
      stepReply = await options.callModel(messages as ChatMessage[], toolOptions);
      return stepReply;
    },
    runCalls: async (calls) => {
      const recoveryNames = (recovery.state === 'repairing' || recovery.state === 'reflecting') && recoveryPlan ? new Set(recoveryPlan.toolNames) : null;
      const rejectedReplayIds = new Set<string>();
      const acceptedCalls = calls.filter((call) => {
        const name = String(call?.function?.name || '');
        const replayedFailure = recovery.state === 'none' && failedCallsToAvoid.some((failed) => sameToolArguments(call as ToolRuntimeCall, failed));
        if (replayedFailure && call.id) rejectedReplayIds.add(call.id);
        return allowedNames.has(name) && (!recoveryNames || recoveryNames.has(name)) && !replayedFailure;
      });
      const rejectedCalls = calls.filter((call) => !acceptedCalls.includes(call));
      if (recovery.state === 'stopped') return calls.map((call) => rejectedToolResult(call));
      const [recoveryCall] = acceptedCalls;
      const isRepairAttempt = recovery.state === 'repairing';
      const isReflectionAttempt = recovery.state === 'reflecting';
      const activeRecoveryPlan = recoveryPlan;
      if (isReflectionAttempt && (!recoveryPlan || calls.length !== acceptedCalls.length
        || acceptedCalls.some((call) => !call.function?.name
          || (!readOnlyToolNames.has(call.function.name) && !fallbackToolNames.has(call.function.name))
          || !call.id || seenCallIds.has(call.id))
        || (acceptedCalls.some((call) => fallbackToolNames.has(String(call.function?.name || ''))) && acceptedCalls.length !== 1))) {
        recovery.state = 'stopped';
        return calls.map((call) => rejectedToolResult(call));
      }
      if (isReflectionAttempt) {
        reflectionCallAttempts += acceptedCalls.length;
        for (const call of acceptedCalls) attemptedReflectionToolNames.add(String(call.function?.name || ''));
        const category = recoveryPlan?.category || 'unclassified';
        recoveryAttempts.set(category, (recoveryAttempts.get(category) ?? 0) + 1);
      }
      if (isRepairAttempt) {
        if (!failedCall?.id || !recoveryPlan || calls.length !== 1 || !recoveryCall?.id || seenCallIds.has(recoveryCall.id)
          || sameToolArguments(recoveryCall, failedCall) !== (recoveryPlan.action === 'retry_readonly')
          || completedCalls.some((call) => sameToolArguments(recoveryCall, call))) {
          recovery.state = 'stopped';
          return calls.map((call) => rejectedToolResult(call));
        }
        attemptedFailedCalls.push(failedCall);
        recoveryAttempts.set(recoveryPlan.category, (recoveryAttempts.get(recoveryPlan.category) ?? 0) + 1);
      }
      if ((isRepairAttempt || isReflectionAttempt) && activeRecoveryPlan) {
        options.beforeRecoveryExecution?.(activeRecoveryPlan.toolNames);
      }
      const runtimeCalls = acceptedCalls.filter((call): call is ToolRuntimeCall => Boolean(call?.function?.name));
      const execution = await options.toolRuntime.executeCalls(runtimeCalls);
      if (options.failureRecovery) observeBatch(runtimeCalls, execution);
      if (isReflectionAttempt && recovery.state === 'reflecting' && recoveryPlan === activeRecoveryPlan) {
        const recoverySucceeded = acceptedCalls.length > 0 && !execution.deferredCalls.length && !execution.stalled
          && execution.results.length === acceptedCalls.length
          && acceptedCalls.every((call) => hasSuccessfulMcpReceipt(call, execution.results));
        if (recoverySucceeded) {
          recovery.state = 'none';
          recoveryPlan = null;
          failedCall = undefined;
          pendingRecoveryPrompt = '只读替代调用已返回成功回执。保留之前所有成功结果，继续完成原任务剩余步骤；不得把只读回执当成写操作或最终效果已验证。';
          scheduleNextRecovery();
        } else if (!execution.failures.length) {
          recovery.state = 'stopped';
        }
      }
      if (isRepairAttempt && recovery.state === 'repairing') {
        const recoverySucceeded = !execution.deferredCalls.length && !execution.stalled
          && execution.results.length === 1 && hasSuccessfulMcpReceipt(recoveryCall, execution.results);
        if (recoverySucceeded && failedCall?.id && recoveryCall.id) {
          recoveredCalls.push({ failedCallId: failedCall.id, successfulCallId: recoveryCall.id });
          recovery.state = 'none';
          recoveryPlan = null;
          failedCall = undefined;
          pendingRecoveryPrompt = '这一步恢复成功。保留已核验的结果，继续完成原任务剩余步骤。不要重跑已完成的操作。全部完成后再交付。';
          scheduleNextRecovery();
        } else {
          recovery.state = 'stopped';
        }
      }
      if (execution.deferredCalls.length) {
        deferredCalls = execution.deferredCalls;
        options.setDeferredCalls?.(deferredCalls);
      }
      if (execution.results.length) options.onExecutedResults?.(execution.results as ToolLoopMessage[]);
      return [...rejectedCalls.map((call) => rejectedReplayIds.has(String(call.id || ''))
        ? rejectedToolResult(call, '这条调用与本轮已失败的工具和参数完全相同，为避免重复空转已拦截。请使用尚未尝试的只读替代工具，或根据现有观察说明阻塞点。')
        : rejectedToolResult(call)), ...execution.results] as ToolLoopMessage[];
    },
    shouldContinue: () => recovery.state !== 'stopped' && options.shouldContinue(),
    continueOnEmpty: () => options.continueOnEmpty?.() || false,
    continueOnText: ({ text }) => options.continueOnText?.({ text }) || false,
    finalText: (reply) => stripToolCallMarkup(String(reply?.content || '')).trim(),
  });
  // A recovery turn that answers in prose, reaches its budget, or otherwise
  // stops without executing its one permitted tool call is still a failure.
  // Never expose the recovery model's unsupported text as a completed result.
  if (options.failureRecovery && recovery.state === 'repairing') recovery.state = 'stopped';
  const stopReason = options.failureRecovery && recovery.state === 'stopped' && !deferredCalls.length
    ? 'tool_failure'
    : outcome.stopReason;
  return {
    text: recovery.state === 'stopped' ? '' : outcome.text,
    trace: outcome.trace,
    stopReason,
    stepMessages,
    stepReply,
    deferredCalls,
    recoveredCalls,
  };
}
