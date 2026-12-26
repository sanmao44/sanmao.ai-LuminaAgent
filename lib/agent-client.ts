"use client";

import { readAgentVerificationSummary, type AgentVerificationCheck } from "@/packages/contracts/agent-plan";
import type { AgentDeliverable } from "./agent-intent";
import type { ChatFile } from "./client-history";
import type { AgentReasoningOptions } from "@/packages/contracts/agent-reasoning";
import type { AgentParallelReviewOptions, AgentParallelReviewResult } from "@/packages/contracts/agent-parallel-review";
import type { AgentApprovalCall, AgentAssistantRunAction, AgentAssistantRunReply, AgentAssistantRunStatus, AgentRemoteDelivery, AgentFilesystemUndo, AgentFollowUpSuggestion, AgentGeneratedFile as AgentGeneratedFileContract, AgentProjectTypecheckResult } from "@/packages/contracts/agent";
import type { CreativeRoute } from "@/packages/contracts/creative";
import type { CreativeReviewReport } from "@/packages/contracts/creative-review";
import type { AgentAssistantRunImageDeliveryStatus } from "@/packages/contracts/agent-image-delivery";
import type { CreativeProjectBrief } from "@/packages/contracts/creative";
import type { AgentIntentPreview } from "@/packages/contracts/planning";
import type { CreativeReference } from "./creative-references";
import type { WorkspaceContext } from "./workspace-context";
import type { CanvasDocument } from "./canvas/types";
import type { CanvasPatch } from "./canvas/patch";
import type { CanvasAgentTarget } from "./canvas/run-context";
import type { AudioTranscriptionModelSelection } from "@/packages/contracts/audio-transcription";
import type { AgentCommandFile } from "@/packages/contracts/local-command";
import type { AgentExecutionStep, AgentExecutionStepListener } from "@/packages/contracts/agent-execution-step";
import { AGENT_PROJECT_GRANT_HEADER, isAgentProjectGrantRevision } from "@/packages/contracts/project-command";
import { readCommandSteps } from "./agent/command-step-history";
import type { OfficePdfSource } from "@/packages/contracts/artifact";

export type { AgentApprovalCall, AgentFilesystemUndo } from "@/packages/contracts/agent";

export const AGENT_CONTEXT_MESSAGE_LIMIT = 12;

/** Controls which surface is allowed to execute Agent tools. */
export type AgentExecutionMode = "canvas-node" | "agent-dock";

export type AgentClientFile = {
  name: string;
  mimeType?: string;
  /** 旧的内联文本文件仍带 content；Office/ZIP artifact 只带元数据。 */
  content?: string;
  encoding?: "utf8" | "base64";
  size?: number;
  artifactId?: string;
  downloadUrl?: string;
};

export type AgentClientMessage = {
  role: "user" | "assistant";
  content: string;
  /** New structured references; string[] remains accepted for old sessions. */
  references?: CreativeReference[] | string[];
  files?: AgentClientFile[];
  audioTask?: "subtitle";
  audioTranscriptionModelId?: string;
};

export type AgentRequestPayload = AgentReasoningOptions & AgentParallelReviewOptions & {
  memory?: string;
  persona?: string;
  source?: "agent" | "canvas";
  /** Canvas Agent nodes are text-only; the right-side dock is the executor. */
  executionMode?: AgentExecutionMode;
  messages: AgentClientMessage[];
  officePdfSources?: OfficePdfSource[];
  referenceImages?: Array<Record<string, unknown>>;
  references?: CreativeReference[];
  model?: string;
  /** Explicit creative/image model. `auto` keeps the server's capability-aware fallback policy. */
  imageModelId?: string;
  /** Explicit ASR choice for audio subtitle generation in chat. */
  audioTranscription?: AudioTranscriptionModelSelection;
  task?: string;
  durationSeconds?: number;
  webMode?: "off" | "auto" | "always";
  webSearch?: boolean;
  deliverable?: AgentDeliverable;
  intentReason?: string;
  /** 用户原话。画布等调用方会把系统上下文拼进 messages，意图判断只认这段文字。 */
  intentText?: string;
  /** 技能选择器的结构化选择；服务端优先按已启用技能 ID 路由。 */
  skillId?: string;
  /** Shared creative routing decision shown by the composer and rechecked server-side. */
  creativeRoute?: CreativeRoute;
  /** 长任务进度 id：服务端按它记录阶段快照，前端轮询 /api/agent/progress 读取。 */
  runId?: string;
  managedRun?: boolean;
  context?: WorkspaceContext;
  projectBrief?: CreativeProjectBrief;
  /** Current Canvas document used only to validate an Agent-proposed patch. */
  canvasDocument?: CanvasDocument;
  /** The selected canvas nodes are an explicit target, not incidental prompt context. */
  canvasTarget?: CanvasAgentTarget;
};

export type AgentGeneratedFile = AgentGeneratedFileContract;

