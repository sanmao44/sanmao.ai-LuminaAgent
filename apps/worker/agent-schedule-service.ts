import { createHash, randomUUID } from 'node:crypto';
import type { AgentAssistantRunReply } from '@/packages/contracts/agent';
import type {
  AgentSchedule,
  AgentScheduleDefinition,
  AgentScheduleExecution,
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
  isValidScheduleTime,
  isScheduleWeekdays,
  scheduleResultText,
  nextScheduleTimeAfterOccurrence,
} from '@/packages/task-runtime/agent-schedule';

const MAX_SCHEDULES = 1_000;
const MAX_OWNED_SCHEDULES = 100;
const MAX_PROMPT_CHARS = 8_000;
const MAX_OCCURRENCES = 20;

type ScheduledRunRequest = { owner: string; runId: string; body: Record<string, unknown> };
type ScheduleAction = 'pause' | 'resume' | 'cancel';

export type AgentScheduleServiceDependencies = {
  repository: Pick<TaskRepository<AgentScheduleRecord>, 'list' | 'find' | 'findByIdempotencyKey' | 'insert' | 'updateIf' | 'mutate'>;
  startRun: (request: ScheduledRunRequest) => Promise<AgentAssistantRunReply | null>;
  readRun: (owner: string, runId: string) => Promise<AgentAssistantRunReply | null>;
  controlRun: (owner: string, runId: string, action: 'pause' | 'resume' | 'cancel') => Promise<unknown>;
  isAuthorizedProject: (directory: string) => boolean;
  listProjects?: () => readonly AgentScheduleProjectOption[];
  now?: () => number;
  newId?: () => string;
};

function normalizedRequestId(value: unknown) {
  const requestId = typeof value === 'string' ? value.trim() : '';
  if (!/^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/iu.test(requestId)) {
    throw new Error('定时任务请求编号无效。');
  }
  return requestId;
}

function normalizedDefinition(value: unknown): AgentScheduleDefinition {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('定时任务内容无效。');
  const input = value as Record<string, unknown>;
  if (input.name !== undefined && (typeof input.name !== 'string' || input.name.trim().length > 80)) throw new Error('任务名称不能超过 80 个字符。');
  const name = input.name?.trim();
  const { notification, webMode } = input;
  if (notification !== undefined && notification !== 'all' && notification !== 'issues') throw new Error('请选择有效的提醒方式。');
  if (webMode !== undefined && webMode !== 'auto' && webMode !== 'always' && webMode !== 'off') throw new Error('请选择有效的联网方式。');
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
  if (!prompt || prompt.length > MAX_PROMPT_CHARS) throw new Error(`任务内容不能为空且不能超过 ${MAX_PROMPT_CHARS} 个字符。`);
  const timeZone = typeof input.timeZone === 'string' ? input.timeZone.trim() : '';
  if (!timeZone || !isValidScheduleTimeZone(timeZone)) throw new Error('请选择有效的时区。');
  if (input.mode !== 'conversation' && input.mode !== 'work') throw new Error('请选择有效的 Agent 工作模式。');
  const rawRule = input.rule;
  if (!rawRule || typeof rawRule !== 'object' || Array.isArray(rawRule)) throw new Error('请选择有效的运行频率。');
  const { kind, at, time, weekdays } = rawRule as Record<string, unknown>;
  let rule: AgentScheduleDefinition['rule'];
  if (kind === 'once' && typeof at === 'string') {
    rule = { kind, at };
  } else if (typeof time === 'string' && isValidScheduleTime(time) && (kind === 'daily' || kind === 'weekly')) {
    if (kind === 'weekly') {
      if (!isScheduleWeekdays(weekdays)) throw new Error('请至少选择一个有效的星期。');
      rule = { kind, time, weekdays: [...weekdays].sort() };
    } else rule = { kind, time };
  } else throw new Error('请选择有效的运行频率和时间。');
  const projectDirectory = typeof input.projectDirectory === 'string' ? input.projectDirectory.trim() : undefined;
  if (projectDirectory && projectDirectory.length > 4_000) throw new Error('项目路径过长。');
  if (input.mode === 'work' && !projectDirectory) throw new Error('工作模式需要选择一个已授权项目。');
  if (input.mode === 'conversation' && projectDirectory) throw new Error('对话模式不能绑定项目目录。');
  const model = typeof input.model === 'string' ? input.model.trim() : undefined;
  if (model && model.length > 240) throw new Error('模型名称过长。');
  // Explicit undefined clears a previous model/project on replacement, including work → conversation.
  return { name: name || undefined, notification, webMode, prompt, rule, timeZone, mode: input.mode,
    projectDirectory: projectDirectory || undefined, model: model || undefined };
}

function executionOf({ prompt, mode, projectDirectory, model, webMode }: AgentScheduleExecution): AgentScheduleExecution {
  return { prompt, mode, projectDirectory, model, webMode };
}

