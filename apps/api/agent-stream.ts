import type { AgentVerificationGap } from '@/packages/contracts/agent-plan';
import { describeProviderFailure } from '../../lib/providers';
import { publicModelInputError } from './agent-application-contract';
import { sanitizeAgentFollowUps, type AgentFollowUpSuggestion, type AgentRemoteDelivery, type AgentGeneratedFile, type AgentProgressStep } from '@/packages/contracts/agent';
import { hasInlineToolCallMarkup } from '../../lib/agent/inline-tool-calls';
import { stripToolCallMarkup } from '../../lib/skills';
import type { AgentDeliverable } from '../../lib/agent-intent';
import type { WebSearchMeta, WebSearchDecisionMeta } from '../../lib/types';
import type { CanvasPatch } from '../../lib/canvas/patch';
import type { ToolLoopTraceStep } from '../../packages/tool-runtime/tool-loop';
import type { AgentIntentPreview } from '../../packages/contracts/planning';
import type { CreativeReviewReport } from '../../packages/contracts/creative-review';
import type { AgentParallelReviewResult } from '../../packages/contracts/agent-parallel-review';
import type { AgentExecutionStep } from '@/packages/contracts/agent-execution-step';
import { safeTransientModelFailureSignal } from '@/packages/model-runtime/provider-recovery';

export type GeneratedFile = AgentGeneratedFile;

export type MetadataValue<T> = T | (() => T);
export type AgentStreamMetadata = AgentParallelReviewResult & { images: Array<{ url: string; revisedPrompt?: string; modelId?: string; modelName?: string; providerName?: string; batchId?: string; batchIndex?: number; batchTotal?: number; batchPrompt?: string; batchStatus?: 'succeeded' | 'failed'; batchError?: string; creativeReview?: CreativeReviewReport }>; batchItems?: Array<{ batchId: string; index: number; total: number; prompt: string; status: 'succeeded' | 'failed'; error?: string; imageCount?: number }>; files: GeneratedFile[]; generations: Array<{ prompt: string; aspectRatio: string; modelId: string; modelName: string; providerName: string; mode: 'generate' | 'edit' }>; model: MetadataValue<string>; modelId?: MetadataValue<string | undefined>; providerName?: MetadataValue<string | undefined>; fallbackFrom?: MetadataValue<string | undefined>; deliverable: AgentDeliverable; needsInput?: boolean; intentPreview?: AgentIntentPreview; durationSeconds?: number; fallback?: string; webSearch?: WebSearchMeta | null; webSearchDecision?: WebSearchDecisionMeta; statuses?: Array<Record<string, unknown>>; skills?: Array<{ id: string; name: string }>; mcpTools?: Array<{ server: string; name: string; readOnly: boolean; ok: boolean; preview?: boolean }>; toolTrace?: ToolLoopTraceStep[]; canvasPatch?: CanvasPatch; progressSteps?: AgentProgressStep[]; followUps?: AgentFollowUpSuggestion[]; followUpsFromText?: (text: string) => unknown; commandSteps?: MetadataValue<AgentExecutionStep[]>; resultState?: 'partial'; verificationGap?: AgentVerificationGap; mcpJobPending?: true; remoteDelivery?: AgentRemoteDelivery; finalize?: (text: string) => Promise<string> | string; approval?: { id: string; expiresAt: number; message: string; calls: Array<Record<string, unknown>> }; streamBufferChars?: number; continueAfterInterruption?: (partialText: string) => Promise<AgentUpstreamResponse | null>; emptyMessage?: string; };

export type AgentUsage = { promptTokens?: number; completionTokens?: number; totalTokens?: number };
export type AgentStreamSettlement = { status: 'success' | 'error'; responseChars: number; error?: string } & AgentUsage;
export type AgentUpstreamResponse = { body: ReadableStream<Uint8Array> | null };

const MIN_STREAM_CONTINUATION_PREFIX_CHARS = 512;
const MAX_STREAM_CONTINUATION_PREFIX_CHARS = 60_000;
const MAX_STREAM_CONTINUATION_OVERLAP_CHARS = 4_096;

function continuationOverlapLength(previous: string, continuation: string) {
  const pattern = Array.from(continuation.slice(0, MAX_STREAM_CONTINUATION_OVERLAP_CHARS).split(''));
  if (!pattern.length) return 0;
  const prefix = new Array<number>(pattern.length).fill(0);
  for (let index = 1, matched = 0; index < pattern.length; index += 1) {
    while (matched > 0 && pattern[index] !== pattern[matched]) matched = prefix[matched - 1]!;
    if (pattern[index] === pattern[matched]) matched += 1;
    prefix[index] = matched;
  }
  const suffix = previous.slice(-MAX_STREAM_CONTINUATION_OVERLAP_CHARS).split('');
  let matched = 0;
  for (let index = 0; index < suffix.length; index += 1) {
    while (matched > 0 && suffix[index] !== pattern[matched]) matched = prefix[matched - 1]!;
    if (suffix[index] === pattern[matched]) matched += 1;
    if (matched === pattern.length && index < suffix.length - 1) matched = prefix[matched - 1]!;
  }
  return matched;
}

