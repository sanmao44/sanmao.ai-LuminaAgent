import type { ChatMessage } from '@/lib/providers';
import { isArchiveToolCall } from '@/lib/tools';
import { SKILL_TOOL_MAX_CALLS } from '@/lib/skills';
import { stripToolCallMarkup } from '@/lib/skills';
import type { ToolLoopTraceStep, ToolLoopCall, ToolLoopMessage, ToolLoopReply } from '@/packages/tool-runtime/tool-loop';
import type { ToolRuntime, ToolRuntimeCall, ToolRuntimeFailure } from '@/packages/tool-runtime/runtime';
import { planAgentToolFailureRecovery, type AgentToolFailureRecord, type AgentToolRecoveryPlan } from '@/lib/agent/tool-recovery';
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

function rejectedToolResult(call: ToolLoopCall): ToolLoopMessage {
  return {
    role: 'tool',
    tool_call_id: String(call.id || ''),
    content: JSON.stringify({
      ok: false,
      error: '本轮续轮只允许调用当前下发的工具；请不要调用文件、图片或其他未提供的工具，直接根据已有结果继续回答用户。',
    }),
  };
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
  maxSteps: number;
  maxCalls: number;
  deadlineMs?: number;
  callModel: (messages: ChatMessage[], options?: { toolNames?: readonly string[]; disableTools?: boolean }) => Promise<ToolLoopReply | null>;
  failureRecovery?: boolean;
  priorFailures?: readonly ToolRuntimeFailure[];
  priorCallCount?: number;
  shouldContinue: () => boolean;
  continueOnEmpty?: () => string | false;
  continueOnText?: (input: { text: string }) => string | false;
  setDeferredCalls?: (calls: ToolRuntimeCall[]) => void;
  onExecutedResults?: (results: ToolLoopMessage[]) => void;
  allowedToolNames?: readonly string[];
};

