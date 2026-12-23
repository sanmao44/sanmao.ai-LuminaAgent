export type CangyuanAudioTaskResponse =
  | { kind: 'task'; task: Record<string, unknown> }
  | { kind: 'url'; url: string; contentType?: string }
  | { kind: 'direct'; data: Buffer; contentType: string };

export type CangyuanAudioTaskRequest = {
  endpoint: string;
  headers: Record<string, string>;
  body: BodyInit;
  signal?: AbortSignal;
  operation: 'speech' | 'transcription';
};

type CangyuanAudioSpeechRequest = Omit<CangyuanAudioTaskRequest, 'operation'> & { operation: 'speech' };
type CangyuanAudioTranscriptionRequest = Omit<CangyuanAudioTaskRequest, 'operation'> & { operation: 'transcription' };

export class CangyuanAudioTaskError extends Error {
  constructor(
    readonly operation: 'speech' | 'transcription',
    readonly status: number,
    readonly payload: unknown,
    readonly rawText: string,
    readonly requestId: string | null,
  ) {
    super(audioTaskError(operation, status, payload, rawText));
    this.name = 'CangyuanAudioTaskError';
  }
}

const POLL_INTERVAL_MS = 5_000;
const MAX_WAIT_MS = 15 * 60 * 1_000;
const MAX_RETRY_AFTER_MS = 60 * 1_000;

export function requestCangyuanAudioTask(input: CangyuanAudioSpeechRequest): Promise<CangyuanAudioTaskResponse>;
export function requestCangyuanAudioTask(input: CangyuanAudioTranscriptionRequest): Promise<Exclude<CangyuanAudioTaskResponse, { kind: 'url' }>>;
export async function requestCangyuanAudioTask(
  input: CangyuanAudioTaskRequest,
): Promise<CangyuanAudioTaskResponse> {
  const response = await fetch(input.endpoint, {
    method: 'POST',
    headers: input.headers,
    body: input.body,
    ...(input.signal ? { signal: input.signal } : {}),
  });
  const initial = await readResponse(response);
  const headerTaskId = response.headers.get('x-cangyuan-task-id')?.trim();
  const bodyTask = asAudioTask(initial.payload);
  const task = bodyTask || (response.status === 504 && headerTaskId
    ? { object: 'audio.task', id: headerTaskId, status: 'in_progress' }
    : null);

  if (task && (response.ok || response.status === 504)) {
    const taskWithId = task.id || !headerTaskId ? task : { ...task, id: headerTaskId };
    return {
      kind: 'task',
      task: await waitForCangyuanAudioTask(input, taskWithId, retryAfterMilliseconds(response.headers.get('retry-after'))),
    };
  }

  if (!response.ok) {
    throw new CangyuanAudioTaskError(
      input.operation,
      response.status,
      initial.payload,
      initial.text,
      response.headers.get('x-request-id') || response.headers.get('request-id'),
    );
  }

  if (input.operation === 'speech') {
    const record = asRecord(initial.payload);
    const data = asRecord(record.data);
    const result = asRecord(data.result);
    const firstAudio = Array.isArray(result.audios) ? asRecord(result.audios[0]) : {};
    const audioUrl = firstAudio.url ?? record.audio_url;
    if (typeof audioUrl === 'string' && audioUrl.trim()) {
      return {
        kind: 'url',
        url: audioUrl.trim(),
        ...(typeof firstAudio.mime_type === 'string' ? { contentType: firstAudio.mime_type } : {}),
      };
    }
  }

  return {
    kind: 'direct',
    data: initial.data,
    contentType: initial.contentType,
  };
}

export type CangyuanAudioSpeechTaskOutput = { url: string; contentType?: string };

export function cangyuanAudioTaskOutput(task: Record<string, unknown>, operation: 'speech'): CangyuanAudioSpeechTaskOutput;
export function cangyuanAudioTaskOutput(task: Record<string, unknown>, operation: 'transcription'): Record<string, unknown>;
export function cangyuanAudioTaskOutput(task: Record<string, unknown>, operation: 'speech' | 'transcription'): CangyuanAudioSpeechTaskOutput | Record<string, unknown> {
  const data = Array.isArray(task.data) ? task.data : [];
  if (operation === 'speech') {
    const output = data.find((item) => {
      const value = asRecord(item);
      return value.kind === 'audio' && typeof value.url === 'string' && value.url.trim();
    });
    if (!output) throw new Error('配音任务已完成，但没有返回音频地址。');
    const value = asRecord(output);
    const metadata = asRecord(value.metadata);
    return {
      url: String(value.url).trim(),
      contentType: typeof metadata.mime_type === 'string' ? metadata.mime_type : undefined,
    };
  }
  return task;
}

