import { createAgentParallelReview } from '@/packages/tool-runtime/agent-parallel-review-capability';
import { createLegacyChatModelRuntime } from '@/packages/model-runtime/legacy-chat-adapter';
import type { ModelDescriptor, RuntimeObserver } from '@/packages/contracts';
import type { AgentApplicationComposition, AgentCompositionRuntime } from './agent-composition';
import { runPlainAgentTurn } from './agent-entry';

type ReviewInvocation = AgentApplicationComposition<AgentCompositionRuntime>['invokeSpecificChatModel'];

export function reportedTokenTotal(value: unknown): number | null {
  if (!value || typeof value !== 'object') return null;
  const usage = value as Record<string, unknown>;
  const count = (entry: unknown) => typeof entry === 'number' && Number.isSafeInteger(entry) && entry >= 0 ? entry : null;
  const total = count(usage.total_tokens);
  if (total !== null) return total;
  const prompt = count(usage.prompt_tokens ?? usage.input_tokens);
  const completion = count(usage.completion_tokens ?? usage.output_tokens);
  return prompt === null || completion === null ? null : count(prompt + completion);
}

/** Connect the constrained capability to the same model runtime as the parent. */
export function createAgentReviewExecution(input: Omit<Parameters<typeof createAgentParallelReview>[0], 'modelId' | 'invoke'> & {
  model: Pick<ModelDescriptor, 'id' | 'displayName'>;
  invokeModel: (payload: Parameters<ReviewInvocation>[1], signal: AbortSignal) => ReturnType<ReviewInvocation>;
  recordUsage: (usage: unknown) => void;
  observer?: RuntimeObserver;
}) {
  const model: ModelDescriptor = { ...input.model, capabilities: { text: true, reasoning: false, toolUse: false, structuredOutput: false } };
  return createAgentParallelReview({
    ...input,
    modelId: model.id,
    invoke: async ({ runId, messages, maxOutputTokens, signal }) => {
      let totalTokens: number | null = null;
      const recordUsage = (usage: unknown) => {
        if (!usage || typeof usage !== 'object') return;
        totalTokens = reportedTokenTotal(usage);
        input.recordUsage(usage);
      };
      const runtime = createLegacyChatModelRuntime({
        descriptor: model,
        invoke: async (messages, modelSignal) => {
          const response = await input.invokeModel({
            messages: [...messages], maxOutputTokens, reasoningEffort: 'low', tool_choice: 'none',
          }, modelSignal || signal);
          recordUsage(response?.usage);
          return response;
        },
      });
      try {
        const result = await runPlainAgentTurn({ runId, model, runtime, messages, signal, observer: input.observer });
        return { finding: result.output, totalTokens };
      } catch (error) {
        recordUsage((error as { providerUsage?: unknown } | null)?.providerUsage);
        signal.throwIfAborted();
        if (error instanceof Error && error.name === 'TimeoutError') throw error;
        return { finding: '', totalTokens };
      }
    },
  });
}
