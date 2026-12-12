import { canvasUpscaleTaskImageUrl } from './task-recovery';

export type CanvasUpscaleTaskSnapshot = {
  task: {
    id: string;
    status: 'queued' | 'processing' | 'succeeded' | 'failed' | 'cancelled';
    error?: string;
    localImageUrl?: unknown;
    remoteImageUrl?: unknown;
    [key: string]: unknown;
  };
  images?: { url: string; revisedPrompt?: string }[];
  model?: { id?: string; name?: string; provider?: string };
};

type GenerationLogSnapshot = {
  status?: string;
  imageUrls?: readonly unknown[];
  modelId?: string;
  modelName?: string;
  providerName?: string;
};

type CanvasUpscalePollOptions = {
  maxWaitMs?: number;
  initialDelayMs?: number;
  pollIntervalMs?: number;
  logPollEvery?: number;
  now?: () => number;
  delay?: (milliseconds: number) => Promise<void>;
};

/**
 * Poll the canonical task snapshot, but also accept its persisted success log.
 * The log is keyed by the client request id and can be complete while the
 * Worker snapshot still reports processing or is temporarily unavailable.
 */
export async function waitForCanvasUpscaleResult(
  taskId: string,
  requestId: string,
  readers: {
    readTask: (id: string) => Promise<CanvasUpscaleTaskSnapshot>;
    readLog: (id: string) => Promise<GenerationLogSnapshot | null>;
  },
  options: CanvasUpscalePollOptions = {},
): Promise<CanvasUpscaleTaskSnapshot> {
  const now = options.now || Date.now;
  const delay = options.delay || ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  const deadline = now() + Math.max(0, options.maxWaitMs ?? 4 * 60_000);
  const initialDelayMs = Math.max(0, options.initialDelayMs ?? 800);
  const pollIntervalMs = Math.max(1, options.pollIntervalMs ?? 2_000);
  const logPollEvery = Math.max(1, Math.floor(options.logPollEvery ?? 5));
  let attempt = 0;
  let latest: CanvasUpscaleTaskSnapshot | null = null;

  while (now() < deadline) {
    const waitMs = attempt === 0 ? initialDelayMs : pollIntervalMs;
    await delay(Math.min(waitMs, Math.max(0, deadline - now())));
    if (now() >= deadline) break;
    attempt += 1;

    let taskReadFailed = false;
    try {
      latest = await readers.readTask(taskId);
    } catch {
      taskReadFailed = true;
    }

    if (latest && canvasUpscaleTaskImageUrl(latest)) return latest;
    const terminal = latest?.task.status === 'succeeded'
      || latest?.task.status === 'failed'
      || latest?.task.status === 'cancelled';
    const shouldReadLog = taskReadFailed || !latest || terminal || attempt % logPollEvery === 0;
    if (shouldReadLog) {
      const log = await readers.readLog(requestId).catch(() => null);
      const urls = (log?.imageUrls || []).map((url) => String(url || '').trim()).filter(Boolean);
      if (log?.status === 'success' && urls.length) {
        return {
          ...(latest || {}),
          task: { ...(latest?.task || {}), id: latest?.task.id || taskId, status: 'succeeded' },
          images: urls.map((url) => ({ url })),
          ...(latest?.model || (log.modelId || log.modelName || log.providerName
            ? { model: { id: log.modelId, name: log.modelName, provider: log.providerName } }
            : {})),
        };
      }
    }
    if (terminal && latest) return latest;
  }

  throw new Error('超分结果尚未确认');
}


