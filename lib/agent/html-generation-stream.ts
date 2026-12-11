type JsonRecord = Record<string, unknown>;
const MAX_RETAINED_PARTIAL_CONTENT_CHARS = 120_000;

type StreamedCompletion = {
  model?: string;
  choices: Array<{
    message: { role: 'assistant'; content: string | null };
    finish_reason: string | null;
  }>;
  usage?: unknown;
};

export function getInterruptedChatCompletionContent(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const content = (error as { providerPartialContent?: unknown }).providerPartialContent;
  return typeof content === 'string' ? content : null;
}

function record(value: unknown): JsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : null;
}

function retainPartialContent(error: Error, partialContent?: string) {
  if (partialContent && partialContent.length <= MAX_RETAINED_PARTIAL_CONTENT_CHARS) {
    Object.defineProperty(error, 'providerPartialContent', { value: partialContent });
  }
  return error;
}

function interruptedStreamError(message: string, cause?: unknown, partialContent?: string) {
  const error = Object.assign(new Error(message, cause === undefined ? undefined : { cause }), {
    providerFailureKind: 'transport' as const,
    providerPossiblyAccepted: true,
  });
  return retainPartialContent(error, partialContent);
}

function providerStreamError(value: unknown, accepted = false) {
  const detail = record(value);
  const rawStatus = Number(detail?.status);
  const status = Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus <= 599 ? rawStatus : undefined;
  return Object.assign(new Error(status ? `服务商流式响应失败（HTTP ${status}）` : '服务商流式响应报告失败'), {
    providerFailureKind: 'http' as const,
    ...(status ? { providerStatus: status } : {}),
    ...(accepted || status === undefined || status >= 500 ? { providerPossiblyAccepted: true } : {}),
  });
}

function signalFailure(signal: AbortSignal, fallback: unknown, partialContent?: string) {
  const reason = signal.reason instanceof Error
    ? signal.reason
    : fallback instanceof Error
      ? fallback
      : new Error('Agent 请求已中止');
  const failure = reason as Error & { providerFailureKind?: string; providerPossiblyAccepted?: boolean };
  if (failure.name === 'TimeoutError' || failure.providerFailureKind === 'timeout') {
    failure.providerPossiblyAccepted = true;
    retainPartialContent(failure, partialContent);
  }
  return failure;
}

function throwIfAborted(signal: AbortSignal | undefined, fallback?: unknown, partialContent?: string): void {
  if (signal?.aborted) throw signalFailure(signal, fallback, partialContent);
}

function normalizeJsonCompletion(value: unknown): StreamedCompletion {
  const data = record(value);
  if (!data) throw interruptedStreamError('服务商没有返回可识别的文本响应。');
  if (data.error) throw providerStreamError(data.error, true);
  const choices = Array.isArray(data.choices) ? data.choices : [];
  const choice = record(choices[0]);
  const message = record(choice?.message);
  if (!choice || !message || !(typeof message.content === 'string' || message.content === null || message.content === undefined)) {
    throw interruptedStreamError('服务商没有返回完整的文本响应。');
  }
  return value as StreamedCompletion;
}

/** Read an OpenAI-compatible chat stream into one verifiable completion. */
export async function readChatCompletionStream(
  response: Response,
  signal?: AbortSignal,
  onFirstContent?: () => void,
): Promise<StreamedCompletion> {
  if (!response.ok) {
    const error = providerStreamError({ status: response.status });
    try { await response.body?.cancel(error); } catch { /* body may already be closed */ }
    throw error;
  }

  if (!response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')) {
    let data: unknown;
    try {
      data = await response.json();
      throwIfAborted(signal);
    } catch (error) {
      if (signal?.aborted) throw signalFailure(signal, error);
      if (error && typeof error === 'object' && 'providerFailureKind' in error) throw error;
      throw interruptedStreamError('服务商未返回可识别的流式或 JSON 响应。', error);
    }
    const completion = normalizeJsonCompletion(data);
    if (completion.choices[0].message.content) onFirstContent?.();
    return completion;
  }

  if (!response.body) throw interruptedStreamError('服务商流式响应缺少正文。');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const content: string[] = [];
  let buffer = '';
  let model: string | undefined;
  let finishReason: string | null = null;
  let usage: unknown;
  let doneMarker = false;
  let readingDone = false;
  const cancelOnAbort = () => { void reader.cancel(signal?.reason).catch(() => undefined); };
  signal?.addEventListener('abort', cancelOnAbort, { once: true });

  const consumeFrame = (frame: string) => {
    const data = frame
      .split(/\r\n|\r|\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n')
      .trim();
    if (!data) return;
    if (data === '[DONE]') {
      doneMarker = true;
      return;
    }

    let parsed: unknown;
    try { parsed = JSON.parse(data); } catch (error) {
      throw interruptedStreamError('服务商流式响应包含无法解析的数据。', error);
    }
    const chunk = record(parsed);
    if (!chunk) throw interruptedStreamError('服务商流式响应结构无效。');
    if (chunk.error) throw providerStreamError(chunk.error, true);
    if (typeof chunk.model === 'string' && chunk.model.trim()) model = chunk.model.trim();
    if (chunk.usage !== undefined) usage = chunk.usage;
    const choice = Array.isArray(chunk.choices) ? record(chunk.choices[0]) : null;
    const delta = record(choice?.delta);
    const message = record(choice?.message);
    const text = delta?.content ?? message?.content;
    if (typeof text === 'string' && text.length) {
      content.push(text);
      if (content.length === 1) onFirstContent?.();
    }
    if (choice?.finish_reason !== undefined && choice.finish_reason !== null) finishReason = String(choice.finish_reason);
  };

  const consumeFrames = (final = false) => {
    const frames = buffer.split(/\r\n\r\n|\n\n|\r\r/);
    buffer = final ? '' : frames.pop() || '';
    for (const frame of frames) consumeFrame(frame);
    if (final && buffer.trim()) consumeFrame(buffer);
  };

  try {
    while (true) {
      throwIfAborted(signal, undefined, content.join(''));
      let part: ReadableStreamReadResult<Uint8Array>;
      try { part = await reader.read(); } catch (error) {
        if (signal?.aborted) throw signalFailure(signal, error, content.join(''));
        throw interruptedStreamError('服务商在文本生成过程中中断了流式响应。', error, content.join(''));
      }
      throwIfAborted(signal, undefined, content.join(''));
      if (part.done) {
        readingDone = true;
        break;
      }
      buffer += decoder.decode(part.value, { stream: true });
      consumeFrames();
    }
    buffer += decoder.decode();
    if (buffer.trim()) consumeFrame(buffer);
    if (!doneMarker && !finishReason) {
      throw interruptedStreamError('服务商流式响应提前结束，未收到完整文本。', undefined, content.join(''));
    }
    return {
      ...(model ? { model } : {}),
      choices: [{
        message: { role: 'assistant', content: content.join('') || null },
        finish_reason: finishReason || 'stop',
      }],
      ...(usage !== undefined ? { usage } : {}),
    };
  } finally {
    signal?.removeEventListener('abort', cancelOnAbort);
    if (!readingDone) {
      try { await reader.cancel(); } catch { /* stream is already closed */ }
    }
    try { reader.releaseLock(); } catch { /* reader may already be released */ }
  }
}