export function agentGeneratedChatFiles(files: unknown, createId: () => string): ChatFile[] {
  if (!Array.isArray(files)) return [];
  return files.flatMap((raw): ChatFile[] => {
    if (typeof raw !== 'object' || raw === null) return [];
    const file = raw as Record<string, unknown>;
    const name = file.name;
    const artifactId = typeof file.artifactId === 'string' ? file.artifactId : undefined;
    const downloadUrl = typeof file.url === 'string' ? file.url
      : typeof file.downloadUrl === 'string' ? file.downloadUrl : artifactId ? '/api/artifacts/' + artifactId : undefined;
    const content = typeof file.content === 'string' ? file.content : undefined;
    if (typeof name !== 'string' || (content === undefined && !downloadUrl)) return [];
    return [{
      id: createId(), name, mimeType: typeof file.mimeType === 'string' ? file.mimeType : 'application/octet-stream',
      size: typeof file.size === 'number' ? file.size : undefined,
      ...(content !== undefined ? { content, encoding: file.encoding === 'base64' ? 'base64' : 'utf8' } : {}),
      ...(artifactId ? { artifactId } : {}),
      ...(downloadUrl ? { downloadUrl } : {}),
      ...(file.streamDownload === true ? { streamDownload: true } : {}),
      ...(file.projectSaved === true ? { projectSaved: true, projectFileName: typeof file.projectFileName === 'string' ? file.projectFileName : name } : {}),
      ...(typeof file.projectSaveError === 'string' ? { projectSaveError: file.projectSaveError } : {}),
    }];
  });
}

/** 图片结果的真实生图运行时信息；不要与对话模型字段混用。 */
export type AgentGeneratedImage = {
  url: string;
  localFileName?: string;
  revisedPrompt?: string;
  modelId?: string;
  modelName?: string;
  providerName?: string;
  batchId?: string;
  batchIndex?: number;
  batchTotal?: number;
  batchPrompt?: string;
  batchStatus?: "succeeded" | "failed";
  batchError?: string;
  creativeReview?: CreativeReviewReport;
};

/** 这一轮真正落到外部 MCP 服务上的调用，用于给用户看"助手用了哪个外部工具"。 */
export type AgentMcpToolUse = {
  server: string;
  name: string;
  readOnly: boolean;
  ok: boolean;
  preview?: boolean;
};

export type AgentApproval = {
  id: string;
  expiresAt: number;
  message: string;
  /** 生成这条确认时的审批档位（always / trusted / full），老会话可能没有这一项。 */
  policy?: string;
  calls: AgentApprovalCall[];
};

/** 用户点过「允许 / 取消」之后，续跑接口回传的结果。 */
export type AgentResumeResult = {
  remoteDelivery?: AgentRemoteDelivery;
  agentRunStatus?: AgentAssistantRunStatus;
  verificationGap?: AgentAssistantRunStatus['verificationGap'];
  ok?: boolean;
  approval?: AgentApproval;
  needsApproval?: boolean;
  rejected?: boolean;
  message?: string;
  mcpTools?: AgentMcpToolUse[];
  filesystemUndos?: AgentFilesystemUndo[];
  projectTypecheckResult?: AgentProjectTypecheckResult;
  commandSteps?: AgentExecutionStep[];
  files?: AgentCommandFile[];
  resumeStatus?: number;
  error?: string;
  consumed?: boolean;
};

export type AgentResponse = AgentParallelReviewResult & {
  remoteDelivery?: AgentRemoteDelivery;
  ok?: boolean;
  message: string;
  model?: string;
  modelId?: string;
  providerName?: string;
  fallbackFrom?: string;
  deliverable?: AgentDeliverable;
  /** Streamed or JSON response requires the user to provide clarification before execution. */
  needsInput?: boolean;
  intentPreview?: AgentIntentPreview;
  followUps?: AgentFollowUpSuggestion[];
  images?: AgentGeneratedImage[];
  batchItems?: Array<{
    batchId: string;
    index: number;
    total: number;
    prompt: string;
    status: "succeeded" | "failed";
    error?: string;
    imageCount?: number;
  }>;
  files?: AgentGeneratedFile[];
  /** 可展开查看的固定阶段摘要；不包含模型思考内容。 */
  progressSteps?: AgentProgressStep[];
  commandSteps?: AgentExecutionStep[];
  resultState?: "partial";
  verificationGap?: AgentAssistantRunStatus['verificationGap'];
  generations?: Array<Record<string, unknown>>;
  webSearch?: Record<string, unknown> | null;
  webSearchDecision?: Record<string, unknown>;
  skills?: Array<{ id: string; name: string }>;
  mcpTools?: AgentMcpToolUse[];
  /** 这一轮有操作在等服务端批准：没有它就不算正常回答。 */
  approval?: AgentApproval;
  needsApproval?: boolean;
  inputRequest?: AgentAssistantRunStatus['inputRequest'];
  durationSeconds?: number;
  error?: string;
  pending?: boolean;
  taskId?: string;
  /** Durable media generation log id when an Agent image tool is pending. */
  generationTaskId?: string;
  mediaLogId?: string;
  /** Agent run lifecycle id kept separately from the media task id. */
  agentRunId?: string;
  cancelled?: boolean;
  canvasPatch?: CanvasPatch;
  [key: string]: unknown;
};

