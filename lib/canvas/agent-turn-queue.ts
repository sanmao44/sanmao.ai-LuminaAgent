import { z } from "zod";
import { MAX_QUEUED_AGENT_TURNS } from "@/lib/agent/turn-queue";
import type { AgentAssistantRunStatus } from "@/packages/contracts/agent";
import type { AgentQueuedFile, AgentQueuedReference, AgentQueuedTurn } from "@/packages/contracts/agent-queue";
import { AGENT_REASONING_EFFORTS, type AgentReasoningOptions } from "@/packages/contracts/agent-reasoning";
import type { AgentParallelReviewOptions } from "@/packages/contracts/agent-parallel-review";
import { normalizeCreativeProjectBrief, type CreativeProjectBrief } from "@/packages/contracts/creative";

const localMedia = /^\/api\/storage\/(?:file|video)\?name=/;
const archivableImage = /^(?:https?:\/\/|data:image\/(?:png|jpeg|webp|gif|bmp|avif);base64,)/i;
const referenceSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(["image", "video", "text"]),
  name: z.string(),
  url: z.string().optional(),
  text: z.string().optional(),
  mimeType: z.string().optional(),
  nodeId: z.string().optional(),
}).refine((ref) => ref.kind === "text" ? Boolean(ref.text?.trim()) : localMedia.test(ref.url || ""));
const fileSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  mimeType: z.string().min(1),
  content: z.string().max(4 * 1024 * 1024).optional(),
  encoding: z.enum(["utf8", "base64"]).optional(),
  size: z.number().int().nonnegative().optional(),
  artifactId: z.string().optional(),
  downloadUrl: z.string().optional(),
});
const turnSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,120}$/),
  content: z.string().min(1).max(120_000),
  createdAt: z.number().positive(),
  references: z.array(referenceSchema).max(16),
  pastedReferences: z.array(referenceSchema).max(16),
  files: z.array(fileSchema).max(8).default([]),
  canvasNodeIds: z.array(z.string()),
  contextBlock: z.string(),
  model: z.string(),
  reasoningEffort: z.enum(AGENT_REASONING_EFFORTS).optional(),
  parallelReview: z.boolean().optional(),
  imageModelId: z.string(),
  webMode: z.enum(["off", "auto", "always"]),
  skillId: z.string().min(1).max(120).optional(),
  autoApply: z.boolean(),
  projectBrief: z.object({
    intent: z.string().optional(),
    style: z.string(),
    audience: z.string(),
    constraints: z.string(),
    deliverable: z.enum(["auto", "video", "image", "audio", "copy", "freeform"]).optional(),
  }).nullable().optional(),
}).refine((turn) => turn.references.length + turn.pastedReferences.length <= 16)
  .refine((turn) => turn.files.reduce((total, file) => total + (file.size ?? new TextEncoder().encode(file.content || "").length), 0) <= 4 * 1024 * 1024);

type QueueReference = Pick<AgentQueuedReference, "id" | "kind" | "name" | "url" | "text" | "mimeType" | "nodeId">;
export type CanvasQueuedTurn = Pick<AgentQueuedTurn, "id" | "content" | "createdAt" | "skillId"> & AgentReasoningOptions & AgentParallelReviewOptions & {
  references: QueueReference[];
  pastedReferences: QueueReference[];
  files: AgentQueuedFile[];
  canvasNodeIds: string[];
  contextBlock: string;
  model: string;
  imageModelId: string;
  webMode: NonNullable<AgentQueuedTurn["webMode"]>;
  autoApply: boolean;
  projectBrief: CreativeProjectBrief | null;
};

