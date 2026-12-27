import type { ModelUsage } from '../contracts/model';

type UsageRecord = Record<string, unknown>;

function record(value: unknown): UsageRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as UsageRecord : null;
}

function numeric(value: unknown) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim()) return Number(value);
  return Number.NaN;
}
function count(sources: readonly UsageRecord[], keys: readonly string[]) {
  for (const source of sources) {
    for (const key of keys) {
      const value = source[key];
      if (value === undefined || value === null || value === '') continue;
      const parsed = numeric(value);
      if (Number.isSafeInteger(parsed) && parsed >= 0) return parsed;
    }
  }
  return undefined;
}

function reportedCost(sources: readonly UsageRecord[]) {
  for (const source of sources) {
    for (const key of ['cost_usd', 'costUsd', 'providerReportedCostUsd'] as const) {
      const value = source[key];
      if (value === undefined || value === null || value === '') continue;
      const parsed = numeric(value);
      if (Number.isFinite(parsed) && parsed >= 0) return parsed;
    }
  }
  return undefined;
}

/** Normalize only counts and USD amounts present in a provider response or failure. */
export function readProviderUsage(value: unknown): ModelUsage | undefined {
  const outer = record(value);
  if (!outer) return undefined;
  const nested = record(outer.usage) || record(outer.providerUsage);
  const nestedUsage = nested ? record(nested.usage) : null;
  const sources = nestedUsage ? [nestedUsage, ...(nested ? [nested] : []), outer] : nested ? [nested, outer] : [outer];
  const inputTokens = count(sources, ['input_tokens', 'prompt_tokens', 'inputTokens', 'promptTokens']);
  const outputTokens = count(sources, ['output_tokens', 'completion_tokens', 'outputTokens', 'completionTokens']);
  const reportedTotal = count(sources, ['total_tokens', 'totalTokens']);
  const totalTokens = reportedTotal ?? (inputTokens !== undefined && outputTokens !== undefined
    && Number.isSafeInteger(inputTokens + outputTokens) ? inputTokens + outputTokens : undefined);
  const providerReportedCostUsd = reportedCost(sources);
  const usage: ModelUsage = {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
    ...(providerReportedCostUsd !== undefined ? { providerReportedCostUsd } : {}),
  };
  return Object.keys(usage).length ? usage : undefined;
}

/** Read usage and the terminal marker from a provider's OpenAI-compatible SSE stream. */
export function createProviderUsageStreamObserver(
  readUsage: (value: unknown) => ModelUsage | undefined = readProviderUsage,
) {
  const decoder = new TextDecoder();
  let buffer = '';
  let usage: ModelUsage | undefined;
  let terminal = false;

  const consumeFrame = (frame: string) => {
    const data = frame.split(/\r\n|\r|\n/u)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /u, ''))
      .join('\n')
      .trim();
    if (!data) return;
    if (data === '[DONE]') {
      terminal = true;
      return;
    }

    let parsed: unknown;
    try { parsed = JSON.parse(data); } catch { return; }
    const root = record(parsed);
    const sources = [root, record(root?.data), record(root?.response)].filter((value): value is UsageRecord => value !== null);
    for (const source of sources) {
      try {
        const reported = readUsage(source);
        if (reported) usage = { ...usage, ...reported };
      } catch { /* A malformed provider usage frame stays unknown. */ }
      const choices = Array.isArray(source.choices) ? source.choices : [];
      const choice = record(choices[0]);
      const finishReason = choice?.finish_reason;
      if (finishReason !== undefined && finishReason !== null && String(finishReason).trim()) terminal = true;
    }
  };

  const consume = (final = false) => {
    if (final) {
      const lastFrame = buffer;
      buffer = '';
      if (lastFrame.trim()) consumeFrame(lastFrame);
      return;
    }
    const frames = buffer.split(/\r\n\r\n|\n\n|\r\r/u);
    const pending = frames.pop() || '';
    for (const frame of frames) consumeFrame(frame);
    buffer = pending;
    // A malformed or unusually large frame must not retain an unbounded buffer.
    if (buffer.length > 256 * 1024) buffer = '';
  };

  return {
    push(chunk: Uint8Array) {
      buffer += decoder.decode(chunk, { stream: true });
      consume();
    },
    finish() {
      buffer += decoder.decode();
      consume(true);
    },
    snapshot() {
      return { ...(usage ? { usage } : {}), terminal };
    },
  };
}