export type AgentStreamEvent = Omit<AgentResponse, "message"> & {
  message?: string;
  type?: "status" | "delta" | "final" | "error" | "approval_required" | "command_step";
  commandStep?: AgentExecutionStep;
  stage?: string;
  text?: string;
};

/** Status delivered to UI surfaces, including a transient read-side connection warning.
 * The warning never changes the durable run state and is cleared by the next
 * successful status response.
 */
export type AgentAssistantRunStatusView = AgentAssistantRunStatus & {
  connectionIssue?: string;
};

export type AgentRequestOptions = {
  signal?: AbortSignal;
  projectGrantRevision?: string;
  onCommandSteps?: (steps: AgentExecutionStep[]) => void;
  onEvent?: (event: AgentStreamEvent) => void;
  onRunStatus?: (status: AgentAssistantRunStatusView) => void;
  onRunConnectionIssue?: (message: string) => void;
};

type AgentInterruptedRunError = Error & {
  agentRunStatus?: AgentAssistantRunStatus;
  terminalState?: AgentAssistantRunStatus['state'];
  resultUnconfirmed?: boolean;
  progressSteps?: AgentProgressStep[];
  commandSteps?: AgentExecutionStep[];
};

function abortError(signal: AbortSignal) {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException("Agent 请求已取消", "AbortError");
}

export async function readAgentEventStream(
  response: Response,
  options: AgentRequestOptions = {},
): Promise<AgentResponse> {
  if (!response.body) throw new Error("助手没有返回可读取的流");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let streamedText = "";
  const finalRef: { current: AgentStreamEvent | null } = { current: null };
  let streamError = "";
  const cancelReader = () => void reader.cancel().catch(() => undefined);
  if (options.signal?.aborted) cancelReader();
  else options.signal?.addEventListener("abort", cancelReader, { once: true });

  const consume = (raw: string) => {
    buffer += raw;
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop() || "";
    for (const frame of frames) {
      if (options.signal?.aborted) return;
      const data = frame
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .join("\n");
      if (!data || data === "[DONE]") continue;
      try {
        const event = JSON.parse(data) as AgentStreamEvent;
        if (event.type === "delta") streamedText += String(event.text || "");
        if (event.type === "final") finalRef.current = event;
        if (event.type === "error") streamError = String(event.message || event.error || "助手流式响应失败");
        options.onEvent?.(event);
      } catch (error) {
        if (error instanceof SyntaxError) continue;
        throw error;
      }
    }
  };

  try {
    while (true) {
      if (options.signal?.aborted) throw abortError(options.signal);
      const part = await reader.read();
      if (part.done) break;
      consume(decoder.decode(part.value, { stream: true }));
    }
    consume(decoder.decode());
    if (buffer.trim()) consume("\n\n");
  } finally {
    options.signal?.removeEventListener("abort", cancelReader);
  }
  if (options.signal?.aborted) throw abortError(options.signal);
  if (streamError) throw new Error(streamError);
  const final = finalRef.current;
  if (!final) throw new Error("Agent 流式响应不完整，请重试。");
  return { ...final, message: String(final.message || streamedText || "") };
}

/**
 * 回复一条待确认操作。
 *
 * 只把 action 发回服务端：执行哪个调用由服务端记录的 pending 决定，
 * 这里（以及任何前端）都没有办法拼一个新调用出来执行。
 */
export async function resumeAgentRun(
  id: string,
  action: "approve" | "reject" | "undo",
  options: { signal?: AbortSignal; onCommandStep?: AgentExecutionStepListener } = {},
): Promise<AgentResumeResult> {
  const response = await fetch(`/api/agent/runs/${encodeURIComponent(id)}`, {
    cache: "no-store",
    method: "POST",
    headers: { "Content-Type": "application/json", ...(options.onCommandStep ? { Accept: "text/event-stream" } : {}) },
    signal: options.signal,
    body: JSON.stringify({ action }),
  });
  let data: AgentResumeResult = {};
  if (response.ok && response.headers.get("content-type")?.includes("text/event-stream")) {
    data = await readAgentEventStream(response, {
      signal: options.signal,
      onEvent: (event) => { if (event.type === "command_step" && event.commandStep) options.onCommandStep?.(event.commandStep); },
    }) as AgentResumeResult;
  } else try {
    const payload: unknown = await response.json();
    data = payload && typeof payload === "object" && !Array.isArray(payload)
      ? payload as AgentResumeResult
      : {};
  } catch {
    if (action === "undo" && response.ok) {
      throw new Error("撤销请求已发出，但服务器响应无法核对；请先检查文件，再决定是否重试。");
    }
  }
  const status = data.resumeStatus ?? response.status;
  if (!response.ok || status >= 400) {
    const error = Object.assign(new Error(String(data?.error || `无法核对执行回执（${status}）。`)), { status, consumed: false });
    error.consumed = data?.consumed === true;
    throw error;
  }
  if (options.onCommandStep && (typeof data.ok !== "boolean" || typeof data.message !== "string")) {
    throw new Error("没有收到完整的命令回执。请先核对结果。");
  }
  if (action === "undo" && data.ok !== true) {
    const detail = typeof data.error === "string" && data.error ? `：${data.error}` : "";
    throw new Error(`服务器未确认撤销结果${detail}；请先检查文件，再决定是否重试。`);
  }
  return data;
}