function lastExecution(record: AgentScheduleRecord) {
  return [...record.occurrences].reverse().find((item) => item.runId);
}

// The version sent by the editor must change even across claims in the same millisecond.
function nextVersion(record: AgentScheduleRecord, at: number) {
  return new Date(Math.max(at, Date.parse(record.updatedAt) + 1)).toISOString();
}

function unchanged(a: AgentScheduleRecord, b: AgentScheduleRecord) {
  return a.owner === b.owner && a.updatedAt === b.updatedAt && a.state === b.state && a.nextRunAt === b.nextRunAt
    && !b.pendingOccurrence && lastExecution(a)?.runId === lastExecution(b)?.runId;
}

function isRunActive(reply: AgentAssistantRunReply | null) {
  return !reply || isScheduleRunActive(reply.run.state) || reply.run.automaticRecoveryPending === true;
}

function appendOccurrence(record: AgentScheduleRecord, occurrence: AgentScheduleRecord['occurrences'][number]) {
  return [...record.occurrences, occurrence].slice(-MAX_OCCURRENCES);
}

function manualRunId(scheduleId: string, trigger: 'retry' | 'trial', key: string) {
  const digest = createHash('sha256').update(JSON.stringify([scheduleId, trigger, key])).digest('hex');
  // The AgentRun guidance transport accepts IDs up to 64 characters.
  return `schedule-${trigger}-${digest.slice(0, 48)}`;
}

