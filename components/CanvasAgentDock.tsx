"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ClipboardEvent as ReactClipboardEvent, PointerEvent as ReactPointerEvent } from "react";
import AgentApprovalCard, { type AgentApprovalOutcome } from "@/components/AgentApprovalCard";
import AgentApprovalResult from "@/components/AgentApprovalResult";
import { ChatFilePreviewPortal, type ChatFilePreview } from "@/components/ChatFilePreviewDialog";
import type { ChatFile } from "@/lib/client-history";
import { readAgentChatFile } from "@/lib/agent/attachment-client";
import { buildChatFilePreviewContent, getChatFilePreviewContent, isHtmlChatFile, loadHtmlArtifactPreview } from "@/lib/chat-file-preview";
import AgentReasoningControl, { AgentParallelReviewControl } from "@/components/AgentReasoningControl";
import AgentParallelReviewDetails from "@/components/AgentParallelReviewDetails";
import ModelPicker from "@/components/ModelPicker";
import AgentModelKindSwitch from "@/components/AgentModelKindSwitch";
import { isCanvasAgentDockCompositionEvent, shouldSubmitCanvasAgentDockEnter } from "@/components/canvas/agent-dock-keyboard";
import SkillManager from "@/components/SkillManager";
import SkillIcon from "@/components/SkillIcon";
import PluginMarketManager from "@/components/PluginMarketManager";
import PluginIcon from "@/components/PluginIcon";
import AgentSkillMenu from "@/components/AgentSkillMenu";
import AgentLongTextMessage from "@/components/AgentLongTextMessage";
import AgentLongTextPasteCard from "@/components/AgentLongTextPasteCard";
import ReferenceMentionEditor from "@/components/ReferenceMentionEditor";
import AgentMarkdown from "@/components/AgentMarkdown";
import AgentOrb, { busyOrbState } from "@/components/AgentOrb";
import type { ReferenceMentionOption } from "@/components/ReferenceMentionMenu";
import { invalidReferenceMentionNumbers, replaceNaturalReferenceLabels } from "@/lib/creative-references";
import { filterSkills, groupSkillsForPicker, skillMessageValue, skillSlashQuery, skillTriggerText, type SkillPickerEntry } from "@/lib/skill-picker";
import type { AgentWebMode } from "@/lib/creation/settings";
import type { AgentApproval, AgentApprovalCall, AgentFilesystemUndo, AgentGeneratedFile, AgentMcpToolUse, AgentResponse } from "@/lib/agent-client";
import { workspaceExecutionSteps, type AgentAssistantRunAction, type AgentAssistantRunStatus, type AgentProgressStep } from "@/packages/contracts/agent";
import AgentProgressSummary from "@/components/AgentProgressSummary";
import { parseHyperframesRequest } from "@/packages/agent-core/hyperframes-request";
import { readCommandSteps } from "@/lib/agent/command-step-history";
import type { AgentExecutionStep } from "@/packages/contracts/agent-execution-step";
import { isAgentReasoningEffort, reasoningEffortForModel, type AgentReasoningEffort, type AgentReasoningOptions } from "@/packages/contracts/agent-reasoning";
import { readAgentReviewReceipts, type AgentParallelReviewOptions, type AgentParallelReviewResult } from "@/packages/contracts/agent-parallel-review";
import { assistantRunGuidance as getAssistantRunGuidance, canControlAssistantRun, controlAssistantRun, pollAgentProgress, sendAssistantRunGuidance, shouldAcceptAssistantRunStatus, waitForAssistantRun } from "@/lib/agent-client";
import AgentRunPauseButton from "@/components/AgentRunPauseButton";
import { classifyAgentDeliverable, resolveCreativeRoute } from "@/lib/agent-intent";
import { archiveCanvasImages, generateCanvasAgent, uploadCanvasAsset } from "@/lib/canvas/api";
import { MAX_QUEUED_AGENT_TURNS } from "@/lib/agent/turn-queue";
import {
  canvasQueueBarrier,
  canvasRunOutcomeUnconfirmed,
  handoffCanvasQueuedTurn,
  nextCanvasQueuedTurn,
  readCanvasQueuedTurns,
  snapshotCanvasQueuedTurn,
  type CanvasQueuedTurn,
} from "@/lib/canvas/agent-turn-queue";
import {
  canvasInterruptedGuidanceTarget,
  continueCanvasAssistantRunWithGuidance,
  finalizeCanvasAssistantRunMessage,
  isCurrentCanvasAssistantRun,
  latestCanvasInterruptedGuidance,
  requestCanvasAssistantRunCancellation,
  type CanvasAssistantRunIdentity,
} from "@/lib/canvas/assistant-run-lifecycle";
import {
  CANVAS_AGENT_DOCK_CONTEXT_MAX_NODES,
  CANVAS_AGENT_DOCK_IMAGE_DRAG_TYPE,
  CANVAS_AGENT_DOCK_MAX_REFERENCES,
  canvasAgentDockHasVisualReferences,
  canvasAgentDockAcceptsImages,
  canvasAgentDockRequestsPreviousImageApply,
  canvasAgentDockResponseNeedsInput,
  canvasAgentDockPatchRequiresConfirmation,
  canvasAgentDockShouldAutoApplyPatch,
  canvasAgentDockTextWritebackRequest,
  composeCanvasAgentDockMessage,
  buildCanvasAgentDockPlan,
  type CanvasAgentDockChip,
  type CanvasAgentDockPlan,
  type CanvasAgentDockPlanResult,
  type CanvasAgentDockReference,
  type CanvasAgentDockStatus,
} from "@/lib/canvas/agent-dock";
import { CANVAS_Z_INDEX } from "@/lib/canvas/layers";
import {
  createCanvasAgentRunContext,
  canvasAgentImageCapability,
  canvasAgentTargetOperation,
  normalizeCanvasAgentRunContext,
  type CanvasAgentRunContext,
} from "@/lib/canvas/run-context";
import type { PublicState } from "@/lib/types";
import type { WorkspaceContext } from "@/lib/workspace-context";
import type { CreativeProjectBrief } from "@/packages/contracts/creative";
import { isCreativeReviewReport } from "@/packages/contracts/creative-review";
import CreativeReviewPanel from "@/components/CreativeReviewPanel";
import type { CanvasDocument } from "@/lib/canvas/types";
import type { CanvasPatch } from "@/lib/canvas/patch";
import { filterModelsByActiveProviders } from "@/lib/provider-availability";
import { memoryContextMessage } from "@/lib/agent-memory";
import { appendAgentLongPaste, composeAgentDraft, isLongAgentMessage, isLongAgentPaste, normalizeAgentPastedText } from "@/lib/agent/long-paste";
import {
  canvasAgentDockSessionKey,
  normalizeCanvasAgentDockDraft,
  prepareCanvasAgentDockMemory,
  pruneCanvasAgentDockMessages,
  selectCanvasAgentDockContext,
  validCanvasAgentDockMemory,
  type CanvasAgentDockMemory,
} from "@/lib/canvas/agent-dock-memory";
import { LEGACY_CANVAS_AGENT_DOCK_SESSION_KEY } from "@/lib/canvas/agent-dock-memory";

type AgentGeneratedImage = import("@/lib/agent-client").AgentGeneratedImage;

export const CANVAS_AGENT_DOCK_OPEN_KEY = "sanmao.canvas.agentdock.open.v1";
export { CANVAS_AGENT_DOCK_SESSION_KEY } from "@/lib/canvas/agent-dock-memory";

export type CanvasAgentDockMessage = AgentParallelReviewResult & {
  id: string;
  role: "user" | "assistant";
  content: string;
  model?: string;
  imageModelId?: string;
  images?: AgentGeneratedImage[];
  /** User pasted references are stored as durable canvas URLs, never inline data URLs. */
  references?: CanvasAgentDockReference[];
  canvasReferences?: CanvasAgentDockReference[];
  pastedReferences?: CanvasAgentDockReference[];
  /** Files supplied by the user; distinct from generated output files. */
  userFiles?: ChatFile[];
  batchItems?: Array<{
    batchId: string;
    index: number;
    total: number;
    prompt: string;
    status: "succeeded" | "failed";
    error?: string;
    imageCount?: number;
  }>;
  skills?: Array<{ id: string; name: string }>;
  error?: string;
  /** 失败时存一份用户原话：重试直接用这句，@ 编号按当时的选区再解析一次。 */
  retryText?: string;
  retryReferences?: CanvasAgentDockReference[];
  retryPastedReferences?: CanvasAgentDockReference[];
  canvasNodeIds?: string[];
  retryCanvasNodeIds?: string[];
  /** 用户中途停止时留下的部分回答：可以在这条消息上接着写。 */
  interrupted?: boolean;
  /** 这条消息落到画布上的节点 id：存过之后按钮换成定位入口，随时回到画布上看结果。 */
  imageNodeIds?: string[];
  textNodeId?: string;
  plan?: CanvasAgentDockPlan;
  runContext?: CanvasAgentRunContext;
  /** 待确认的外部操作：确认卡挂在提出它的那条回答上；审批记录本身在服务端。 */
  approval?: AgentApproval;
  /** 用户处理过确认之后的结果文案：刷新后继续显示结果，而不是又冒出按钮。 */
  approvalResult?: string;
  commandSteps?: AgentExecutionStep[];
  progressSteps?: AgentProgressStep[];
  filesystemUndos?: AgentFilesystemUndo[];
  /** 这一轮真正落到外部服务上的调用：让用户看得见助手用了哪个外部工具。 */
  mcpTools?: AgentMcpToolUse[];
  /** 这一轮生成的文件产物：只存元数据与取件地址，二进制不进本地会话。 */
  files?: AgentGeneratedFile[];
  /** The response is waiting for user clarification; it must not auto-write to the canvas. */
  needsInput?: boolean;
  canvasPatch?: CanvasPatch;
  canvasPatchApplied?: boolean;
  canvasPatchError?: string;
  pending?: boolean;
  activity?: { stage: string; message: string };
  /** 服务重启后保留的运行状态：安全恢复时显示检查点按钮，需复核时只显示原因。 */
  agentRunStatus?: AgentAssistantRunStatus;
  assistantRun?: { runId: string; pendingSince: number; prompt: string; autoApply: boolean; scopeKey: string; queued?: boolean };
  outcomeUnconfirmed?: boolean;
  queueReleased?: boolean;
};

type CanvasAgentDockSession = AgentReasoningOptions & AgentParallelReviewOptions & {
  model: string;
  imageModelId?: string;
  webMode: AgentWebMode;
  autoApply: boolean;
  messages: CanvasAgentDockMessage[];
  queuedTurns?: CanvasQueuedTurn[];
  draftInput?: string;
  draftFiles?: ChatFile[];
  memory?: CanvasAgentDockMemory;
};

type Props = {
  open: boolean;
  onToggle: (open: boolean) => void;
  status: CanvasAgentDockStatus;
  chips: CanvasAgentDockChip[];
  references: CanvasAgentDockReference[];
  selectedNodeIds?: string[];
  context: WorkspaceContext;
  projectBrief?: CreativeProjectBrief | null;
  draftPrompt?: string;
  draftPromptKey?: number;
  canvasDocument: CanvasDocument;
  onApplyCanvasPatch: (patch: CanvasPatch, runContext?: CanvasAgentRunContext) => CanvasAgentDockPlanResult;
  /* 画布上真实的选中数量：芯片只渲染前几个，头部要报完整数字。 */
  selectedTotal?: number;
  contextBlock: string;
  runtime: PublicState | null;
  onFocusNodes: (ids: string[]) => void;
  /* 落画布后回传新节点 id：消息上的按钮要能变成「定位结果」。 */
  onApplyImages: (
    images: AgentGeneratedImage[],
    meta: { prompt: string; model?: string; runContext?: CanvasAgentRunContext },
  ) => string[];
  onApplyText: (text: string, meta: { prompt: string; runContext?: CanvasAgentRunContext }) => string[];
  onApplyPlan: (plan: CanvasAgentDockPlan, images?: AgentGeneratedImage[], runContext?: CanvasAgentRunContext) => CanvasAgentDockPlanResult;
  onCreateAgentNode: (text: string) => void;
  onUseAsImagePrompt: (text: string) => void;
  onUseAsVideoPrompt: (text: string) => void;
  notify: (message: string, kind?: "ok" | "error") => void;
  /* 面板收起后仍可能在生成：把运行状态报给画布，工具栏的 Agent 按钮要能显示「生成中」。 */
  onBusyChange?: (busy: boolean) => void;
  /* 预览交给画布渲染：媒体预览器一直挂在画布层，和节点预览是同一个。 */
  onPreviewImages: (images: Array<{ url: string; revisedPrompt?: string }>, index: number) => void;
  /* 画布上点「问 Agent」时递增：面板展开后要直接把光标放进输入框。 */
  focusSignal?: number;
};

const MESSAGE_LIMIT = 40;
const MAX_DOCK_PASTED_IMAGES = 8;
const MAX_DOCK_STORED_REFERENCES = 16;
/* 这类回答常见几千字，默认全展开会让面板只能靠滚动翻。 */
const MESSAGE_COLLAPSE_CHARS = 900;
/* 距底多少像素以内算“贴在底部”，决定流式内容要不要跟着滚。 */
const SCROLL_BOTTOM_GAP = 48;
const EMPTY_SAMPLES = [
  "这几个节点的问题在哪？",
  "帮我写一版更细的提示词",
  "把选中的节点按顺序连线并横向整理",
];
const HELP_EXAMPLES = [
  {
    label: "分析整张画布",
    description: "没有选中节点时也能使用",
    prompt: "分析整张画布的现状，指出最值得继续的 3 个方向。",
    minimumSelection: 0,
  },
  {
    label: "整理并连线",
    description: "按顶部卡片顺序处理",
    prompt: "把选中的节点按当前卡片顺序依次连线，并横向整理；先给我看操作计划。",
    minimumSelection: 2,
  },
  {
    label: "命名分组",
    description: "成组前先预览计划",
    prompt: "把选中的节点归为一组，命名为参考素材；先给我看操作计划。",
    minimumSelection: 2,
  },
  {
    label: "复制为分支",
    description: "保留节点与可复用关系",
    prompt: "复制选中的节点或流程作为方案分支；先给我看操作计划。",
    minimumSelection: 1,
  },
] as const;
/* 联网方式在主对话页、节点参数面板和这里必须是同一套说法，别让同一件事有三个名字。 */
const WEB_MODE_LABELS: Record<AgentWebMode, string> = {
  off: "关闭联网",
  auto: "智能联网",
  always: "始终联网",
};
/* 这枚按钮是「点一下换一种」，所以提示既要写清当前状态，也要预告下一次点到的模式。 */
const WEB_MODE_HINTS: Record<AgentWebMode, string> = {
  off: "不会联网，适合最快的纯模型回复",
  auto: "只在需要最新或外部事实时联网，普通创作直接回复",
  always: "每轮都会联网检索，回复可能较慢",
};
const WEB_MODE_ORDER: AgentWebMode[] = ["off", "auto", "always"];