/** Capture the operands used at enqueue time. Never persist blob URLs or truncate a queued prompt. */
export async function snapshotCanvasQueuedTurn(
  turn: CanvasQueuedTurn,
  archiveImages: (urls: readonly string[]) => Promise<ReadonlyMap<string, string>>,
): Promise<CanvasQueuedTurn> {
  const media = [...turn.references, ...turn.pastedReferences].filter((ref) => ref.kind !== "text");
  const pendingArchive = media.filter((ref) => !localMedia.test(ref.url || ""));
  if (turn.content.length > 120_000) throw new Error("该消息超过排队长度上限，请先拆成几条消息。");
  if (turn.references.length + turn.pastedReferences.length > 16) throw new Error("单条排队消息最多包含 16 项参考素材。");
  for (const ref of pendingArchive) {
    if (ref.kind !== "image" || !archivableImage.test(ref.url || "")) {
      throw new Error(`请先将参考素材「${ref.name}」导入当前画布，再排队发送。`);
    }
  }
  const archived = pendingArchive.length ? await archiveImages(pendingArchive.map((ref) => ref.url!)) : new Map<string, string>();
  const snapshotRef = (ref: QueueReference) => {
    if (ref.kind === "text") return { ...ref, url: undefined };
    const url = localMedia.test(ref.url || "") ? ref.url : archived.get(ref.url || "");
    if (!url || !localMedia.test(url)) throw new Error(`参考素材「${ref.name}」保存失败，请重新导入后再排队。`);
    return { ...ref, url };
  };
  const snapshot = turnSchema.safeParse({
    ...turn,
    references: turn.references.map(snapshotRef),
    pastedReferences: turn.pastedReferences.map(snapshotRef),
    files: turn.files ?? [],
  });
  if (!snapshot.success) throw new Error("这条消息的引用或设置无法恢复，请检查后再排队。");
  return { ...snapshot.data, projectBrief: normalizeCreativeProjectBrief(snapshot.data.projectBrief) };
}

export function readCanvasQueuedTurns(value: unknown): CanvasQueuedTurn[] {
  if (!Array.isArray(value)) return [];
  const turns = new Map<string, CanvasQueuedTurn>();
  for (const entry of value) {
    const parsed = turnSchema.safeParse({
      ...(entry && typeof entry === "object" && !Array.isArray(entry) ? entry : {}),
      projectBrief: normalizeCreativeProjectBrief((entry as { projectBrief?: unknown } | null)?.projectBrief),
    });
    if (parsed.success && !turns.has(parsed.data.id)) {
      turns.set(parsed.data.id, { ...parsed.data, projectBrief: parsed.data.projectBrief ?? null });
    }
    if (turns.size >= MAX_QUEUED_AGENT_TURNS) break;
  }
  return [...turns.values()];
}

type CanvasQueueMessage = {
  pending?: boolean;
  needsInput?: boolean;
  assistantRun?: { runId: string; scopeKey: string };
  agentRunStatus?: Pick<AgentAssistantRunStatus, "state">;
  outcomeUnconfirmed?: boolean;
  queueReleased?: boolean;
  approval?: unknown;
  approvalResult?: string;
  plan?: { requiresConfirmation?: boolean; applied?: boolean; dismissed?: boolean };
  canvasPatch?: unknown;
  canvasPatchApplied?: boolean;
};

export function canvasQueueBarrier<TMessage extends CanvasQueueMessage>(messages: readonly TMessage[], scopeKey: string) {
  return messages.find((message) => !message.queueReleased && (
    (message.assistantRun?.scopeKey === scopeKey
      && (message.pending || message.outcomeUnconfirmed || message.agentRunStatus?.state === "interrupted"))
    || (message.needsInput && !message.pending)
    || (message.approval && !message.approvalResult)
    || (message.plan?.requiresConfirmation && !message.plan.applied && !message.plan.dismissed)
    || (message.canvasPatch && !message.canvasPatchApplied)
  ));
}

/** An ambiguous remote result requires review. The queue must not treat it as a settled turn. */
export function canvasRunOutcomeUnconfirmed(error: unknown, dispatched: boolean): boolean {
  const outcome = error as { terminalState?: string; resultUnconfirmed?: boolean; status?: number } | null;
  if (outcome?.resultUnconfirmed) return true;
  if (!dispatched || outcome?.terminalState === "failed" || outcome?.terminalState === "cancelled"
    || outcome?.status === 400 || outcome?.status === 401) return false;
  return true;
}

export function nextCanvasQueuedTurn(turns: readonly CanvasQueuedTurn[], state: {
  scopeKey: string;
  loadedScopeKey: string | null;
  occupied: boolean;
  messages: readonly CanvasQueueMessage[];
}): CanvasQueuedTurn | undefined {
  if (state.loadedScopeKey !== state.scopeKey || state.occupied || canvasQueueBarrier(state.messages, state.scopeKey)) return;
  return turns[0];
}

/** The durable pending message replaces the queue head in the same session write. */
export function handoffCanvasQueuedTurn<TMessage extends CanvasQueueMessage>(
  turns: readonly CanvasQueuedTurn[],
  messages: TMessage[],
  scopeKey: string,
  persist: (remaining: CanvasQueuedTurn[], transcript: TMessage[]) => boolean,
) {
  const pending = messages.at(-1);
  if (!turns[0] || !pending?.pending || pending.assistantRun?.scopeKey !== scopeKey
    || pending.assistantRun.runId !== turns[0].id) return false;
  return persist(turns.slice(1), messages);
}