import type { AgentProgressSnapshot, AgentProgressStage, AgentProgressStep } from "@/packages/contracts/agent";
export type { AgentProgressSnapshot, AgentProgressStage, AgentProgressStep };


/**
 * 读一条长任务进度快照：主管线在真正耗时的节点写，前端在这里读。
 *
 * 读不到（没开始、已过期、id 不合法）就回 null；任何失败都不该让这一轮对话出错。
 */
export async function readAgentProgress(
  runId: string,
  signal?: AbortSignal,
): Promise<AgentProgressSnapshot | null> {
  try {
    const response = await fetch(`/api/agent/progress?runId=${encodeURIComponent(runId)}`, { cache: "no-store", signal });
    if (!response.ok) return null;
    const data = (await response.json().catch(() => null)) as { progress?: AgentProgressSnapshot | null } | null;
    return data?.progress || null;
  } catch {
    return null;
  }
}

/**
 * 按 runId 轮询长任务进度：主管线在工具轮里写快照（app/api/agent/progress），前端在这里读。
 *
 * - 用户停止或读到完成快照（done）后，轮询会结束；可选 maxPolls 仅供有限生命周期调用使用；
 * - 同一步骤超过 3 秒没变就带上秒表：模型单次思考可能很久，秒表让用户看到确实在往前走。
 *
 * 返回手动停止的函数；读进度失败只是没有进度，不会影响这一轮对话。
 */
export function pollAgentProgress(
  runId: string,
  options: {
    signal?: AbortSignal;
    onProgress: (progress: { stage: AgentProgressStage; message: string; steps: AgentProgressStep[] }) => void;
    intervalMs?: number;
    maxPolls?: number;
  },
): () => void {
  const intervalMs = options.intervalMs ?? 900;
  // Managed AgentRuns have no client-side duration limit. Their durable run
  // lifecycle or the caller's AbortSignal ends this best-effort projection.
  const maxPolls = options.maxPolls;
  let stopped = false;
  let polls = 0;
  let updatedAt = 0;
  let startedAt = 0;
  let stage: AgentProgressStage = "thinking";
  let message = "";
  let steps: AgentProgressStep[] = [];
  let elapsed = 0;
  let timer: number | undefined;
  const stop = () => {
    stopped = true;
    if (timer !== undefined) {
      globalThis.clearTimeout(timer);
      timer = undefined;
    }
    options.signal?.removeEventListener('abort', stop);
  };
  if (options.signal?.aborted) stop();
  else options.signal?.addEventListener("abort", stop, { once: true });
  const tick = async () => {
    if (stopped) return;
    polls += 1;
    const snapshot = await readAgentProgress(runId, options.signal);
    if (stopped) return;
    if (snapshot) {
      if (snapshot.updatedAt !== updatedAt || snapshot.stage !== stage || snapshot.message !== message || snapshot.done) {
        updatedAt = snapshot.updatedAt;
        startedAt = snapshot.startedAt;
        stage = snapshot.stage;
        message = snapshot.message;
        steps = Array.isArray(snapshot.steps) ? snapshot.steps.map((step) => ({ ...step })) : [];
        elapsed = 0;
        options.onProgress({ stage, message, steps });
      } else {
        /* 秒表只在整秒变化时刷新：同一步骤里也要看得出还在走。 */
        const seconds = Math.floor((Date.now() - startedAt) / 1000);
        if (seconds >= 3 && seconds !== elapsed) {
          elapsed = seconds;
          options.onProgress({ stage, message: `${message}（本轮已 ${seconds}s）`, steps });
        }
      }
    }
    if (stopped || snapshot?.done || (maxPolls !== undefined && polls >= maxPolls)) return stop();
    timer = window.setTimeout(() => { timer = undefined; void tick(); }, intervalMs);
  };
  void tick();
  return stop;
}
export async function requestAgent(
  payload: AgentRequestPayload,
  options: AgentRequestOptions = {},
): Promise<AgentResponse> {
  const request = fetch("/api/agent", {
    cache: "no-store",
    method: "POST",
    headers: { "Content-Type": "application/json",
      ...(payload.managedRun && isAgentProjectGrantRevision(options.projectGrantRevision)
        ? { [AGENT_PROJECT_GRANT_HEADER]: options.projectGrantRevision } : {}) },
    signal: options.signal,
    body: JSON.stringify({
      ...payload,
      messages: payload.messages.slice(-AGENT_CONTEXT_MESSAGE_LIMIT),
      stream: payload.managedRun !== true,
    }),
  });
  let response: Response;
  try {
    response = await request;
  } catch (error) {
    if (payload.managedRun && payload.runId && !options.signal?.aborted) {
      return waitForAssistantRun(payload.runId, options);
    }
    throw error;
  }

  let data: AgentResponse;
  if (response.headers.get("content-type")?.includes("text/event-stream")) {
    data = await readAgentEventStream(response, options);
  } else {
    data = (await response.json().catch(() => ({}))) as AgentResponse;
  }
  if (payload.managedRun && payload.runId && (response.ok || response.status >= 500)) {
    const initial = data.runControl as AgentAssistantRunStatus | undefined;
    if (isAssistantRunStatus(initial, payload.runId)) options.onRunStatus?.(initial);
    return waitForAssistantRun(payload.runId, options);
  }
  if (data.pending || response.status === 202) {
    const pendingError = new Error(String(data.message || data.error || "任务仍在后台处理中，请勿重复提交")) as Error & { agentPending?: boolean; taskId?: string };
    pendingError.agentPending = true;
    pendingError.taskId = typeof data.taskId === "string" ? data.taskId : undefined;
    throw pendingError;
  }
  if (!response.ok) {
    const error = Object.assign(new Error(String(data.error || data.message || `Agent 请求失败：${response.status}`)), { status: response.status }) as AgentInterruptedRunError;
    if (Array.isArray(data.progressSteps)) error.progressSteps = data.progressSteps;
    if (data.commandSteps?.length) error.commandSteps = readCommandSteps(data.commandSteps);
    throw error;
  }
  return data;
}