async function waitForCangyuanAudioTask(
  input: CangyuanAudioTaskRequest,
  initial: Record<string, unknown>,
  initialRetryAfterMs?: number,
) {
  const deadline = Date.now() + MAX_WAIT_MS;
  let task = initial;
  let nextDelay = initialRetryAfterMs;
  let firstPoll = true;

  while (true) {
    const status = String(task.status || '').trim().toLowerCase();
    if (isFailedStatus(status)) throw new Error(audioTaskFailure(input.operation, task));
    if (isCompletedStatus(status)) return task;
    if (!isActiveStatus(status)) {
      throw new Error(`${input.operation === 'speech' ? '配音' : '转写'}任务返回了无法识别的状态。`);
    }
    if (Date.now() >= deadline) {
      throw new Error(`${input.operation === 'speech' ? '配音' : '转写'}任务仍在处理，任务编号：${String(task.id || '未知')}。`);
    }

    if (nextDelay !== undefined) await wait(nextDelay, input.signal);
    else if (!firstPoll) await wait(POLL_INTERVAL_MS, input.signal);
    firstPoll = false;
    const taskId = typeof task.id === 'string' ? task.id.trim() : '';
    if (!taskId) throw new Error('沧元音频任务回执没有任务编号。');

    const response = await fetch(audioTaskEndpoint(input.endpoint, taskId), {
      method: 'GET',
      headers: input.headers,
      ...(input.signal ? { signal: input.signal } : {}),
    });
    const result = await readResponse(response);
    const nextTask = asAudioTask(result.payload);
    if (!response.ok || !nextTask) {
      throw new CangyuanAudioTaskError(
        input.operation,
        response.status,
        result.payload,
        result.text,
        response.headers.get('x-request-id') || response.headers.get('request-id'),
      );
    }
    task = nextTask.id ? nextTask : { ...nextTask, id: taskId };
    nextDelay = retryAfterMilliseconds(response.headers.get('retry-after')) ?? POLL_INTERVAL_MS;
  }
}

function audioTaskEndpoint(endpoint: string, taskId: string) {
  const url = new URL(endpoint);
  const path = url.pathname.replace(
    /\/audio\/(?:speech|transcriptions)$/iu,
    `/audio/tasks/${encodeURIComponent(taskId)}`,
  );
  if (path === url.pathname) throw new Error('沧元音频任务地址无法解析。');
  url.pathname = path;
  url.search = '';
  return url.toString();
}

function retryAfterMilliseconds(value: string | null) {
  if (!value) return undefined;
  const seconds = Number(value.trim());
  const delay = Number.isFinite(seconds)
    ? seconds * 1_000
    : Date.parse(value) - Date.now();
  if (!Number.isFinite(delay) || delay <= 0) return undefined;
  return Math.min(delay, MAX_RETRY_AFTER_MS);
}

async function readResponse(response: Response) {
  const data = Buffer.from(await response.arrayBuffer());
  const contentType = response.headers.get('content-type') || '';
  const text = data.toString('utf8');
  const candidate = text.trimStart();
  let payload: unknown;
  if (contentType.toLowerCase().includes('json') || candidate.startsWith('{') || candidate.startsWith('[')) {
    try { payload = JSON.parse(text); } catch { payload = undefined; }
  }
  return { data, contentType, text, payload };
}

function asAudioTask(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  return record.object === 'audio.task' ? record : null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function isActiveStatus(status: string) {
  return status === 'queued' || status === 'in_progress' || status === 'pending' || status === 'running' || status === 'waiting';
}

function isCompletedStatus(status: string) {
  return status === 'completed' || status === 'succeeded' || status === 'success' || status === 'done';
}

function isFailedStatus(status: string) {
  return status === 'failed' || status === 'failure' || status === 'error' || status === 'cancelled' || status === 'canceled' || status === 'rejected' || status === 'expired';
}

function audioTaskError(operation: 'speech' | 'transcription', status: number, payload: unknown, rawText: string) {
  const record = asRecord(payload);
  const error = asRecord(record.error);
  const detail = typeof error.message === 'string'
    ? error.message
    : typeof record.message === 'string' ? record.message : rawText.trim().slice(0, 500);
  const name = operation === 'speech' ? '配音' : '转写';
  return `${name}接口请求失败（HTTP ${status}）${detail ? `：${detail}` : ''}`;
}

function audioTaskFailure(operation: 'speech' | 'transcription', task: Record<string, unknown>) {
  const error = asRecord(task.error);
  const detail = typeof error.message === 'string' ? error.message.trim() : '';
  const name = operation === 'speech' ? '配音' : '转写';
  return `${name}任务失败${detail ? `：${detail}` : ''}`;
}

function wait(milliseconds: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new Error('操作已取消。'));
      return;
    }
    const timeout = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, milliseconds);
    const abort = () => {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
      reject(signal?.reason instanceof Error ? signal.reason : new Error('操作已取消。'));
    };
    signal?.addEventListener('abort', abort, { once: true });
  });
}
