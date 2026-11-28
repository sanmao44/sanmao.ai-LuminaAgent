import { createHash, randomUUID } from 'node:crypto';
import type { AgentAssistantRunAction, AgentAssistantRunCheckpoint, AgentAssistantRunInputRequest, AgentAssistantRunRecovery, AgentAssistantRunReply } from '@/packages/contracts/agent';
import { createTaskRepository } from '@/lib/repositories/task-repository';
import type { AgentApplicationOutput, AgentAssistantExecutionControl } from './agent-application-contract';
import type { AgentHttpInput } from './agent-http-contract';

export type AgentAssistantRunInvoker = (
  input: AgentHttpInput,
  execution: AgentAssistantExecutionControl,
) => Promise<AgentApplicationOutput>;

export type AgentAssistantRunExecutionRecord = {
  id: string;
  idempotencyKey?: string;
  createdAt: string;
  ownerHash: string;
  runId: string;
  instanceId: string;
  state: AgentAssistantRunReply['run']['state'];
  completedToolCalls: number;
  updatedAt: string;
  checkpoint?: AgentAssistantRunCheckpoint;
  recovery?: AgentAssistantRunRecovery;
  error?: string;
  result?: Record<string, unknown>;
  inputRequest?: AgentAssistantRunInputRequest;
};

export type AgentAssistantRunActionOutcome = AgentAssistantRunReply | null;

type Deferred = { promise: Promise<void>; resolve: () => void };
type InputMessage = Record<string, unknown>;
type InitialUserAttachments = {
  references?: unknown[];
  files?: unknown[];
};
type LiveRun = {
  storageId: string;
  instanceId: string;
  controller: AbortController;
  record: AgentAssistantRunExecutionRecord;
  pauseRequested: boolean;
  pauseWaiter: Deferred | null;
  settling: boolean;
  guidanceInFlight: boolean;
  input: AgentHttpInput;
  initialIntentText: string;
  initialUserAttachments: InitialUserAttachments;
  guidanceTexts: string[];
  invoke: AgentAssistantRunInvoker;
  execute?: (input: AgentHttpInput) => Promise<void>;
  writeChain: Promise<unknown>;
};

const INSTANCE_ID = randomUUID();
const store = createTaskRepository<AgentAssistantRunExecutionRecord>({
  fileName: 'agent-assistant-runs.json',
  fileMode: 0o600,
  maxList: 500,
});
const liveRuns = new Map<string, LiveRun>();

function normalizedRunId(value: string) {
  const runId = String(value || '').trim();
  return runId.length > 0 && runId.length <= 200 ? runId : null;
}

function ownerHash(owner: string) {
  return createHash('sha256').update(owner).digest('hex');
}

function storageId(ownerDigest: string, runId: string) {
  return createHash('sha256').update(ownerDigest).update('\0').update(runId).digest('hex');
}

function nowIso() {
  return new Date().toISOString();
}

function isActive(state: AgentAssistantRunExecutionRecord['state']) {
  return state === 'running' || state === 'pausing' || state === 'paused' || state === 'waiting_for_input' || state === 'cancelling';
}

function replyOf(record: AgentAssistantRunExecutionRecord): AgentAssistantRunReply {
  return {
    run: {
      runId: record.runId,
      state: record.state,
      completedToolCalls: record.completedToolCalls,
      updatedAt: record.updatedAt,
      ...(record.checkpoint ? { checkpoint: record.checkpoint } : {}),
      ...(record.recovery ? { recovery: record.recovery } : {}),
      ...(record.error ? { error: record.error } : {}),
      ...(record.inputRequest ? { inputRequest: record.inputRequest } : {}),
    },
    ...(record.result ? { result: record.result } : {}),
  };
}

function deferred(): Deferred {
  let resolvePromise!: () => void;
  const promise = new Promise<void>((resolve) => { resolvePromise = resolve; });
  return { promise, resolve: resolvePromise };
}

async function writeRun(
  run: LiveRun,
  patch: Partial<AgentAssistantRunExecutionRecord>,
  shouldWrite?: () => boolean,
) {
  const operation = run.writeChain.then(async () => {
    if (shouldWrite && !shouldWrite()) return null;
    const updated = await store.update(run.storageId, { ...patch, updatedAt: nowIso() });
    if (updated) run.record = updated;
    return updated;
  });
  run.writeChain = operation.then(() => undefined, () => undefined);
  return operation;
}