export type AgentAssistantRunGuidance = {
  kind: "working" | "paused" | "waiting_for_input" | "waiting_for_approval" | "stopping" | "terminal";
  label: string;
  detail: string;
  inputPrompt?: string;
  inputPlaceholder?: string;
};

const checkNames: Record<AgentVerificationCheck, string> = {
  test: '测试', build: '构建', typecheck: '类型检查', lint: '代码规范检查', verify: '项目检查',
};

function verificationHistory(status: AgentAssistantRunStatus) {
  const summary = readAgentVerificationSummary(status.verificationSummary);
  const sequence = status.verificationSummary?.checkpointSequence;
  const current = status.checkpoint?.sequence;
  if (!summary || !sequence || !Number.isSafeInteger(sequence) || sequence < 1 || !current || sequence > current) return '';
  const { passed, pending, verifiedReadbacks, pendingReadbacks, pendingRetests, unconfirmed } = summary;
  const parts = [
    summary.checks && `项目检查已通过 ${summary.checks.passed}/${summary.checks.total} 项`,
    passed.length && `已通过${passed.map((key) => checkNames[key]).join('、')}`,
    pending.length && `待检查${pending.map((key) => checkNames[key]).join('、')}`,
    verifiedReadbacks && `已读回核对 ${verifiedReadbacks} 次`,
    pendingReadbacks && `${pendingReadbacks} 个目标待读回`,
    pendingRetests && `${pendingRetests} 项失败检查待复测`,
    unconfirmed && '存在未确认的工具回执',
  ].filter(Boolean);
  const caveat = sequence < current ? '后续步骤尚未核验，以上记录可能已过期。' : '继续后需重新核验。';
  return ` 上次验收记录中，${parts.join('，')}。${caveat}`;
}