export function createAgentScheduleService(dependencies: AgentScheduleServiceDependencies) {
  const now = dependencies.now || Date.now;
  const newId = dependencies.newId || randomUUID;
  const toOccurrence = async (owner: string, item: AgentScheduleRecord['occurrences'][number], pending: boolean): Promise<AgentScheduleOccurrence> => {
    const base = { notifySuccess: item.notifySuccess, scheduledFor: new Date(item.scheduledFor).toISOString(),
      ...(item.manual ? { manual: true } : {}), ...(item.retryOfRunId ? { retryOfRunId: item.retryOfRunId } : {}) };
    if (item.skippedReason) return { ...base, state: 'skipped_overlap', note: item.skippedReason };
    if (!item.runId) return { ...base, state: 'starting' };
    const reply = await dependencies.readRun(owner, item.runId).catch(() => null);
    if (!reply) return { ...base, runId: item.runId, state: pending ? 'starting' : 'unavailable' };
    const text = scheduleResultText(reply);
    const resultText = text.slice(0, 400);
    const hasDetail = text.length > resultText.length || reply.result?.webSearch || reply.result?.files || reply.result?.images
      || reply.run.state === 'waiting_for_approval' || reply.run.state === 'waiting_for_input' || reply.run.modelUsage;
    return {
      ...base, runId: item.runId, state: reply.run.state,
      ...(resultText ? { resultText } : {}), ...(hasDetail ? { hasDetail: true, detailUpdatedAt: reply.run.updatedAt } : {}),
      ...(reply.run.automaticRecoveryPending ? { automaticRecoveryPending: true } : {}),
      ...(reply.run.error ? { error: reply.run.error } : {}),
    };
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
      name: record.name, notification: record.notification, webMode: record.webMode,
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

  function ensureAuthorized(definition: AgentScheduleExecution) {
    if (definition.mode === 'work' && (!definition.projectDirectory || !dependencies.isAuthorizedProject(definition.projectDirectory))) {
      throw new Error('所选项目当前未授权，请先为项目授权。');
    }
  }

  async function isBusy(record: AgentScheduleRecord) {
    if (record.pendingOccurrence) return true;
    const last = lastExecution(record);
    return !!last?.runId && isRunActive(await dependencies.readRun(record.owner, last.runId).catch(() => null));
  }

  return {
    async readOccurrence(owner: string, id: string, runId: string) {
      const record = await findOwned(owner, id);
      if (!record?.occurrences.some((item) => item.runId === runId)) return null;
      return dependencies.readRun(owner, runId);
    },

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
      const input = normalizedDefinition(value);
      const requestId = normalizedRequestId((value as Record<string, unknown>).requestId);
      ensureAuthorized(input);
      const idempotencyKey = `agent-schedule:${owner}:${requestId}`;
      const existing = await dependencies.repository.findByIdempotencyKey(idempotencyKey);
      if (existing) return existing.owner === owner ? toPublic(existing) : null;
      const ownedSchedules = (await dependencies.repository.list(MAX_SCHEDULES)).filter((record) => record.owner === owner);
      if (ownedSchedules.length >= MAX_OWNED_SCHEDULES) throw new Error('最多可保存 100 个定时任务，请先取消或整理现有计划。');
      const scheduledAt = initialScheduleTime(input.rule, input.timeZone, now());
      const timestamp = new Date(now()).toISOString();
      const record: AgentScheduleRecord = {
        id: newId(), idempotencyKey, owner, createdAt: timestamp, updatedAt: timestamp,
        ...input,
        state: 'active', nextRunAt: scheduledAt, occurrences: [],
      };
      const inserted = await dependencies.repository.insert(record);
      return inserted.task.owner === owner ? toPublic(inserted.task) : null;
    },

    async edit(owner: string, id: string, expectedUpdatedAt: string, value: unknown) {
      const current = await findOwned(owner, id);
      if (!current || current.updatedAt !== expectedUpdatedAt || (current.state !== 'active' && current.state !== 'paused')
        || current.nextRunAt === undefined || await isBusy(current)) return null;
      const input = normalizedDefinition(value);
      ensureAuthorized(input);
      const at = now();
      const nextRunAt = initialScheduleTime(input.rule, input.timeZone, at);
      const execution = executionOf(current);
      const freeze = JSON.stringify(execution) !== JSON.stringify(executionOf(input));
      const changed = await dependencies.repository.updateIf(id, (latest) => unchanged(current, latest) ? {
        ...input, nextRunAt,
        ...(freeze ? { occurrences: latest.occurrences.map((item) => item.runId && !item.execution ? { ...item, execution } : item) } : {}),
        updatedAt: nextVersion(latest, at),
      } : null);
      return changed ? toPublic(changed) : null;
    },

    async runNow(owner: string, id: string, expectedUpdatedAt: string, requestId: unknown) {
      const current = await findOwned(owner, id);
      if (!current) return null;
      const runId = manualRunId(id, 'trial', normalizedRequestId(requestId));
      if (current.occurrences.some((item) => item.runId === runId)) return toPublic(current);
      if (current.updatedAt !== expectedUpdatedAt || current.state !== 'active' || !current.nextRunAt
        || current.nextRunAt <= now() || await isBusy(current)) return null;
      ensureAuthorized(current);
      return startManual(current, runId);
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
          return { state: 'paused', updatedAt: nextVersion(latest, now()) };
        }
        if (action === 'resume' && latest.state === 'paused') {
          controlledRunId = latest.pendingOccurrence?.runId
            || [...latest.occurrences].reverse().find((item) => item.runId)?.runId;
          const nextRunAt = latest.rule.kind !== 'once'
            ? initialScheduleTime(latest.rule, latest.timeZone, now())
            : latest.nextRunAt;
          return { state: 'active', nextRunAt, updatedAt: nextVersion(latest, now()) };
        }
        if (action === 'cancel' && (latest.state === 'active' || latest.state === 'paused')) {
          controlledRunId = latest.pendingOccurrence?.runId
            || [...latest.occurrences].reverse().find((item) => item.runId)?.runId;
          return { state: 'cancelled', pendingOccurrence: undefined, updatedAt: nextVersion(latest, now()) };
        }
        return null;
      });
      if (!changed || changed.owner !== owner) return null;
      if (controlledRunId) await dependencies.controlRun(owner, controlledRunId, action).catch(() => undefined);
      return toPublic(changed);
    },

    async remove(owner: string, id: string, expectedUpdatedAt: string) {
      const removed = await dependencies.repository.mutate(async (records) => {
        const index = records.findIndex((record) => record.id === id);
        const current = index >= 0 ? records[index] : undefined;
        if (!current || current.owner !== owner || current.updatedAt !== expectedUpdatedAt
          || (current.state !== 'completed' && current.state !== 'cancelled')
          || current.pendingOccurrence || await isBusy(current)) return null;
        const [deleted] = records.splice(index, 1);
        return deleted ?? null;
      });
      return removed !== null;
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

      if (await isBusy(current)) return null;
      ensureAuthorized(source.execution ?? current);
      return startManual(current, manualRunId(id, 'retry', sourceRunId), source);
    },

    async reconcile(at = now()) {
      const records = await dependencies.repository.list(MAX_SCHEDULES);
      const result = { scanned: records.length, started: 0, skipped: 0, failed: 0 };
      for (const record of records) {
        try {
          if (record.pendingOccurrence) {
            const pending = record.occurrences.find((item) => item.runId === record.pendingOccurrence?.runId);
            // A user-requested retry remains valid while the recurring schedule is paused.
            if (record.state === 'active' || pending?.retryOfRunId) {
              await dispatchPending(record);
              result.started += 1;
            }
            continue;
          }
          if (record.state !== 'active') continue;
          if (record.rule.kind === 'once' && record.nextRunAt === undefined) {
            const lastRun = lastExecution(record);
            if (lastRun?.runId) {
              let currentRun: AgentAssistantRunReply | null = null;
              try { currentRun = await dependencies.readRun(record.owner, lastRun.runId); }
              catch { currentRun = null; }
              if (!isRunActive(currentRun)) {
                await dependencies.repository.updateIf(record.id, (latest) => unchanged(record, latest)
                  && latest.state === 'active' && latest.rule.kind === 'once' && latest.nextRunAt === undefined
                  ? { state: 'completed', updatedAt: nextVersion(latest, at) } : null);
              }
            }
            continue;
          }
          if (record.nextRunAt === undefined || record.nextRunAt > at) continue;
          const previous = lastExecution(record);
          if (previous?.runId) {
            let previousRun: AgentAssistantRunReply | null = null;
            try { previousRun = await dependencies.readRun(record.owner, previous.runId); }
            catch { previousRun = null; }
            if (isRunActive(previousRun)) {
              // A trial is not a scheduled occurrence: defer, never consume the real slot.
              if (previous.manual || (previous.retryOfRunId && record.rule.kind === 'once')) continue;
              const nextRunAt = nextScheduleTimeAfterOccurrence(record.rule, record.timeZone, at) ?? undefined;
              const skipped = await dependencies.repository.updateIf(record.id, (latest) => {
                if (!unchanged(record, latest)
                  || latest.nextRunAt === undefined || latest.nextRunAt > at) return null;
                return {
                  state: latest.rule.kind === 'once' ? 'completed' : 'active',
                  nextRunAt,
                  occurrences: appendOccurrence(latest, {
                    scheduledFor: latest.nextRunAt,
                    skippedReason: previousRun ? '上一次运行尚未结束，本次周期已跳过。' : '上一次运行状态无法读取，本次周期已跳过。',
                  }),
                  updatedAt: nextVersion(latest, at),
                };
              });
              if (skipped) result.skipped += 1;
              continue;
            }
          }
          const scheduledFor = record.nextRunAt;
          const occurrenceId = `schedule-${record.id}-${scheduledFor}`;
          const claimed = await dependencies.repository.updateIf(record.id, (latest) => {
            if (!unchanged(record, latest)
              || latest.nextRunAt === undefined || latest.nextRunAt > at) return null;
            const due = latest.nextRunAt;
            const runId = `schedule-${latest.id}-${due}`;
            return {
              state: 'active',
              nextRunAt: nextScheduleTimeAfterOccurrence(latest.rule, latest.timeZone, at) ?? undefined,
              pendingOccurrence: { scheduledFor: due, runId },
              occurrences: appendOccurrence(latest, { scheduledFor: due, runId, notifySuccess: latest.notification === 'all' }),
              updatedAt: nextVersion(latest, at),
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

  async function startManual(current: AgentScheduleRecord, runId: string, source?: AgentScheduleRecord['occurrences'][number]) {
    const { id, owner } = current;
    const scheduledFor = now();
    const claimed = await dependencies.repository.updateIf(id, (latest) => {
      if (!unchanged(current, latest) || (!source && (!latest.nextRunAt || latest.nextRunAt <= scheduledFor))
        || latest.occurrences.some((item) => item.runId === runId)) return null;
      return {
        state: latest.rule.kind === 'once' && latest.state === 'completed' ? 'active' : latest.state,
        pendingOccurrence: { scheduledFor, runId },
        occurrences: appendOccurrence(latest, { scheduledFor, runId, notifySuccess: latest.notification === 'all',
          ...(source ? { retryOfRunId: source.runId, execution: source.execution, manual: source.manual } : { manual: true }),
        }),
        updatedAt: nextVersion(latest, scheduledFor),
      };
    });
    if (claimed) {
      try { await dispatchPending(claimed); }
      catch { /* Reconciliation retries the durable claim with the same run ID. */ }
    }
    const latest = await findOwned(owner, id);
    return latest?.occurrences.some((item) => item.runId === runId) ? toPublic(latest) : null;
  }

  async function dispatchPending(record: AgentScheduleRecord) {
    const pending = record.pendingOccurrence;
    if (!pending) return;
    const execution = record.occurrences.find((item) => item.runId === pending.runId)?.execution ?? record;
    const body: Record<string, unknown> = {
      messages: [{ role: 'user', content: execution.prompt }],
      managedRun: true,
      runId: pending.runId,
      source: 'agent',
      interactionMode: execution.mode,
      ...(execution.webMode ? { webMode: execution.webMode } : {}),
      ...(execution.projectDirectory ? { projectDirectory: execution.projectDirectory } : {}),
      ...(execution.model ? { model: execution.model } : {}),
    };
    const started = await dependencies.startRun({ owner: record.owner, runId: pending.runId, body });
    if (!started) throw new Error('Unable to start scheduled AgentRun');
    await dependencies.repository.updateIf(record.id, (latest) => latest.owner === record.owner
      && latest.pendingOccurrence?.runId === pending.runId
      ? { pendingOccurrence: undefined, updatedAt: nextVersion(latest, now()) }
      : null);
  }
}