function safeFailureMessage(error: unknown) {
  if (error instanceof Error && (error.name === 'AbortError' || /AGENT_CANCELLED/u.test(error.message))) return undefined;
  // Tool/provider errors may echo prompts or request material; persist a stable
  // status message instead of copying opaque error bodies into task history.
  return '助手执行失败，请检查模型或工具连接后重试。';
}

function inputRequestFromResult(result: Record<string, unknown>): AgentAssistantRunInputRequest | null {
  if (result.needsInput !== true) return null;
  const raw = result.inputRequest && typeof result.inputRequest === 'object' ? result.inputRequest as Record<string, unknown> : result;
  const prompt = [raw.prompt, raw.message, raw.error].find((value) => typeof value === 'string' && value.trim()) as string | undefined;
  if (!prompt) return null;
  return {
    questionId: randomUUID(),
    prompt: prompt.trim().slice(0, 4000),
    ...(typeof raw.placeholder === 'string' && raw.placeholder.trim() ? { placeholder: raw.placeholder.trim().slice(0, 500) } : {}),
    askedAt: nowIso(),
  };
}

function inputMessages(body: Record<string, unknown>): InputMessage[] {
  if (!Array.isArray(body.messages)) return [];
  return body.messages.filter((message): message is InputMessage => Boolean(message) && typeof message === 'object' && !Array.isArray(message));
}

function initialUserMessage(body: Record<string, unknown>) {
  return inputMessages(body).find((message) => message.role === 'user');
}

function initialIntentText(body: Record<string, unknown>) {
  if (typeof body.intentText === 'string' && body.intentText.trim()) return body.intentText.trim();
  const message = initialUserMessage(body);
  return typeof message?.content === 'string' ? message.content.trim() : '';
}

function initialUserAttachments(body: Record<string, unknown>): InitialUserAttachments {
  const message = initialUserMessage(body);
  const references = Array.isArray(message?.references) ? [...message.references] : undefined;
  const files = Array.isArray(message?.files) ? [...message.files] : undefined;
  return {
    ...(references ? { references } : {}),
    ...(files ? { files } : {}),
  };
}

function withoutClientClassification(body: Record<string, unknown>) {
  const { deliverable: _deliverable, intentReason: _intentReason, creativeRoute: _creativeRoute, ...rest } = body;
  return rest;
}

async function collectOutput(output: AgentApplicationOutput): Promise<{ result: Record<string, unknown>; status: number }> {
  if (output.kind === 'json') return { result: output.body, status: output.status ?? 200 };
  const reader = output.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } finally {
    reader.releaseLock();
  }

  let buffer = '';
  let streamedText = '';
  const finalEvent: { value: Record<string, unknown> | null } = { value: null };
  let streamError = '';
  const consume = (raw: string) => {
    buffer += raw;
    const frames = buffer.split(/\r?\n\r?\n/u);
    buffer = frames.pop() || '';
    for (const frame of frames) {
      const data = frame.split(/\r?\n/u).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n');
      if (!data || data === '[DONE]') continue;
      try {
        const event = JSON.parse(data) as Record<string, unknown>;
        if (event.type === 'delta') streamedText += String(event.text || '');
        if (event.type === 'final') finalEvent.value = event;
        if (event.type === 'error') streamError = String(event.message || event.error || '助手流式响应失败');
      } catch {
        // Ignore malformed or non-JSON events; a valid final event is required.
      }
    }
  };
  consume(text);
  if (buffer.trim()) consume('\n\n');
  if (streamError) throw new Error('Agent stream failed');
  const final = finalEvent.value;
  if (!final) throw new Error('Agent stream did not contain a final event');
  return { result: { ...final, message: String(final.message || streamedText || '') }, status: output.status ?? 200 };
}