/** Shared user-facing guidance for both the main chat and Canvas Agent. */
export function assistantRunGuidance(status: AgentAssistantRunImageDeliveryStatus): AgentAssistantRunGuidance {
  if (status.state === "waiting_for_approval") return {
    kind: "waiting_for_approval", label: "等待确认", detail: "请查看消息中的操作和影响范围。确认后才会执行。",
  };
  if (status.state === "executing_approval") return {
    kind: "working", label: "正在执行已确认的步骤", detail: "正在核对执行结果，请勿重复提交。",
  };
  if (status.state === "paused") return {
    kind: "paused",
    label: "任务已暂停",
    detail: "当前步骤已经安全停下，可以继续任务。",
  };
  const interruptedInputRequest = status.state === "interrupted" ? status.recoveryInputRequest : undefined;
  const inputRequest = interruptedInputRequest || status.inputRequest;
  const interruptedWhileWaiting = status.state === "interrupted"
    && status.recovery === "safe_to_continue"
    && status.checkpoint?.phase === "waiting"
    && Boolean(interruptedInputRequest);
  if (status.state === "waiting_for_input" || interruptedWhileWaiting) {
    const prompt = typeof inputRequest?.prompt === "string" && inputRequest.prompt.trim()
      ? inputRequest.prompt.trim()
      : "请补充必要信息后继续。";
    return {
      kind: "waiting_for_input",
      label: interruptedWhileWaiting ? "任务已中断，等待补充" : "需要你的补充",
      detail: prompt,
      inputPrompt: prompt,
      ...(typeof inputRequest?.placeholder === "string" && inputRequest.placeholder.trim()
        ? { inputPlaceholder: inputRequest.placeholder.trim() }
        : {}),
    };
  }
  if (status.state === "pausing") return {
    kind: "working",
    label: "暂停中",
    detail: "正在等待当前步骤结束。",
  };
  if (status.state === "cancelling") return {
    kind: "stopping",
    label: "停止中",
    detail: "正在等待当前步骤结束。",
  };
  if (status.state === 'interrupted' && status.mcpJobAvailable && canControlAssistantRun(status, 'resume_interrupted')) return {
    kind: 'terminal', label: '外部任务已受理', detail: '继续时只查询原任务进度，不会重新提交。',
  };
  if (status.state === 'interrupted' && status.projectRetestAvailable && canControlAssistantRun(status, 'resume_interrupted')) return {
    kind: 'terminal', label: '修复后复测中断', detail: '将核对项目内容与授权，只读运行原检查，不会重复修改文件。',
  };
  if (status.state === 'interrupted' && status.savedImageDeliveryAvailable && canControlAssistantRun(status, 'resume_interrupted')) return {
    kind: 'terminal', label: '图片已保存，交付中断', detail: '继续时会核对原图并交付，不会重新生成或再次计费。',
  };
  if (status.state === 'interrupted' && status.automaticRecoveryPending) return {
    kind: 'working', label: '正在自动恢复', detail: '安全检查点和已完成步骤已保存，系统会自动续跑；你可以随时停止。',
  };
  if (status.state === 'failed' && status.verificationGap) return {
    kind: 'terminal', label: '验收未通过', detail: status.error || '尚未取得完成任务所需的证据。',
  };
  if (["succeeded", "failed", "cancelled", "interrupted"].includes(status.state)) return {
    kind: "terminal",
    label: status.state === "succeeded"
      ? "任务已完成"
      : status.state === "failed"
        ? "任务失败"
        : status.state === "cancelled"
          ? "任务已取消"
          : "任务已中断",
    detail: (status.state === "succeeded"
      ? status.error || "这轮任务已经结束。"
      : status.state === "failed"
        ? status.error || "这轮任务执行失败，未生成可交付结果。"
        : status.state === "cancelled"
          ? status.error || "这轮任务已取消。"
          : status.recovery === "safe_to_continue"
            ? "任务有安全检查点；系统会自动续跑可核验的步骤，异常时可从检查点继续。"
            : status.recovery === "needs_review"
              ? "任务停在可能产生外部副作用的工具步骤；请先检查已有产物，再决定是否重试。"
              : status.error || "任务缺少可重建的执行上下文，请检查已有产物后再决定是否重新提交。")
      + (status.state === 'interrupted' ? verificationHistory(status) : ''),
  };
  return {
    kind: "working",
    label: "任务正在运行",
    detail: "助手正在执行当前任务。",
  };
}

export function assistantRunStatusLabel(status: AgentAssistantRunStatus) {
  return assistantRunGuidance(status).label;
}

function isAssistantRunStatus(value: AgentAssistantRunStatus | undefined, runId: string): value is AgentAssistantRunStatus {
  return value?.runId === runId && typeof value.updatedAt === "string" && Number.isFinite(value.completedToolCalls)
    && ["running", "paused", "pausing", "waiting_for_input", "waiting_for_approval", "executing_approval", "cancelling", "succeeded", "failed", "cancelled", "interrupted"].includes(value.state);
}

export function canControlAssistantRun(status: AgentAssistantRunImageDeliveryStatus, action: AgentAssistantRunAction) {
  if (action === "cancel") return status.automaticRecoveryPending === true
    || status.state === "running" || status.state === "pausing" || status.state === "paused";
  if (action === "pause") return status.state === "running";
  if (action === "resume") return status.state === "paused";
  if (action === "resume_mcp_job") return status.state === "interrupted" && status.recovery === "safe_to_continue"
    && status.mcpJobAvailable === true && status.mcpJobAutoResumeAvailable === true;
  if (action === "resume_interrupted") return status.state === "interrupted" && status.automaticRecoveryPending !== true
    && status.recovery === "safe_to_continue"
    && status.checkpoint?.phase !== "waiting" && !status.recoveryInputRequest
    && status.executionPlan?.status !== "ready"
    && (status.resumeCapability === "text_only" || status.savedImageDeliveryAvailable === true
      || status.mcpJobAvailable === true || status.projectRetestAvailable === true);
  return false;
}

/**
 * Automatic recovery is limited to durable, completed checkpoints. Waiting
 * questions and unconfirmed plans stay in the user-facing interaction flow.
 */
