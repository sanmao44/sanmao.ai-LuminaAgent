import { createHash, randomUUID } from 'node:crypto';
import type { AgentAssistantRunReply } from '@/packages/contracts/agent';
import type {
  AgentSchedule,
  AgentScheduleInput,
  AgentScheduleList,
  AgentScheduleOccurrence,
  AgentScheduleRecord,
  AgentScheduleProjectOption,
} from '@/packages/contracts/agent-schedule';
import type { TaskRepository } from '@/packages/contracts/storage';
import {
  initialScheduleTime,
  isScheduleRunActive,
  isValidScheduleTimeZone,
  nextScheduleTimeAfterOccurrence,
} from '@/packages/task-runtime/agent-schedule';

const MAX_SCHEDULES = 1_000;
const MAX_OWNED_SCHEDULES = 100;
const MAX_PROMPT_CHARS = 8_000;
const MAX_OCCURRENCES = 20;

type ScheduledRunRequest = { owner: string; runId: string; body: Record<string, unknown> };
type ScheduleAction = 'pause' | 'resume' | 'cancel';

export type AgentScheduleServiceDependencies = {
  repository: Pick<TaskRepository<AgentScheduleRecord>, 'list' | 'find' | 'findByIdempotencyKey' | 'insert' | 'updateIf'>;
  startRun: (request: ScheduledRunRequest) => Promise<AgentAssistantRunReply | null>;
  readRun: (owner: string, runId: string) => Promise<AgentAssistantRunReply | null>;
  controlRun: (owner: string, runId: string, action: 'pause' | 'resume' | 'cancel') => Promise<unknown>;
  isAuthorizedProject: (directory: string) => boolean;
  listProjects?: () => readonly AgentScheduleProjectOption[];
  now?: () => number;
  newId?: () => string;
};

function normalizedInput(value: unknown): AgentScheduleInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('定时任务内容无效。');
  const input = value as Record<string, unknown>;
  const requestId = typeof input.requestId === 'string' ? input.requestId.trim() : '';
  if (!/^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/iu.test(requestId)) {
    throw new Error('定时任务请求编号无效。');
  }
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
  if (!prompt || prompt.length > MAX_PROMPT_CHARS) throw new Error(`任务内容不能为空且不能超过 ${MAX_PROMPT_CHARS} 个字符。`);
  const timeZone = typeof input.timeZone === 'string' ? input.timeZone.trim() : '';
  if (!timeZone || !isValidScheduleTimeZone(timeZone)) throw new Error('请选择有效的时区。');
  if (input.mode !== 'conversation' && input.mode !== 'work') throw new Error('请选择有效的 Agent 工作模式。');
  const rawRule = input.rule;
  if (!rawRule || typeof rawRule !== 'object' || Array.isArray(rawRule)) throw new Error('请选择一次性或每日计划。');
  const candidateRule = rawRule as Record<string, unknown>;
  let rule: AgentScheduleInput['rule'];
  if (candidateRule.kind === 'once' && typeof candidateRule.at === 'string') {
    rule = { kind: 'once', at: candidateRule.at };
  } else if (candidateRule.kind === 'daily' && typeof candidateRule.time === 'string') {
    rule = { kind: 'daily', time: candidateRule.time };
  } else {
    throw new Error('请选择一次性或每日计划。');
  }
  const projectDirectory = typeof input.projectDirectory === 'string' ? input.projectDirectory.trim() : undefined;
  if (projectDirectory && projectDirectory.length > 4_000) throw new Error('项目路径过长。');
  if (input.mode === 'work' && !projectDirectory) throw new Error('工作模式需要选择一个已授权项目。');
  if (input.mode === 'conversation' && projectDirectory) throw new Error('对话模式不能绑定项目目录。');
  const model = typeof input.model === 'string' ? input.model.trim() : undefined;
  if (model && model.length > 240) throw new Error('模型名称过长。');
  return {
    requestId, prompt, rule, timeZone, mode: input.mode,
    ...(projectDirectory ? { projectDirectory } : {}),
    ...(model ? { model } : {}),
  };
}

function runResultText(reply: AgentAssistantRunReply | null) {
  const result = reply?.result;
  const candidate = typeof reply?.partialText === 'string' && reply.partialText
    ? reply.partialText
    : result && typeof result.message === 'string' ? result.message
      : result && typeof result.text === 'string' ? result.text : '';
  return candidate.slice(0, 4_000);
}

function isRunActive(reply: AgentAssistantRunReply | null) {
  return !reply || isScheduleRunActive(reply.run.state) || reply.run.automaticRecoveryPending === true;
}