export function createAgentStream(upstream: AgentUpstreamResponse | null | (() => Promise<AgentUpstreamResponse | null>), metadata: AgentStreamMetadata, signal?: AbortSignal, onSettled?: (result: AgentStreamSettlement) => Promise<void> | void) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const send = (controller: ReadableStreamDefaultController<Uint8Array>, event: Record<string, unknown>) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
  let settled = false;
  const settle = async (result: AgentStreamSettlement) => {
    if (settled) return;
    settled = true;
    await onSettled?.(result);
  };
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let text = '';
      let emitted = 0;
      let streamUsage: AgentUsage = {};
      let receivedTerminalSignal = false;
      const emitSafeText = () => {
        const clean = stripToolCallMarkup(text);
        const safe = clean.slice(0, Math.max(0, clean.length - (metadata.streamBufferChars ?? 96)));
        if (safe.length > emitted) {
          send(controller, { type: 'delta', text: safe.slice(emitted) });
          emitted = safe.length;
        }
      };
      let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
      let settlement: AgentStreamSettlement = { status: 'error', responseChars: 0, error: '助手流式响应未完成' };
      const cancel = () => {
        void reader?.cancel().catch(() => undefined);
        try { controller.close(); } catch {}
      };
      signal?.addEventListener('abort', cancel, { once: true });
      try {
        if (signal?.aborted) {
          controller.close();
          return;
        }
        for (const status of metadata.statuses || [{ type: 'status', stage: 'answering', message: '正在准备回答…' }]) {
          if (signal?.aborted) return;
          send(controller, status);
        }
        const upstreamResponse = typeof upstream === 'function' ? await upstream() : upstream;
        if (!upstreamResponse?.body) {
          text = metadata.fallback || '';
          if (text) emitSafeText();
        } else {
          const readUpstream = async (response: AgentUpstreamResponse, appendVisibleText: boolean) => {
            if (!response.body) return { content: '', terminal: false, finishReason: '', error: undefined as unknown };
            reader = response.body.getReader();
            const streamDecoder = new TextDecoder();
            let content = '';
            let buffer = '';
            let terminal = false;
            let finishReason = '';
            let readError: unknown;
            let readingDone = false;
            const consumeEvent = (event: string) => {
              const dataLine = event.split(/\r?\n/).find((line) => line.startsWith('data:'));
              if (!dataLine) return;
              const value = dataLine.slice(5).trim();
              if (!value) return;
              if (value === '[DONE]') {
                terminal = true;
                return;
              }
              try {
                const parsed = JSON.parse(value);
                const payload = parsed?.data || parsed;
                if (payload?.error) {
                  readError = Object.assign(new Error('服务商流式响应未能完成。'), {
                    providerFailureKind: 'upstream',
                    providerPossiblyAccepted: true,
                  });
                  return;
                }
                const choice = payload?.choices?.[0];
                if (typeof choice?.finish_reason === 'string' && choice.finish_reason.trim()) {
                  finishReason = choice.finish_reason.trim().toLowerCase();
                  terminal = true;
                }
                const usage = payload?.usage;
                if (usage && typeof usage === 'object') {
                  const prompt = Number(usage.prompt_tokens ?? usage.input_tokens);
                  const completion = Number(usage.completion_tokens ?? usage.output_tokens);
                  const total = Number(usage.total_tokens);
                  const hasPrompt = Number.isFinite(prompt) && prompt >= 0;
                  const hasCompletion = Number.isFinite(completion) && completion >= 0;
                  const hasTotal = Number.isFinite(total) && total >= 0;
                  streamUsage = {
                    ...(hasPrompt ? { promptTokens: prompt } : {}),
                    ...(hasCompletion ? { completionTokens: completion } : {}),
                    ...(hasTotal ? { totalTokens: total } : hasPrompt && hasCompletion ? { totalTokens: prompt + completion } : {}),
                  };
                }
                const delta = choice?.delta?.content || choice?.message?.content || '';
                if (typeof delta === 'string' && delta) {
                  content += delta;
                  if (appendVisibleText) {
                    text += delta;
                    emitSafeText();
                  }
                }
              } catch {}
            };
            const consume = (raw: string, flush = false) => {
              buffer += raw;
              const events = buffer.split(/\r?\n\r?\n/);
              const pending = events.pop() || '';
              buffer = flush ? '' : pending;
              for (const event of events) consumeEvent(event);
              if (flush && pending.trim()) consumeEvent(pending);
            };
            try {
              while (true) {
                if (signal?.aborted) break;
                const part = await reader.read();
                if (part.done) {
                  readingDone = true;
                  break;
                }
                if (signal?.aborted) break;
                consume(streamDecoder.decode(part.value, { stream: true }));
                if (readError) break;
              }
              if (!signal?.aborted) {
                consume(streamDecoder.decode());
                const trailing = buffer.trim();
                consume('', true);
                if (!content && trailing) {
                  try {
                    const parsed = JSON.parse(trailing.replace(/^data:\s*/, ''));
                    const payload = parsed?.data || parsed;
                    const choice = payload?.choices?.[0];
                    const completeJsonText = choice?.message?.content || choice?.text || '';
                    if (typeof completeJsonText === 'string' && completeJsonText) {
                      content = completeJsonText;
                      terminal = true;
                      finishReason = typeof choice?.finish_reason === 'string' ? choice.finish_reason.toLowerCase() : 'stop';
                      if (appendVisibleText) {
                        text += completeJsonText;
                        emitSafeText();
                      }
                    }
                  } catch {}
                }
              }
            } catch (error) {
              readError = publicModelInputError(error) ? error : Object.assign(new Error('服务商流式响应在生成过程中中断。', { cause: error }), {
                providerFailureKind: 'transport',
                providerPossiblyAccepted: true,
              });
            } finally {
              if (!readingDone) {
                try { await reader.cancel(readError); } catch { /* stream may already be closed */ }
              }
              try { reader.releaseLock(); } catch { /* reader may already be released */ }
            }
            return { content, terminal, finishReason, error: readError };
          };
          const isIncomplete = (result: Awaited<ReturnType<typeof readUpstream>>) => Boolean(result.error)
            || !result.terminal
            || ['length', 'max_tokens', 'max_output_tokens', 'incomplete'].includes(result.finishReason);
          const incompleteStreamError = (error?: unknown) => error && typeof error === 'object' && 'providerFailureKind' in error
            ? error
            : Object.assign(new Error('服务商流式响应未收到完整结束标记。'), {
              providerFailureKind: 'transport',
              providerPossiblyAccepted: true,
              ...(error ? { cause: error } : {}),
            });
          const canResumeInterruptedStream = (error: unknown) => {
            if (!error) return true;
            if (typeof error !== 'object') return false;
            const failure = error as { providerFailureKind?: unknown; providerPossiblyAccepted?: unknown };
            return failure.providerFailureKind === 'transport' && failure.providerPossiblyAccepted === true;
          };

          let result = await readUpstream(upstreamResponse, true);
          if (signal?.aborted) return;
          if (isIncomplete(result)) {
            const canContinue = Boolean(metadata.continueAfterInterruption)
              && text.length >= MIN_STREAM_CONTINUATION_PREFIX_CHARS
              && text.length <= MAX_STREAM_CONTINUATION_PREFIX_CHARS
              && !hasInlineToolCallMarkup(text)
              && !publicModelInputError(result.error)
              && canResumeInterruptedStream(result.error)
              && !signal?.aborted;
            if (!canContinue) throw incompleteStreamError(result.error);

            send(controller, { type: 'status', stage: 'answering', message: '回答流中断，正在从已收到的位置续写一次…' });
            const continuedResponse = await metadata.continueAfterInterruption!(text);
            if (signal?.aborted) return;
            if (!continuedResponse?.body) throw incompleteStreamError();
            result = await readUpstream(continuedResponse, false);
            if (signal?.aborted) return;
            if (isIncomplete(result) || !result.content.trim()) throw incompleteStreamError(result.error);
            const overlap = continuationOverlapLength(text, result.content);
            text += result.content.slice(overlap);
            emitSafeText();
          }
        }
        if (signal?.aborted) return;
        const streamedFinal = text || metadata.fallback || '';
        let finalized = streamedFinal;
        if (metadata.finalize) {
          try { finalized = await metadata.finalize(streamedFinal); }
          catch { finalized = streamedFinal; }
        }
        const cleanedFinal = stripToolCallMarkup(finalized).trim();
        const unexecutedCall = hasInlineToolCallMarkup(finalized) && !metadata.images.length && !metadata.files.length;
        const hasResult = Boolean((!unexecutedCall && cleanedFinal) || metadata.images.length || metadata.files.length);
        const finalText = (!unexecutedCall && cleanedFinal) || (metadata.images.length || metadata.files.length
          ? `已完成${metadata.images.length ? ` ${metadata.images.length} 张图片` : ''}${metadata.files.length ? ` ${metadata.files.length} 个文件` : ''}。`
          : metadata.emptyMessage || '当前模型未能完成这次请求，没有可交付的结果。请重试或切换支持工具调用的对话模型。');
        let followUps: AgentFollowUpSuggestion[] = [];
        if (hasResult) {
          try {
            const candidate = Array.isArray(metadata.followUps)
              ? metadata.followUps
              : metadata.followUpsFromText?.(finalText);
            followUps = sanitizeAgentFollowUps(candidate);
          } catch { followUps = []; }
        }
        if ((!metadata.emptyMessage || hasResult) && finalText.startsWith(text.slice(0, emitted)) && finalText.length > emitted) send(controller, { type: 'delta', text: finalText.slice(emitted) });
        if (metadata.approval) send(controller, { type: 'approval_required', approvalId: metadata.approval.id, runId: metadata.approval.id, summary: metadata.approval.message, approval: metadata.approval });
        const needsInput = metadata.needsInput ?? metadata.deliverable === 'CLARIFY';
        const model = typeof metadata.model === 'function' ? metadata.model() : metadata.model;
        const modelId = typeof metadata.modelId === 'function' ? metadata.modelId() : metadata.modelId;
        const providerName = typeof metadata.providerName === 'function' ? metadata.providerName() : metadata.providerName;
        const fallbackFrom = typeof metadata.fallbackFrom === 'function' ? metadata.fallbackFrom() : metadata.fallbackFrom;
        send(controller, { type: 'final', ...(metadata.emptyMessage && !hasResult ? { ok: false } : {}), message: finalText, ...(metadata.parallelReviews?.length ? { parallelReviews: metadata.parallelReviews } : {}), ...(metadata.commandSteps ? { commandSteps: typeof metadata.commandSteps === 'function' ? metadata.commandSteps() : metadata.commandSteps } : {}), images: metadata.images, ...(metadata.batchItems ? { batchItems: metadata.batchItems } : {}), files: metadata.files, generations: metadata.generations, ...(followUps.length || metadata.images.length ? { followUps } : {}), model, ...(modelId ? { modelId } : {}), ...(providerName ? { providerName } : {}), ...(fallbackFrom ? { fallbackFrom } : {}), deliverable: metadata.deliverable, ...(needsInput ? { needsInput: true } : {}), ...(metadata.intentPreview ? { intentPreview: metadata.intentPreview } : {}), ...(metadata.durationSeconds !== undefined ? { durationSeconds: metadata.durationSeconds } : {}), ...(metadata.canvasPatch ? { canvasPatch: metadata.canvasPatch } : {}), ...(metadata.progressSteps ? { progressSteps: metadata.progressSteps } : {}), ...(metadata.resultState ? { resultState: metadata.resultState } : {}), ...(metadata.verificationGap ? { verificationGap: metadata.verificationGap } : {}), ...(metadata.mcpJobPending ? { mcpJobPending: true } : {}), ...(metadata.remoteDelivery ? { remoteDelivery: metadata.remoteDelivery } : {}), webSearch: metadata.webSearch || null, webSearchDecision: metadata.webSearchDecision || null, skills: metadata.skills || [], mcpTools: metadata.mcpTools || [], toolTrace: metadata.toolTrace || [], ...(metadata.approval ? { approval: metadata.approval, needsApproval: true } : {}) });
        settlement = hasResult
          ? { status: 'success', responseChars: finalText.length, ...streamUsage }
          : { status: 'error', responseChars: finalText.length, error: finalText, ...streamUsage };
        controller.close();
      } catch (error) {
        const inputError = publicModelInputError(error);
        const safeRecoverySignal = inputError || signal?.aborted ? null : safeTransientModelFailureSignal(error);
        const message = inputError?.message || describeProviderFailure(error);
        settlement = { status: 'error', responseChars: text.length, error: signal?.aborted ? '本轮 Agent 已停止。' : message, ...streamUsage };
        if (signal?.aborted) return;
        send(controller, { type: 'error', message, ...(inputError ? { errorCode: inputError.errorCode } : safeRecoverySignal || {}) });
        controller.close();
      } finally {
        signal?.removeEventListener('abort', cancel);
        if (signal?.aborted && settlement.status === 'success') settlement = { status: 'error', responseChars: text.length, error: '本轮 Agent 已停止。' };
        await settle(settlement);
      }
    },
    cancel() {
      void settle({ status: 'error', responseChars: 0, error: '客户端已关闭流式响应' });
    },
  });
  return stream;
}

/** Compatibility HTTP wrapper for existing stream behavior tests and adapters. */
export function streamAgentResult(upstream: AgentUpstreamResponse | null | (() => Promise<AgentUpstreamResponse | null>), metadata: AgentStreamMetadata, signal?: AbortSignal, onSettled?: (result: AgentStreamSettlement) => Promise<void> | void) {
  return new Response(createAgentStream(upstream, metadata, signal, onSettled), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive' } });
}