export function canAutomaticallyResumeAssistantRun(status: AgentAssistantRunImageDeliveryStatus) {
  const checkpoint = status.checkpoint;
  if (status.state !== "interrupted" || status.automaticResumeBlocked === true
    || status.recovery !== "safe_to_continue" || !checkpoint
    || checkpoint.phase === "waiting" || status.recoveryInputRequest
    || status.executionPlan?.status === "ready") return false;
  // The job adapter deliberately grants a single automatic read. Never
  // fall through to generic text recovery after that capability is consumed.
  if (status.mcpJobAvailable) return canControlAssistantRun(status, "resume_mcp_job");
  if (status.projectRetestAvailable === true) return checkpoint.phase === "after_tool"
    && checkpoint.outcome === "completed" && canControlAssistantRun(status, "resume_interrupted");
  if (status.savedImageDeliveryAvailable === true) return checkpoint.phase === "after_tool"
    && checkpoint.outcome === "completed" && checkpoint.replay === "safe"
    && canControlAssistantRun(status, "resume_interrupted");
  return status.resumeCapability === "text_only"
    && status.checkpoint?.phase === "after_tool"
    && status.checkpoint.outcome === "completed"
    && status.checkpoint.replay === "safe"
    && canControlAssistantRun(status, "resume_interrupted");
}

export function shouldAcceptAssistantRunStatus(current: AgentAssistantRunStatus | undefined, next: AgentAssistantRunStatus) {
  return !current || current.runId !== next.runId || next.updatedAt >= current.updatedAt;
}

async function assistantRunRequest(runId: string, signal?: AbortSignal, action?: AgentAssistantRunAction) {
  const url = '/api/agent/runs/' + encodeURIComponent(runId) + '/execution';
  const response = await fetch(url, {
    cache: "no-store", signal,
    ...(action ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) } : {}),
  });
  const data = await response.json().catch(() => null) as (AgentAssistantRunReply & { error?: string }) | null;
  if (!response.ok || !isAssistantRunStatus(data?.run, runId)) {
    throw Object.assign(new Error(data?.error || ('无法读取助手任务（' + response.status + '）')), { status: response.status });
  }
  return data;
}

export async function controlAssistantRun(runId: string, action: AgentAssistantRunAction, signal?: AbortSignal) {
  return (await assistantRunRequest(runId, signal, action)).run;
}

export async function sendAssistantRunGuidance(
  runId: string,
  questionId: string,
  text: string,
  options: { signal?: AbortSignal; steerItemId?: string } = {},
): Promise<AgentAssistantRunReply> {
  const response = await fetch('/api/agent/runs/' + encodeURIComponent(runId) + '/guidance', {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    signal: options.signal,
    body: JSON.stringify(options.steerItemId ? { kind: 'steer', itemId: options.steerItemId, text } : { questionId, text }),
  });
  const data = await response.json().catch(() => null) as (AgentAssistantRunReply & { error?: string }) | null;
  if (!response.ok || !isAssistantRunStatus(data?.run, runId)) {
    throw Object.assign(new Error(data?.error || ('无法继续助手任务（' + response.status + '）')), { status: response.status });
  }
  return data;
}

function waitForAssistantPoll(delayMs: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, delayMs);
    const onAbort = () => {
      clearTimeout(timer);
      if (signal) reject(abortError(signal));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}

