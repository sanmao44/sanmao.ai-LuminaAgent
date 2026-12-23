/**
 * 长任务进度账本：Agent 主管线在真正耗时的节点上写一条快照，前端按 runId 轮询读取。
 *
 * 四条边界：
 * - 只回答"这一步在做什么"，不参与任何业务判断：runId 未知、快照过期都当成没有进度。
 * - 只写服务端自己拼的固定文案（阶段名 + 工具名），不带用户内容、不带参数、不带工具结果。
 * - 落盘复用 lib/task-store（临时文件 + rename 原子替换、写入串行化）：运行目录里最多留
 *   MAX_RUNS 条、超过 TTL 就删。进度是给"这一刻"看的，不是审计记录。
 * - 任何一次读写失败都只是没有进度，绝不能让这一轮对话失败。
 */
import { createTaskRepository } from '@/lib/repositories/task-repository';
import { TaskRuntime } from '@/packages/task-runtime/runtime';
import type { AgentProgressOutcome, AgentProgressSnapshot, AgentProgressStage, AgentProgressStep } from '@/packages/contracts/agent';

export type { AgentProgressSnapshot, AgentProgressStage, AgentProgressStep } from '@/packages/contracts/agent';

export type AgentProgressPatch = {
  stage: AgentProgressStage;
  message: string;
  toolCalls?: number;
  /** The previous stage defaults to completed unless its work did not finish successfully. */
  previousOutcome?: AgentProgressOutcome;
  toolStatus?: AgentProgressStep['status'];
  durationMs?: number;
};

type AgentProgressRecord = {
  id: string;
  createdAt: string;
  stage: AgentProgressStage;
  message: string;
  toolCalls: number;
  startedAt: number;
  updatedAt: number;
  done: boolean;
  /** Optional so snapshots written by an older process remain readable. */
  steps?: AgentProgressStep[];
};

type AgentProgressStatus = AgentProgressStage | 'done';

/** Compatibility adapter: progress snapshots expose legacy fields, while
 * lifecycle decisions use the shared Task Runtime vocabulary. */
const agentProgressRuntime = new TaskRuntime<AgentProgressStatus>((status) => status === 'done' ? 'succeeded' : 'running');

const RUN_ID_PATTERN = /^[A-Za-z0-9_-]{6,64}$/;
const PROGRESS_TTL_MS = 10 * 60 * 1000;
const MAX_RUNS = 32;
const MAX_STEPS = 16;
const MAX_WORKSPACE_STEPS = 48;
const INITIAL_MESSAGE = '正在整理对话上下文…';

const store = createTaskRepository<AgentProgressRecord>({ fileName: 'agent-progress.json', maxList: MAX_RUNS });

/** 只接受前端生成的短 id：多余字符直接拒绝，避免这里变成任意的存储键。 */
export function normalizeAgentRunId(value: unknown): string | null {
  const id = typeof value === "string" ? value.trim() : "";
  return RUN_ID_PATTERN.test(id) ? id : null;
}

/** 进度是附加信息：存储不可用时静默降级，不能把它变成这一轮的失败点。 */
async function safeCall<T>(run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch {
    return fallback;
  }
}

function snapshotOf(record: AgentProgressRecord): AgentProgressSnapshot {
  /* 显式列字段：账本里只有固定文案，不会有调用方多塞进来的东西。 */
  const steps: AgentProgressStep[] = Array.isArray(record.steps) && record.steps.length
    ? record.steps.map((step) => ({ ...step }))
    : [{ stage: record.stage, message: record.message, status: record.done ? "completed" : "active" }];
  return {
    runId: record.id,
    stage: record.stage,
    message: record.message,
    toolCalls: record.toolCalls,
    startedAt: record.startedAt,
    updatedAt: record.updatedAt,
    steps,
    done: record.done,
  };
}

function advanceSteps(record: AgentProgressRecord, patch: AgentProgressPatch) {
  const steps = Array.isArray(record.steps) ? record.steps : [];
  const last = steps[steps.length - 1];
  if (patch.stage === 'workspace_tool') {
    const step: AgentProgressStep = {
      stage: patch.stage, message: patch.message, status: patch.toolStatus ?? 'active',
      ...(typeof patch.durationMs === 'number' && Number.isFinite(patch.durationMs) ? { durationMs: Math.max(0, Math.round(patch.durationMs)) } : {}),
    };
    if (last?.stage === patch.stage && record.toolCalls === patch.toolCalls) steps[steps.length - 1] = step;
    else {
      if (last?.status === 'active' && last.stage !== 'workspace_tool') last.status = 'completed';
      steps.push(step);
    }
    record.steps = steps.slice(-MAX_WORKSPACE_STEPS);
    return;
  }
  if (last?.stage === patch.stage && last.message === patch.message) {
    last.status = "active";
    return;
  }
  if (last?.status === 'active') last.status = patch.previousOutcome ?? "completed";
  record.steps = [...steps, { stage: patch.stage, message: patch.message, status: "active" as const }].slice(-MAX_STEPS);
}

