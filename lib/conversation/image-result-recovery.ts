type RecoverableImage = { url?: unknown };

export type ImageRecoveryMessage = {
  role?: string;
  pending?: boolean;
  images?: readonly RecoverableImage[];
  generationTaskId?: unknown;
  assistantRun?: { runId?: unknown };
};

export type ImageRecoveryPlan =
  | { kind: 'images'; images: readonly RecoverableImage[] }
  | { kind: 'task'; taskId: string }
  | { kind: 'unavailable' };

const missingImageRequest = /(?:没看到|看不到|没有收到|没显示|未显示|不显示|加载不出|打不开).{0,10}(?:图片|图像|图)|(?:图片|图像|图).{0,12}(?:没出来|没显示|没看到|看不到|加载失败|加载不出来|打不开|不见了|在哪(?:里|儿)?)/;

export function isImageResultRecoveryRequest(input: string) {
  return missingImageRequest.test(input.trim());
}

/** Only the latest assistant turn in the current conversation can be recovered. */
export function planImageResultRecovery(messages: readonly ImageRecoveryMessage[]): ImageRecoveryPlan {
  const latestAssistant = [...messages].reverse().find((message) => message.role === 'assistant' && !message.pending);
  if (!latestAssistant) return { kind: 'unavailable' };

  const images = (latestAssistant.images || []).filter((image) => typeof image?.url === 'string' && image.url.trim());
  if (images.length) return { kind: 'images', images };

  const taskId = String(latestAssistant.generationTaskId || latestAssistant.assistantRun?.runId || '').trim();
  return taskId ? { kind: 'task', taskId } : { kind: 'unavailable' };
}
export type ImageRecoveryTaskLog = {
  status?: unknown;
  errorCode?: unknown;
  imageUrls?: readonly unknown[];
  prompt?: string;
  modelId?: string;
  modelName?: string;
  providerName?: string;
  aspectRatio?: string;
  outputSize?: string;
};

export type ImageRecoveryResult =
  | { kind: 'recovered'; source: 'conversation'; images: readonly RecoverableImage[] }
  | { kind: 'recovered'; source: 'task'; taskId: string; log: ImageRecoveryTaskLog; urls: readonly string[] }
  | { kind: 'waiting'; taskId: string }
  | { kind: 'failed'; taskId: string }
  | { kind: 'not_found' }
  | { kind: 'unavailable'; reason: 'no_task' | 'task_unreadable' };

/** Read only the latest assistant turn's task; this function never submits or retries work. */
export async function resolveImageResultRecovery(
  messages: readonly ImageRecoveryMessage[],
  readTaskLog: (taskId: string) => Promise<ImageRecoveryTaskLog | null>,
): Promise<ImageRecoveryResult> {
  const plan = planImageResultRecovery(messages);
  if (plan.kind === 'images') return { kind: 'recovered', source: 'conversation', images: plan.images };
  if (plan.kind === 'unavailable') return { kind: 'unavailable', reason: 'no_task' };

  let log: ImageRecoveryTaskLog | null;
  try { log = await readTaskLog(plan.taskId); } catch { return { kind: 'unavailable', reason: 'task_unreadable' }; }
  const urls = (log?.imageUrls || []).filter((url): url is string => typeof url === 'string' && Boolean(url.trim()));
  if (log?.status === 'success' && urls.length) return { kind: 'recovered', source: 'task', taskId: plan.taskId, log, urls };
  if (log?.status === 'pending' || log?.errorCode === 'provider_result_unconfirmed') return { kind: 'waiting', taskId: plan.taskId };
  if (!log) return { kind: 'not_found' };
  return { kind: 'failed', taskId: plan.taskId };
}