async function markInterrupted(record: AgentAssistantRunExecutionRecord) {
  const recovery: AgentAssistantRunRecovery = !record.checkpoint
    ? 'cannot_resume'
    : record.checkpoint.phase === 'after_tool' && record.checkpoint.outcome === 'completed'
      ? 'safe_to_continue'
      : 'needs_review';
  const updated = await store.update(record.id, {
    state: 'interrupted',
    error: '服务进程已重启，当前任务无法从原执行位置继续。请检查已有产物后再决定是否重新提交。',
    inputRequest: undefined,
    recovery,
    updatedAt: nowIso(),
  });
  return updated || { ...record, state: 'interrupted' as const, inputRequest: undefined, recovery };
}

async function findOwnedRecord(owner: string, runId: string) {
  const digest = ownerHash(owner);
  const id = storageId(digest, runId);
  const record = await store.find(id);
  if (!record || record.ownerHash !== digest || record.runId !== runId) return null;
  return { id, record };
}

async function observeRecord(owner: string, runId: string): Promise<AgentAssistantRunReply | null> {
  const found = await findOwnedRecord(owner, runId);
  if (!found) return null;
  let { record } = found;
  const live = liveRuns.get(found.id);
  if (isActive(record.state) && (!live || record.instanceId !== INSTANCE_ID)) {
    record = await markInterrupted(record);
    liveRuns.delete(found.id);
  }
  return replyOf(live?.record || record);
}

/**
 * Starts one ephemeral, resumable execution. Same owner+runId is idempotent;
 * an owner mismatch is returned as null. Only lifecycle metadata and the
 * completed result are persisted; request messages, context, and credentials
 * stay in the live invocation closure.
 */
export async function startAgentAssistantRun(
  input: AgentHttpInput,
  runIdValue: string,
  owner: string,
  invoke: AgentAssistantRunInvoker,
): Promise<AgentAssistantRunActionOutcome> {
  const runId = normalizedRunId(runIdValue);
  if (!runId || !owner.trim()) return null;
  const digest = ownerHash(owner);
  const id = storageId(digest, runId);
  const existing = await store.find(id);
  if (existing) {
    if (existing.ownerHash !== digest || existing.runId !== runId) return null;
    return observeRecord(owner, runId);
  }

  const createdAt = nowIso();
  const initial: AgentAssistantRunExecutionRecord = {
    id,
    createdAt,
    ownerHash: digest,
    runId,
    instanceId: INSTANCE_ID,
    state: 'running',
    completedToolCalls: 0,
    updatedAt: createdAt,
  };
  const inserted = await store.insert({ ...initial, idempotencyKey: id });
  if (!inserted.created) return observeRecord(owner, runId);

  const controller = new AbortController();
  const initialBody = input.body && typeof input.body === 'object' && !Array.isArray(input.body) ? input.body : {};
  const live: LiveRun = {
    storageId: id,
    instanceId: INSTANCE_ID,
    controller,
    record: inserted.task,
    pauseRequested: false,
    pauseWaiter: null,
    settling: false,
    guidanceInFlight: false,
    input: { body: initialBody, signal: controller.signal },
    initialIntentText: initialIntentText(initialBody),
    initialUserAttachments: initialUserAttachments(initialBody),
    guidanceTexts: [],
    invoke,
    writeChain: Promise.resolve(),
  };
  liveRuns.set(id, live);

  const execution: AgentAssistantExecutionControl = {
    signal: controller.signal,
    now: Date.now,
    async checkpoint(options = {}) {
      if (controller.signal.aborted) throw controller.signal.reason || new Error('AGENT_CANCELLED');
      const checkpoint = options.checkpoint
        ? {
            ...options.checkpoint,
            sequence: (live.record.checkpoint?.sequence || 0) + 1,
            recordedAt: nowIso(),
          }
        : undefined;
      if (options.completedToolCall) {
        await writeRun(live, {
          completedToolCalls: live.record.completedToolCalls + 1,
          ...(checkpoint ? { checkpoint } : {}),
        });
      } else if (checkpoint) {
        await writeRun(live, { checkpoint });
      }
      if (controller.signal.aborted) throw controller.signal.reason || new Error('AGENT_CANCELLED');
      if (!live.pauseRequested) return;

      const waiter = deferred();
      live.pauseWaiter = waiter;
      await options.beforePause?.();
      if (!live.pauseRequested) {
        live.pauseWaiter = null;
        await options.afterResume?.();
        if (controller.signal.aborted) throw controller.signal.reason || new Error('AGENT_CANCELLED');
        await writeRun(live, { state: 'running', error: undefined });
        return;
      }

      await writeRun(live, { state: 'paused' });
      await waiter.promise;
      live.pauseWaiter = null;
      if (controller.signal.aborted) throw controller.signal.reason || new Error('AGENT_CANCELLED');
      await options.afterResume?.();
      if (controller.signal.aborted) throw controller.signal.reason || new Error('AGENT_CANCELLED');
      await writeRun(live, { state: 'running', error: undefined });
    },
  };

  const execute = async (managedInput: AgentHttpInput) => {
    live.settling = false;
    const completedToolCallsAtStart = live.record.completedToolCalls;
    const canCommit = () => liveRuns.get(id) === live && !controller.signal.aborted;
    try {
      const { result, status } = await collectOutput(await invoke(managedInput, execution));
      const waiting = canCommit() && status < 400 && live.record.completedToolCalls === completedToolCallsAtStart
        ? inputRequestFromResult(result)
        : null;
      if (waiting) {
        live.settling = true;
        const persisted = await writeRun(live, { state: 'waiting_for_input', error: undefined, inputRequest: waiting, result }, canCommit);
        if (!persisted) return;
        return;
      }
      live.settling = true;
      const terminal = controller.signal.aborted ? 'cancelled' : status >= 400 ? 'failed' : 'succeeded';
      const persisted = await writeRun(live, {
        state: terminal,
        ...(terminal === 'failed' ? { error: '助手执行失败，请检查模型或工具连接后重试。' } : { error: undefined }),
        inputRequest: undefined,
        result,
      }, () => liveRuns.get(id) === live && (terminal === 'cancelled' || !controller.signal.aborted));
      if (persisted && liveRuns.get(id) === live) liveRuns.delete(id);
    } catch (error: unknown) {
      live.settling = true;
      const cancelled = controller.signal.aborted || (error instanceof Error && error.name === 'AbortError');
      const failureMessage = safeFailureMessage(error);
      const persisted = await writeRun(live, {
        state: cancelled ? 'cancelled' : 'failed',
        ...(failureMessage ? { error: failureMessage } : { error: undefined }),
        inputRequest: undefined,
      }, () => liveRuns.get(id) === live);
      if (persisted && liveRuns.get(id) === live) liveRuns.delete(id);
    } finally {
      live.pauseWaiter?.resolve();
    }
  };

  live.execute = execute;
  void execute(live.input);

  return replyOf(live.record);
}