function appendOccurrence(record: AgentScheduleRecord, occurrence: AgentScheduleRecord['occurrences'][number]) {
  return [...record.occurrences, occurrence].slice(-MAX_OCCURRENCES);
}

function retryRunId(scheduleId: string, sourceRunId: string) {
  const digest = createHash('sha256').update(JSON.stringify([scheduleId, sourceRunId])).digest('hex');
  return `schedule-${scheduleId}-retry-${digest}`;
}

export function createAgentScheduleService(dependencies: AgentScheduleServiceDependencies) {
  const now = dependencies.now || Date.now;
  const newId = dependencies.newId || randomUUID;
  const toOccurrence = async (owner: string, item: AgentScheduleRecord['occurrences'][number], pending: boolean): Promise<AgentScheduleOccurrence> => {
    if (item.skippedReason) return {
      scheduledFor: new Date(item.scheduledFor).toISOString(), state: 'skipped_overlap', note: item.skippedReason,
    };
    if (!item.runId) return { scheduledFor: new Date(item.scheduledFor).toISOString(), state: 'starting' };
    try {
      const reply = await dependencies.readRun(owner, item.runId);
      if (!reply) return {
        scheduledFor: new Date(item.scheduledFor).toISOString(), runId: item.runId,
        ...(item.retryOfRunId ? { retryOfRunId: item.retryOfRunId } : {}), state: pending ? 'starting' : 'unavailable',
      };
      const resultText = runResultText(reply);
      return {
        scheduledFor: new Date(item.scheduledFor).toISOString(), runId: item.runId,
        ...(item.retryOfRunId ? { retryOfRunId: item.retryOfRunId } : {}),
        state: reply.run.state,
        ...(resultText ? { resultText } : {}),
        ...(reply.run.error ? { error: reply.run.error } : {}),
      };
    } catch {
      return {
        scheduledFor: new Date(item.scheduledFor).toISOString(), runId: item.runId,
        ...(item.retryOfRunId ? { retryOfRunId: item.retryOfRunId } : {}), state: pending ? 'starting' : 'unavailable',
      };
    }
  };
  const toPublic = async (record: AgentScheduleRecord): Promise<AgentSchedule> => {
    const items = [...record.occurrences];
    if (record.pendingOccurrence && !items.some((item) => item.runId === record.pendingOccurrence?.runId)) {
      items.push(record.pendingOccurrence);
    }
    const occurrences = await Promise.all(items.slice(-MAX_OCCURRENCES).reverse()
      .map((item) => toOccurrence(record.owner, item, item.runId === record.pendingOccurrence?.runId)));
    return {
      id: record.id,
      prompt: record.prompt,
      rule: record.rule,
      timeZone: record.timeZone,
      mode: record.mode,
      ...(record.projectDirectory ? { projectDirectory: record.projectDirectory } : {}),
      ...(record.model ? { model: record.model } : {}),
      state: record.state,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      ...(record.nextRunAt !== undefined ? { nextRunAt: new Date(record.nextRunAt).toISOString() } : {}),
      occurrences,
    };
  };
  const findOwned = async (owner: string, id: string) => {
    const record = await dependencies.repository.find(id);
    return record?.owner === owner ? record : null;
  };

  return {
    async list(owner: string): Promise<AgentScheduleList> {
      const records = (await dependencies.repository.list(MAX_SCHEDULES))
        .filter((record) => record.owner === owner)
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
      return {
        schedules: await Promise.all(records.map(toPublic)),
        projects: dependencies.listProjects?.() || [],
      };
    },

    async create(owner: string, value: unknown): Promise<AgentSchedule | null> {
      if (!owner) throw new Error('用户身份无效。');
      const input = normalizedInput(value);
      if (input.mode === 'work' && (!input.projectDirectory || !dependencies.isAuthorizedProject(input.projectDirectory))) {
        throw new Error('所选项目当前未授权，无法创建定时任务。');
      }
      const idempotencyKey = `agent-schedule:${owner}:${input.requestId}`;
      const existing = await dependencies.repository.findByIdempotencyKey(idempotencyKey);
      if (existing) return existing.owner === owner ? toPublic(existing) : null;
      const ownedSchedules = (await dependencies.repository.list(MAX_SCHEDULES)).filter((record) => record.owner === owner);
      if (ownedSchedules.length >= MAX_OWNED_SCHEDULES) throw new Error('最多可保存 100 个定时任务，请先取消或整理现有计划。');
      const scheduledAt = initialScheduleTime(input.rule, input.timeZone, now());
      const timestamp = new Date(now()).toISOString();
      const record: AgentScheduleRecord = {
        id: newId(), idempotencyKey, owner, createdAt: timestamp, updatedAt: timestamp,
        prompt: input.prompt, rule: input.rule, timeZone: input.timeZone, mode: input.mode,
        ...(input.projectDirectory ? { projectDirectory: input.projectDirectory } : {}),
        ...(input.model ? { model: input.model } : {}),
        state: 'active', nextRunAt: scheduledAt, occurrences: [],
      };
      const inserted = await dependencies.repository.insert(record);
      return inserted.task.owner === owner ? toPublic(inserted.task) : null;
    },

    async change(owner: string, id: string, action: ScheduleAction): Promise<AgentSchedule | null> {
      const current = await findOwned(owner, id);
      if (!current) return null;
      let controlledRunId: string | undefined;
      const changed = await dependencies.repository.updateIf(id, (latest) => {
        if (latest.owner !== owner) return null;
        if (action === 'pause' && latest.state === 'active') {
          controlledRunId = latest.pendingOccurrence?.runId
            || [...latest.occurrences].reverse().find((item) => item.runId)?.runId;
          return { state: 'paused', updatedAt: new Date(now()).toISOString() };
        }
        if (action === 'resume' && latest.state === 'paused') {
          controlledRunId = latest.pendingOccurrence?.runId
            || [...latest.occurrences].reverse().find((item) => item.runId)?.runId;
          const nextRunAt = latest.rule.kind === 'daily'
            ? initialScheduleTime(latest.rule, latest.timeZone, now())
            : latest.nextRunAt;
          return { state: 'active', nextRunAt, updatedAt: new Date(now()).toISOString() };
        }
        if (action === 'cancel' && (latest.state === 'active' || latest.state === 'paused')) {
          controlledRunId = latest.pendingOccurrence?.runId
            || [...latest.occurrences].reverse().find((item) => item.runId)?.runId;
          return { state: 'cancelled', pendingOccurrence: undefined, updatedAt: new Date(now()).toISOString() };
        }
        return null;
      });
      if (!changed || changed.owner !== owner) return null;
      if (controlledRunId) await dependencies.controlRun(owner, controlledRunId, action).catch(() => undefined);
      return toPublic(changed);
    },

    async retry(owner: string, id: string, sourceRunId: string): Promise<AgentSchedule | null> {
      if (!owner || !sourceRunId) return null;
      const current = await findOwned(owner, id);
      if (!current) return null;
      const source = current.occurrences.find((item) => item.runId === sourceRunId);
      if (!source) return null;
      if (current.occurrences.some((item) => item.retryOfRunId === sourceRunId)) return toPublic(current);
      if (current.state === 'cancelled' || current.pendingOccurrence) return null;

      let failedRun: AgentAssistantRunReply | null = null;
      try { failedRun = await dependencies.readRun(owner, sourceRunId); }
      catch { return null; }
      if (!failedRun || failedRun.run.state !== 'failed' || isRunActive(failedRun)) return null;

      const latestOccurrence = [...current.occurrences].reverse().find((item) => item.runId);
      if (latestOccurrence?.runId && latestOccurrence.runId !== sourceRunId) {
        let latestRun: AgentAssistantRunReply | null = null;
        try { latestRun = await dependencies.readRun(owner, latestOccurrence.runId); }
        catch { return null; }
        if (isRunActive(latestRun)) return null;
      }

      const scheduledFor = now();
      const runId = retryRunId(current.id, sourceRunId);
      const claimed = await dependencies.repository.updateIf(id, (latest) => {
        if (latest.owner !== owner || latest.state === 'cancelled' || latest.pendingOccurrence
          || latest.occurrences.some((item) => item.retryOfRunId === sourceRunId)
          || !latest.occurrences.some((item) => item.runId === sourceRunId)) return null;
        return {
          state: latest.rule.kind === 'once' && latest.state === 'completed' ? 'active' : latest.state,
          pendingOccurrence: { scheduledFor, runId },
          occurrences: appendOccurrence(latest, { scheduledFor, runId, retryOfRunId: sourceRunId }),
          updatedAt: new Date(scheduledFor).toISOString(),
        };
      });
      if (!claimed) {
        const latest = await findOwned(owner, id);
        return latest?.occurrences.some((item) => item.retryOfRunId === sourceRunId) ? toPublic(latest) : null;
      }
      try { await dispatchPending(claimed); }
      catch { /* The durable pending occurrence will be retried by reconciliation. */ }
      const latest = await findOwned(owner, id);
      return latest ? toPublic(latest) : null;
    },

    async reconcile(at = now()) {
      const records = await dependencies.repository.list(MAX_SCHEDULES);
      const result = { scanned: records.length, started: 0, skipped: 0, failed: 0 };
      for (const record of records) {
        try {
          if (record.pendingOccurrence) {
            if (record.state !== 'cancelled') {
              await dispatchPending(record);
              result.started += 1;
            }
            continue;
          }
          if (record.state !== 'active') continue;
          if (record.rule.kind === 'once' && record.nextRunAt === undefined) {
            const lastRun = [...record.occurrences].reverse().find((occurrence) => occurrence.runId);
            if (lastRun?.runId) {
              let currentRun: AgentAssistantRunReply | null = null;
              try { currentRun = await dependencies.readRun(record.owner, lastRun.runId); }
              catch { currentRun = null; }
              if (!isRunActive(currentRun)) {
                await dependencies.repository.updateIf(record.id, (latest) => latest.owner === record.owner
                  && latest.state === 'active' && latest.rule.kind === 'once' && latest.nextRunAt === undefined
                  ? { state: 'completed', updatedAt: new Date(at).toISOString() } : null);
              }
            }
            continue;
          }
          if (record.nextRunAt === undefined || record.nextRunAt > at) continue;
          const previous = [...record.occurrences].reverse().find((occurrence) => occurrence.runId);
          if (previous?.runId) {
            let previousRun: AgentAssistantRunReply | null = null;
            try { previousRun = await dependencies.readRun(record.owner, previous.runId); }
            catch { previousRun = null; }
            if (isRunActive(previousRun)) {
              const nextRunAt = nextScheduleTimeAfterOccurrence(record.rule, record.timeZone, at) ?? undefined;
              const skipped = await dependencies.repository.updateIf(record.id, (latest) => {
                if (latest.owner !== record.owner || latest.state !== 'active' || latest.pendingOccurrence
                  || latest.nextRunAt === undefined || latest.nextRunAt > at) return null;
                return {
                  state: latest.rule.kind === 'once' ? 'completed' : 'active',
                  nextRunAt,
                  occurrences: appendOccurrence(latest, {
                    scheduledFor: latest.nextRunAt,
                    skippedReason: previousRun ? '上一次运行尚未结束，本次周期已跳过。' : '上一次运行状态无法读取，本次周期已跳过。',
                  }),
                  updatedAt: new Date(at).toISOString(),
                };
              });
              if (skipped) result.skipped += 1;
              continue;
            }
          }
          const scheduledFor = record.nextRunAt;
          const occurrenceId = `schedule-${record.id}-${scheduledFor}`;
          const claimed = await dependencies.repository.updateIf(record.id, (latest) => {
            if (latest.owner !== record.owner || latest.state !== 'active' || latest.pendingOccurrence
              || latest.nextRunAt === undefined || latest.nextRunAt > at) return null;
            const due = latest.nextRunAt;
            const runId = `schedule-${latest.id}-${due}`;
            return {
              state: 'active',
              nextRunAt: nextScheduleTimeAfterOccurrence(latest.rule, latest.timeZone, at) ?? undefined,
              pendingOccurrence: { scheduledFor: due, runId },
              occurrences: appendOccurrence(latest, { scheduledFor: due, runId }),
              updatedAt: new Date(at).toISOString(),
            };
          });
          if (!claimed) continue;
          if (claimed.pendingOccurrence?.runId !== occurrenceId) continue;
          await dispatchPending(claimed);
          result.started += 1;
        } catch {
          result.failed += 1;
        }
      }
      return result;
    },
  };

  async function dispatchPending(record: AgentScheduleRecord) {
    const pending = record.pendingOccurrence;
    if (!pending) return;
    const body: Record<string, unknown> = {
      messages: [{ role: 'user', content: record.prompt }],
      managedRun: true,
      runId: pending.runId,
      source: 'agent',
      interactionMode: record.mode,
      ...(record.projectDirectory ? { projectDirectory: record.projectDirectory } : {}),
      ...(record.model ? { model: record.model } : {}),
    };
    const started = await dependencies.startRun({ owner: record.owner, runId: pending.runId, body });
    if (!started) throw new Error('Unable to start scheduled AgentRun');
    await dependencies.repository.updateIf(record.id, (latest) => latest.owner === record.owner
      && latest.pendingOccurrence?.runId === pending.runId
      ? { pendingOccurrence: undefined, updatedAt: new Date(now()).toISOString() }
      : null);
  }
}