/** Reattaching observes the existing run without re-submitting the Agent request. */
export async function waitForAssistantRun(runId: string, options: AgentRequestOptions = {}, intervalMs = 900): Promise<AgentResponse> {
  let misses = 0;
  let attemptedAutomaticRecovery = false;
  let disconnected = false;
  // The run record and its durable result are persisted separately. A worker
  // can therefore publish `succeeded` a little before the delivery receipt is
  // visible to the polling endpoint. Keep observing that same terminal run for
  // a bounded window instead of turning a successful task into a false error.
  let terminalResultWaitStartedAt: number | undefined;
  const terminalResultGraceMs = 10_000;
  let lastStatus: AgentAssistantRunStatus | undefined;
  let statusSignature = "";
  let lastCommandSteps = "";
  let lastPartialText = "";
  while (true) {
    if (options.signal?.aborted) throw abortError(options.signal);
    let reply: AgentAssistantRunReply;
    try {
      reply = await assistantRunRequest(runId, options.signal);
      if (!attemptedAutomaticRecovery && canAutomaticallyResumeAssistantRun(reply.run)) {
        // The atomic server claim fences concurrent tabs. If another tab won,
        // re-read the same run instead of reporting a failure or resubmitting.
        attemptedAutomaticRecovery = true;
        const action = canControlAssistantRun(reply.run, "resume_mcp_job") ? "resume_mcp_job" : "resume_interrupted";
        try {
          reply = await assistantRunRequest(runId, options.signal, action);
        } catch (error) {
          if ((error as { status?: number } | null)?.status !== 409) throw error;
          reply = await assistantRunRequest(runId, options.signal);
        }
      }
      misses = 0;
      if (disconnected) {
        options.onRunConnectionIssue?.("");
        statusSignature = ""; // Force a fresh projection after a transient warning.
      }
      disconnected = false;
    } catch (error) {
      if (options.signal?.aborted) throw abortError(options.signal);
      const status = (error as { status?: number } | null)?.status;
      if (status === 404 && ++misses >= 4) {
        const lookupError = new Error("找不到原助手任务。请检查已有产物或外部操作结果后再决定是否重试。") as AgentInterruptedRunError;
        lookupError.name = "AgentRunLookupError";
        throw lookupError;
      }
      if (!disconnected) {
        const connectionIssue = "暂时无法确认任务状态，正在重新连接…";
        options.onRunConnectionIssue?.(connectionIssue);
        if (lastStatus) options.onRunStatus?.({ ...lastStatus, connectionIssue });
      }
      disconnected = true;
      await waitForAssistantPoll(intervalMs * 2, options.signal);
      continue;
    }
    lastStatus = reply.run;
    // Stream deltas and command output are independent of the lifecycle record.
    const signature = options.onRunStatus ? JSON.stringify(reply.run) : "";
    if (signature !== statusSignature) options.onRunStatus?.(reply.run);
    statusSignature = signature;
    const partialText = reply.partialText;
    if (typeof partialText === "string" && partialText.length > lastPartialText.length && partialText.startsWith(lastPartialText)) {
      options.onEvent?.({ type: "delta", text: partialText.slice(lastPartialText.length) });
      lastPartialText = partialText;
    }
    const steps = readCommandSteps(reply.commandSteps, true);
    if (steps.length) {
      const signature = JSON.stringify(steps);
      if (lastCommandSteps !== signature) options.onCommandSteps?.(steps);
      lastCommandSteps = signature;
    }
    if (reply.run.state === "succeeded" || reply.run.state === "waiting_for_approval") {
      if (!reply.result) {
        terminalResultWaitStartedAt ??= Date.now();
        if (Date.now() - terminalResultWaitStartedAt < terminalResultGraceMs) {
          await waitForAssistantPoll(Math.max(100, Math.min(intervalMs || 100, 900)), options.signal);
          continue;
        }
        const error = new Error("助手任务已完成，但交付回执暂未同步。请稍后重新打开该任务查看结果。") as AgentInterruptedRunError;
        error.name = "AgentRunResultSyncError";
        error.terminalState = reply.run.state;
        error.resultUnconfirmed = true;
        if (steps.length) error.commandSteps = steps;
        throw error;
      }
      terminalResultWaitStartedAt = undefined;
      return { ...(reply.result as AgentResponse), ...(steps.length ? { commandSteps: steps } : {}) };
    }
    terminalResultWaitStartedAt = undefined;
    if (reply.run.state === "cancelled") {
      if (reply.result?.cancelled === true && reply.result.resultState === "partial") return {
        ...(reply.result as AgentResponse), ...(steps.length ? { commandSteps: steps } : {}),
      };
      throw Object.assign(new DOMException("已停止这一轮回答。", "AbortError"), {
        terminalState: "cancelled", progressSteps: reply.result?.progressSteps, commandSteps: steps,
      });
    }
    // Keep failed verification visible without hiding the user's saved candidate or command history.
    if (reply.run.state === 'failed' && reply.run.verificationGap && reply.result?.ok !== false
      && reply.result?.resultState === 'partial' && reply.result.verificationGap === reply.run.verificationGap
      && typeof reply.result.message === 'string' && reply.result.message.trim()) {
      return { ...(reply.result as AgentResponse), ...(steps.length ? { commandSteps: steps } : {}) };
    }
    if (reply.run.state === "interrupted" && reply.run.automaticRecoveryPending) {
      await waitForAssistantPoll(intervalMs, options.signal);
      continue;
    }
    if (reply.run.state === "failed" || reply.run.state === "interrupted") {
      const error = new Error(reply.run.error || String(reply.result?.error || "助手任务未完成。")) as AgentInterruptedRunError;
      error.name = reply.run.state === "interrupted" ? "AgentInterruptedError" : "AgentRunFailedError";
      error.terminalState = reply.run.state;
      error.resultUnconfirmed = reply.result?.pending === true || reply.result?.resultState === "unconfirmed"
        || reply.result?.errorCode === "provider_result_unconfirmed" || reply.result?.imageResultConfirmed === false;
      if (Array.isArray(reply.result?.progressSteps)) error.progressSteps = reply.result.progressSteps as AgentProgressStep[];
      if (steps.length) error.commandSteps = steps;
      if (reply.run.state === "interrupted") error.agentRunStatus = reply.run;
      throw error;
    }
    await waitForAssistantPoll(["paused", "waiting_for_input"].includes(reply.run.state) ? intervalMs * 2 : intervalMs, options.signal);
  }
}