/** Missing and differently owned runs both return null. */
export async function readAgentAssistantRun(
  owner: string,
  runIdValue: string,
): Promise<AgentAssistantRunActionOutcome> {
  const runId = normalizedRunId(runIdValue);
  if (!runId || !owner.trim()) return null;
  return observeRecord(owner, runId);
}

/** Action retries are idempotent and return the latest durable run snapshot. */
export async function controlAgentAssistantRun(
  owner: string,
  runIdValue: string,
  action: AgentAssistantRunAction,
): Promise<AgentAssistantRunActionOutcome> {
  const runId = normalizedRunId(runIdValue);
  if (!runId || !owner.trim()) return null;
  const found = await findOwnedRecord(owner, runId);
  if (!found) return null;
  const live = liveRuns.get(found.id);
  let record = live?.record || found.record;
  if (isActive(record.state) && (!live || record.instanceId !== INSTANCE_ID)) {
    return replyOf(await markInterrupted(record));
  }
  if (!live || !isActive(record.state)) return replyOf(record);
  if (action !== 'cancel' && live.settling && record.state !== 'waiting_for_input') {
    await live.writeChain;
    return replyOf(live.record);
  }

  if (action === 'pause') {
    if (record.state === 'running') {
      live.pauseRequested = true;
      record = await writeRun(live, { state: 'pausing' }) || live.record;
    }
  } else if (action === 'resume') {
    if (record.state === 'paused' || record.state === 'pausing') {
      live.pauseRequested = false;
      record = await writeRun(live, { state: 'running', error: undefined }) || live.record;
      live.pauseWaiter?.resolve();
    }
  } else if (action === 'cancel') {
    if (record.state === 'waiting_for_input' || live.guidanceInFlight) {
      live.pauseRequested = false;
      live.controller.abort(new Error('AGENT_CANCELLED'));
      live.pauseWaiter?.resolve();
      record = await writeRun(live, { state: 'cancelled', error: undefined, inputRequest: undefined }, () => liveRuns.get(found.id) === live) || live.record;
      liveRuns.delete(found.id);
    } else if (record.state !== 'cancelling') {
      // Abort synchronously before awaiting persistence so completion cannot
      // race ahead and leave a late cancelling state over a finished run.
      live.pauseRequested = false;
      live.controller.abort(new Error('AGENT_CANCELLED'));
      live.pauseWaiter?.resolve();
      record = await writeRun(live, { state: 'cancelling', inputRequest: undefined }) || live.record;
    }
  }
  return replyOf(live.record || record);
}