export type McpCapabilityFollowupResult = {
  text: string;
  trace: ToolLoopTraceStep[];
  stopReason: string;
  stepMessages: ChatMessage[];
  stepReply: ToolLoopReply | null;
  deferredCalls: ToolRuntimeCall[];
  recoveredFailureCallId?: string;
  recoveryCallId?: string;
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
    return [...rejectedCalls.map(rejectedToolResult), ...execution.results];
  };

  if (options.skillToolCalls > 0 && options.skillTools.length && !options.hasGenerated && !options.hasGeneratedFiles && !options.hasWebSearch) {
    const outcome = await options.toolRuntime.runLoop({
      messages: options.messages,
      contextMaxChars: options.contextMaxChars,
      boundAgentContext: options.boundAgentContext,
      boundToolResult: options.boundToolResult,
      maxSteps: 2,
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
      maxSteps: repairFileOnly ? 1 : 2,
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

/** MCP/browser continuation lifecycle. Transport, policy and approval remain injected by the application. */
export async function runMcpCapabilityFollowup(options: McpCapabilityFollowupOptions): Promise<McpCapabilityFollowupResult> {
  let stepMessages: ChatMessage[] = [];
  let stepReply: ToolLoopReply | null = null;
  let deferredCalls: ToolRuntimeCall[] = [];
  let recoveryFailures: AgentToolFailureRecord[] = [...(options.priorFailures || [])];
  let recoveryPlan: AgentToolRecoveryPlan | null = null;
  let recoveryState: 'none' | 'repairing' | 'finalizing' | 'stopped' = 'none';
  let pendingRecoveryPrompt = '';
  let recoveredFailureCallId: string | undefined;
  let recoveryCallId: string | undefined;
  if (options.failureRecovery && recoveryFailures.length) {
    recoveryPlan = options.priorCallCount === 1 && recoveryFailures.length === 1
      ? planAgentToolFailureRecovery(recoveryFailures)
      : null;
    recoveryState = recoveryPlan && recoveryPlan.action !== 'stop' ? 'repairing' : 'stopped';
    pendingRecoveryPrompt = recoveryPlan?.instruction || '上一步工具执行出现一个或多个失败。不要继续调用工具或声称操作成功；只概括已确认的结果、失败证据和未完成事项。';
  }
  if (options.failureRecovery && recoveryState === 'stopped') {
    return { text: '', trace: [], stopReason: 'tool_failure', stepMessages, stepReply, deferredCalls };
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
      const toolOptions = recoveryState === 'repairing' && recoveryPlan
        ? { toolNames: recoveryPlan.toolNames }
        : recoveryState === 'finalizing' || recoveryState === 'stopped'
          ? { disableTools: true }
          : undefined;
      stepMessages = [...(messages as ChatMessage[])];
      stepReply = await options.callModel(messages as ChatMessage[], toolOptions);
      return stepReply;
    },
    runCalls: async (calls) => {
      const allowedNames = options.allowedToolNames ? new Set(options.allowedToolNames) : null;
      const recoveryNames = recoveryState === 'repairing' && recoveryPlan ? new Set(recoveryPlan.toolNames) : null;
      const acceptedCalls = calls.filter((call) => {
        const name = String(call?.function?.name || '');
        return (!allowedNames || allowedNames.has(name)) && (!recoveryNames || recoveryNames.has(name));
      });
      const rejectedCalls = calls.filter((call) => !acceptedCalls.includes(call));
      if (options.failureRecovery && (recoveryState === 'finalizing' || recoveryState === 'stopped')) {
        recoveryState = 'stopped';
        return calls.map(rejectedToolResult);
      }
      if (options.failureRecovery && recoveryState === 'repairing' && (calls.length !== 1 || acceptedCalls.length !== 1)) {
        recoveryState = 'stopped';
        return calls.map(rejectedToolResult);
      }
      const runtimeCalls = acceptedCalls.filter((call): call is ToolRuntimeCall => Boolean(call?.function?.name));
      const execution = await options.toolRuntime.executeCalls(runtimeCalls);
      if (options.failureRecovery && execution.failures.length) {
        const scopedFailures = execution.failures.map((failure, index) => ({
          ...failure,
          toolName: failure.toolName || runtimeCalls.find((call) => call.id === failure.callId)?.function.name || runtimeCalls[index]?.function.name,
          readOnly: failure.readOnly === true,
        }));
        recoveryFailures.push(...scopedFailures);
        if (recoveryState === 'repairing' || runtimeCalls.length !== 1 || scopedFailures.length !== 1) {
          recoveryState = 'stopped';
        } else {
          recoveryPlan = planAgentToolFailureRecovery(scopedFailures);
          recoveryState = recoveryPlan && recoveryPlan.action !== 'stop' ? 'repairing' : 'stopped';
          pendingRecoveryPrompt = recoveryPlan?.instruction || '工具执行失败且缺少安全恢复证据。停止调用工具，只概括已确认事实和失败原因。';
        }
      } else if (options.failureRecovery && recoveryState === 'repairing') {
        const recoveryCall = runtimeCalls.length === 1 ? runtimeCalls[0] : undefined;
        const matchingReceipts = recoveryCall
          ? execution.results.filter((result) => result.tool_call_id === recoveryCall.id)
          : [];
        let receiptOk = false;
        if (recoveryCall && execution.results.length === 1 && matchingReceipts.length === 1) {
          try {
            const receipt = JSON.parse(String(matchingReceipts[0].content || ''));
            receiptOk = Boolean(receipt && typeof receipt === 'object' && !Array.isArray(receipt) && receipt.ok === true);
          } catch {
            receiptOk = false;
          }
        }
        const recoverySucceeded = !execution.failures.length
          && !execution.deferredCalls.length
          && !execution.stalled
          && receiptOk;
        if (recoverySucceeded) {
          recoveredFailureCallId = recoveryFailures[0]?.callId;
          recoveryCallId = recoveryCall?.id;
          recoveryState = 'finalizing';
          pendingRecoveryPrompt = '一次受限恢复调用已返回匹配的成功回执。请只根据工具返回内容回答用户，不要再调用工具。';
        } else {
          recoveryState = 'stopped';
          pendingRecoveryPrompt = '恢复工具没有返回与本次调用 ID 匹配的明确成功回执。停止执行，列出已确认的工具结果和未完成事项，不要声称恢复成功。';
        }
      }
      if (execution.deferredCalls.length) {
        deferredCalls = execution.deferredCalls;
        options.setDeferredCalls?.(deferredCalls);
      }
      if (execution.results.length) options.onExecutedResults?.(execution.results as ToolLoopMessage[]);
      return [...rejectedCalls.map(rejectedToolResult), ...execution.results] as ToolLoopMessage[];
    },
    shouldContinue: () => {
      if (options.failureRecovery && recoveryState === 'stopped') return false;
      if (options.failureRecovery && recoveryState === 'finalizing') return true;
      return options.shouldContinue();
    },
    continueOnEmpty: () => options.continueOnEmpty?.() || false,
    continueOnText: ({ text }) => options.continueOnText?.({ text }) || false,
    finalText: (reply) => stripToolCallMarkup(String(reply?.content || '')).trim(),
  });
  // A recovery turn that answers in prose, reaches its budget, or otherwise
  // stops without executing its one permitted tool call is still a failure.
  // Never expose the recovery model's unsupported text as a completed result.
  if (options.failureRecovery && recoveryState === 'repairing') recoveryState = 'stopped';
  const stopReason = options.failureRecovery && recoveryState === 'stopped' && recoveryFailures.length && !deferredCalls.length
    ? 'tool_failure'
    : outcome.stopReason;
  return {
    text: recoveryState === 'stopped' ? '' : outcome.text,
    trace: outcome.trace,
    stopReason,
    stepMessages,
    stepReply,
    deferredCalls,
    ...(recoveredFailureCallId ? { recoveredFailureCallId } : {}),
    ...(recoveryCallId ? { recoveryCallId } : {}),
  };
}