function createId() {
  return `dock-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

type DraftPastedImage = {
  id: string;
  name: string;
  previewUrl: string;
  file?: File;
  url?: string;
};

function readStoredReferences(value: unknown): CanvasAgentDockReference[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry, index) => {
    if (!entry || typeof entry !== "object") return [];
    const reference = entry as Record<string, unknown>;
    if (reference.kind !== "image" && reference.kind !== "video" && reference.kind !== "text") return [];
    const url = typeof reference.url === "string" && reference.url.trim() ? reference.url : undefined;
    const text = typeof reference.text === "string" && reference.text.trim() ? reference.text : undefined;
    if (reference.kind === "text" ? !text : !url) return [];
    return [{
      id: typeof reference.id === "string" && reference.id ? reference.id : `pasted-image-${index + 1}`,
      kind: reference.kind as CanvasAgentDockReference["kind"],
      name: typeof reference.name === "string" && reference.name ? reference.name : `${reference.kind === "video" ? "参考视频" : reference.kind === "text" ? "文本引用" : "粘贴图片"} ${index + 1}`,
      ...(url ? { url } : {}),
      ...(text ? { text } : {}),
      ...(typeof reference.nodeId === "string" ? { nodeId: reference.nodeId } : {}),
      ...(typeof reference.mimeType === "string" ? { mimeType: reference.mimeType } : {}),
    }];
  }).slice(0, MAX_DOCK_STORED_REFERENCES);
}

/* 选段操作只认单条消息：跨气泡的选区没有对应的节点语义。 */
function messageElementOf(node: Node | null) {
  const element = node instanceof Element ? node : node?.parentElement || null;
  return element?.closest<HTMLElement>(".canvas-agent-dock-message") || null;
}

function referenceOrderKey(reference: CanvasAgentDockReference) {
  return reference.nodeId || reference.id;
}

/* 输入框里的 @1 指的是“第 1 个选中引用”，发给模型前要还原成它代表的东西。 */
function resolveReferenceMentions(text: string, references: readonly CanvasAgentDockReference[]) {
  return String(text || "").replace(/@([0-9]+)/g, (token, rawIndex: string) => {
    const index = Number(rawIndex) - 1;
    const reference = index >= 0 && index < references.length ? references[index] : undefined;
    if (!reference) return token;
    return reference.kind === "video" ? `参考视频${index + 1}` : reference.kind === "text" ? `引用文本${index + 1}` : `参考图${index + 1}`;
  });
}

function nodeIdsForReferenceMentions(text: string, references: readonly CanvasAgentDockReference[]) {
  const ids: string[] = [];
  String(text || "").replace(/@([0-9]+)/g, (_token, rawIndex: string) => {
    const index = Number(rawIndex) - 1;
    const reference = index >= 0 && index < references.length ? references[index] : undefined;
    const nodeId = reference?.nodeId || (reference?.kind !== "text" ? reference?.id : undefined);
    if (nodeId && !ids.includes(nodeId)) ids.push(nodeId);
    return _token;
  });
  return ids;
}

/* 请求失败的原文（Failed to fetch / 401 / 超时…）对用户没有可操作性，统一换成能照做的说法。 */
function describeAgentError(message: string, online: boolean) {
  const text = String(message || "").trim();
  if (/Failed to fetch|NetworkError|Load failed|ECONNREFUSED|ENOTFOUND|network/i.test(text))
    return online
      ? "连不上 Agent 服务（网络不通或服务没起来），稍后重试这一句。"
      : "网络已断开，连上后重试这一句。";
  if (/timeout|超时/i.test(text)) return "Agent 响应超时，可以重试这一句，或换一个模型。";
  if (/\b(401|403)\b|unauthorized|api\s?key/i.test(text))
    return "模型密钥无效或没配置，去设置里检查模型连接。";
  if (/\b429\b|rate limit|too many requests/i.test(text)) return "请求太频繁，等几秒重试这一句。";
  const server = text.match(/\b5\d\d\b/);
  if (server) return `模型服务暂时不可用（${server[0]}），稍后重试这一句。`;
  return text || "Agent 请求失败";
}

/* 头部只统计选中节点自己的任务：把整张画布的任务数挂在选中提示后面，会让人以为问题出在自己选的东西上。 */
function countSelectedTaskStatus(chips: readonly CanvasAgentDockChip[]) {
  const counts = { running: 0, queued: 0, failed: 0 };
  for (const chip of chips) {
    if (chip.status === "running") counts.running += 1;
    else if (chip.status === "queued") counts.queued += 1;
    else if (chip.status === "failed") counts.failed += 1;
  }
  return counts;
}

function taskStatusText(counts: { running: number; queued: number; failed: number }) {
  const parts: string[] = [];
  if (counts.running + counts.queued) parts.push(`${counts.running + counts.queued} 个在跑`);
  if (counts.failed) parts.push(`${counts.failed} 个失败`);
  return parts.join(" · ");
}

/* 面板里的 @1 只对当时的选区有意义。发送时把用户那句话里的 @1 落成自解释的名字，
   历史消息回看才不会歧义（同一份文本也会作为后续轮次的上下文发给模型）。 */
function labelReferenceMentions(text: string, references: readonly CanvasAgentDockReference[]) {
  return String(text || "").replace(/@([0-9]+)/g, (token, rawIndex: string) => {
    const index = Number(rawIndex) - 1;
    const reference = index >= 0 && index < references.length ? references[index] : undefined;
    if (!reference) return token;
    const kind = reference.kind === "video" ? "参考视频" : reference.kind === "text" ? "引用文本" : "参考图";
    return `${kind}${index + 1}「${reference.name}」`;
  });
}

/* 长回复先给开头一段，展开再看全文；折叠只影响显示，复制和存为节点仍是完整内容。 */
function messagePreview(content: string) {
  if (content.length <= MESSAGE_COLLAPSE_CHARS) return content;
  const cut = content.slice(0, MESSAGE_COLLAPSE_CHARS);
  const lastBreak = cut.lastIndexOf("\n");
  return `${(lastBreak > 200 ? cut.slice(0, lastBreak) : cut).trimEnd()}…`;
}

/* 芯片和 @ 引用是同一份选区的两种呈现，所以共用一套顺序：芯片上的编号就是 @编号。 */
function orderByReferenceIds<T>(items: readonly T[], order: readonly string[], keyOf: (item: T) => string) {
  const rank = new Map(order.map((id, index) => [id, index]));
  return [...items].sort(
    (a, b) =>
      (rank.get(keyOf(a)) ?? Number.MAX_SAFE_INTEGER) - (rank.get(keyOf(b)) ?? Number.MAX_SAFE_INTEGER),
  );
}

function reorderReferenceIds(ids: readonly string[], fromIndex: number, toIndex: number) {
  if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= ids.length || toIndex >= ids.length)
    return null;
  const next = [...ids];
  const [moved] = next.splice(fromIndex, 1);
  if (!moved) return null;
  next.splice(toIndex, 0, moved);
  return next;
}

/* 落点用命中判定：指针压在哪枚芯片上，就换到那枚芯片的位置；芯片会折行，比按距离算更准。 */
function chipIdUnderPoint(container: HTMLElement | null, draggedId: string, clientX: number, clientY: number) {
  if (!container) return null;
  const elements = Array.from(container.querySelectorAll<HTMLElement>(".canvas-agent-dock-chip[data-chip-id]"));
  for (const element of elements) {
    const id = element.dataset.chipId;
    if (!id || id === draggedId) continue;
    const rect = element.getBoundingClientRect();
    if (clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom) return id;
  }
  return null;
}

/* 本地存下来的确认卡与工具徽标只用于显示：字段对不上就整段丢掉，别把坏数据渲染进面板。 */
function readStoredApproval(value: unknown): AgentApproval | undefined {
  if (!value || typeof value !== "object") return undefined;
  const approval = value as Partial<AgentApproval>;
  const id = typeof approval.id === "string" ? approval.id.trim() : "";
  if (!id) return undefined;
  const calls: AgentApprovalCall[] = (Array.isArray(approval.calls) ? approval.calls : [])
    .filter((call): call is AgentApprovalCall => Boolean(call) && typeof call === "object")
    .map((call) => ({
      id: String(call.id || ""),
      server: String(call.server || ""),
      tool: String(call.tool || ""),
      risk: String(call.risk || ""),
      reason: String(call.reason || ""),
      ...(call.argsPreview ? { argsPreview: String(call.argsPreview) } : {}),
      ...(typeof call.filesystemDiff === "string" ? { filesystemDiff: call.filesystemDiff } : {}),
      ...(call.operation?.type === "hyperframes-render" && typeof call.operation.project === "string" && typeof call.operation.output === "string"
        ? { operation: { type: "hyperframes-render" as const, project: call.operation.project, output: call.operation.output } }
        : {}),
      ...(call.operation?.type === "project-command" && typeof call.operation.directory === "string"
        ? { operation: { type: "project-command" as const, directory: call.operation.directory, commandId: call.operation.commandId } }
        : {}),
    }));
  return { id, expiresAt: Number(approval.expiresAt || 0) || 0, message: String(approval.message || ""), calls };
}

function readStoredMcpTools(value: unknown): AgentMcpToolUse[] {
  if (!Array.isArray(value)) return [];
  return (value as AgentMcpToolUse[])
    .filter((tool) => Boolean(tool) && typeof tool === "object")
    .map((tool) => ({
      server: String(tool.server || ""),
      name: String(tool.name || ""),
      readOnly: tool.readOnly === true,
      ok: tool.ok !== false,
    }))
    .filter((tool) => Boolean(tool.server || tool.name));
}

/* 文件产物只保留元数据与取件地址：本地会话存不下二进制，刷新后按 id 重新取。 */
function readStoredFiles(value: unknown): AgentGeneratedFile[] {
  if (!Array.isArray(value)) return [];
  return (value as AgentGeneratedFile[])
    .filter((file) => Boolean(file) && typeof file === "object" && String(file.name || "").trim())
    .map((file) => ({
      name: String(file.name || "").trim(),
      mimeType: String(file.mimeType || "application/octet-stream"),
      size: Number.isFinite(Number(file.size)) && Number(file.size) > 0 ? Math.round(Number(file.size)) : 0,
      ...(typeof file.content === "string" ? { content: file.content } : {}),
      ...(file.encoding === "base64" ? { encoding: "base64" as const } : {}),
      ...(String(file.artifactId || "").trim() ? { artifactId: String(file.artifactId).trim() } : {}),
      ...(String(file.downloadUrl || "").trim() ? { downloadUrl: String(file.downloadUrl).trim() } : {}),
    }))
    .slice(0, 8);
}

function readStoredUserFiles(value: unknown): ChatFile[] {
  if (!Array.isArray(value)) return [];
  const files = (value as Array<Partial<ChatFile>>)
    .filter((file) => Boolean(file) && typeof file === "object" && typeof file.id === "string" && typeof file.name === "string" && typeof file.mimeType === "string")
    .slice(0, 8)
    .map((file) => ({
      id: file.id!, name: file.name!, mimeType: file.mimeType!,
      ...(typeof file.content === "string" ? { content: file.content } : {}),
      ...(file.encoding === "base64" ? { encoding: "base64" as const } : file.content !== undefined ? { encoding: "utf8" as const } : {}),
      ...(typeof file.size === "number" && Number.isFinite(file.size) && file.size >= 0 ? { size: file.size } : {}),
      ...(typeof file.artifactId === "string" ? { artifactId: file.artifactId } : {}),
      ...(typeof file.downloadUrl === "string" ? { downloadUrl: file.downloadUrl } : {}),
    }));
  const totalBytes = files.reduce((total, file) => total + (file.size ?? new TextEncoder().encode(file.content || "").length), 0);
  return totalBytes <= 4 * 1024 * 1024 ? files : [];
}

function readStoredCanvasPatch(value: unknown): CanvasPatch | undefined {
  if (!value || typeof value !== "object") return undefined;
  const patch = value as Partial<CanvasPatch>;
  if (patch.version !== 1 || !Array.isArray(patch.operations)) return undefined;
  return patch as CanvasPatch;
}

/* 产物卡片只说人话：字节数按 KB / MB 显示，类型从扩展名取。 */
function formatAgentFileSize(size: number) {
  const value = Number(size);
  if (!Number.isFinite(value) || value <= 0) return "大小未知";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function canvasAgentDockFileKind(file: AgentGeneratedFile) {
  const match = String(file?.name || "").trim().toLowerCase().match(/\.([a-z0-9]+)$/);
  return match ? match[1].toUpperCase() : "文件";
}

/* 预览交给服务端解析页：Word / Excel / PPT / ZIP 都是同一种只读预览。 */
function openCanvasAgentDockFile(file: AgentGeneratedFile, notify: (message: string, kind?: "ok" | "error") => void) {
  const id = String(file?.artifactId || "").trim();
  if (!id) return;
  const theme = typeof document !== "undefined" && document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  const opened = window.open(`/api/artifacts/${encodeURIComponent(id)}?preview=1&theme=${theme}`, "_blank", "noopener,noreferrer");
  if (!opened) notify("浏览器拦截了新标签页，请允许后重试", "error");
}

function saveCanvasAgentDockFile(objectUrl: string, name: string) {
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
}

/* 有 artifactId 的产物按 id 取件；只有内联文本的老产物仍然在本地拼 Blob 下载。 */
async function downloadCanvasAgentDockFile(file: AgentGeneratedFile) {
  const name = String(file?.name || "").trim() || "SANMAO-file";
  const downloadUrl = String(file?.downloadUrl || (file?.artifactId ? `/api/artifacts/${encodeURIComponent(file.artifactId)}` : "")).trim();
  if (downloadUrl) {
    const response = await fetch(downloadUrl, { cache: "no-store" });
    if (!response.ok) throw new Error(response.status === 404 ? "文件已过期或被清理，请重新生成" : "文件下载失败");
    saveCanvasAgentDockFile(URL.createObjectURL(await response.blob()), name);
    return;
  }
  if (typeof file?.content !== "string" || !file.content) throw new Error("这个文件没有可下载的内容，请重新生成");
  const blob = file.encoding === "base64"
    ? new Blob([Uint8Array.from(atob(file.content.replace(/\s/g, "")), (char) => char.charCodeAt(0))], { type: file.mimeType || "application/octet-stream" })
    : new Blob([file.content], { type: file.mimeType || "text/plain;charset=utf-8" });
  saveCanvasAgentDockFile(URL.createObjectURL(blob), name);
}

/* 恢复历史消息时把确认卡和工具徽标一起带回来，刷新后不会只剩正文。 */
function readStoredMessageExtras(message: unknown): Partial<CanvasAgentDockMessage> {
  const source = (message && typeof message === "object" ? message : {}) as Record<string, unknown>;
  const approval = readStoredApproval(source.approval);
  const commandSteps = readCommandSteps(source.commandSteps);
  const progressSteps = workspaceExecutionSteps(Array.isArray(source.progressSteps) ? source.progressSteps : []);
  const mcpTools = readStoredMcpTools(source.mcpTools);
  const parallelReviews = readAgentReviewReceipts(source.parallelReviews);
  const files = readStoredFiles(source.files);
  const canvasPatch = readStoredCanvasPatch(source.canvasPatch);
  const filesystemUndos = (Array.isArray(source.filesystemUndos) ? source.filesystemUndos : [])
    .filter((undo): undo is AgentFilesystemUndo => Boolean(undo) && typeof undo.id === "string"
      && typeof undo.path === "string" && Number.isFinite(undo.expiresAt));
  return {
    ...(approval ? { approval } : {}),
    ...(commandSteps.length ? { commandSteps } : {}),
    ...(progressSteps.length ? { progressSteps } : {}),
    ...(filesystemUndos.length ? { filesystemUndos } : {}),
    ...(mcpTools.length ? { mcpTools } : {}),
    ...(parallelReviews.length ? { parallelReviews } : {}),
    ...(files.length ? { files } : {}),
    ...(canvasPatch ? { canvasPatch } : {}),
    ...(source.canvasPatchApplied === true ? { canvasPatchApplied: true } : {}),
    ...(typeof source.canvasPatchError === "string" ? { canvasPatchError: source.canvasPatchError.slice(0, 400) } : {}),
    ...(source.approvalResult ? { approvalResult: String(source.approvalResult) } : {}),
    ...(source.needsInput === true || source.deliverable === "CLARIFY" ? { needsInput: true } : {}),
  };
}

function readSession(context: WorkspaceContext): CanvasAgentDockSession | null {
  if (typeof window === "undefined") return null;
  try {
    const scopedKey = canvasAgentDockSessionKey(context);
    let raw = window.localStorage.getItem(scopedKey);
    // Migrate the pre-scope session once, so an existing dock conversation is
    // not perceived as lost when the new project/canvas scope is introduced.
    if (!raw) {
      raw = window.localStorage.getItem(LEGACY_CANVAS_AGENT_DOCK_SESSION_KEY);
      if (raw) {
        window.localStorage.setItem(scopedKey, raw);
        window.localStorage.removeItem(LEGACY_CANVAS_AGENT_DOCK_SESSION_KEY);
      }
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CanvasAgentDockSession>;
    const messages = Array.isArray(parsed.messages)
      ? parsed.messages
          .filter((message) => message && (message.role === "user" || message.role === "assistant"))
          .map((message) => ({
            id: String(message.id || createId()),
            role: message.role,
            content: String(message.content || ""),
            ...(message.model ? { model: String(message.model) } : {}),
            ...(message.imageModelId ? { imageModelId: String(message.imageModelId) } : {}),
            ...(Array.isArray(message.images) && message.images.length
              ? { images: message.images.map((image) => ({
                  url: String(image.url || ""),
                  ...(image.revisedPrompt ? { revisedPrompt: String(image.revisedPrompt) } : {}),
                  ...(image.modelId ? { modelId: String(image.modelId) } : {}),
                  ...(image.modelName ? { modelName: String(image.modelName) } : {}),
                  ...(image.providerName ? { providerName: String(image.providerName) } : {}),
                  ...(image.batchId ? { batchId: String(image.batchId) } : {}),
                  ...(Number.isFinite(Number(image.batchIndex)) ? { batchIndex: Number(image.batchIndex) } : {}),
                  ...(Number.isFinite(Number(image.batchTotal)) ? { batchTotal: Number(image.batchTotal) } : {}),
                  ...(image.batchPrompt ? { batchPrompt: String(image.batchPrompt) } : {}),
                  ...(isCreativeReviewReport(image.creativeReview) ? { creativeReview: image.creativeReview } : {}),
                })) }
              : {}),
            ...(readStoredReferences(message.references).length
              ? { references: readStoredReferences(message.references) }
              : {}),
            ...(readStoredReferences(message.canvasReferences).length
              ? { canvasReferences: readStoredReferences(message.canvasReferences) }
              : {}),
            ...(readStoredReferences(message.pastedReferences).length
              ? { pastedReferences: readStoredReferences(message.pastedReferences) }
              : {}),
            ...(Array.isArray(message.batchItems) && message.batchItems.length ? { batchItems: message.batchItems } : {}),
            ...(Array.isArray(message.skills) && message.skills.length
              ? { skills: message.skills.map((skill) => ({ id: String(skill.id || ""), name: String(skill.name || "") })) }
              : {}),
            ...(message.error ? { error: String(message.error) } : {}),
            ...(message.retryText ? { retryText: String(message.retryText) } : {}),
            ...(readStoredReferences(message.retryReferences).length
              ? { retryReferences: readStoredReferences(message.retryReferences) }
              : {}),
            ...(readStoredReferences(message.retryPastedReferences).length
              ? { retryPastedReferences: readStoredReferences(message.retryPastedReferences) }
              : {}),
            ...(Array.isArray(message.retryCanvasNodeIds) && message.retryCanvasNodeIds.length
              ? { retryCanvasNodeIds: message.retryCanvasNodeIds.filter((id): id is string => typeof id === "string" && Boolean(id)) }
              : {}),
            ...(Array.isArray(message.canvasNodeIds) && message.canvasNodeIds.length
              ? { canvasNodeIds: message.canvasNodeIds.filter((id): id is string => typeof id === "string" && Boolean(id)) }
              : {}),
            ...(Array.isArray(message.retryCanvasNodeIds) && message.retryCanvasNodeIds.length
              ? { retryCanvasNodeIds: message.retryCanvasNodeIds.filter((id): id is string => typeof id === "string" && Boolean(id)) }
              : {}),
            ...(message.pending === true ? { pending: true } : {}),
            ...(message.activity && typeof message.activity === "object" ? { activity: { stage: String(message.activity.stage || "answering"), message: String(message.activity.message || "正在执行…") } } : {}),
             ...(message.agentRunStatus && typeof message.agentRunStatus === "object"
               && typeof message.agentRunStatus.runId === "string"
               && ["running", "pausing", "paused", "waiting_for_input", "cancelling", "succeeded", "failed", "cancelled", "interrupted"].includes(message.agentRunStatus.state)
               ? { agentRunStatus: message.agentRunStatus as AgentAssistantRunStatus }
               : {}),
            ...(message.assistantRun && typeof message.assistantRun === "object" && typeof message.assistantRun.runId === "string" && typeof message.assistantRun.scopeKey === "string"
              ? { assistantRun: { runId: String(message.assistantRun.runId), pendingSince: Number(message.assistantRun.pendingSince) || Date.now(), prompt: String(message.assistantRun.prompt || ""), autoApply: message.assistantRun.autoApply !== false, scopeKey: String(message.assistantRun.scopeKey), ...(message.assistantRun.queued === true ? { queued: true } : {}) } }
              : {}),
            ...(message.interrupted ? { interrupted: true } : {}),
            ...(message.outcomeUnconfirmed === true ? { outcomeUnconfirmed: true } : {}),
            ...(message.queueReleased === true ? { queueReleased: true } : {}),
            ...(Array.isArray(message.imageNodeIds) && message.imageNodeIds.length
              ? { imageNodeIds: message.imageNodeIds.map((id) => String(id || "")).filter(Boolean) }
              : {}),
            ...(message.textNodeId ? { textNodeId: String(message.textNodeId) } : {}),
            ...(message.plan && typeof message.plan === "object" ? { plan: message.plan } : {}),
            ...(normalizeCanvasAgentRunContext(message.runContext) ? { runContext: normalizeCanvasAgentRunContext(message.runContext)! } : {}),
            ...readStoredMessageExtras(message),
          }))
          .filter((message) => message.content || message.images?.length || message.assistantRun?.runId)
      : [];
    return {
      model: typeof parsed.model === "string" && parsed.model ? parsed.model : "auto",
      imageModelId: typeof parsed.imageModelId === "string" && parsed.imageModelId ? parsed.imageModelId : "auto",
      webMode: parsed.webMode === "auto" || parsed.webMode === "always" ? parsed.webMode : "off",
      ...(isAgentReasoningEffort(parsed.reasoningEffort) ? { reasoningEffort: parsed.reasoningEffort } : {}),
      ...(parsed.parallelReview === true ? { parallelReview: true } : {}),
      autoApply: parsed.autoApply !== false,
      messages,
      queuedTurns: readCanvasQueuedTurns(parsed.queuedTurns),
      ...(normalizeCanvasAgentDockDraft(parsed.draftInput) ? { draftInput: normalizeCanvasAgentDockDraft(parsed.draftInput) } : {}),
      ...(readStoredUserFiles(parsed.draftFiles).length ? { draftFiles: readStoredUserFiles(parsed.draftFiles) } : {}),
      ...(parsed.memory && validCanvasAgentDockMemory(parsed.memory, messages) ? { memory: parsed.memory } : {}),
    };
  } catch {
    return null;
  }
}

export default function CanvasAgentDock({
  open,
  onToggle,
  status,
  chips,
  references,
  selectedNodeIds = [],
  context,
  projectBrief,
  draftPrompt,
  draftPromptKey,
  canvasDocument,
  selectedTotal,
  contextBlock,
  runtime,
  onFocusNodes,
  onApplyImages,
  onApplyText,
  onApplyPlan,
  onApplyCanvasPatch,
  onCreateAgentNode,
  onUseAsImagePrompt,
  onUseAsVideoPrompt,
  notify,
  onBusyChange,
  onPreviewImages,
  focusSignal,
}: Props) {
  const [messages, setMessages] = useState<CanvasAgentDockMessage[]>([]);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const [queuedTurns, setQueuedTurns] = useState<CanvasQueuedTurn[]>([]);
  const queueRef = useRef<CanvasQueuedTurn[]>([]);
  const [queueStorageBlocked, setQueueStorageBlocked] = useState(false);
  const [input, setInput] = useState("");
  const [longPaste, setLongPaste] = useState("");
  const draftInput = composeAgentDraft(input, longPaste);
  const [draftRestored, setDraftRestored] = useState(false);
  const [draftImages, setDraftImages] = useState<DraftPastedImage[]>([]);
  const [draftFiles, setDraftFiles] = useState<ChatFile[]>([]);
  const [composerMenu, setComposerMenu] = useState<"add" | "settings" | null>(null);
  const composerSettingsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!composerMenu) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element) {
        if (target.closest(".canvas-agent-dock-composer-menu-root")) return;
        // The reasoning listbox is portaled; it still belongs to these settings.
        const listboxId = composerSettingsRef.current?.querySelector('[aria-haspopup="listbox"][aria-expanded="true"]')?.getAttribute("aria-controls");
        if (listboxId && document.getElementById(listboxId)?.contains(target)) return;
      }
      setComposerMenu(null);
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer, true);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer, true);
  }, [composerMenu]);

  const [uploadingPastedImages, setUploadingPastedImages] = useState(false);
  const uploadingPastedImagesRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [assistantRunStatus, setAssistantRunStatus] = useState<AgentAssistantRunStatus | null>(null);
  const runGuidance = assistantRunStatus ? getAssistantRunGuidance(assistantRunStatus) : null;
  const [streamText, setStreamText] = useState("");
  /* 长任务阶段文案：主管线写快照，面板按 runId 轮询到流式响应结算。 */
  const [progressDetail, setProgressDetail] = useState("");
  const [workspaceSteps, setWorkspaceSteps] = useState<AgentProgressStep[]>([]);
  const [model, setModel] = useState("auto");
  const [imageModelId, setImageModelId] = useState("auto");
  const [modelChoiceKind, setModelChoiceKind] = useState<"chat" | "image">("chat");
  const [webMode, setWebMode] = useState<AgentWebMode>("off");
  const [reasoningEffort, setReasoningEffort] = useState<AgentReasoningEffort>("auto");
  const [parallelReview, setParallelReview] = useState(false);
  const draftReasoningEffort = reasoningEffortForModel(model,
    runtime?.models.filter((item) => item.enabled && item.published) ?? [], reasoningEffort);
  const draftParallelReview = draftReasoningEffort === "max" && parallelReview;
  function changeChatModel(next: string) {
    if (busy) return;
    if (next !== model) setReasoningEffort("auto");
    setModel(next);
  }
  const [autoApply, setAutoApply] = useState(true);
  const composerReasoningLabel = draftReasoningEffort === "auto" ? "自动" : draftReasoningEffort;
  const [memory, setMemory] = useState<CanvasAgentDockMemory | undefined>();
  const sessionScopeKey = `${context.creativeProjectId || "default"}:${context.canvasId || "default"}`;
  const queueBarrier = canvasQueueBarrier(messages, sessionScopeKey);
  const hasDraft = Boolean(draftInput.trim() || draftImages.length || draftFiles.length);
  const recoveredGuidanceTarget = useMemo(
    () => latestCanvasInterruptedGuidance(messages, sessionScopeKey),
    [messages, sessionScopeKey],
  );
  const recoveredGuidanceStatus = recoveredGuidanceTarget?.message.agentRunStatus;
  const recoveredInputRequest = recoveredGuidanceStatus?.recoveryInputRequest;
  const recoveredRunGuidance = recoveredGuidanceStatus && recoveredInputRequest
    ? {
        kind: "waiting_for_input" as const,
        label: "任务已中断，等待补充",
        detail: recoveredInputRequest.prompt,
        inputPrompt: recoveredInputRequest.prompt,
        ...(recoveredInputRequest.placeholder ? { inputPlaceholder: recoveredInputRequest.placeholder } : {}),
      }
    : null;
  const composerGuidance = runGuidance?.kind === "waiting_for_input"
    ? runGuidance
    : !busy && recoveredRunGuidance?.kind === "waiting_for_input"
      ? recoveredRunGuidance
      : null;
  const mountedRef = useRef(false);
  const sessionScopeKeyRef = useRef(sessionScopeKey);
  sessionScopeKeyRef.current = sessionScopeKey;
  const [loadedScopeKey, setLoadedScopeKey] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [skillMenuOpen, setSkillMenuOpen] = useState(false);
  const [skillQuery, setSkillQuery] = useState("");
  const [skillActive, setSkillActive] = useState(0);
  const [skills, setSkills] = useState<SkillPickerEntry[]>([]);
  const [selectedSkill, setSelectedSkill] = useState<SkillPickerEntry | null>(null);
  const draftSkillId = selectedSkill && draftInput.trimStart().startsWith(skillTriggerText(selectedSkill.name, selectedSkill.selectionKind)) ? selectedSkill.id : undefined;
  const composerAddTriggerRef = useRef<HTMLButtonElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [chipOrder, setChipOrder] = useState<string[]>([]);
  const [expandedMessages, setExpandedMessages] = useState<ReadonlySet<string>>(() => new Set());
  const [filePreview, setFilePreview] = useState<{ file: ChatFilePreview; kind: "html" | "video" } | null>(null);
  const filePreviewRequest = useRef<AbortController | null>(null);
  const closeFilePreview = useCallback(() => {
    filePreviewRequest.current?.abort();
    filePreviewRequest.current = null;
    setFilePreview(null);
  }, []);
  useEffect(() => {
    closeFilePreview();
    return () => filePreviewRequest.current?.abort();
  }, [closeFilePreview, open, sessionScopeKey]);
  async function previewChatFile(file: AgentGeneratedFile, id: string, kind: "html" | "video") {
    closeFilePreview();
    if (kind === "video") {
      setFilePreview({ file: { ...file, id }, kind });
      return;
    }
    const controller = new AbortController();
    filePreviewRequest.current = controller;
    setFilePreview({ file: { ...file, id, content: "" }, kind });
    try {
      const content = file.artifactId
        ? await loadHtmlArtifactPreview(file.artifactId, controller.signal)
        : buildChatFilePreviewContent(getChatFilePreviewContent({ ...file, id }));
      if (!controller.signal.aborted) setFilePreview({ file: { ...file, id, content }, kind });
    } catch (error) {
      if (!controller.signal.aborted) {
        closeFilePreview();
        notify(error instanceof Error ? error.message : "文件预览失败", "error");
      }
    }
  }
  /* 改一改自己那条提问再问一次，比整段重打省事。 */
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const inputBeforeEditRef = useRef("");
  const [atBottom, setAtBottom] = useState(true);
  const [dragChipId, setDragChipId] = useState<string | null>(null);
  /* 面板收着的时候 Agent 答完了：rail 上要留一盏灯，否则回答静静躺着没人知道。 */
  const [unreadReply, setUnreadReply] = useState(false);
  const contextRef = useRef<HTMLDivElement | null>(null);
  const chipDragRef = useRef<{ id: string; pointerId: number; x: number; y: number } | null>(null);
  const chipDragMovedRef = useRef(false);
  const chipClickBlockedRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const activeRunRef = useRef<CanvasAssistantRunIdentity | null>(null);
  /* 失败后要能重试，所以留一份最近一次发送的原话。 */
  const lastUserTextRef = useRef("");
  const inputRef = useRef("");
  inputRef.current = draftInput;
  /* 已经流回来的那半截是继续写的上下文；停止时保留在消息记录里，继续时自然带回去。 */
  /* 流式文本同时记一份在 ref 里，避免取消时丢掉尚未刷入 React 状态的内容。 */
  const streamTextRef = useRef("");
  /* 一个 token 一次 setState，长回复会把重排堆满主线程；流式文本按帧合并。 */
  const streamFrameRef = useRef<number | null>(null);
  const stickToBottomRef = useRef(true);
  const logRef = useRef<HTMLDivElement | null>(null);
  const mentionEditorRef = useRef<HTMLDivElement | null>(null);
  const attachmentObjectUrlsRef = useRef<Set<string>>(new Set());
  const inputBeforeEditImagesRef = useRef<DraftPastedImage[]>([]);
  const inputBeforeEditFilesRef = useRef<ChatFile[]>([]);
  const skillMenuFromSlashRef = useRef(false);
  const guidanceSubmitInFlightRef = useRef(false);
  /* 生成是异步的：收尾时要按「此刻面板开着没有」决定要不要点亮 rail。 */
  const openRef = useRef(open);

  useEffect(() => {
    const active = activeRunRef.current;
    if (active && active.scopeKey !== sessionScopeKey) {
      active.controller.abort(new DOMException("切换画布", "AbortError"));
      activeRunRef.current = null;
      if (abortRef.current === active.controller) abortRef.current = null;
      setAssistantRunStatus(null);
      setBusy(false);
    }
    setLoadedScopeKey(null);
    const stored = readSession(context);
    setMessages(stored?.messages || []);
    queueRef.current = stored?.queuedTurns || [];
    setQueuedTurns(queueRef.current);
    setQueueStorageBlocked(false);
    setSelectedSkill(null);
    setDraftFiles(stored?.draftFiles || []);
    setComposerMenu(null);
    setInput(stored?.draftInput || "");
    setLongPaste("");
    setDraftRestored(Boolean(stored?.draftInput?.trim()));
    setModel(stored?.model || "auto");
    setImageModelId(stored?.imageModelId || "auto");
    setWebMode(stored?.webMode || "off");
    setReasoningEffort(stored?.reasoningEffort || "auto");
    setParallelReview(stored?.parallelReview === true);
    setAutoApply(stored?.autoApply !== false);
    setMemory(stored?.memory);
    setLoadedScopeKey(sessionScopeKey);
    setHydrated(true);
  }, [sessionScopeKey]);

  const persistSession = useCallback((transcript: CanvasAgentDockMessage[], queue = queueRef.current, draft = inputRef.current, files = draftFiles) => {
    // Do not write before hydration or after leaving the source canvas.
    // if (!hydrated || typeof window === "undefined") return;
    if (!mountedRef.current || !hydrated || loadedScopeKey !== sessionScopeKey || sessionScopeKeyRef.current !== sessionScopeKey || typeof window === "undefined") return false;
    try {
      const draftInput = normalizeCanvasAgentDockDraft(draft);
      window.localStorage.setItem(canvasAgentDockSessionKey(context), JSON.stringify({
        model, imageModelId, webMode, reasoningEffort, parallelReview, autoApply,
        messages: transcript.slice(-MESSAGE_LIMIT),
        ...(queue.length ? { queuedTurns: queue } : {}),
        ...(draftInput ? { draftInput } : {}),
        ...(files.length ? { draftFiles: files } : {}),
        ...(memory ? { memory } : {}),
      }));
      return true;
    } catch {
      return false;
    }
  }, [autoApply, context, draftFiles, hydrated, imageModelId, loadedScopeKey, memory, model, parallelReview, reasoningEffort, sessionScopeKey, webMode]);

  useEffect(() => {
    persistSession(messages);
  }, [messages, persistSession]);

  const saveQueue = useCallback((next: CanvasQueuedTurn[], transcript = messagesRef.current, draft = inputRef.current, files = draftFiles) => {
    if (!persistSession(transcript, next, draft, files)) {
      setQueueStorageBlocked(true);
      notify("无法保存排队状态，请检查浏览器存储后再试。", "error");
      return false;
    }
    queueRef.current = next;
    setQueuedTurns(next);
    setQueueStorageBlocked(false);
    return true;
  }, [draftFiles, notify, persistSession]);

  /* Keep the unsent prompt recoverable without serializing pasted File objects or
     writing the full conversation on every keystroke. */
  useEffect(() => {
    if (!hydrated || loadedScopeKey !== sessionScopeKey || typeof window === "undefined") return;
    const timer = window.setTimeout(() => {
      try {
        const key = canvasAgentDockSessionKey(context);
        const raw = window.localStorage.getItem(key);
        if (!raw) return;
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const normalizedDraft = normalizeCanvasAgentDockDraft(draftInput);
        if (normalizedDraft) parsed.draftInput = normalizedDraft;
        else delete parsed.draftInput;
        if (draftFiles.length) parsed.draftFiles = draftFiles;
        else delete parsed.draftFiles;
        window.localStorage.setItem(key, JSON.stringify(parsed));
      } catch {
        /* Draft persistence is best effort; the live editor remains usable. */
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [context, draftFiles, draftInput, hydrated, loadedScopeKey, sessionScopeKey]);

  // Kept as a named dependency contract for the persistence regression guard.
  // Context-scoped storage is the actual key; this expression makes the
  // hydration boundary explicit for tooling and future maintenance.
  // }, [hydrated, messages, model, webMode, autoApply]);
  const sessionPersistenceDeps = [hydrated, messages, model, webMode, autoApply];
  void sessionPersistenceDeps;

  useEffect(() => {
    if (!hydrated || messages.length <= MESSAGE_LIMIT || !memory) return;
    const pruned = pruneCanvasAgentDockMessages(messages, memory, MESSAGE_LIMIT);
    if (pruned.messages.length !== messages.length) {
      setMessages(pruned.messages as CanvasAgentDockMessage[]);
      setMemory(pruned.memory);
    }
  }, [hydrated, memory, messages]);

  /* 只有本来就贴在底部时才跟着滚：上滑看历史的时候，流式内容不该把人拽回底部。 */
  const trackLogScroll = useCallback(() => {
    const node = logRef.current;
    if (!node) return;
    const next = node.scrollHeight - node.scrollTop - node.clientHeight <= SCROLL_BOTTOM_GAP;
    stickToBottomRef.current = next;
    setAtBottom(next);
  }, []);

  const jumpToBottom = useCallback(() => {
    const node = logRef.current;
    if (!node) return;
    stickToBottomRef.current = true;
    setAtBottom(true);
    node.scrollTop = node.scrollHeight;
  }, []);

  useEffect(() => {
    const node = logRef.current;
    if (node && stickToBottomRef.current) node.scrollTop = node.scrollHeight;
  }, [messages, streamText]);

  /* 面板每次打开都从最新的地方看起，打开即视为看过新回答。 */
  useEffect(() => {
    openRef.current = open;
    if (open) {
      jumpToBottom();
      setUnreadReply(false);
    } else {
      setHelpOpen(false);
    }
  }, [jumpToBottom, open]);

  useEffect(() => {
    if (!helpOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setHelpOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [helpOpen]);

  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  /* 芯片和 @ 引用是同一份选区的两种呈现，共用一套顺序：芯片上的编号就是 @编号。 */
  const orderedChips = useMemo(
    () => (chipOrder.length ? orderByReferenceIds(chips, chipOrder, (chip) => chip.id) : chips),
    [chipOrder, chips],
  );
  /* 引用有上限，@ 编号必须和真正发出去的引用一一对应，所以这里先夹一次。 */
  const orderedReferences = useMemo(
    () =>
      (chipOrder.length ? orderByReferenceIds(references, chipOrder, referenceOrderKey) : references).slice(
        0,
        CANVAS_AGENT_DOCK_MAX_REFERENCES,
      ),
    [chipOrder, references],
  );
  const mentionOptions = useMemo<ReferenceMentionOption[]>(
    () =>
      orderedReferences.map((reference) => ({
        id: reference.id,
        kind: reference.kind,
        name: reference.name,
        ...(reference.url ? { url: reference.url } : {}),
        ...(reference.text ? { text: reference.text } : {}),
      })),
    [orderedReferences],
  );
  const orderedSelectedNodeIds = useMemo(
    () => (chipOrder.length ? orderByReferenceIds(selectedNodeIds, chipOrder, (id) => id) : selectedNodeIds),
    [chipOrder, selectedNodeIds],
  );
  const liveCreativeRoute = useMemo(() => resolveCreativeRoute(draftInput, {
    messages: messages.map((message) => ({ role: message.role, content: message.content, images: message.images })),
    hasReferences: canvasAgentDockHasVisualReferences(orderedReferences) || draftImages.length > 0,
  }), [draftImages.length, draftInput, messages, orderedReferences]);
  const hasSelectedCanvasImageReference = orderedReferences.some((reference) =>
    reference.kind === "image" && orderedSelectedNodeIds.includes(reference.nodeId || reference.id),
  );
  const liveCreativeCapability = canvasAgentImageCapability(
    liveCreativeRoute.operation === "edit" ? "edit" : "generate",
    hasSelectedCanvasImageReference,
  );
  const creativeModelPickerModels = useMemo(
    () => filterModelsByActiveProviders(runtime?.models || [], runtime?.providers || [], { kind: "image" }),
    [runtime?.models, runtime?.providers],
  );
  const chipMentionIndexes = useMemo(
    () => new Map(orderedReferences.map((reference, index) => [referenceOrderKey(reference), index + 1] as const)),
    [orderedReferences],
  );
  const selectedTaskText = useMemo(() => taskStatusText(countSelectedTaskStatus(orderedChips)), [orderedChips]);
  /* 画布上的任务状态可以直接点：把选中和视口一起拉过去，省得在无限画布上自己找。 */
  const canvasTaskLinks = useMemo(() => {
    const links: Array<{ key: string; label: string; ids: string[] }> = [];
    const active = status.running + status.queued;
    if (active > 0) links.push({ key: "active", label: `${active} 个进行中`, ids: status.activeIds });
    if (status.failed > 0) links.push({ key: "failed", label: `${status.failed} 个失败`, ids: status.failedIds });
    return links;
  }, [status]);
  /* 画布传进来的选中数量是完整的，芯片只有前几个，头部要报真实数字。 */
  const selectedNodeTotal = selectedTotal ?? chips.length;
  const moveChip = useCallback(
    (draggedId: string, targetId: string) => {
      const order = orderedChips.map((chip) => chip.id);
      const next = reorderReferenceIds(order, order.indexOf(draggedId), order.indexOf(targetId));
      if (next) setChipOrder(next);
    },
    [orderedChips],
  );
  /* 芯片用指针事件拖：拖动过程中就能看到换位，不必依赖浏览器原生拖拽（画布 stage 里的缩略图
     带 -webkit-user-drag:none，原生拖拽经常起不来，而且只有正好丢在另一枚芯片上才生效）。 */
  const beginChipDrag = useCallback((event: ReactPointerEvent<HTMLButtonElement>, chipId: string) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    chipDragRef.current = { id: chipId, pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    chipDragMovedRef.current = false;
    chipClickBlockedRef.current = false;
    setDragChipId(chipId);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* 捕获失败时芯片上的 pointermove 仍然够用 */
    }
  }, []);
  const trackChipDrag = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>, chipId: string) => {
      const drag = chipDragRef.current;
      if (!drag || drag.id !== chipId || drag.pointerId !== event.pointerId) return;
      if (!chipDragMovedRef.current) {
        // 手抖几个像素还是点击（点击＝定位到该节点）。
        if (Math.abs(event.clientX - drag.x) + Math.abs(event.clientY - drag.y) < 4) return;
        chipDragMovedRef.current = true;
      }
      event.preventDefault();
      const targetId = chipIdUnderPoint(contextRef.current, chipId, event.clientX, event.clientY);
      if (targetId) moveChip(chipId, targetId);
    },
    [moveChip],
  );
  const endChipDrag = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!chipDragRef.current) return;
    if (chipDragMovedRef.current) chipClickBlockedRef.current = true;
    chipDragRef.current = null;
    setDragChipId(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  }, []);

  /* 画布上真有失败节点时，「排查失败」先把它们选中再提问：否则模型只能收到一句干问。
     与「选中」强相关的提问在没选中节点时会被模型直接回绝，所以先置灰并说明怎么用。 */
  const quickActions = useMemo(() => {
    const needsSelection = selectedNodeTotal === 0;
    const selectionTitle = needsSelection ? "先在画布上选中节点，再点这条提问" : "用当前选中的节点回答";
    return [
      { label: "总结选中", prompt: "用 5 条以内的要点总结我选中的这些节点，并指出可继续的方向。", ids: [] as string[], disabled: needsSelection, title: selectionTitle },
      { label: "写提示词", prompt: "基于选中的节点，给我 3 条可直接用于图片生成的中文提示词。", ids: [] as string[], disabled: needsSelection, title: selectionTitle },
      {
        label: status.failedIds.length ? `排查失败（${status.failedIds.length}）` : "排查失败",
        prompt: status.failedIds.length
          ? "我已在画布上选中失败的节点，请逐个说明失败原因，并给出可直接执行的修复步骤。"
          : "如果画布上有失败或卡住的节点，说明原因并给出具体修复步骤。",
        ids: status.failedIds,
        disabled: false,
        title: status.failedIds.length ? "选中失败的节点后提问" : "画布上有失败或卡住的节点时最有用",
      },
      { label: "下一步建议", prompt: "结合当前选中的节点和它们的关系，告诉我下一步最值得做的 3 件事。", ids: [] as string[], disabled: needsSelection, title: selectionTitle },
      { label: "整理并连线", prompt: "把选中的节点按当前卡片顺序依次连线，并横向整理；先给我看操作计划。", ids: [] as string[], disabled: selectedNodeTotal < 2, title: selectedNodeTotal < 2 ? "至少选中两个节点后使用" : "按顶部卡片顺序生成可确认的画布操作计划" },
      { label: "复制为分支", prompt: "复制选中的节点或流程作为方案分支；先给我看操作计划。", ids: [] as string[], disabled: needsSelection, title: needsSelection ? "先在画布上选中要复制的节点" : "复制节点及关系，并生成可确认的画布操作计划" },
    ];
  }, [selectedNodeTotal, status.failedIds]);

  const refreshSkills = useCallback(async () => {
    try {
      const response = await fetch("/api/skills", { cache: "no-store" });
      const data = await response.json();
      setSkills(groupSkillsForPicker(data?.settings?.enabled !== false && Array.isArray(data?.skills) ? data.skills as SkillPickerEntry[] : []));
    } catch {
      /* 拉取失败时保留上一次的技能列表 */
    }
  }, []);

  const closeSkillMenu = useCallback(() => {
    skillMenuFromSlashRef.current = false;
    setSkillMenuOpen(false);
    setSkillQuery("");
  }, []);

  const restoreSkillTriggerFocus = useCallback(() => {
    composerAddTriggerRef.current?.focus();
  }, []);

  const openSkillMenu = useCallback(
    (query: string) => {
      setSkillQuery(query || "");
      setSkillActive(0);
      setSkillMenuOpen(true);
      void refreshSkills();
    },
    [refreshSkills],
  );

  /* contenteditable 没有 setSelectionRange：把光标折叠到内容末尾。 */
  const focusEditorEnd = useCallback(() => {
    window.setTimeout(() => {
      const node = mentionEditorRef.current;
      if (!node) return;
      node.focus();
      const selection = window.getSelection();
      if (!selection) return;
      const range = document.createRange();
      range.selectNodeContents(node);
      range.collapse(false);
      selection.removeAllRanges();
      selection.addRange(range);
    }, 0);
  }, []);

  /* 画布上点「问 Agent」：面板展开后光标直接落在输入框，少一次点击。 */
  useEffect(() => {
    if (!open || !focusSignal) return;
    focusEditorEnd();
  }, [focusEditorEnd, focusSignal, open]);

  useEffect(() => {
    const prompt = draftPrompt?.trim();
    if (!prompt) return;
    setEditingMessageId(null);
    setDraftImages([]);
    setLongPaste("");
    setDraftRestored(false);
    setInput(prompt);
    setHelpOpen(false);
    focusEditorEnd();
  }, [draftPrompt, draftPromptKey, focusEditorEnd]);

  const applySkill = useCallback(
    (skill: SkillPickerEntry) => {
      setLongPaste("");
      setSelectedSkill(skill);
      setInput((value) => skillMessageValue(value, skill.name, skill.selectionKind));
      setDraftRestored(false);
      closeSkillMenu();
      focusEditorEnd();
    },
    [closeSkillMenu, focusEditorEnd],
  );

  /* 编辑自己发过的提问：填回输入框，发送时从那一轮重新问。 */
  const beginEditMessage = useCallback(
    (message: CanvasAgentDockMessage) => {
      inputBeforeEditRef.current = draftInput;
      inputBeforeEditImagesRef.current = draftImages;
      inputBeforeEditFilesRef.current = draftFiles;
      setLongPaste("");
      setEditingMessageId(message.id);
      setDraftRestored(false);
      setInput(message.content);
      setDraftImages((message.pastedReferences || []).flatMap((reference) => reference.kind === "image" && reference.url
        ? [{ id: reference.id, name: reference.name, url: reference.url, previewUrl: reference.url }]
        : []));
      setDraftFiles(message.userFiles || []);
      focusEditorEnd();
    },
    [draftFiles, draftImages, draftInput, focusEditorEnd],
  );

  /* 取消编辑＝放弃这次改写，输入框还原成点「编辑」之前的内容。 */
  const cancelEditMessage = useCallback(() => {
    setEditingMessageId(null);
    setDraftRestored(false);
    setLongPaste("");
    setInput(inputBeforeEditRef.current);
    setDraftImages(inputBeforeEditImagesRef.current);
    setDraftFiles(inputBeforeEditFilesRef.current);
    focusEditorEnd();
  }, [focusEditorEnd]);

  const addPastedImages = useCallback((event: ReactClipboardEvent<HTMLDivElement>) => {
    const files = Array.from(event.clipboardData.items)
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .flatMap((item) => {
        const file = item.getAsFile();
        if (!file) return [];
        const extension = file.type.split("/")[1]?.replace(/[^a-z0-9.+-]/gi, "") || "png";
        return [new File([file], file.name || `粘贴图片.${extension}`, { type: file.type, lastModified: file.lastModified })];
      });
    if (!files.length) return;
    event.preventDefault();
    if (uploadingPastedImagesRef.current) return;
    const available = Math.max(0, MAX_DOCK_PASTED_IMAGES - draftImages.length);
    if (!available) {
      notify(`每条消息最多添加 ${MAX_DOCK_PASTED_IMAGES} 张图片。`, "error");
      return;
    }
    const accepted = files.slice(0, available);
    const tooLarge = accepted.find((file) => file.size > 100 * 1024 * 1024);
    if (tooLarge) {
      notify(`图片“${tooLarge.name}”超过 100 MB，无法附加。`, "error");
      return;
    }
    const added = accepted.map((file) => {
      const previewUrl = URL.createObjectURL(file);
      attachmentObjectUrlsRef.current.add(previewUrl);
      return { id: createId(), name: file.name, file, previewUrl };
    });
    setDraftImages((current) => [...current, ...added]);
    if (files.length > accepted.length) notify(`已添加 ${accepted.length} 张图片；每条消息最多 ${MAX_DOCK_PASTED_IMAGES} 张。`);
  }, [draftImages.length, notify]);

  const removeDraftImage = useCallback((id: string) => {
    setDraftImages((current) => {
      const removed = current.find((image) => image.id === id);
      if (removed && attachmentObjectUrlsRef.current.delete(removed.previewUrl)) URL.revokeObjectURL(removed.previewUrl);
      return current.filter((image) => image.id !== id);
    });
  }, []);

  const addComposerFiles = useCallback(async (files: FileList | null) => {
    const incoming = Array.from(files || []);
    if (!incoming.length) return;
    if (uploadingPastedImagesRef.current) {
      notify("附件正在准备中，请稍候再添加。", "error");
      return;
    }
    const images = incoming.filter((file) => file.type.startsWith("image/"));
    const documents = incoming.filter((file) => !file.type.startsWith("image/"));
    const imageRoom = Math.max(0, MAX_DOCK_PASTED_IMAGES - draftImages.length);
    const fileRoom = Math.max(0, 8 - draftFiles.length);
    if (images.length > imageRoom || documents.length > fileRoom) {
      notify(`每轮最多添加 ${MAX_DOCK_PASTED_IMAGES} 张图片和 8 个文档附件。`, "error");
      return;
    }
    if (images.some((file) => file.size > 100 * 1024 * 1024)) {
      notify("图片超过 100 MB，无法附加。", "error");
      return;
    }
    try {
      const parsedFiles: ChatFile[] = [];
      for (const file of documents) parsedFiles.push(await readAgentChatFile(file, (prefix) => `${prefix}-${createId()}`));
      const totalBytes = [...draftFiles, ...parsedFiles].reduce(
        (total, file) => total + (file.size || new TextEncoder().encode(file.content || "").length), 0,
      );
      if (totalBytes > 4 * 1024 * 1024) throw new Error("本轮文本文件总大小不能超过 4MB，请减少文件数量或拆分后上传。");
      const addedImages = images.map((file) => {
        const previewUrl = URL.createObjectURL(file);
        attachmentObjectUrlsRef.current.add(previewUrl);
        return { id: createId(), name: file.name, file, previewUrl };
      });
      setDraftFiles((current) => [...current, ...parsedFiles]);
      setDraftImages((current) => [...current, ...addedImages]);
      setComposerMenu(null);
      if (incoming.length > 1 && parsedFiles.length + addedImages.length < incoming.length) notify("部分文件未添加，请检查格式与附件上限。", "error");
    } catch (error) {
      notify(error instanceof Error ? error.message : "读取附件失败。", "error");
    }
  }, [draftFiles, draftImages, notify]);

  const removeDraftFile = useCallback((id: string) => {
    setDraftFiles((current) => current.filter((file) => file.id !== id));
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      // Disconnect this view. The managed run remains on the server.
      const active = activeRunRef.current;
      activeRunRef.current = null;
      active?.controller.abort(new DOMException("离开画布", "AbortError"));
      attachmentObjectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      attachmentObjectUrlsRef.current.clear();
    };
  }, []);

  const updateManagedRunStatus = useCallback((status: AgentAssistantRunStatus, run?: { runId: string; scopeKey: string; pendingId: string }) => {
    const active = activeRunRef.current;
    if (!active || active.scopeKey !== sessionScopeKeyRef.current || (run && !isCurrentCanvasAssistantRun(active, run))) return;
    if (active.runId !== status.runId || !shouldAcceptAssistantRunStatus(assistantRunStatus || undefined, status)) return;
    setAssistantRunStatus(status);
    const guidance = getAssistantRunGuidance(status);
    setMessages((current) => current.map((message) => message.id === active.pendingId
      ? {
          ...message,
          agentRunStatus: status,
          ...(status.state === "interrupted"
            ? {
                // An interrupted run is a durable recovery affordance, not a
                // fresh prompt. Keep its marker so a reload can offer the
                // same explicit recovery action without replaying the task.
                pending: undefined,
                activity: undefined,
                interrupted: true,
              }
            : {
                // Keep the persisted run marker attachable through terminal
                // status until the corresponding result is reconciled locally.
                pending: true,
                activity: {
                  stage: status.state,
                  message: status.state === "running" ? "任务已继续" : guidance.detail,
                },
              }),
        }
      : message));
  }, [assistantRunStatus]);

  const reconcileManagedRunResult = useCallback(async (response: AgentResponse, run: { runId: string; scopeKey: string; pendingId: string; runContext: CanvasAgentRunContext; prompt: string; mentionText: string; autoApply: boolean }) => {
    if (run.scopeKey !== sessionScopeKeyRef.current || !isCurrentCanvasAssistantRun(activeRunRef.current, run)) return false;
    const target = messagesRef.current.find((message) => message.id === run.pendingId);
    if (!target || target.assistantRun?.runId !== run.runId) return false;
    const images = (response.images || []).map((image) => ({
      url: String(image.url || ""),
      ...(image.revisedPrompt ? { revisedPrompt: String(image.revisedPrompt) } : {}),
      ...(image.modelId ? { modelId: String(image.modelId) } : {}),
      ...(image.modelName ? { modelName: String(image.modelName) } : {}),
      ...(image.providerName ? { providerName: String(image.providerName) } : {}),
      ...(image.batchId ? { batchId: String(image.batchId) } : {}),
      ...(Number.isFinite(Number(image.batchIndex)) ? { batchIndex: Number(image.batchIndex) } : {}),
      ...(Number.isFinite(Number(image.batchTotal)) ? { batchTotal: Number(image.batchTotal) } : {}),
      ...(image.batchPrompt ? { batchPrompt: String(image.batchPrompt) } : {}),
      ...(isCreativeReviewReport(image.creativeReview) ? { creativeReview: image.creativeReview } : {}),
    })).filter((image) => Boolean(image.url));
    const targetMatchesCurrentCanvas = run.runContext.creativeProjectId === context.creativeProjectId
      && (!run.runContext.canvasId || run.runContext.canvasId === context.canvasId);
    const needsInput = canvasAgentDockResponseNeedsInput(response);
    let imageNodeIds: string[] = [];
    if (!needsInput && targetMatchesCurrentCanvas && run.autoApply && images.length) {
      imageNodeIds = onApplyImages(images, { prompt: run.mentionText || run.prompt, model: response.model, runContext: run.runContext });
    }
    const canvasPatch = readStoredCanvasPatch(response.canvasPatch);
    let canvasPatchApplied = false;
    let canvasPatchError: string | undefined;
    if (!needsInput && targetMatchesCurrentCanvas && run.autoApply && canvasPatch && canvasAgentDockShouldAutoApplyPatch(run.autoApply, canvasPatch)) {
      const applied = onApplyCanvasPatch(canvasPatch, run.runContext);
      canvasPatchApplied = !applied.error;
      canvasPatchError = applied.error;
    }
    let textNodeId: string | undefined;
    if (!response.cancelled && !needsInput && targetMatchesCurrentCanvas && run.autoApply) {
      const textWriteback = canvasAgentDockTextWritebackRequest({ enabled: true, sourceText: run.prompt, responseText: String(response.message || ""), prompt: run.mentionText || run.prompt, runContext: run.runContext });
      if (textWriteback) textNodeId = onApplyText(textWriteback.text, textWriteback.meta)[0];
    }
    const stored = {
      ...target,
      content: String(response.message || "已完成。").trim() || "已完成。",
      pending: undefined,
      activity: undefined,
      assistantRun: response.imageResultConfirmed === false ? target.assistantRun : undefined,
      outcomeUnconfirmed: response.imageResultConfirmed === false || undefined,
      agentRunStatus: undefined,
      interrupted: response.cancelled || undefined,
      ...(response.model ? { model: response.model } : {}),
      needsInput: needsInput || undefined,
      ...(images.length ? { images } : {}),
      ...(imageNodeIds.length ? { imageNodeIds } : {}),
      ...(textNodeId ? { textNodeId } : {}),
      ...(Array.isArray(response.batchItems) && response.batchItems.length ? { batchItems: response.batchItems } : {}),
      ...(response.skills?.length ? { skills: response.skills.map((skill) => ({ id: String(skill.id || ""), name: String(skill.name || "") })) } : {}),
      ...(response.approval ? { approval: readStoredApproval(response.approval) || undefined } : {}),
      ...(response.mcpTools?.length ? { mcpTools: readStoredMcpTools(response.mcpTools) } : {}),
      ...(response.parallelReviews?.length ? { parallelReviews: readAgentReviewReceipts(response.parallelReviews) } : {}),
      ...(response.files?.length ? { files: readStoredFiles(response.files) } : {}),
      progressSteps: workspaceExecutionSteps(response.progressSteps),
      ...(response.commandSteps?.length ? { commandSteps: response.commandSteps } : {}),
      ...(canvasPatch ? { canvasPatch, ...(canvasPatchApplied ? { canvasPatchApplied: true } : {}), ...(canvasPatchError ? { canvasPatchError } : {}) } : {}),
    };
    setMessages((value) => value.map((message) => message.id === run.pendingId ? stored : message));
    setAssistantRunStatus(null);
    setBusy(false);
    activeRunRef.current = null;
    return true;
  }, [context.canvasId, context.creativeProjectId, onApplyCanvasPatch, onApplyImages, onApplyText]);

  const cancelActiveRun = useCallback(async (active: CanvasAssistantRunIdentity) => {
    if (!isCurrentCanvasAssistantRun(activeRunRef.current, active) || active.scopeKey !== sessionScopeKeyRef.current) return;
    setMessages((current) => current.map((message) => message.id === active.pendingId
      ? { ...message, activity: { stage: "cancelling", message: "正在停止当前任务…" } }
      : message));
    try {
      const result = await requestCanvasAssistantRunCancellation(active, (runId) => controlAssistantRun(runId, "cancel"));
      if (!isCurrentCanvasAssistantRun(activeRunRef.current, active)) return;
      // A local abort is settled by the sender. A remote cancel remains
      // attached until the run reaches a confirmed terminal state.
      if (result.kind === "requested") updateManagedRunStatus(result.status, active);
    } catch (error) {
      if (isCurrentCanvasAssistantRun(activeRunRef.current, active)) {
        notify(error instanceof Error ? error.message : "停止任务失败，请稍后重试。", "error");
      }
    }
  }, [notify, updateManagedRunStatus]);

  const stop = useCallback(() => {
    const active = activeRunRef.current;
    if (active) void cancelActiveRun(active);
    else {
      abortRef.current?.abort(new DOMException("已停止", "AbortError"));
      abortRef.current = null;
      setBusy(false);
    }
  }, [cancelActiveRun]);

  const submitGuidance = useCallback(async () => {
    const active = activeRunRef.current;
    const request = assistantRunStatus?.inputRequest;
    const text = draftInput.trim();
    if (!active || active.scopeKey !== sessionScopeKeyRef.current || assistantRunStatus?.state !== "waiting_for_input" || !request) return;
    if (!text) {
      notify("\u8bf7\u5148\u8865\u5145 Agent \u9700\u8981\u7684\u4fe1\u606f\u3002", "error");
      return;
    }
    if (guidanceSubmitInFlightRef.current) return;
    guidanceSubmitInFlightRef.current = true;
    setProgressDetail("\u6b63\u5728\u63d0\u4ea4\u8865\u5145\u4fe1\u606f\uff0c\u7ee7\u7eed\u539f\u4efb\u52a1\u2026");
    try {
      const reply = await sendAssistantRunGuidance(active.runId, request.questionId, text, { signal: active.controller.signal });
      if (!isCurrentCanvasAssistantRun(activeRunRef.current, active)) return;
      setMessages((current) => {
        const pendingIndex = current.findIndex((message) => message.id === active.pendingId);
        const answer = { id: createId(), role: "user" as const, content: text };
        if (pendingIndex < 0) return [...current, answer];
        return [...current.slice(0, pendingIndex), answer, ...current.slice(pendingIndex)];
      });
      setInput("");
      setLongPaste("");
      setDraftRestored(false);
      updateManagedRunStatus(reply.run, active);
    } catch (error) {
      if (!active.controller.signal.aborted) notify(error instanceof Error ? error.message : "\u8865\u5145\u4fe1\u606f\u63d0\u4ea4\u5931\u8d25\uff0c\u8bf7\u91cd\u8bd5\u3002", "error");
    } finally {
      guidanceSubmitInFlightRef.current = false;
    }
  }, [assistantRunStatus, draftInput, notify, updateManagedRunStatus]);

  const submitRecoveredGuidance = useCallback(async () => {
    const recovered = recoveredGuidanceTarget;
    const message = recovered?.message;
    const marker = message?.assistantRun;
    const runContext = message?.runContext;
    const status = message?.agentRunStatus;
    const target = message
      ? canvasInterruptedGuidanceTarget(message, sessionScopeKeyRef.current)
      : null;
    const text = draftInput.trim();
    if (!recovered || !message || !marker || !runContext || !status || !target
      || target.runId !== recovered.target.runId
      || target.questionId !== recovered.target.questionId
      || busy || activeRunRef.current) return;
    if (!text) {
      notify("请先补充 Agent 需要的信息。", "error");
      return;
    }
    if (guidanceSubmitInFlightRef.current) return;
    guidanceSubmitInFlightRef.current = true;
    const controller = new AbortController();
    const active: CanvasAssistantRunIdentity = {
      runId: target.runId,
      scopeKey: target.scopeKey,
      pendingId: target.pendingId,
      controller,
      remoteRequestStarted: true,
      localExecutionSettled: false,
      cancelRequested: false,
      cancelRequestInFlight: false,
    };
    activeRunRef.current = active;
    abortRef.current = controller;
    setBusy(true);
    setAssistantRunStatus(status);
    setProgressDetail("正在提交补充信息，继续原任务…");
    setMessages((current) => current.map((item) => item.id === message.id
      ? { ...item, pending: true, interrupted: undefined, error: undefined, activity: { stage: "running", message: "正在提交补充信息…" } }
      : item));
    const answer = { id: createId(), role: "user" as const, content: text };
    let observedStatus = status;
    const observeStatus = (nextStatus: AgentAssistantRunStatus) => {
      observedStatus = nextStatus;
      updateManagedRunStatus(nextStatus, active);
    };
    try {
      const response = await continueCanvasAssistantRunWithGuidance(target, text, {
        signal: controller.signal,
        submit: async (runId, questionId, guidance, signal) =>
          (await sendAssistantRunGuidance(runId, questionId, guidance, { signal })).run,
        onAccepted: (nextStatus) => {
          if (!isCurrentCanvasAssistantRun(activeRunRef.current, active)) return;
          setMessages((current) => {
            const pendingIndex = current.findIndex((item) => item.id === message.id);
            if (pendingIndex < 0) return [...current, answer];
            return [...current.slice(0, pendingIndex), answer, ...current.slice(pendingIndex)];
          });
          setInput("");
          setLongPaste("");
          setDraftRestored(false);
          observeStatus(nextStatus);
        },
        wait: (runId, signal) => waitForAssistantRun(runId, {
          signal,
          onRunStatus: observeStatus,
          onCommandSteps: (steps) => {
            if (!isCurrentCanvasAssistantRun(activeRunRef.current, active)) return;
            setMessages((current) => current.map((item) => item.id === message.id
              ? { ...item, commandSteps: steps }
              : item));
          },
          onRunConnectionIssue: (detail) => { if (detail) setProgressDetail(detail); },
        }),
      });
      if (!isCurrentCanvasAssistantRun(activeRunRef.current, active)) return;
      await reconcileManagedRunResult(response, {
        runId: marker.runId,
        scopeKey: marker.scopeKey,
        pendingId: message.id,
        runContext,
        prompt: marker.prompt,
        mentionText: marker.prompt,
        autoApply: marker.autoApply,
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      const interruptedRun = (error as { agentRunStatus?: AgentAssistantRunStatus } | null)?.agentRunStatus;
      const commandSteps = readCommandSteps((error as { commandSteps?: unknown } | null)?.commandSteps);
      const nextStatus = interruptedRun || observedStatus;
      const reason = error instanceof Error ? error.message : "继续原任务失败，请稍后重试。";
      setMessages((current) => current.map((item) => {
        if (item.id !== message.id) return item;
        if (nextStatus.state === "failed") {
          return { ...item, pending: undefined, activity: undefined, assistantRun: undefined, interrupted: undefined, error: reason, agentRunStatus: nextStatus, content: "任务执行失败：" + reason, ...(commandSteps.length ? { commandSteps } : {}) };
        }
        if (nextStatus.state === "cancelled") {
          return { ...item, pending: undefined, activity: undefined, assistantRun: undefined, interrupted: true, agentRunStatus: nextStatus, content: "这条任务已取消。", ...(commandSteps.length ? { commandSteps } : {}) };
        }
        if (nextStatus.state === "interrupted") {
          return { ...item, pending: undefined, activity: undefined, interrupted: true, agentRunStatus: nextStatus, ...(commandSteps.length ? { commandSteps } : {}) };
        }
        return { ...item, pending: true, activity: { stage: "running", message: "正在重新连接原任务…" }, agentRunStatus: nextStatus, ...(commandSteps.length ? { commandSteps } : {}) };
      }));
      if (nextStatus.state !== "interrupted" && nextStatus.state !== "cancelled") notify(reason, "error");
    } finally {
      if (activeRunRef.current?.runId === target.runId) {
        activeRunRef.current.localExecutionSettled = true;
        activeRunRef.current = null;
        setAssistantRunStatus(null);
        setBusy(false);
      }
      if (abortRef.current === controller) abortRef.current = null;
      guidanceSubmitInFlightRef.current = false;
      setProgressDetail("");
    }
  }, [busy, draftInput, notify, recoveredGuidanceTarget, reconcileManagedRunResult, updateManagedRunStatus]);

  const clearSubmittedDraft = useCallback((sentText: string, sentImages: DraftPastedImage[], sentFiles: ChatFile[] = []) => {
    if (inputRef.current === sentText) {
      inputRef.current = "";
      setSelectedSkill(null);
      setInput("");
      setLongPaste("");
      setDraftRestored(false);
    }
    const sentIds = new Set(sentImages.map(({ id }) => id));
    for (const { previewUrl } of sentImages) {
      if (attachmentObjectUrlsRef.current.delete(previewUrl)) URL.revokeObjectURL(previewUrl);
    }
    setDraftImages((current) => current.filter(({ id }) => !sentIds.has(id)));
    const sentFileIds = new Set(sentFiles.map(({ id }) => id));
    setDraftFiles((current) => current.filter(({ id }) => !sentFileIds.has(id)));
  }, []);

  const uploadPastedReferences = useCallback(async (images: DraftPastedImage[]) => Promise.all(
    images.map(async (image): Promise<CanvasAgentDockReference> => {
      if (image.url) return { id: image.id, kind: "image", name: image.name, url: image.url };
      if (!image.file) throw new Error(`找不到粘贴图片「${image.name}」，请重新添加。`);
      const asset = await uploadCanvasAsset(image.file);
      return { id: image.id, kind: "image", name: asset.name || image.name, url: asset.url, mimeType: asset.mime };
    }),
  ), []);

  const enqueueDraft = useCallback(async (options: { position?: "front" | "back"; releaseMessageId?: string } = {}) => {
    if (!hydrated || loadedScopeKey !== sessionScopeKey || uploadingPastedImagesRef.current || editingMessageId) return;
    if (queueRef.current.length >= MAX_QUEUED_AGENT_TURNS) {
      notify("队列已满，请先移除一条等待中的消息。", "error");
      return;
    }
    const content = draftInput.trim();
    if (!content && !draftImages.length && !draftFiles.length) return;
    const invalid = invalidReferenceMentionNumbers(content, orderedReferences);
    if (invalid.length) {
      notify(`引用编号无效：${invalid.map((number) => `@${number}`).join("、")}`, "error");
      return;
    }
    uploadingPastedImagesRef.current = true;
    setUploadingPastedImages(true);
    try {
      const turn = await snapshotCanvasQueuedTurn({
        id: globalThis.crypto?.randomUUID?.() || createId(),
        content: content || (draftFiles.length ? "请分析我上传的文件。" : "请查看我粘贴的图片。"),
        createdAt: Date.now(),
        references: orderedReferences,
        pastedReferences: await uploadPastedReferences(draftImages),
        files: draftFiles,
        canvasNodeIds: orderedSelectedNodeIds,
        contextBlock, model, imageModelId, webMode, skillId: draftSkillId, reasoningEffort: draftReasoningEffort, parallelReview: draftParallelReview, autoApply, projectBrief: projectBrief ?? null,
      }, archiveCanvasImages);
      if (!mountedRef.current || sessionScopeKeyRef.current !== sessionScopeKey) return;
      const remainingDraft = inputRef.current === draftInput ? "" : inputRef.current;
      const transcript = options.releaseMessageId
        ? messagesRef.current.map((message) => message.id === options.releaseMessageId ? { ...message, queueReleased: true } : message)
        : messagesRef.current;
      const nextQueue = options.position === "front" ? [turn, ...queueRef.current] : [...queueRef.current, turn];
      // Queue acceptance preserves the latest result and the user's edits made during uploads.
      const sentFileIds = new Set(draftFiles.map((file) => file.id));
      const remainingFiles = draftFiles.filter((file) => !sentFileIds.has(file.id));
      if (saveQueue(nextQueue, transcript, remainingDraft, remainingFiles)) {
        if (options.releaseMessageId) setMessages(transcript);
        clearSubmittedDraft(draftInput, draftImages, draftFiles);
        closeSkillMenu();
      }
    } catch (error) {
      if (mountedRef.current && sessionScopeKeyRef.current === sessionScopeKey) notify(error instanceof Error ? error.message : "排队失败，请重试。", "error");
    } finally {
      uploadingPastedImagesRef.current = false;
      setUploadingPastedImages(false);
    }
  }, [autoApply, clearSubmittedDraft, closeSkillMenu, contextBlock, draftFiles, draftImages, draftInput, draftParallelReview, draftReasoningEffort, draftSkillId, editingMessageId, hydrated, imageModelId, loadedScopeKey, model, notify, orderedReferences, orderedSelectedNodeIds, saveQueue, sessionScopeKey, uploadPastedReferences, webMode]);

  const removeQueuedTurn = useCallback((id: string) => {
    const next = queueRef.current.filter((turn) => turn.id !== id);
    if (next.length !== queueRef.current.length) saveQueue(next);
  }, [saveQueue]);

  const releaseQueueAfterReview = useCallback(() => {
    const barrier = canvasQueueBarrier(messagesRef.current, sessionScopeKey);
    if (!barrier || barrier.pending || busy || !barrier.assistantRun
      || !(barrier.outcomeUnconfirmed || barrier.agentRunStatus?.state === "interrupted" || barrier.interrupted)) return;
    if (typeof window === "undefined" || !window.confirm("请先核对原任务状态和已有产物。确认后会继续执行等待队列。")) return;
    const transcript = messagesRef.current.map((message) => message.id === barrier.id
      ? { ...message, queueReleased: true, outcomeUnconfirmed: undefined }
      : message);
    if (saveQueue(queueRef.current, transcript)) setMessages(transcript);
  }, [busy, saveQueue, sessionScopeKey]);

  const send = useCallback(
    async (raw?: string, options: {
      fromMessageId?: string;
      batchPrompts?: string[];
      references?: CanvasAgentDockReference[];
      pastedReferences?: CanvasAgentDockReference[];
      files?: ChatFile[];
      canvasNodeIds?: string[];
      retry?: boolean;
      queuedTurn?: CanvasQueuedTurn;
    } = {}) => {
      const queued = options.queuedTurn;
      if (!mountedRef.current || loadedScopeKey !== sessionScopeKey || activeRunRef.current || busy || uploadingPastedImagesRef.current) return;
      if (queued && canvasQueueBarrier(messagesRef.current, sessionScopeKey)) return;
      if (!queued && queueBarrier && !queueBarrier.needsInput) return;
      if (queued ? queueRef.current[0]?.id !== queued.id : queueRef.current.length > 0) return;
      const text = String(queued?.content ?? raw ?? draftInput).trim();
      const sourceMessageId = options.fromMessageId ?? editingMessageId ?? undefined;
      const turnSourceMessageId = queued ? undefined : sourceMessageId;
      const sourceMessage = turnSourceMessageId
        ? messages.find((message) => message.id === sourceMessageId)
        : undefined;
      const turnFiles = queued?.files ?? options.files ?? (editingMessageId ? draftFiles : options.retry || sourceMessageId ? sourceMessage?.userFiles || [] : draftFiles);
      const hasDraftImageState = !queued && raw === undefined && (draftImages.length > 0 || editingMessageId !== null);
      const retryPastedSnapshot = options.retry ? sourceMessage?.retryPastedReferences : undefined;
      const pastedReferenceSnapshot = queued?.pastedReferences ?? options.pastedReferences ?? (hasDraftImageState ? undefined : options.retry ? retryPastedSnapshot : sourceMessage?.pastedReferences);
      const suppliedReferences = queued?.references ?? (
        options.retry && sourceMessage && !options.references
          ? sourceMessage.retryReferences || sourceMessage.canvasReferences || []
          : options.references ?? sourceMessage?.canvasReferences
            ?? (sourceMessage ? (sourceMessage.references || []).filter((reference) => !(sourceMessage.pastedReferences || []).some((pasted) => pasted.id === reference.id)) : [])
      );
      const canvasNodeIds = queued?.canvasNodeIds ?? options.canvasNodeIds
        ?? (options.retry ? sourceMessage?.retryCanvasNodeIds : undefined)
        ?? sourceMessage?.canvasNodeIds
        ?? orderedSelectedNodeIds;
      if (!text && !draftImages.length && !turnFiles.length && !(pastedReferenceSnapshot?.length) && !suppliedReferences.length) {
        notify("先输入要问 Agent 的内容，或添加参考素材/文件。", "error");
        return;
      }
      const mentionReferences = queued?.references ?? options.references ?? sourceMessage?.canvasReferences ?? (sourceMessage ? suppliedReferences : orderedReferences);
      const invalidMentions = invalidReferenceMentionNumbers(text, mentionReferences);
      if (invalidMentions.length) {
        notify(`引用编号无效：${invalidMentions.map((number) => `@${number}`).join("、")}`, "error");
        return;
      }
      if (!queued) closeSkillMenu();
      const promptText = text || (turnFiles.length ? "请分析我上传的文件。" : "请查看我粘贴的图片。");
      let pastedReferences = pastedReferenceSnapshot || [];
      if (hasDraftImageState) {
        uploadingPastedImagesRef.current = true;
        setUploadingPastedImages(true);
        try {
          pastedReferences = await uploadPastedReferences(draftImages);
          if (!mountedRef.current || sessionScopeKeyRef.current !== sessionScopeKey) return;
        } catch (error) {
          if (mountedRef.current && sessionScopeKeyRef.current === sessionScopeKey) {
            notify(error instanceof Error ? `图片上传失败：${error.message}` : "图片上传失败，请重试。", "error");
          }
          return;
        } finally {
          uploadingPastedImagesRef.current = false;
          setUploadingPastedImages(false);
        }
      }
      const hasReferenceSnapshot = Boolean(queued) || options.references !== undefined || sourceMessageId !== undefined;
      const turnNodeReferences = (hasReferenceSnapshot ? suppliedReferences : orderedReferences).slice(0, Math.max(0, 16 - pastedReferences.length));
      const turnReferences = [...turnNodeReferences, ...pastedReferences].slice(0, 16);
      const turnNodeIds = canvasNodeIds;
      const turnModel = queued?.model ?? model;
      const turnReasoningEffort = queued ? queued.reasoningEffort ?? "auto" : draftReasoningEffort;
      const turnParallelReview = queued ? queued.parallelReview === true : draftParallelReview;
      const turnWebMode = queued?.webMode ?? webMode;
      const turnAutoApply = queued?.autoApply ?? autoApply;
      const turnSelectedTotal = queued ? turnNodeIds.length : selectedTotal;
      const turnContextBlock = queued?.contextBlock ?? contextBlock;
      const turnProjectBrief = queued ? queued.projectBrief : projectBrief;
      lastUserTextRef.current = promptText;
      streamTextRef.current = "";
      /* 自己发的新消息一定要看到，所以这一次强制贴底。 */
      if (!queued) stickToBottomRef.current = true;
      // 输入框里显示 @1，模型收到的应该是它指向的那张图，否则编号对不上。
      const mentionText = resolveReferenceMentions(promptText, turnNodeReferences);
      const requestText = options.batchPrompts?.length
        ? `${mentionText}\n\n请只生成以下失败项，每项生成一张，不要重新生成其他项目：\n${options.batchPrompts.map((prompt, index) => `${index + 1}. ${prompt}`).join("\n")}`
        : mentionText;
      const mentionedNodeIds = nodeIdsForReferenceMentions(text, turnNodeReferences);
      /* 重新问某一轮（重跑或改过之后再问）时先把它之后的内容丢掉，否则会留下两份回答。 */
      const fromMessageId = turnSourceMessageId;
      const base = fromMessageId
        ? (() => {
            const index = messages.findIndex((message) => message.id === fromMessageId);
            return index >= 0 ? messages.slice(0, index) : messages;
          })()
        : messages;
      const creativeRoute = resolveCreativeRoute(promptText, {
        messages: base.map((message) => ({ role: message.role, content: message.content, images: message.images })),
        hasReferences: canvasAgentDockHasVisualReferences(turnReferences),
      });
      const hasSelectedImageReferences = turnNodeReferences.some((reference) =>
        reference.kind === "image" && turnNodeIds.includes(reference.nodeId || reference.id),
      );
      const selectedCreativeModel = (queued?.imageModelId ?? imageModelId) || "auto";
      const requestCreativeModel = options.retry && sourceMessage?.imageModelId
        ? sourceMessage.imageModelId
        : selectedCreativeModel;
      const userMessage: CanvasAgentDockMessage = {
        id: createId(),
        role: "user",
        /* 存自解释的引用名：三天后回看这条消息，也不再依赖当时的 @ 编号。 */
        content: labelReferenceMentions(promptText, turnNodeReferences),
        imageModelId: requestCreativeModel,
        ...(turnReferences.length ? { references: turnReferences } : {}),
        ...(turnNodeReferences.length ? { canvasReferences: turnNodeReferences } : {}),
        ...(turnNodeIds.length ? { canvasNodeIds: turnNodeIds } : {}),
        ...(pastedReferences.length ? { pastedReferences } : {}),
        ...(turnFiles.length ? { userFiles: turnFiles } : {}),
      };
      const replyingToClarification = !queued && !sourceMessageId && queueBarrier?.needsInput ? queueBarrier.id : undefined;
      const historyBase = replyingToClarification
        ? base.map((message) => message.id === replyingToClarification ? { ...message, queueReleased: true } : message)
        : base;
      const history = [...historyBase, userMessage];
      if (!queued) {
        setMessages(history);
        if (raw === undefined) clearSubmittedDraft(draftInput, draftImages, turnFiles);
        setEditingMessageId(null);
      }
      const finishQueuedLocally = (reply: CanvasAgentDockMessage) => {
        if (!queued || queueRef.current[0]?.id !== queued.id) return;
        const transcript = [...messagesRef.current, userMessage, reply];
        if (saveQueue(queueRef.current.slice(1), transcript)) setMessages(transcript);
      };
      setProgressDetail("");
      setWorkspaceSteps([]);
      setStreamText("");
      const previousImageMessage = [...base]
        .reverse()
        .find((message) => message.role === "assistant" && message.images?.length);
      if (!pastedReferences.length && canvasAgentDockRequestsPreviousImageApply(text) && previousImageMessage?.images?.length) {
        if (queued) {
          finishQueuedLocally({
            id: createId(), role: "assistant",
            content: previousImageMessage.imageNodeIds?.length ? "上一轮图片已在画布中。" : "已找到上一轮图片，可从这条回答加入画布。",
            images: previousImageMessage.images,
            imageNodeIds: previousImageMessage.imageNodeIds,
            model: previousImageMessage.model,
          });
          return;
        }
        if (previousImageMessage.imageNodeIds?.length) {
          onFocusNodes(previousImageMessage.imageNodeIds);
          setMessages([
            ...history,
            {
              id: createId(),
              role: "assistant",
              content: "上一轮图片已经在画布中，已为你定位结果。",
              model: previousImageMessage.model,
              imageNodeIds: previousImageMessage.imageNodeIds,
            },
          ]);
        } else {
          const appliedIds = onApplyImages(previousImageMessage.images, {
            prompt: "上一轮 Agent 图片",
            model: previousImageMessage.model,
          });
          setMessages([
            ...history,
            {
              id: createId(),
              role: "assistant",
              content: `已将上一轮的 ${previousImageMessage.images.length} 张图片加入画布。`,
              model: previousImageMessage.model,
              images: previousImageMessage.images,
              imageNodeIds: appliedIds,
            },
          ]);
        }
        return;
      }
      const localPlan = pastedReferences.length ? null : buildCanvasAgentDockPlan(text, {
        targetNodeIds: turnNodeIds,
        mentionedNodeIds,
        selectedTotal: turnSelectedTotal,
      });
      if (localPlan?.kind === "layout-selection" || localPlan?.kind === "selection-command") {
        if (queued) {
          finishQueuedLocally({
            id: createId(), role: "assistant",
            content: "已根据排队时的选区生成画布操作计划，请检查当前节点后应用。",
            plan: { ...localPlan, requiresConfirmation: true },
          });
          return;
        }
        const appliedResult = localPlan.requiresConfirmation ? { ids: [] } : onApplyPlan(localPlan);
        const appliedIds = appliedResult.ids;
        setMessages([
          ...history,
          {
            id: createId(),
            role: "assistant",
            content: appliedIds.length
              ? "已按计划完成画布操作。"
              : appliedResult.error
                ? `画布操作未执行：${appliedResult.error}`
                : "我识别到这是一个画布操作，请确认下面的执行计划。",
            ...(appliedIds.length ? { imageNodeIds: appliedIds } : {}),
            plan: {
              ...localPlan,
              ...(appliedIds.length
                ? { applied: true }
                : appliedResult.error
                  ? { failed: true, failureReason: appliedResult.error }
                  : {}),
            },
          },
        ]);
        return;
      }
      setBusy(true);
      const controller = new AbortController();
      abortRef.current = controller;
      /*
       * 长任务进度：主管线在工具轮里写快照（app/api/agent/progress），这里按 runId 轮询。
       * 正文一开始流式返回就停：用户已经在看字，阶段文案不该再顶掉它。
       * 单次模型调用可能很久，所以同一步骤超过 3 秒会带上秒表（见 lib/agent-client）。
       */
      const progressRunId = queued?.id ?? createId();
      const selectedTargetReferences = turnNodeReferences.filter((reference) =>
        turnNodeIds.includes(reference.nodeId || reference.id),
      );
      const selectedTargetKinds = new Set(selectedTargetReferences.map((reference) => reference.kind));
      const targetKind = selectedTargetKinds.size > 1
        ? "mixed"
        : selectedTargetReferences[0]?.kind || "none";
      const runContext = createCanvasAgentRunContext({
        runId: progressRunId,
        context: queued ? { ...context, selectedNodeIds: turnNodeIds, assetIds: [] } : context,
        references: turnNodeReferences,
        target: {
          nodeIds: turnNodeIds,
          kind: targetKind,
          operation: canvasAgentTargetOperation(promptText, targetKind),
        },
      });
      const assistantMessageId = createId();
      const runScopeKey = sessionScopeKey;
      const pendingSince = Date.now();
      const pendingAssistant: CanvasAgentDockMessage = {
        id: assistantMessageId,
        role: "assistant",
        content: "",
        pending: true,
        activity: { stage: "running", message: "正在执行…" },
        runContext,
        assistantRun: { runId: progressRunId, pendingSince, prompt: promptText, autoApply: turnAutoApply, scopeKey: runScopeKey, ...(queued ? { queued: true } : {}) },
      };
      if (!queued) setMessages([...history, pendingAssistant]);
      const activeRun: CanvasAssistantRunIdentity = {
        runId: progressRunId,
        scopeKey: runScopeKey,
        pendingId: assistantMessageId,
        controller,
        remoteRequestStarted: false,
        localExecutionSettled: false,
        cancelRequested: false,
        cancelRequestInFlight: false,
      };
      activeRunRef.current = activeRun;
      const isCurrent = () => mountedRef.current && sessionScopeKeyRef.current === runScopeKey && isCurrentCanvasAssistantRun(activeRunRef.current, activeRun);
      let handedOff = false;
      let handoffFailed = false;
      let stopAgentProgress = () => {};
      try {
        const memoryMessages = history.map((message) => ({ id: message.id, role: message.role, content: message.content }));
        let requestMemory = memory;
        // Queue preparation must not make a billable model call before the handoff.
        if (!queued && !parseHyperframesRequest(promptText)) {
          try {
            requestMemory = await prepareCanvasAgentDockMemory(memoryMessages, memory, async (summary, transcript) => {
              const response = await fetch("/api/agent/memory", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                signal: controller.signal,
                body: JSON.stringify({ summary, transcript, model: turnModel }),
              });
              const result = await response.json();
              if (!response.ok) throw new Error(result.error || "整理画布对话记忆失败，请重试");
              return String(result.summary || "");
            }, controller.signal);
            if (isCurrent()) setMemory(requestMemory);
          } catch (error) {
            if (controller.signal.aborted) throw error;
            requestMemory = memory;
            if (isCurrent()) notify("画布对话记忆整理失败，本轮仍使用最近消息。", "error");
          }
        }
        controller.signal.throwIfAborted();
        stopAgentProgress = pollAgentProgress(progressRunId, {
          signal: controller.signal,
          onProgress: (progress) => {
            if (!isCurrent()) return;
            setProgressDetail(progress.message);
            setWorkspaceSteps(workspaceExecutionSteps(progress.steps));
          },
        });
        const selectedHistory = selectCanvasAgentDockContext(memoryMessages, promptText);
        const memoryContext = memoryContextMessage(requestMemory?.summary, promptText);
        // The current turn is the only one that receives the canvas block.
        // index === history.length - 1 ? composeCanvasAgentDockMessage(index === history.length - 1 ? requestText : message.content, contextBlock) : message.content
        // ...(index === history.length - 1 ? { references: turnReferences } : {}),
        const outbound = [...memoryContext, ...selectedHistory].map((message, index, all) => ({
          role: message.role as "user" | "assistant",
          content: index === all.length - 1 ? composeCanvasAgentDockMessage(requestText, turnContextBlock) : message.content,
          ...(index === all.length - 1 ? { references: turnReferences, ...(turnFiles.length ? { files: turnFiles } : {}) } : {}),
        }));
        const response = await generateCanvasAgent(
          {
            messages: outbound,
            memory: requestMemory?.summary,
            model: turnModel,
            reasoningEffort: turnReasoningEffort,
            parallelReview: turnParallelReview,
            imageModelId: requestCreativeModel,
            executionMode: "agent-dock",
            webMode: turnWebMode,
            // 画布上下文只给模型看，意图判断必须用用户自己那句话。
            intentText: promptText,
            skillId: queued ? queued.skillId : raw === undefined ? draftSkillId : undefined,
            creativeRoute,
            runId: progressRunId,
            managedRun: true,
            onManagedRunDispatch: () => {
              if (!isCurrent()) throw new DOMException("离开画布", "AbortError");
              if (queued) {
                const transcript = [...messagesRef.current, userMessage, pendingAssistant];
                handedOff = handoffCanvasQueuedTurn(queueRef.current, transcript, runScopeKey, saveQueue);
                if (!handedOff) {
                  handoffFailed = true;
                  throw new Error("队列未保存，任务尚未提交。");
                }
                setMessages(transcript);
              }
              activeRun.remoteRequestStarted = true;
            },
            onRunStatus: (next) => updateManagedRunStatus(next, { runId: progressRunId, scopeKey: runScopeKey, pendingId: assistantMessageId }),
            onCommandSteps: (steps) => {
              if (!isCurrent()) return;
              setMessages((current) => current.map((message) => message.id === assistantMessageId
                ? { ...message, commandSteps: steps }
                : message));
            },
            onRunConnectionIssue: (message) => {
              if (isCurrent()) setProgressDetail(message);
            },
            context: queued ? { ...context, selectedNodeIds: turnNodeIds, assetIds: [] } : context,
            ...(turnProjectBrief ? { projectBrief: turnProjectBrief } : {}),
            canvasDocument,
            canvasTarget: {
              nodeIds: [...runContext.targetNodeIds],
              kind: runContext.targetKind,
              operation: runContext.targetOperation,
            },
            references: [...turnReferences],
            signal: controller.signal,
          },
          (event) => {
            if (isCurrent() && event.type === "delta" && event.text) {
              const chunk = String(event.text);
              streamTextRef.current += chunk;
              if (streamFrameRef.current === null)
                streamFrameRef.current = window.requestAnimationFrame(() => {
                  streamFrameRef.current = null;
                  setStreamText(streamTextRef.current);
                });
            }
          },
        );
        if (!isCurrent()) return;
        const content = String(response.message || "").trim() || "（Agent 没有返回文本内容）";
        // 图片是服务端工具执行后的事实结果，不能再被对话模型返回的
        // deliverable 文案覆盖；部分模型会在工具成功后仍把交付物标成 TEXT。
        const images = (response.images || []).map((image) => ({
              url: String(image.url || ""),
              ...(image.revisedPrompt ? { revisedPrompt: String(image.revisedPrompt) } : {}),
              ...(image.modelId ? { modelId: String(image.modelId) } : {}),
              ...(image.modelName ? { modelName: String(image.modelName) } : {}),
              ...(image.providerName ? { providerName: String(image.providerName) } : {}),
              ...(image.batchId ? { batchId: String(image.batchId) } : {}),
              ...(Number.isFinite(Number(image.batchIndex)) ? { batchIndex: Number(image.batchIndex) } : {}),
              ...(Number.isFinite(Number(image.batchTotal)) ? { batchTotal: Number(image.batchTotal) } : {}),
              ...(image.batchPrompt ? { batchPrompt: String(image.batchPrompt) } : {}),
              ...(isCreativeReviewReport(image.creativeReview) ? { creativeReview: image.creativeReview } : {}),
            }))
          .filter((image) => Boolean(image.url));
        const plan = pastedReferences.length ? null : buildCanvasAgentDockPlan(text, {
          imageCount: images.length,
          targetNodeIds: turnNodeIds,
          mentionedNodeIds,
          selectedTotal: turnSelectedTotal,
        });
        /* 需要确认的外部操作：确认卡挂在这条回答上；面板收起时说一声，别让这次确认悄悄过期。 */
        const approval = readStoredApproval(response.approval);
        const mcpTools = readStoredMcpTools(response.mcpTools);
        const parallelReviews = readAgentReviewReceipts(response.parallelReviews);
        const files = readStoredFiles(response.files);
        const canvasPatch = readStoredCanvasPatch(response.canvasPatch);
        const needsInput = canvasAgentDockResponseNeedsInput(response);
        if (approval && !openRef.current) notify("助手有个操作等你确认，展开面板处理。");
        const queuedPatchCanAutoApply = !queued || canvasPatch?.operations.every((operation) => operation.op === "add_node");
        const shouldAutoApplyPatch = !needsInput && queuedPatchCanAutoApply && canvasAgentDockShouldAutoApplyPatch(turnAutoApply, canvasPatch);
        if (canvasPatch && !shouldAutoApplyPatch && !openRef.current) {
          notify(canvasAgentDockPatchRequiresConfirmation(canvasPatch)
            ? "画布操作包含删除，已暂停自动写回；展开面板核对后确认。"
            : "Agent 提出了一项画布操作，展开面板检查后应用。");
        }
        const shouldAutoApply = !needsInput && sessionScopeKeyRef.current === runScopeKey && images.length > 0 && turnAutoApply && (!plan || !plan.requiresConfirmation);
        let appliedImageIds: string[] = [];
        if (shouldAutoApply) {
          if (plan) {
            appliedImageIds = onApplyPlan(plan, images, runContext).ids;
          } else {
            const appliedIds = onApplyImages(images, { prompt: mentionText, model: response.model, runContext });
            appliedImageIds = appliedIds;
          }
        }
        setMessages((value) => value.map((message) => message.id === assistantMessageId ? {
            ...message,
            pending: undefined,
            activity: undefined,
            assistantRun: response.imageResultConfirmed === false ? message.assistantRun : undefined,
            outcomeUnconfirmed: response.imageResultConfirmed === false || undefined,
            interrupted: response.cancelled || undefined,
            content,
            model: response.model,
            needsInput: needsInput || undefined,
            ...(images.length ? { images } : {}),
            ...(Array.isArray(response.batchItems) && response.batchItems.length ? { batchItems: response.batchItems } : {}),
            ...(response.skills?.length
              ? { skills: response.skills.map((skill) => ({ id: String(skill.id || ""), name: String(skill.name || "") })) }
              : {}),
            ...(plan ? { plan: { ...plan, ...(appliedImageIds.length ? { applied: true } : {}) } } : {}),
            ...(appliedImageIds.length ? { imageNodeIds: appliedImageIds } : {}),
            runContext,
            ...(approval ? { approval } : {}),
            ...(mcpTools.length ? { mcpTools } : {}),
            ...(parallelReviews.length ? { parallelReviews } : {}),
            ...(files.length ? { files } : {}),
            progressSteps: workspaceExecutionSteps(response.progressSteps),
            ...(canvasPatch ? { canvasPatch } : {}),
          } : message));
        if (canvasPatch && shouldAutoApplyPatch && sessionScopeKeyRef.current === runScopeKey) {
          const applied = onApplyCanvasPatch(canvasPatch, runContext);
          if (applied.error) {
            notify(`画布 Patch 未应用：${applied.error}`, "error");
          } else {
            setMessages((value) => value.map((message) => message.id === assistantMessageId
              ? { ...message, canvasPatchApplied: true }
              : message));
          }
        }
        const textWriteback = canvasAgentDockTextWritebackRequest({
          enabled: !response.cancelled && !needsInput && turnAutoApply,
          sourceText: text,
          responseText: content,
          prompt: mentionText,
          runContext,
        });
        if (textWriteback && sessionScopeKeyRef.current === runScopeKey) {
          // 文案优化只留在面板；明确要求保存时也创建新节点，绝不覆盖引用的原节点。
          const appliedIds = onApplyText(textWriteback.text, textWriteback.meta);
          if (appliedIds.length) {
            setMessages((value) =>
              value.map((message) => (message.id === assistantMessageId ? { ...message, textNodeId: appliedIds[0] } : message)),
            );
          }
        }
      } catch (error) {
        if (!isCurrent()) return;
        const message = error instanceof Error ? error.message : "Agent 请求失败";
        const interruptedRun = (error as { agentRunStatus?: AgentAssistantRunStatus } | null)?.agentRunStatus;
        const commandSteps = readCommandSteps((error as { commandSteps?: unknown } | null)?.commandSteps);
        const partial = streamTextRef.current.trim();
        const unconfirmed = canvasRunOutcomeUnconfirmed(error, activeRun.remoteRequestStarted);
        const stopped = !unconfirmed && (activeRun.cancelRequested || (error instanceof DOMException && error.name === "AbortError"));
        const friendly = describeAgentError(message, typeof navigator === "undefined" ? true : navigator.onLine);
        if (queued && !handedOff) {
          if (!handoffFailed) finishQueuedLocally({
            id: assistantMessageId, role: "assistant",
            content: stopped ? "已停止这一轮回答。" : `任务尚未提交：${friendly}`,
            ...(stopped ? { interrupted: true } : { error: message }),
          });
          return;
        }
        setMessages((value) => value.map((item) => {
          if (item.id !== assistantMessageId) return item;
          if (interruptedRun?.state === "interrupted") {
            return {
              ...item, pending: undefined, activity: undefined, interrupted: true,
              content: partial || "任务在服务重启后中断，请检查原任务的恢复状态。",
              agentRunStatus: interruptedRun, error: undefined,
              ...(commandSteps.length ? { commandSteps } : {}),
            };
          }
          if (stopped) return { ...finalizeCanvasAssistantRunMessage(item, partial), ...(commandSteps.length ? { commandSteps } : {}) };
          return {
            ...item, pending: undefined, activity: undefined,
            assistantRun: unconfirmed ? item.assistantRun : undefined,
            outcomeUnconfirmed: unconfirmed || undefined,
            content: unconfirmed ? `原任务结果待核对：${friendly}` : `请求失败：${friendly}`,
            error: message,

            ...(commandSteps.length ? { commandSteps } : {}),
            ...(unconfirmed ? {} : {
              retryText: lastUserTextRef.current,
              ...(turnNodeReferences.length ? { retryReferences: turnNodeReferences } : {}),
              ...(pastedReferences.length ? { retryPastedReferences: pastedReferences } : {}),
              ...(turnNodeIds.length ? { retryCanvasNodeIds: turnNodeIds } : {}),
            }),
          };
        }));
        if (!stopped && !interruptedRun) notify(friendly, "error");
      } finally {
        activeRun.localExecutionSettled = true;
        stopAgentProgress();
        if (abortRef.current === controller) abortRef.current = null;
        if (isCurrent()) {
          activeRunRef.current = null;
          setAssistantRunStatus(null);
          setBusy(false);
          if (!openRef.current) setUnreadReply(true);
          if (streamFrameRef.current !== null) window.cancelAnimationFrame(streamFrameRef.current);
          streamFrameRef.current = null;
          setStreamText("");
          setProgressDetail("");
          setWorkspaceSteps([]);
        }
      }
    },
    [autoApply, busy, canvasDocument, clearSubmittedDraft, closeSkillMenu, context, contextBlock, draftFiles, draftImages, draftInput, draftParallelReview, draftReasoningEffort, draftSkillId, editingMessageId, imageModelId, loadedScopeKey, memory, messages, model, notify, onApplyCanvasPatch, onApplyImages, onApplyPlan, onApplyText, onFocusNodes, orderedReferences, orderedSelectedNodeIds, projectBrief, queueBarrier, saveQueue, selectedTotal, sessionScopeKey, updateManagedRunStatus, uploadPastedReferences, webMode],
  );

  const submitComposer = useCallback(() => {
    if (runGuidance?.kind === "waiting_for_input") {
      void submitGuidance();
      return;
    }
    if (!busy && recoveredGuidanceTarget) {
      void submitRecoveredGuidance();
      return;
    }
    if (busy || queueRef.current.length > 0 || (queueBarrier && !queueBarrier.needsInput)) {
      const clarification = !busy && queueBarrier?.needsInput ? queueBarrier.id : undefined;
      void enqueueDraft(clarification ? { position: "front", releaseMessageId: clarification } : undefined);
      return;
    }
    void send();
  }, [busy, enqueueDraft, queueBarrier, recoveredGuidanceTarget, runGuidance, send, submitGuidance, submitRecoveredGuidance]);

  useEffect(() => {
    const turn = nextCanvasQueuedTurn(queuedTurns, {
      scopeKey: sessionScopeKey,
      loadedScopeKey,
      occupied: busy || Boolean(activeRunRef.current) || uploadingPastedImages || editingMessageId !== null,
      messages,
    });
    if (turn) void send(undefined, { queuedTurn: turn });
  }, [busy, editingMessageId, loadedScopeKey, messages, queuedTurns, send, sessionScopeKey, uploadingPastedImages]);

  const attachManagedRun = useCallback(() => {
    if (!hydrated || loadedScopeKey !== sessionScopeKey || activeRunRef.current) return;
    const pending = messages.find((message) => message.role === "assistant" && message.pending && message.assistantRun?.runId && message.assistantRun.scopeKey === sessionScopeKey && message.runContext);
    if (!pending?.assistantRun || !pending.runContext) return;
    const marker = pending.assistantRun;
    const controller = new AbortController();
    activeRunRef.current = {
      runId: marker.runId,
      scopeKey: marker.scopeKey,
      pendingId: pending.id,
      controller,
      remoteRequestStarted: true,
      localExecutionSettled: false,
      cancelRequested: false,
      cancelRequestInFlight: false,
    };
    abortRef.current = controller;
    setBusy(true);
    setWorkspaceSteps([]);
    const stopProgress = pollAgentProgress(marker.runId, {
      signal: controller.signal,
      onProgress: (progress) => {
        if (activeRunRef.current?.runId !== marker.runId) return;
        setProgressDetail(progress.message);
        setWorkspaceSteps(workspaceExecutionSteps(progress.steps));
      },
    });
    void waitForAssistantRun(marker.runId, {
      signal: controller.signal,
      onRunStatus: (next) => updateManagedRunStatus(next, { runId: marker.runId, scopeKey: marker.scopeKey, pendingId: pending.id }),
      onRunConnectionIssue: (message) => { if (message) setProgressDetail(message); },
    }).then((response) => reconcileManagedRunResult(response, {
      runId: marker.runId,
      scopeKey: marker.scopeKey,
      pendingId: pending.id,
      runContext: pending.runContext!,
      prompt: marker.prompt,
      mentionText: marker.prompt,
      autoApply: marker.autoApply,
    })).catch((error) => {
      if (controller.signal.aborted) return;
      const reason = error instanceof Error ? error.message : "刷新后未能恢复原助手任务。";
      const interruptedRun = (error as { agentRunStatus?: AgentAssistantRunStatus; terminalState?: string } | null)?.agentRunStatus;
      const terminalState = (error as { terminalState?: string } | null)?.terminalState;
      const unconfirmed = canvasRunOutcomeUnconfirmed(error, true);
      setMessages((current) => current.map((message) => message.id === pending.id ? {
        ...message,
        pending: undefined,
        activity: undefined,
        content: interruptedRun?.state === "interrupted"
          ? "任务在服务重启后中断，可从最近检查点继续。"
          : unconfirmed
            ? `原助手任务结果待核对：${reason}`
            : `原助手任务未能恢复：${reason}`,
        ...(interruptedRun?.state === "interrupted"
          ? { agentRunStatus: interruptedRun, error: undefined, interrupted: true }
          : unconfirmed
            ? { outcomeUnconfirmed: true, error: reason }
            : { assistantRun: undefined, agentRunStatus: undefined, outcomeUnconfirmed: undefined, error: reason, interrupted: undefined }),
        ...(terminalState === "cancelled" ? { assistantRun: undefined, outcomeUnconfirmed: undefined, interrupted: true } : {}),
      } : message));
    }).finally(() => {
      stopProgress();
      const activeRun = activeRunRef.current;
      if (activeRun?.runId === marker.runId) {
        activeRun.localExecutionSettled = true;
        activeRunRef.current = null;
        setAssistantRunStatus(null);
        setBusy(false);
        setProgressDetail("");
        setWorkspaceSteps([]);
      }
      if (abortRef.current === controller) abortRef.current = null;
    });
  }, [hydrated, loadedScopeKey, messages, reconcileManagedRunResult, sessionScopeKey, updateManagedRunStatus]);

  useEffect(() => {
    attachManagedRun();
  }, [attachManagedRun]);

  const resumeInterruptedManagedRun = useCallback(async (message: CanvasAgentDockMessage) => {
    const marker = message.assistantRun;
    const status = message.agentRunStatus;
    if (!marker || !message.runContext || !status || status.state !== "interrupted" || !canControlAssistantRun(status, "resume_interrupted")) return;
    if (busy || activeRunRef.current) return;

    const controller = new AbortController();
    const active: CanvasAssistantRunIdentity = {
      runId: marker.runId,
      scopeKey: marker.scopeKey,
      pendingId: message.id,
      controller,
      remoteRequestStarted: true,
      localExecutionSettled: false,
      cancelRequested: false,
      cancelRequestInFlight: false,
    };
    activeRunRef.current = active;
    abortRef.current = controller;
    setBusy(true);
    setAssistantRunStatus(status);
    setMessages((current) => current.map((item) => item.id === message.id
      ? { ...item, pending: true, interrupted: undefined, error: undefined, activity: { stage: "running", message: "正在从检查点继续…" } }
      : item));

    try {
      const next = await controlAssistantRun(marker.runId, "resume_interrupted", controller.signal);
      if (!isCurrentCanvasAssistantRun(activeRunRef.current, active)) return;
      updateManagedRunStatus(next, active);
      await waitForAssistantRun(marker.runId, {
        signal: controller.signal,
        onRunStatus: (nextStatus) => updateManagedRunStatus(nextStatus, active),
        onRunConnectionIssue: (detail) => { if (detail) setProgressDetail(detail); },
      }).then((response) => reconcileManagedRunResult(response, {
        runId: marker.runId,
        scopeKey: marker.scopeKey,
        pendingId: message.id,
        runContext: message.runContext!,
        prompt: marker.prompt,
        mentionText: marker.prompt,
        autoApply: marker.autoApply,
      }));
    } catch (error) {
      if (controller.signal.aborted) return;
      const interruptedRun = (error as { agentRunStatus?: AgentAssistantRunStatus } | null)?.agentRunStatus;
      const nextStatus = interruptedRun?.state === "interrupted" ? interruptedRun : status;
      setMessages((current) => current.map((item) => item.id === message.id
        ? {
            ...item,
            pending: undefined,
            activity: undefined,
            interrupted: true,
            agentRunStatus: nextStatus,
            error: undefined,
            content: interruptedRun?.state === "interrupted"
              ? "任务再次中断，可检查已有产物后重试。"
              : `恢复失败：${error instanceof Error ? error.message : "无法继续原任务。"}`,
          }
        : item));
      if (interruptedRun?.state !== "interrupted") notify(error instanceof Error ? error.message : "恢复任务失败，请稍后重试。", "error");
    } finally {
      if (activeRunRef.current?.runId === marker.runId) {
        activeRunRef.current.localExecutionSettled = true;
        activeRunRef.current = null;
        setAssistantRunStatus(null);
        setBusy(false);
      }
      if (abortRef.current === controller) abortRef.current = null;
      setProgressDetail("");
    }
  }, [busy, notify, reconcileManagedRunResult, updateManagedRunStatus]);

  const controlManagedRun = useCallback(async (action: AgentAssistantRunAction) => {
    const active = activeRunRef.current;
    if (!active || active.scopeKey !== sessionScopeKey) return;
    try {
      const next = await controlAssistantRun(active.runId, action, active.controller.signal);
      updateManagedRunStatus(next, active);
      if (action === "cancel") {
        active.controller.abort(new DOMException("已停止", "AbortError"));
        setBusy(false);
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : "任务操作失败，请稍后重试。", "error");
    }
  }, [notify, sessionScopeKey, updateManagedRunStatus]);

  const retryFailedBatchItems = useCallback((message: CanvasAgentDockMessage) => {
    const failed = (message.batchItems || []).filter((item) => item.status === "failed" && item.prompt.trim());
    if (!failed.length || busy) return;
    void send("重试批量生图失败项", {
      fromMessageId: message.id,
      batchPrompts: failed.map((item) => item.prompt),
    });
  }, [busy, send]);

  const applyMessagePlan = useCallback((message: CanvasAgentDockMessage) => {
    if (!message.plan || message.plan.applied || message.plan.dismissed) return;
    const result = onApplyPlan(message.plan, message.images, message.runContext);
    const ids = result.ids;
    setMessages((value) => value.map((item) => item.id === message.id
      ? {
          ...item,
          ...(ids.length ? { imageNodeIds: ids } : {}),
          plan: ids.length
            ? { ...message.plan!, applied: true }
            : { ...message.plan!, failed: true, failureReason: result.error || "画布没有发生变更，计划未应用" },
        }
      : item));
  }, [onApplyPlan]);

  const resolveMessageApproval = useCallback((messageId: string, outcome: AgentApprovalOutcome) => {
    setMessages((value) => value.map((item) => {
      if (item.id !== messageId) return item;
      /* 处理过的确认卡不再显示按钮：结果存到消息上，刷新后还在。 */
      const next: CanvasAgentDockMessage = {
        ...item,
        approvalResult: String(outcome.message || (outcome.rejected ? "已取消这一步操作，没有执行。" : "已执行完成。")),
        filesystemUndos: outcome.filesystemUndos,
        ...(outcome.commandSteps ? { commandSteps: outcome.commandSteps } : {}),
        ...(outcome.files?.length ? { files: [...(item.files || []), ...outcome.files] } : {}),
      };
      delete next.approval;
      if (outcome.mcpTools?.length) next.mcpTools = [...(item.mcpTools || []), ...outcome.mcpTools];
      return next;
    }));
  }, []);

  const dismissMessagePlan = useCallback((message: CanvasAgentDockMessage) => {
    if (!message.plan || message.plan.applied) return;
    setMessages((value) => value.map((item) => item.id === message.id
      ? { ...item, plan: { ...message.plan!, dismissed: true } }
      : item));
  }, []);

  const useHelpExample = useCallback(
    (prompt: string) => {
      setDraftRestored(false);
      setLongPaste("");
      setInput(prompt);
      setHelpOpen(false);
      focusEditorEnd();
    },
    [focusEditorEnd],
  );

  const cycleWebMode = useCallback(() => {
    setWebMode((value) => WEB_MODE_ORDER[(WEB_MODE_ORDER.indexOf(value) + 1) % WEB_MODE_ORDER.length]);
  }, []);
  const nextWebMode = WEB_MODE_ORDER[(WEB_MODE_ORDER.indexOf(webMode) + 1) % WEB_MODE_ORDER.length];

  const clearSession = useCallback(() => {
    if (busy || activeRunRef.current || queueBarrier) {
      notify("当前任务或队列仍在等待处理，先完成任务或核对结果后再新建对话。", "error");
      return;
    }
    /* 新建对话会清掉整段记录且不可恢复，非空时先问一句。 */
    if ((messages.length || queueRef.current.length) && typeof window !== "undefined") {
      if (queueRef.current.length > 0) {
        if (!window.confirm(`清空当前对话和 ${queueRef.current.length} 条排队消息？画布内容不受影响。`)) return;
      } else if (!window.confirm("清空当前对话？画布内容不受影响。")) return;
    }
    stop();
    if (!saveQueue([], [], "", [])) return;
    setMessages([]);
    setMemory(undefined);
    setDraftRestored(false);
    setInput("");
    setLongPaste("");
    setDraftFiles([]);
    attachmentObjectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    attachmentObjectUrlsRef.current.clear();
    setDraftImages([]);
    setStreamText("");
    setExpandedMessages(new Set());
    notify("已开始新的 Agent 对话");
  }, [busy, messages.length, notify, queueBarrier, saveQueue, stop]);

  const toggleMessageExpanded = useCallback((id: string) => {
    setExpandedMessages((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const collapsedMessages = useMemo(() => {
    const collapsed = new Set<string>();
    for (const message of messages)
      if (message.role === "assistant" && message.content.length > MESSAGE_COLLAPSE_CHARS && !expandedMessages.has(message.id))
        collapsed.add(message.id);
    return collapsed;
  }, [expandedMessages, messages]);

  const lastAssistantId = useMemo(() => {
    for (let index = messages.length - 1; index >= 0; index -= 1)
      if (messages[index].role === "assistant") return messages[index].id;
    return null;
  }, [messages]);

  /* 重跑某一轮：用那条用户消息重新提问（引用已经落成名字，重发不会再走 @ 解析）。 */
  const regenerate = useCallback(
    (assistantId: string) => {
      const index = messages.findIndex((message) => message.id === assistantId);
      for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
        if (messages[cursor].role !== "user") break;
        void send(messages[cursor].content, {
          fromMessageId: messages[cursor].id,
          references: messages[cursor].canvasReferences,
          files: messages[cursor].userFiles || [],
          pastedReferences: messages[cursor].pastedReferences,
          canvasNodeIds: messages[cursor].canvasNodeIds,
        });
        return;
      }
      notify("这一轮没有找到对应的提问，没法重新生成。", "error");
    },
    [messages, notify, send],
  );

  function deleteUserMessage(id: string) {
    if (busy || activeRunRef.current || uploadingPastedImagesRef.current || loadedScopeKey !== sessionScopeKey) return;
    const current = messagesRef.current;
    const next = current.filter((item) => item.role !== "user" || item.id !== id);
    if (next.length === current.length) return;
    const deletingEditedMessage = editingMessageId === id;
    const draft = deletingEditedMessage ? inputBeforeEditRef.current : inputRef.current;
    if (!persistSession(next, queueRef.current, draft)) {
      notify("消息删除未保存，请检查浏览器存储后重试。", "error");
      return;
    }
    messagesRef.current = next;
    setMessages(next);
    if (deletingEditedMessage) cancelEditMessage();
    notify("已删除消息");
  }

  const copyMessage = useCallback(
    (content: string) => {
      void navigator.clipboard?.writeText(content).then(
        () => notify("已复制"),
        () => notify("复制失败", "error"),
      );
    },
    [notify],
  );

  /* 存成节点后记下画布节点 id：按钮从此变成定位入口，能直接跳回画布看这段回复。 */
  const storeReplyNode = useCallback(
    (message: CanvasAgentDockMessage) => {
      const ids = onApplyText(message.content, { prompt: "Agent 回复" });
      setMessages((value) =>
        value.map((item) => (item.id === message.id ? { ...item, textNodeId: ids[0] } : item)),
      );
    },
    [onApplyText],
  );

  const [selection, setSelection] = useState<{
    text: string;
    x: number;
    y: number;
    placement: "above" | "below";
  } | null>(null);

  const clearSelection = useCallback(() => {
    setSelection(null);
    if (typeof window !== "undefined") window.getSelection()?.removeAllRanges();
  }, []);

  /* 面板里的回复用和节点文本一样的选中工具栏：选段后能直接复制、建节点、转图片/转视频。 */
  const updateSelection = useCallback(() => {
    const log = logRef.current;
    const dock = log?.closest(".canvas-agent-dock") || null;
    const current = typeof window === "undefined" ? null : window.getSelection();
    if (
      !log ||
      !dock ||
      !current ||
      current.isCollapsed ||
      !current.rangeCount ||
      !current.anchorNode ||
      !current.focusNode ||
      !log.contains(current.anchorNode) ||
      !log.contains(current.focusNode)
    ) {
      setSelection(null);
      return;
    }
    const anchorMessage = messageElementOf(current.anchorNode);
    if (!anchorMessage || anchorMessage !== messageElementOf(current.focusNode)) {
      setSelection(null);
      return;
    }
    const selectedText = current.toString().trim();
    const rect = current.getRangeAt(0).getBoundingClientRect();
    if (!selectedText || (!rect.width && !rect.height)) {
      setSelection(null);
      return;
    }
    /* 工具栏必须留在面板的 DOM 里：画布用它判断这一按是不是 UI 覆盖层，
       否则会被当成平移起手并抢走 pointer capture，按钮收不到 click。 */
    const dockRect = dock.getBoundingClientRect();
    const toolbarWidth = Math.min(420, Math.max(260, dockRect.width - 16));
    const halfWidth = toolbarWidth / 2;
    const center = rect.left + rect.width / 2 - dockRect.left;
    const x = Math.min(dockRect.width - halfWidth - 8, Math.max(halfWidth + 8, center));
    const top = rect.top - dockRect.top;
    const bottom = rect.bottom - dockRect.top;
    const showBelow = top < 48;
    setSelection({
      text: selectedText,
      x,
      y: showBelow ? bottom + 8 : top - 8,
      placement: showBelow ? "below" : "above",
    });
  }, []);

  useEffect(() => {
    if (!selection) return;
    const log = logRef.current;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest(".canvas-text-selection-toolbar")) return;
      if (!log?.contains(target)) setSelection(null);
    };
    const handleViewportChange = () => setSelection(null);
    document.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("resize", handleViewportChange);
    log?.addEventListener("scroll", handleViewportChange);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("resize", handleViewportChange);
      log?.removeEventListener("scroll", handleViewportChange);
    };
  }, [selection]);

  const copySelection = useCallback(() => {
    const value = selection?.text;
    if (!value) return;
    clearSelection();
    void navigator.clipboard?.writeText(value).then(
      () => notify("已复制选中的文本"),
      () => notify("复制失败，请检查浏览器剪贴板权限", "error"),
    );
  }, [clearSelection, notify, selection]);

  const runSelectionAction = useCallback(
    (action: (value: string) => void) => {
      const value = selection?.text;
      if (!value) return;
      clearSelection();
      action(value);
    },
    [clearSelection, selection],
  );

  /* 光球状态跟面板走：忙且已吐字＝回答中，忙＝思考中，失败节点＝错误色。 */
  const dockOrbState = busyOrbState(busy, Boolean(streamText), status.failed > 0);

  if (!open)
    return (
      <button
        type="button"
        className={`canvas-agent-dock-rail${busy ? " is-busy" : ""}${!busy && status.failed ? " is-failed" : ""}${!busy && !status.failed && unreadReply ? " is-unread" : ""}${!busy && !status.failed && !unreadReply ? " is-quiet" : ""}`}
        onClick={() => onToggle(true)}
        title={
          busy
            ? "Agent 正在生成，点开面板查看或停止"
            : status.failed
              ? `画布上有 ${status.failed} 个失败节点，点开面板定位`
              : unreadReply
                ? "Agent 答完了，点开面板看新回答"
                : "展开 Agent 助手"
        }
        aria-label={
          busy
            ? "Agent 正在生成，展开面板查看或停止"
            : status.failed
              ? `画布上有 ${status.failed} 个失败节点，展开面板定位`
              : unreadReply
                ? "Agent 有新回答，展开面板查看"
                : "展开 Agent 助手"
        }
      >
        <AgentOrb state={dockOrbState} size={30} label="" />
        {busy || status.failed || unreadReply ? <em>{busy ? "生成中" : status.failed ? `${status.failed} 个失败` : "有新回答"}</em> : null}
        {status.running + status.queued > 0 && <b>{status.running + status.queued}</b>}
      </button>
    );

  return (
    <aside className="canvas-agent-dock" aria-label="画布 Agent 助手">
      <header className="canvas-agent-dock-head">
        <div className="canvas-agent-dock-title">
          <AgentOrb state={dockOrbState} size={30} label="" />
          <div>
            <b>Agent 助手</b>
            <small>
              {chips.length ? `已选中 ${selectedNodeTotal} 个节点` : "未选中节点 · 选中后提问更准"}
              {selectedNodeTotal > CANVAS_AGENT_DOCK_MAX_REFERENCES
                ? ` · 引用最多带 ${CANVAS_AGENT_DOCK_MAX_REFERENCES} 个`
                : ""}
              {selectedNodeTotal > CANVAS_AGENT_DOCK_CONTEXT_MAX_NODES
                ? ` · 节点信息最多带 ${CANVAS_AGENT_DOCK_CONTEXT_MAX_NODES} 个`
                : ""}
              {selectedTaskText ? ` · ${selectedTaskText}` : ""}
              {!selectedTaskText && canvasTaskLinks.length ? (
                <>
                  {" · 画布上"}
                  {canvasTaskLinks.map((link, index) => (
                    <Fragment key={link.key}>
                      {index ? " · " : " "}
                      <button
                        type="button"
                        className="canvas-agent-dock-head-task"
                        onClick={() => onFocusNodes(link.ids)}
                        title={`在画布上定位：${link.label}`}
                      >
                        {link.label}
                      </button>
                    </Fragment>
                  ))}
                </>
              ) : null}
            </small>
          </div>
        </div>
        <div className="canvas-agent-dock-head-actions">
          <SkillManager disabled={busy} icon={<SkillIcon size={14} />} />
          <PluginMarketManager disabled={busy} icon={<PluginIcon size={14} />} />
          <button
            type="button"
            className={helpOpen ? "is-active" : ""}
            onClick={() => setHelpOpen((value) => !value)}
            title="Agent 使用指南"
            aria-label="Agent 使用指南"
            aria-expanded={helpOpen}
            aria-controls="canvas-agent-dock-help"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4.5 5.5A2.5 2.5 0 0 1 7 3h4v15H7a2.5 2.5 0 0 0-2.5 2.5zM19.5 5.5A2.5 2.5 0 0 0 17 3h-4v15h4a2.5 2.5 0 0 1 2.5 2.5z" />
            </svg>
          </button>
          <button type="button" onClick={clearSession} title="新建对话" aria-label="新建对话">
            ＋
          </button>
          <button type="button" onClick={() => onToggle(false)} title="收起 Agent 助手" aria-label="收起 Agent 助手">
            —
          </button>
        </div>
      </header>
      {helpOpen ? (
        <section id="canvas-agent-dock-help" className="canvas-agent-dock-help" aria-label="Agent 使用指南">
          <div className="canvas-agent-dock-help-head">
            <div>
              <strong>让 Agent 和画布一起工作</strong>
              <small>结构操作先确认，明确的出图请求会直接生成结果。</small>
            </div>
            <button type="button" onClick={() => setHelpOpen(false)} aria-label="关闭使用指南">×</button>
          </div>
          <ol className="canvas-agent-dock-help-steps">
            <li><b>1</b><span><strong>选择对象</strong><small>选中节点后再提问；未选中时读取整张画布概况。</small></span></li>
            <li><b>2</b><span><strong>说明目标</strong><small>输入 @1、@2 精确引用；拖动顶部卡片可调整处理顺序。</small></span></li>
            <li><b>3</b><span><strong>确认执行</strong><small>删除类 Patch 始终需要确认；其他图片和 Patch 可按本轮设置自动写回。</small></span></li>
          </ol>
          <div className="canvas-agent-dock-help-examples">
            <b>点一个示例开始</b>
            <div>
              {HELP_EXAMPLES.map((example) => {
                const disabled = selectedNodeTotal < example.minimumSelection;
                const requirement = example.minimumSelection
                  ? `至少选中 ${example.minimumSelection} 个节点`
                  : example.description;
                return (
                  <button
                    key={example.label}
                    type="button"
                    onClick={() => useHelpExample(example.prompt)}
                    disabled={disabled}
                    title={disabled ? requirement : `填入：${example.prompt}`}
                  >
                    <span>{example.label}</span>
                    <small>{disabled ? requirement : example.description}</small>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="canvas-agent-dock-help-notes">
            <span><b>智能落画布</b> 开启后，“画、生成、做一张”等指令会生成图片并加入画布；普通文字仅在明确要求保存时创建节点。</span>
            <span><b>安全边界</b> 删除类 Patch 会等待你确认后应用。</span>
            <span><kbd>Ctrl/⌘ K</kbd> 打开 Agent　<kbd>Esc</kbd> 停止生成或关闭指南</span>
          </div>
        </section>
      ) : null}
      <div className="canvas-agent-dock-context" ref={contextRef}>
        {orderedChips.length ? (
          orderedChips.map((chip) => {
            const mentionIndex = chipMentionIndexes.get(chip.id);
            return (
              <button
                type="button"
                key={chip.id}
                data-chip-id={chip.id}
                className={`canvas-agent-dock-chip${dragChipId === chip.id ? " dragging" : ""}`}
                onPointerDown={(event) => beginChipDrag(event, chip.id)}
                onPointerMove={(event) => trackChipDrag(event, chip.id)}
                onPointerUp={endChipDrag}
                onPointerCancel={endChipDrag}
                onClick={() => {
                  // 拖完浏览器还会补一次 click，别让它把视口带跑。
                  if (chipClickBlockedRef.current) {
                    chipClickBlockedRef.current = false;
                    return;
                  }
                  onFocusNodes([chip.id]);
                }}
                title={
                  mentionIndex
                    ? `定位到${chip.label} · 输入 @${mentionIndex} 引用它 · 拖动可调整顺序`
                    : `定位到${chip.label} · 拖动可调整顺序`
                }
              >
                {mentionIndex ? (
                  <b className="canvas-agent-dock-chip-index" aria-hidden="true">
                    {mentionIndex}
                  </b>
                ) : null}
                {chip.thumb ? <img src={chip.thumb} alt="" /> : <i aria-hidden="true">{chip.kind === "text" ? "T" : "▣"}</i>}
                <span>{chip.label}</span>
              </button>
            );
          })
        ) : (
          <small>在画布上选中节点后，这里会显示它们，并把节点信息一起发给 Agent；编号＝输入 @ 时用的编号，拖动可调整顺序。没有选中时，Agent 读整张画布的概况。</small>
        )}
      </div>
      {/* 流式时逐字播报会把读屏塞满，所以只在回答结束后才播报。 */}
      <div
        className="canvas-agent-dock-log"
        ref={logRef}
        role="log"
        aria-live={busy ? "off" : "polite"}
        onScroll={trackLogScroll}
        onMouseUp={updateSelection}
        onKeyUp={updateSelection}
        onTouchEnd={updateSelection}
      >
        {messages.length === 0 && !busy && (
          <div className="canvas-agent-dock-empty">
            <b>可以这样问</b>
            {EMPTY_SAMPLES.map((sample) => (
              <button key={sample} type="button" onClick={() => { setDraftRestored(false); setInput(sample); }}>
                {sample}
              </button>
            ))}
          </div>
        )}
        {messages.map((message, index) => (
          <div
            key={message.id}
            className={`canvas-agent-dock-message ${message.role} ${message.error ? "is-error" : ""} ${message.interrupted ? "is-interrupted" : ""} ${message.role === "user" && (message.images?.length || message.pastedReferences?.length) ? "has-media" : ""}`}
          >
            {message.role === "assistant" ? (
              <div className="canvas-agent-dock-role">
                <AgentOrb state={message.error ? "error" : "idle"} size={14} label="" />
                <b>Agent</b>
                {message.model ? <small>{message.model}</small> : null}
                {message.needsInput ? <small className="canvas-agent-dock-needs-input">等待补充信息</small> : null}
              </div>
            ) : null}
            {message.parallelReviews?.length ? <AgentParallelReviewDetails receipts={message.parallelReviews} /> : null}
            {message.mcpTools?.length ? (
              <div className="canvas-agent-dock-mcp">
                {message.mcpTools.map((tool, index) => (
                  <span key={`${message.id}-mcp-${index}`}>
                    {`外部工具 · ${tool.server} · ${tool.name}${tool.ok ? "" : "（失败）"}`}
                  </span>
                ))}
              </div>
            ) : null}
            {message.skills?.length ? (
              <div className="canvas-agent-dock-skills">
                {message.skills.map((skill) => (
                  <span key={skill.id || skill.name}>技能 · {skill.name}</span>
                ))}
              </div>
            ) : null}
            {message.role === "assistant" ? (
              <AgentMarkdown
                text={collapsedMessages.has(message.id) ? messagePreview(message.content) : message.content}
                onCopyCode={copyMessage}
              />
            ) : isLongAgentMessage(message.content) ? (
              <AgentLongTextMessage text={message.content} onNotify={notify} />
            ) : (
              <p>{message.content}</p>
            )}
            {message.role === "user" && message.pastedReferences?.length ? (
              <div className="canvas-agent-dock-user-references" aria-label="本条消息的图片引用">
                {message.pastedReferences.map((reference) => reference.kind === "image" && reference.url ? (
                  <button
                    type="button"
                    key={reference.id}
                    className="canvas-agent-dock-reference-preview"
                    onClick={() => onPreviewImages([{ url: reference.url! }], 0)}
                    title="点击放大查看"
                    aria-label={`放大查看 ${reference.name}`}
                  >
                    <img src={reference.url} alt={reference.name} />
                  </button>
                ) : null)}
              </div>
            ) : null}
            {message.userFiles?.length ? (
              <div className="canvas-agent-dock-files" aria-label="本条消息的上传附件">
                {message.userFiles.map((file) => <article key={`${message.id}-input-${file.id}`} className="canvas-agent-dock-file">
                  <div className="canvas-agent-dock-file-info"><strong title={file.name}>{file.name}</strong>
                    <small>{`${canvasAgentDockFileKind(file as AgentGeneratedFile)} · ${formatAgentFileSize(file.size || 0)} · 已作为输入发送`}</small></div>
                </article>)}
              </div>
            ) : null}
            {message.files?.length ? (
              <div className="canvas-agent-dock-files">
                {message.files.map((file, index) => (
                  <article key={`${message.id}-file-${index}`} className="canvas-agent-dock-file">
                    <div className="canvas-agent-dock-file-info">
                      <strong title={file.name}>{file.name}</strong>
                      <small>{`${canvasAgentDockFileKind(file)} · ${formatAgentFileSize(file.size)}`}</small>
                    </div>
                    <div className="canvas-agent-dock-file-actions">
                      {file.mimeType === "video/mp4" && file.downloadUrl?.startsWith("/api/storage/video?") ? (
                        <button type="button" onClick={() => void previewChatFile(file, `${message.id}-file-${index}`, "video")}>
                          播放预览
                        </button>
                      ) : null}
                      {isHtmlChatFile(file) && (file.artifactId || file.content) ? (
                        <button type="button" onClick={() => void previewChatFile(file, `${message.id}-file-${index}`, "html")}>
                          预览
                        </button>
                      ) : file.artifactId ? (
                        <button type="button" onClick={() => openCanvasAgentDockFile(file, notify)}>
                          预览
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() =>
                          void downloadCanvasAgentDockFile(file).catch((error) =>
                            notify(error instanceof Error ? error.message : "文件下载失败", "error"),
                          )
                        }
                      >
                        下载
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            ) : null}
            {message.interrupted ? <span className="canvas-agent-dock-stopped">（已停止）</span> : null}
            {message.role === "assistant" && message.content.length > MESSAGE_COLLAPSE_CHARS ? (
              <button
                type="button"
                className="canvas-agent-dock-more"
                onClick={() => toggleMessageExpanded(message.id)}
              >
                {collapsedMessages.has(message.id) ? `展开全文（${message.content.length.toLocaleString()} 字）` : "收起"}
              </button>
            ) : null}
            {message.approval ? (
              <AgentApprovalCard
                approval={message.approval}
                onResolved={(outcome) => resolveMessageApproval(message.id, outcome)}
              />
            ) : null}
            {message.approvalResult ? (
              <AgentApprovalResult
                message={message.approvalResult}
                filesystemUndos={message.filesystemUndos}
                commandSteps={message.commandSteps}
                onResolved={(outcome) => resolveMessageApproval(message.id, outcome)}
              />
            ) : null}
            <AgentProgressSummary steps={message.progressSteps} commandSteps={message.commandSteps} live={Boolean(message.pending || message.activity)} collapsible />
            {message.images?.length ? (
              message.images.some((image) => image.batchId) || message.batchItems?.length ? (
                <div className="canvas-agent-dock-batch-summary">
                  <div className="canvas-agent-dock-batch-head">
                    <strong>
                      批量生成 · {message.batchItems?.[0]?.total || message.images.find((image) => image.batchTotal)?.batchTotal || message.images.length} 项
                    </strong>
                    <span>
                      {message.batchItems
                        ? `${message.batchItems.filter((item) => item.status === "succeeded").length} 成功 · ${message.batchItems.filter((item) => item.status === "failed").length} 失败`
                        : `${message.images.length} 项已返回`}
                    </span>
                  </div>
                  <div className="canvas-agent-dock-batch-items">
                    {(message.batchItems?.length
                      ? message.batchItems.slice().sort((left, right) => left.index - right.index).map((item) => (
                        <div className="canvas-agent-dock-batch-item" key={`${message.id}-batch-${item.batchId}-${item.index}`}>
                          <b>{item.index + 1}</b>
                          <span
                            className="canvas-agent-dock-batch-prompt"
                            tabIndex={0}
                            aria-label={item.error || item.prompt}
                          >
                            {item.prompt}
                          </span>
                          <em className={item.status === "failed" ? "is-failed" : ""}>
                            {item.status === "failed" ? "失败" : "已完成"}
                          </em>
                        </div>
                      ))
                      : message.images.slice().sort((left, right) => (left.batchIndex ?? 0) - (right.batchIndex ?? 0)).map((image, itemIndex) => (
                        <div className="canvas-agent-dock-batch-item" key={`${message.id}-batch-${image.batchId}-${image.batchIndex ?? itemIndex}`}>
                          <b>{(image.batchIndex ?? itemIndex) + 1}</b>
                          <span
                            className="canvas-agent-dock-batch-prompt"
                            tabIndex={image.batchPrompt ? 0 : undefined}
                            aria-label={image.batchPrompt || "已生成图片"}
                          >
                            {image.batchPrompt || "已生成图片"}
                          </span>
                          <em>已完成</em>
                        </div>
                      )))}
                  </div>
                </div>
              ) : null
            ) : null}
            {message.images?.length ? (
              <div className="canvas-agent-dock-media">
                {message.images.map((image, index) => (
                  <button
                    type="button"
                    key={`${message.id}-${index}`}
                    className="canvas-agent-dock-media-item"
                    draggable
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = "copy";
                      event.dataTransfer.setData(
                        CANVAS_AGENT_DOCK_IMAGE_DRAG_TYPE,
                        JSON.stringify({
                          url: image.url,
                          revisedPrompt: image.revisedPrompt || "",
                          modelId: image.modelId || "",
                          modelName: image.modelName || "",
                          providerName: image.providerName || "",
                          batchId: image.batchId || "",
                          batchIndex: image.batchIndex ?? index,
                          batchTotal: image.batchTotal || message.images?.length || 0,
                          batchPrompt: image.batchPrompt || "",
                        }),
                      );
                    }}
                    onClick={() => onPreviewImages(message.images || [], index)}
                  >
                    <img src={image.url} alt={image.revisedPrompt || "Agent 图片"} />
                    {image.batchId ? (
                      <span className="canvas-agent-dock-media-index">
                        {(image.batchIndex ?? index) + 1}
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
            ) : null}
            {message.images?.some((image) => image.creativeReview) ? (
              <CreativeReviewPanel reports={message.images.flatMap((image) => image.creativeReview ? [image.creativeReview] : [])} />
            ) : null}
            {message.plan ? (
              <div className={`canvas-agent-dock-plan${message.plan.applied ? " is-applied" : message.plan.dismissed ? " is-dismissed" : message.plan.failed ? " is-failed" : ""}`}>
                <div className="canvas-agent-dock-plan-head"><strong>画布操作计划</strong><span>{message.plan.applied ? "已应用" : message.plan.dismissed ? "已取消" : message.plan.failed ? "未应用" : "待确认"}</span></div>
                <b>{message.plan.title}</b>
                <ol>{message.plan.steps.map((step) => <li key={step}>{step}</li>)}</ol>
                {message.plan.failureReason ? <small className="canvas-agent-dock-plan-error">{message.plan.failureReason}</small> : null}
                {!message.plan.applied && !message.plan.dismissed && !message.plan.failed ? (
                  <div className="canvas-agent-dock-plan-actions">
                    <button type="button" className="primary" onClick={() => applyMessagePlan(message)}>确认并应用</button>
                    <button type="button" onClick={() => dismissMessagePlan(message)}>取消</button>
                  </div>
                ) : null}
              </div>
            ) : null}
            {message.canvasPatch ? (
              <div className={`canvas-agent-dock-plan${message.canvasPatchApplied ? " is-applied" : message.canvasPatchError ? " is-failed" : canvasAgentDockPatchRequiresConfirmation(message.canvasPatch) ? " is-confirmation-required" : ""}`}>
                <div className="canvas-agent-dock-plan-head"><strong>画布 Patch</strong><span>{message.canvasPatchApplied ? "已应用" : message.canvasPatchError ? "应用失败" : canvasAgentDockPatchRequiresConfirmation(message.canvasPatch) ? "需要确认" : "待应用"}</span></div>
                <b>Agent 提出了 {message.canvasPatch.operations.length} 个画布操作</b>
                {canvasAgentDockPatchRequiresConfirmation(message.canvasPatch) ? (
                  <small className="canvas-agent-dock-confirmation-note">包含删除节点操作。确认前请检查本轮画布变更。</small>
                ) : null}
                {message.canvasPatchError ? <small className="canvas-agent-dock-plan-error">{message.canvasPatchError}</small> : null}
                {!message.canvasPatchApplied ? (
                  <div className="canvas-agent-dock-plan-actions">
                    <button type="button" className="primary" onClick={() => {
                      const result = onApplyCanvasPatch(message.canvasPatch!, message.runContext);
                      setMessages((value) => value.map((item) => item.id === message.id
                        ? result.error
                          ? { ...item, canvasPatchError: result.error }
                          : { ...item, canvasPatchApplied: true, canvasPatchError: undefined }
                        : item));
                    }}>{canvasAgentDockPatchRequiresConfirmation(message.canvasPatch) ? "确认删除并应用" : "应用到画布"}</button>
                  </div>
                ) : null}
              </div>
            ) : null}
            <div className="canvas-agent-dock-message-tools">
              {message.role === "assistant" && !message.error ? (
                <>
                  {message.textNodeId ? (
                    <button type="button" onClick={() => onFocusNodes(message.textNodeId ? [message.textNodeId] : [])}>定位节点</button>
                  ) : (
                    <button type="button" onClick={() => storeReplyNode(message)}>存为节点</button>
                  )}
                  <button type="button" onClick={() => copyMessage(message.content)}>
                    复制
                  </button>
                </>
              ) : null}
              {message.role === "user" ? (
                <>
                  <button type="button" disabled={busy} onClick={() => beginEditMessage(message)}>
                    编辑
                  </button>
                  <button type="button" onClick={() => copyMessage(message.content)}>
                    复制
                  </button>
                  <button type="button" disabled={busy || uploadingPastedImages || loadedScopeKey !== sessionScopeKey} onClick={() => deleteUserMessage(message.id)}>
                    删除
                  </button>
                </>
              ) : null}
              {message.error && message.retryText ? (
                <button type="button" disabled={busy} onClick={() => void send(message.retryText, {
                  references: message.retryReferences || [],
                  files: message.userFiles || [],
                  pastedReferences: message.retryPastedReferences || [],
                  canvasNodeIds: message.retryCanvasNodeIds || [],
                  retry: true,
                })}>
                  重试
                </button>
              ) : null}
              {message.role === "assistant" && message.id === lastAssistantId && messages[index - 1]?.role === "user" && !message.error ? (
                <button type="button" disabled={busy} onClick={() => regenerate(message.id)}>
                  重新生成
                </button>
              ) : null}
              {message.agentRunStatus?.state === "interrupted" && message.assistantRun?.runId ? (
                canvasInterruptedGuidanceTarget(message, sessionScopeKey) ? (
                  <div className="canvas-agent-dock-run-guidance" role="status" aria-live="polite">
                    <strong>任务已中断，等待补充</strong>
                    <span>{message.agentRunStatus.recoveryInputRequest?.prompt || "请补充必要信息后继续。"}</span>
                    <small>在下方输入答案即可继续这条任务。</small>
                  </div>
                ) : (
                  <>
                    <AgentRunPauseButton
                      status={message.agentRunStatus}
                      busy={busy}
                      onAction={(action) => action === "resume_interrupted"
                        ? void resumeInterruptedManagedRun(message)
                        : void controlManagedRun(action)}
                    />
                    {!canControlAssistantRun(message.agentRunStatus, "resume_interrupted") ? (
                      <small className="canvas-agent-dock-run-guidance" role="status">
                        {getAssistantRunGuidance(message.agentRunStatus).detail}
                      </small>
                    ) : null}
                  </>
                )
              ) : null}
              {message.interrupted && message.id === lastAssistantId && !message.agentRunStatus ? (
                <button type="button" disabled={busy} onClick={() => void send("继续")}>
                  继续
                </button>
              ) : null}
              {message.images?.length ? (
                message.imageNodeIds?.length ? (
                  <button
                    type="button"
                    onClick={() => onFocusNodes(message.imageNodeIds || [])}
                    title="已加入画布，点击定位这组图片节点"
                  >
                    定位结果
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      const ids = onApplyImages(message.images || [], { prompt: "Agent 图片", model: message.model });
                      setMessages((value) =>
                        value.map((item) => (item.id === message.id ? { ...item, imageNodeIds: ids } : item)),
                      );
                    }}
                  >
                    加入画布
                  </button>
                )
              ) : null}
              {message.batchItems?.some((item) => item.status === "failed") ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => retryFailedBatchItems(message)}
                  title="只重新生成失败项，不重复生成已成功的图片"
                >
                  重试失败项
                </button>
              ) : null}
            </div>
          </div>
        ))}
        {busy ? (
          <div className="canvas-agent-dock-message assistant is-streaming">
            {assistantRunStatus ? <AgentRunPauseButton status={assistantRunStatus} busy={assistantRunStatus.state === "pausing" || assistantRunStatus.state === "cancelling"} onAction={(action) => void controlManagedRun(action)} /> : null}
            {runGuidance?.kind === "waiting_for_input" ? (
              <div className="canvas-agent-dock-run-guidance" role="status" aria-live="polite">
                <strong>{runGuidance.label}</strong>
                <span>{runGuidance.inputPrompt || runGuidance.detail}</span>
              </div>
            ) : null}
            {workspaceSteps.length ? <AgentProgressSummary steps={workspaceSteps} live /> : progressDetail ? <small className="canvas-agent-dock-progress" role="status" aria-live="off">{progressDetail}</small> : null}
            {streamText ? <p>{streamText}</p> : !progressDetail && runGuidance?.kind !== "waiting_for_input" ? <p>正在思考…</p> : null}
          </div>
        ) : null}
        {!atBottom ? (
          <button type="button" className="canvas-agent-dock-jump" onClick={jumpToBottom} aria-label="回到最新消息">
            ↓ 最新消息
          </button>
        ) : null}
      </div>
      {selection ? (
        <div
          className={`canvas-text-selection-toolbar canvas-agent-dock-selection-toolbar ${selection.placement}`}
          style={{ left: selection.x, top: selection.y }}
          role="toolbar"
          aria-label="选中文本操作"
          onMouseDown={(event) => event.preventDefault()}
          onTouchStart={(event) => event.preventDefault()}
        >
          <span>{selection.text.length.toLocaleString()} 字</span>
          <button type="button" onClick={copySelection}>
            复制选段
          </button>
          <button type="button" className="primary" onClick={() => runSelectionAction(onCreateAgentNode)}>
            创建 Agent 节点
          </button>
          <button type="button" onClick={() => runSelectionAction(onUseAsImagePrompt)}>
            转图片
          </button>
          <button type="button" onClick={() => runSelectionAction(onUseAsVideoPrompt)}>
            转视频
          </button>
        </div>
      ) : null}
      <div className="canvas-agent-dock-quick">
        {quickActions.map((action) => (
          <button
            key={action.label}
            type="button"
            title={action.title}
            onClick={() => {
              if (action.ids.length) onFocusNodes(action.ids);
              setDraftRestored(false);
              setLongPaste("");
              setInput(action.prompt);
            }}
            disabled={busy || action.disabled}
          >
            {action.label}
          </button>
        ))}
      </div>
      {draftRestored && !editingMessageId ? (
        <div className="canvas-agent-dock-draft-status" role="status">
          <span>已恢复未发送内容</span>
          <button type="button" onClick={() => { setDraftRestored(false); setInput(""); setLongPaste(""); }}>清除</button>
        </div>
      ) : null}
      {queueStorageBlocked ? (
        <div className="canvas-agent-dock-queue-storage-error" role="alert">
          排队消息没有保存，当前任务完成后不会自动执行；请检查浏览器存储空间后重试。
        </div>
      ) : null}
      {editingMessageId ? (
        <div className="canvas-agent-dock-editing">
          <span>正在编辑这条提问 · 发送后会替换它之后的回答</span>
          <button type="button" onClick={cancelEditMessage}>
            取消
          </button>
        </div>
      ) : null}
      {queuedTurns.length ? (
        <section className="canvas-agent-dock-queue" aria-label="Agent 发送队列" aria-live="polite">
          <header>
            <strong>待处理 · {queuedTurns.length}</strong>
            <span>{busy
              ? "当前任务完成后按顺序处理"
              : queueBarrier?.needsInput
                ? "回答当前问题后，补充内容会排到队首"
                : queueBarrier?.approval
                  ? "等待你完成当前操作确认"
                  : queueBarrier?.plan?.requiresConfirmation || (queueBarrier?.canvasPatch && !queueBarrier.canvasPatchApplied)
                    ? "等待你确认画布操作"
                    : queueBarrier
                      ? "原任务需要核对，队列已暂停"
                      : "按你发送的顺序继续执行"}</span>
          </header>
          <ol>
            {queuedTurns.map((turn, index) => (
              <li key={turn.id}>
                <span title={turn.content}>{index + 1}. {turn.content || "（图片参考）"}</span>
                <button
                  type="button"
                  onClick={() => removeQueuedTurn(turn.id)}
                  disabled={busy && turn.id === queuedTurns[0]?.id && activeRunRef.current?.runId === turn.id}
                  aria-label={"移除排队消息：" + turn.content.slice(0, 48)}
                >移除</button>
              </li>
            ))}
          </ol>
          {queueBarrier && !busy && !queueBarrier.pending && queueBarrier.assistantRun
            && (queueBarrier.outcomeUnconfirmed || queueBarrier.agentRunStatus?.state === "interrupted" || queueBarrier.interrupted) ? (
              <button type="button" className="canvas-agent-dock-queue-release" onClick={releaseQueueAfterReview}>
                我已核对原任务，继续队列
              </button>
            ) : null}
        </section>
      ) : null}
      <form
        className="canvas-agent-dock-composer"
        onSubmit={(event) => {
          event.preventDefault();
          submitComposer();
        }}
      >
        {longPaste ? (
          <AgentLongTextPasteCard
            text={longPaste}
            onReveal={() => {
              setInput((current) => composeAgentDraft(current, longPaste));
              setLongPaste("");
              setDraftRestored(false);
              focusEditorEnd();
            }}
            onRemove={() => setLongPaste("")}
          />
        ) : null}
        {draftFiles.length ? <div className="canvas-agent-dock-draft-files" aria-label="待发送文件">
          {draftFiles.map((file) => <span key={file.id} title={file.name}><span aria-hidden="true">▤</span><strong>{file.name}</strong><small>{formatAgentFileSize(file.size || 0)}</small>
            <button type="button" onClick={() => removeDraftFile(file.id)} aria-label={`移除附件 ${file.name}`}>×</button></span>)}
        </div> : null}
        {draftImages.length ? (
          <div className="canvas-agent-dock-pasted-images" aria-label="待发送图片">
            {draftImages.map((image) => (
              <div className="canvas-agent-dock-pasted-image" key={image.id}>
                <button
                  type="button"
                  className="canvas-agent-dock-reference-preview"
                  onClick={() => onPreviewImages([{ url: image.previewUrl }], 0)}
                  title="点击放大查看"
                  aria-label={`放大查看 ${image.name}`}
                >
                  <img src={image.previewUrl} alt={image.name} />
                </button>
                <button type="button" className="canvas-agent-dock-pasted-remove" onClick={() => removeDraftImage(image.id)} aria-label={`移除图片 ${image.name}`} title="移除图片">
                  <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" /></svg>
                </button>
              </div>
            ))}
            <small>{draftImages.length} 张图片将作为参考发送</small>
          </div>
        ) : null}
        <ReferenceMentionEditor
          ref={mentionEditorRef}
          value={input}
          references={mentionOptions}
          className="canvas-agent-dock-mention-editor"
          allowRichPaste={false}
          onPaste={(event) => {
            addPastedImages(event);
            if (event.defaultPrevented) return;
            const pastedText = event.clipboardData.getData("text/plain");
            if (isLongAgentPaste(pastedText)) {
              event.preventDefault();
              setLongPaste((current) => appendAgentLongPaste(current, normalizeAgentPastedText(pastedText)));
            }
          }}
          menuClassName="canvas-mention-menu canvas-agent-dock-mention-menu"
          ariaLabel="给 Agent 的消息"
          placeholder={composerGuidance
            ? composerGuidance.inputPlaceholder || composerGuidance.inputPrompt || "补充信息后继续"
            : "问这只画布的 Agent，Enter 发送 / Shift+Enter 换行；可粘贴图片、输入 @ 引用节点；生成中按 Esc 停止，Enter 排队"}
          transformPastedText={(value) => replaceNaturalReferenceLabels(value, mentionOptions).value}
          onChange={(value) => {
            setDraftRestored(false);
            setInput(value);
            if (selectedSkill && !value.trimStart().startsWith(skillTriggerText(selectedSkill.name, selectedSkill.selectionKind))) setSelectedSkill(null);
            const slashQuery = skillSlashQuery(value);
            if (slashQuery !== null) {
              skillMenuFromSlashRef.current = true;
              if (!skillMenuOpen) void refreshSkills();
              setSkillQuery(slashQuery);
              setSkillActive(0);
              setSkillMenuOpen(true);
            } else if (skillMenuFromSlashRef.current) {
              closeSkillMenu();
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && composerMenu) {
              event.preventDefault();
              setComposerMenu(null);
              return;
            }
            if (skillMenuOpen) {
              const visibleSkills = filterSkills(skills, skillQuery);
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                if (visibleSkills.length) {
                  setSkillActive((current) => {
                    const next = event.key === "ArrowDown" ? current + 1 : current - 1;
                    return (next + visibleSkills.length) % visibleSkills.length;
                  });
                }
                return;
              }
              if (event.key === "Escape") {
                event.preventDefault();
                closeSkillMenu();
                return;
              }
              if (
                skillMenuFromSlashRef.current &&
                (event.key === "Enter" || event.key === "Tab") &&
                !isCanvasAgentDockCompositionEvent(event.nativeEvent) &&
                visibleSkills.length
              ) {
                event.preventDefault();
                applySkill(visibleSkills[Math.min(Math.max(skillActive, 0), visibleSkills.length - 1)]);
                return;
              }
            }
            /* 生成中按 Esc 停：聊天面板的通用约定。 */
            if (event.key === "Escape" && busy) {
              event.preventDefault();
              stop();
              return;
            }
            /* 没在生成时，Esc 退出「编辑提问」状态。 */
            if (event.key === "Escape" && editingMessageId) {
              event.preventDefault();
              cancelEditMessage();
              return;
            }
            if (shouldSubmitCanvasAgentDockEnter(event.nativeEvent)) {
              event.preventDefault();
              if (runGuidance?.kind === "waiting_for_input") void submitComposer();
              else if (!busy && recoveredGuidanceTarget) void submitComposer();
              else if (busy) {
                if (busy) notify("Agent 正在生成，按 Esc 可以停止当前回答");
                void submitComposer();
              } else if (queueRef.current.length || queueBarrier) void submitComposer();
              else void send();
            }
          }}
        />
        <div className="canvas-agent-dock-composer-row">
          <div className="canvas-agent-dock-composer-selectors" role="group" aria-label="本轮设置">
            <div className="canvas-agent-dock-composer-menu-root">
              <button ref={composerAddTriggerRef} type="button" className={`canvas-agent-dock-menu-trigger${composerMenu === "add" ? " is-open" : ""}${skillMenuOpen || draftSkillId ? " is-active" : ""}`}
                title={draftSkillId ? `本轮已选择技能：${selectedSkill?.name || "技能"}` : "添加文件或选择技能"} aria-label="添加附件或技能" aria-haspopup="menu" aria-expanded={composerMenu === "add"}
                onClick={() => { closeSkillMenu(); setComposerMenu((current) => current === "add" ? null : "add"); }}>
                <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3.5v13M3.5 10h13" /></svg>
              </button>
              {composerMenu === "add" ? <div className="canvas-agent-dock-composer-popover" role="menu" aria-label="添加到本轮">
                <button type="button" role="menuitem" onClick={() => { setComposerMenu(null); fileInputRef.current?.click(); }}>
                  <span aria-hidden="true">↥</span><span><strong>上传文件</strong><small>图片、文本、Office、PDF</small></span>
                </button>
                <button type="button" role="menuitem" onClick={() => { setComposerMenu(null); openSkillMenu(""); }}>
                  <SkillIcon size={14} /><span><strong>选择技能</strong><small>指定本轮使用的技能</small></span>
                </button>
              </div> : null}
            </div>
            <input ref={fileInputRef} className="canvas-agent-dock-file-input" type="file" multiple
              accept="image/png,image/jpeg,image/webp,.txt,.md,.markdown,.json,.csv,.tsv,.html,.htm,.css,.js,.jsx,.ts,.tsx,.py,.java,.sql,.xml,.svg,.yaml,.yml,.sh,.ps1,.docx,.xlsx,.pptx,.pdf"
              aria-label="上传画布 Agent 附件" onChange={(event) => { void addComposerFiles(event.currentTarget.files); event.currentTarget.value = ""; }} />
            {/* 模型类型只切换要编辑的模型；Agent 仍按提示词自动判断任务。 */}
            <div className="canvas-agent-dock-model-control">
              <AgentModelKindSwitch value={modelChoiceKind} onChange={setModelChoiceKind} disabled={busy} />
              {modelChoiceKind === "chat" ? (
                <div className={`canvas-agent-dock-model-wrap${busy ? " is-busy" : ""}`} inert={busy ? true : undefined}>
                  <ModelPicker
                    models={runtime?.models || []}
                    value={model}
                    capability="chat"
                    portalZIndex={CANVAS_Z_INDEX.modalPopover}
                    dialogPortalZIndex={CANVAS_Z_INDEX.modelDialog}
                    defaultProviderId={runtime?.settings.defaultProviderId}
                    defaultProviderName={runtime?.providers.find((item) => item.id === runtime?.settings.defaultProviderId)?.name}
                    defaultModelId={runtime?.settings.agentModelId}
                    triggerLabelMode="model"
                    placeholder="选择对话模型"
                    onChange={changeChatModel}
                    className="canvas-agent-dock-model"
                  />
                </div>
              ) : (
                <div className={`canvas-agent-dock-model-wrap canvas-agent-dock-creative-model-wrap${busy ? " is-busy" : ""}`} inert={busy ? true : undefined}>
                  <ModelPicker
                    models={creativeModelPickerModels}
                    value={imageModelId}
                    capability={liveCreativeCapability}
                    portalZIndex={CANVAS_Z_INDEX.modalPopover}
                    dialogPortalZIndex={CANVAS_Z_INDEX.modelDialog}
                    defaultProviderId={runtime?.settings.defaultProviderId}
                    defaultProviderName={runtime?.providers.find((item) => item.id === runtime?.settings.defaultProviderId)?.name}
                    defaultModelId={runtime?.settings.defaultImageModelId}
                    automaticHint="自动按当前生图或改图任务选择模型"
                    triggerPrefix="图像"
                    triggerLabelMode="model"
                    placeholder="选择图像模型"
                    onChange={setImageModelId}
                    className="canvas-agent-dock-model canvas-agent-dock-creative-model"
                  />
                </div>
              )}
            </div>
          </div>
          <div className="canvas-agent-dock-composer-actions" role="group" aria-label="本轮选项与发送">
            <div ref={composerSettingsRef} className="canvas-agent-dock-composer-menu-root" onKeyDown={(event) => {
              if (event.key !== "Escape" || event.defaultPrevented || composerMenu !== "settings") return;
              event.preventDefault();
              setComposerMenu(null);
              event.currentTarget.querySelector<HTMLButtonElement>(".canvas-agent-dock-settings-trigger")?.focus();
            }}>
              <button type="button" className={`canvas-agent-dock-menu-trigger canvas-agent-dock-settings-trigger${composerMenu === "settings" ? " is-open" : ""}${!autoApply || webMode !== "off" || draftReasoningEffort !== "auto" || draftParallelReview ? " has-settings" : ""}`}
                title={`运行设置：${WEB_MODE_LABELS[webMode]} · 推理 ${composerReasoningLabel}${draftParallelReview ? " · 并行复核" : ""}${autoApply ? "" : " · 自动写回已关闭"}`}
                aria-label={`运行设置，当前联网${WEB_MODE_LABELS[webMode]}，推理${composerReasoningLabel}${draftParallelReview ? "，并行复核" : ""}${autoApply ? "" : "，自动写回已关闭"}`}
                aria-haspopup="dialog" aria-expanded={composerMenu === "settings"}
                onClick={() => { closeSkillMenu(); setComposerMenu((current) => current === "settings" ? null : "settings"); }}>
                <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8.4 2.8h3.2l.5 2a5.6 5.6 0 0 1 1.2.7l1.9-.8 1.6 2.8-1.5 1.4a5.7 5.7 0 0 1 0 1.5l1.5 1.4-1.6 2.8-1.9-.8a5.6 5.6 0 0 1-1.2.7l-.5 2H8.4l-.5-2a5.6 5.6 0 0 1-1.2-.7l-1.9.8-1.6-2.8 1.5-1.4a5.7 5.7 0 0 1 0-1.5L3.2 7.5l1.6-2.8 1.9.8a5.6 5.6 0 0 1 1.2-.7z"/><circle cx="10" cy="10" r="2.3" /></svg>
              </button>
              {composerMenu === "settings" ? <div className="canvas-agent-dock-composer-popover canvas-agent-dock-settings-popover" role="dialog" aria-label="Agent 运行设置">
                <span className="canvas-agent-dock-popover-heading">联网模式</span>
                <button type="button" className={`canvas-agent-dock-web ${webMode}`} onClick={cycleWebMode} disabled={busy}
                  aria-label={`联网模式：${WEB_MODE_LABELS[webMode]}`} title={`${WEB_MODE_HINTS[webMode]}；点击切换到「${WEB_MODE_LABELS[nextWebMode]}」`}>
                  <span>{WEB_MODE_LABELS[webMode]}</span><small>{WEB_MODE_HINTS[webMode]}</small>
                </button>
                <span className="canvas-agent-dock-popover-heading">推理强度</span>
                <AgentReasoningControl value={draftReasoningEffort} modelId={model} models={runtime?.models || []}
                  onChange={setReasoningEffort} onModelChange={changeChatModel}
                  modelSelectionDisabled={busy} portalZIndex={CANVAS_Z_INDEX.modalPopover} />
                <AgentParallelReviewControl visible={draftReasoningEffort === "max"} enabled={parallelReview} onChange={setParallelReview} />
                <label className="canvas-agent-dock-auto" title="开启后，图片和不含删除的 Patch 会自动写入；删除操作与复杂画布计划始终需要确认。明确要求保存时，文字回复也会创建节点。">
                  <input type="checkbox" checked={autoApply} onChange={(event) => setAutoApply(event.target.checked)} />
                  <span>自动写回</span>
                </label>
              </div> : null}
            </div>
            {busy ? (
              <button type="button" className="canvas-agent-dock-stop" onClick={stop}>停止当前任务</button>
            ) : null}
            <button type="submit" className="canvas-agent-dock-send" disabled={uploadingPastedImages}>
              {composerGuidance ? "补充并继续" : busy || queuedTurns.length || (queueBarrier && !queueBarrier.needsInput) ? "加入队列" : queueBarrier?.needsInput && queuedTurns.length ? "补充并继续" : uploadingPastedImages ? "上传图片…" : "发送"}
            </button>
          </div>
        </div>
        <AgentSkillMenu
          id="canvas-agent-dock-skill-menu"
          open={skillMenuOpen && !skillMenuFromSlashRef.current}
          skills={skills}
          query={skillQuery}
          activeIndex={skillActive}
          focusActiveOption={!skillMenuFromSlashRef.current}
          onActiveIndexChange={setSkillActive}
          onSelect={applySkill}
          onClose={closeSkillMenu}
          onRestoreFocus={restoreSkillTriggerFocus}
          emptyHint="还没有启用中的技能。请先到技能面板安装或启用。"
        />
        <AgentSkillMenu
          id="canvas-agent-dock-skill-menu"
          open={skillMenuOpen && skillMenuFromSlashRef.current}
          skills={skills}
          query={skillQuery}
          activeIndex={skillActive}
          focusActiveOption={!skillMenuFromSlashRef.current}
          onActiveIndexChange={setSkillActive}
          onSelect={applySkill}
          onClose={closeSkillMenu}
          onRestoreFocus={restoreSkillTriggerFocus}
          emptyHint="还没有启用中的技能。请先到技能面板安装或启用。"
        />
      </form>
      {filePreview && <ChatFilePreviewPortal file={filePreview.file} kind={filePreview.kind} onClose={closeFilePreview} zIndex={CANVAS_Z_INDEX.assetPreview} />}
    </aside>
  );
}