export type AgentAssistantRunGuidanceOutcome =
  | { ok: true; reply: AgentAssistantRunReply }
  | { ok: false; status: 400 | 404 | 409; error: string };

/**
 * Appends one user answer to the existing AgentRun and continues its live
 * invocation. The question token is one-time and bound to the run owner.
 */
export async function submitAgentAssistantRunGuidance(
  owner: string,
  runIdValue: string,
  questionIdValue: string,
  textValue: string,
): Promise<AgentAssistantRunGuidanceOutcome> {
  const runId = normalizedRunId(runIdValue);
  const questionId = String(questionIdValue || '').trim();
  const text = String(textValue || '').trim();
  if (!runId || !owner.trim()) return { ok: false, status: 404, error: '找不到这个任务。' };
  if (!questionId || !text || text.length > 20_000) return { ok: false, status: 400, error: '补充信息无效。' };
  const found = await findOwnedRecord(owner, runId);
  if (!found) return { ok: false, status: 404, error: '找不到这个任务。' };
  const live = liveRuns.get(found.id);
  const record = live?.record || found.record;
  if (!live || record.instanceId !== INSTANCE_ID) {
    if (isActive(record.state)) await markInterrupted(record);
    return { ok: false, status: 409, error: '当前任务已无法从原执行位置继续。' };
  }
  if (record.state !== 'waiting_for_input') return { ok: false, status: 409, error: '当前任务没有等待补充信息。' };
  if (record.inputRequest?.questionId !== questionId) return { ok: false, status: 409, error: '这条问题已过期，请以任务当前显示的问题为准。' };
  if (live.guidanceInFlight) return { ok: false, status: 409, error: '补充信息正在提交，请勿重复发送。' };
  if (!live.execute) return { ok: false, status: 409, error: '当前任务没有可恢复的执行上下文。' };
  live.guidanceInFlight = true;

  const currentMessages = inputMessages(live.input.body);
  const prompt = record.inputRequest?.prompt || '';
  const nextGuidanceTexts = [...live.guidanceTexts, text];
  const latestUserMessage: InputMessage = {
    role: 'user',
    content: text,
    ...live.initialUserAttachments,
  };
  const nextBody = withoutClientClassification(live.input.body);
  const nextInput: AgentHttpInput = {
    body: {
      ...nextBody,
      managedRun: true,
      runId,
      intentText: [live.initialIntentText, ...nextGuidanceTexts].filter(Boolean).join('\n\n'),
      messages: [
        ...currentMessages,
        { role: 'assistant', content: prompt },
        latestUserMessage,
      ],
    },
    signal: live.controller.signal,
  };
  try {
    const canResume = () => liveRuns.get(found.id) === live
      && live.guidanceInFlight
      && !live.controller.signal.aborted
      && live.record.state === 'waiting_for_input'
      && live.record.inputRequest?.questionId === questionId;
    const resumed = await writeRun(live, { state: 'running', error: undefined, inputRequest: undefined, result: undefined }, canResume);
    if (!resumed) {
      return { ok: false, status: 409, error: '任务已停止，补充信息没有继续执行。' };
    }
    live.input = nextInput;
    live.guidanceTexts = nextGuidanceTexts;
    void live.execute(nextInput);
    return { ok: true, reply: replyOf(live.record) };
  } finally {
    live.guidanceInFlight = false;
  }
}