/** 清理过期的已完成快照；在途快照保留到任务结束或被数量上限淘汰。 */
function prune(records: AgentProgressRecord[], now: number) {
  const alive = records.filter((record) => !record.done || now - record.updatedAt <= PROGRESS_TTL_MS);
  if (alive.length <= MAX_RUNS) return alive;
  return [...alive].sort((left, right) => right.updatedAt - left.updatedAt).slice(0, MAX_RUNS);
}

export async function beginAgentRun(runId: unknown, now = Date.now()): Promise<AgentProgressSnapshot | null> {
  const id = normalizeAgentRunId(runId);
  if (!id) return null;
  const record: AgentProgressRecord = {
    id,
    createdAt: new Date(now).toISOString(),
    stage: "thinking",
    message: INITIAL_MESSAGE,
    toolCalls: 0,
    startedAt: now,
    updatedAt: now,
    done: false,
    steps: [{ stage: "thinking", message: INITIAL_MESSAGE, status: "active" }],
  };
  await safeCall(() => store.mutate((records) => {
    /* 新记录一起参与淘汰：账本上限是总数，不是"除它之外"。 */
    const kept = prune([...records.filter((item) => item.id !== id), record], now);
    records.length = 0;
    records.push(...kept);
  }), undefined);
  return snapshotOf(record);
}

export async function reportAgentProgress(runId: unknown, patch: AgentProgressPatch, now = Date.now()): Promise<boolean> {
  const id = normalizeAgentRunId(runId);
  if (!id) return false;
  return safeCall(() => store.mutate((records) => {
    const record = records.find((item) => item.id === id);
    if (!record || !agentProgressRuntime.isActive(record.done ? 'done' : record.stage)) return false;
    record.stage = patch.stage;
    record.message = patch.message;
    advanceSteps(record, patch);
    if (typeof patch.toolCalls === "number" && Number.isFinite(patch.toolCalls)) record.toolCalls = Math.max(0, Math.trunc(patch.toolCalls));
    record.updatedAt = now;
    return true;
  }), false);
}

/** 响应结算后收尾：前端看到 done 就停止轮询，不会一直问下去。 */
export async function finishAgentRun(
  runId: unknown,
  { outcome = 'completed', now = Date.now() }: { outcome?: AgentProgressOutcome | 'waiting'; now?: number } = {},
): Promise<AgentProgressSnapshot | undefined> {
  const id = normalizeAgentRunId(runId);
  if (!id) return;
  return safeCall(() => store.mutate((records) => {
    const record = records.find((item) => item.id === id);
    if (!record) return;
    if (!record.done) {
      record.steps = snapshotOf(record).steps?.map((step) => step.status === 'active' ? { ...step, status: outcome } : step);
      record.done = true;
      record.updatedAt = now;
    }
    return snapshotOf(record);
  }), undefined);
}

export async function readAgentProgress(runId: unknown, now = Date.now()): Promise<AgentProgressSnapshot | null> {
  const id = normalizeAgentRunId(runId);
  if (!id) return null;
  const record = await safeCall(() => store.find(id), null);
  if (!record) return null;
  if (record.done && now - record.updatedAt > PROGRESS_TTL_MS) {
    await safeCall(() => store.remove(id), null);
    return null;
  }
  return snapshotOf(record);
}

const ARTIFACT_TOOL_LABELS: Record<string, string> = {
  document_generate: "Word 文档",
  spreadsheet_generate: "Excel 表格",
  presentation_generate: "PPT 演示文稿",
  archive_generate: "压缩包",
};

/** MCP 工具 id 形如「服务__工具」，展示时换成「服务 · 工具」。 */
export function mcpProgressToolLabel(name: unknown): string {
  const raw = String(name || "");
  const [serverId, ...rest] = raw.split("__").filter(Boolean);
  return rest.length ? `${serverId} · ${rest.join("__")}` : raw;
}

/** 工具类别 → 一行进度文案。返回 null 表示这类调用没什么可说的，不上报。 */
export function agentToolProgress(kind: unknown, name: unknown, mcp?: { serverName: string; toolName: string }): AgentProgressPatch | null {
  if (kind === "web") return { stage: "web_search", message: "正在联网搜索…" };
  if (kind === "command" && name === "project_terminal") return { stage: "tool", message: "正在运行项目命令…" };
  if (kind === "command" && name === "project_terminal_jobs") return { stage: "tool", message: "正在检查后台终端任务…" };
  if (kind === "command" && name === "project_terminal_job_cancel") return { stage: "tool", message: "正在停止后台终端任务…" };
  if (kind === "file") return { stage: "tool", message: "正在准备文件内容…" };
  if (kind === "artifact") return { stage: "artifact", message: `正在生成${ARTIFACT_TOOL_LABELS[String(name || "")] || "文件"}…` };
  if (kind === "skill") return { stage: "skill", message: "正在准备技能…" };
  if (kind === "mcp") {
    const label = mcp ? `${mcp.serverName} · ${mcp.toolName}` : mcpProgressToolLabel(name);
    return { stage: "mcp", message: `正在调用外部工具 ${label}…` };
  }
  if (kind === "mcp-manage") return { stage: "mcp", message: "正在处理本机 MCP 配置…" };
  if (kind === "image") return { stage: "image", message: "正在生成图片…" };
  if (kind === "tabbit") return { stage: "mcp", message: "正在调用 Tabbit 浏览器…" };
  return null;
}
