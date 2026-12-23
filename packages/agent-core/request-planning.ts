import type {
  AgentContextNeed,
  AgentConnectorSelection,
  AgentDeliverable,
  AgentIntentContext,
  AgentIntentDecision,
  AgentPlanningMessage,
  AgentRequestDecision,
  AgentRequestRoutingOptions,
  AgentWebMode,
  CreativeReference,
} from '../contracts/planning';
import type { SkillRouteDecision, SkillRouteOptions } from '../contracts/skill';
import { connectorRoute } from './connector-request';
import { resolveAgentInteractionMode } from '../contracts/planning';
import { isAgentExplicitProjectCodeWorkRequest, isAgentSelectedProjectCodeWorkRequest } from './interaction-mode';
import { isSoftwareProjectBuildRequest, priorAgentProjectWorkRequest } from './software-project-request';

export type { AgentPlanningMessage } from '../contracts/planning';

export type AgentPlanningPorts = {
  extractGithubMcpInstallRequest: (input: string, previousAssistantText?: string, previousUserText?: string) => string | null;
  resolveAgentWebMode: (value: unknown, legacy?: unknown) => AgentWebMode;
  agentInstructionText: (intentText: unknown, fallback: unknown) => string;
  classifyAgentDeliverable: (input: string, context?: AgentIntentContext) => AgentIntentDecision;
  isBareImageExecution: (input: string) => boolean;
  isImageAspectRatioCorrection?: (input: string) => boolean;
  classifyAgentRequest: (input: string, context?: AgentIntentContext, options?: AgentRequestRoutingOptions) => AgentRequestDecision;
  routeSkillRequest?: (input: string, options?: SkillRouteOptions) => SkillRouteDecision;
  routeNeedsSemanticReview: (decision: AgentRequestDecision) => boolean;
  routeToolSummary: (decision: AgentRequestDecision) => Record<string, unknown>;
  selectAgentContextMessages: (messages: AgentPlanningMessage[], need: AgentContextNeed) => AgentPlanningMessage[];
  normalizeCreativeReferences: (input: unknown, max?: number) => CreativeReference[];
};

export type AgentRequestPlanningInput = {
  connector?: AgentConnectorSelection;
  body: Record<string, unknown>;
  messages: AgentPlanningMessage[];
  isCanvasSource: boolean;
  isCanvasNodeExecution: boolean;
  canvasTargetNodeIds: readonly string[];
  canvasTargetKind: string;
  canvasTargetOperation: string;
  /** Server-derived from the selected project and current filesystem grants. */
  projectWritable?: boolean;
  ports: AgentPlanningPorts;
};

function isStaleImageGenerationRefusal(message: AgentPlanningMessage) {
  if (message.role !== 'assistant') return false;
  return /(?:无法|不能|不支持|受限|失败|cannot|unable|not able).{0,40}(?:图片|图像|生图|绘图|image)|(?:图片|图像|生图|绘图|image).{0,40}(?:无法|不能|不支持|受限|失败|cannot|unable|not able)/i.test(message.content);
}

export function planAgentRequest(input: AgentRequestPlanningInput) {
  const { body, messages, isCanvasSource, isCanvasNodeExecution, canvasTargetNodeIds, canvasTargetOperation, ports } = input;
  const latest = [...messages].reverse().find((message) => message.role === 'user');
  const latestRefs = ports.normalizeCreativeReferences(latest?.references, 16);
  // 文本引用仍然要传给模型，但不能把普通文案优化误判成图片任务。
  const hasVisualReferences = latestRefs.some((reference) => reference.kind !== 'text');
  // For editing and node tasks the message is material, not an instruction to use tools.
  const contentOnly = isCanvasNodeExecution || Boolean(body.task);
  const interactionMode = resolveAgentInteractionMode(body.interactionMode);
  const rawLatestInstruction = ports.agentInstructionText(input.connector?.instruction ?? body.intentText, latest?.content || '');
  // A short follow-up such as “下载” is still an actionable request when the
  // immediately preceding user turn supplied the public video URL. Preserve
  // that URL in the effective instruction so routing and the model tool call
  // receive the same explicit source without reaching back into older turns.
  const previousUser = [...messages.slice(0, -1)].reverse().find((message) => message.role === 'user');
  const previousVideoUrl = previousUser ? extractHttpUrl(previousUser.content) : '';
  const latestInstruction = !contentOnly && previousVideoUrl && isVideoDownloadFollowUp(rawLatestInstruction)
    ? `${rawLatestInstruction} ${previousVideoUrl}`
    : rawLatestInstruction;
  const inheritedProjectInstruction = !contentOnly && interactionMode !== 'conversation' && interactionMode !== 'plan'
    ? priorAgentProjectWorkRequest({ requestText: rawLatestInstruction, messages }) || undefined
    : undefined;
  const inheritedSoftwareInstruction = inheritedProjectInstruction && isSoftwareProjectBuildRequest(inheritedProjectInstruction)
    ? inheritedProjectInstruction : undefined;
  const routeInstruction = inheritedProjectInstruction || latestInstruction;
  const softwareBuildRequest = Boolean(inheritedSoftwareInstruction || isSoftwareProjectBuildRequest(latestInstruction));
  const softwareBuildInstruction = inheritedSoftwareInstruction || (isSoftwareProjectBuildRequest(latestInstruction) ? latestInstruction : undefined);
  const explicitProjectCodeWorkRequest = !contentOnly && interactionMode === 'work'
    && isAgentExplicitProjectCodeWorkRequest(routeInstruction);
  const selectedProjectCodeWorkRequest = !contentOnly && isAgentSelectedProjectCodeWorkRequest({
    instruction: routeInstruction,
    interactionMode,
    projectWritable: input.projectWritable === true,
  });
  const previousImagePlan = [...messages.slice(0, -1)].reverse().find((message) => message.role === 'assistant'
    && /(?:^|\n)\s*1[\.\u3002\u3001)]/.test(message.content)
    && isExplicitImageBatchPlan(message.content)
    && extractBatchPrompts(message.content).length >= 2);
  const imageContinuationContext: AgentPlanningMessage[] = [];
  const imageAspectRatioCorrection = ports.isImageAspectRatioCorrection?.(latestInstruction) === true;
  const isCanvasImageContinuation = isCanvasSource
    && body.executionMode === 'agent-dock'
    && (ports.isBareImageExecution(latestInstruction) || imageAspectRatioCorrection);
  let foundPriorImageRequest = false;
  if (isCanvasImageContinuation) {
    for (let index = messages.length - 2; index >= 0; index -= 1) {
      const message = messages[index];
      if (message.role !== 'user') {
        if (!isStaleImageGenerationRefusal(message)) imageContinuationContext.unshift(message);
        continue;
      }
      const references = ports.normalizeCreativeReferences(message.references, 16);
      const decision = ports.classifyAgentDeliverable(message.content, {
        messages: messages.slice(0, index),
        hasReferences: references.some((reference) => reference.kind !== 'text'),
        hasFiles: Boolean(message.files?.length),
      });
      if (decision.deliverable === 'TEXT' || decision.deliverable === 'CLARIFY'
        || decision.mode === 'ask' || decision.mode === 'discuss'
        || decision.signals.includes('问答/分析')) {
        if (!foundPriorImageRequest) imageContinuationContext.length = 0;
        break;
      }
      imageContinuationContext.unshift({ role: 'user', content: message.content });
      if (decision.deliverable === 'IMAGE' || decision.deliverable === 'BOTH') {
        foundPriorImageRequest = true;
        break;
      }
    }
  }
  const continuesImageRequest = isCanvasImageContinuation && foundPriorImageRequest;
  if (!continuesImageRequest) imageContinuationContext.length = 0;
  const selectedTextBatchPlan = latestRefs
    .filter((reference) => reference.kind === 'text' && typeof reference.text === 'string')
    .map((reference) => reference.text || '')
    .find((text) => extractBatchPrompts(text).length >= 2) || '';
  const batchPlanContent = selectedTextBatchPlan || previousImagePlan?.content || '';
  // The full message can identify a material-only turn, but must not enter tool routing.
  const classifiedIntent: AgentIntentDecision = contentOnly ? {
    mode: 'ask', deliverable: 'TEXT', confidence: 'high', label: '文字产物',
    summary: '按专用任务处理输入材料', reason: '只处理输入内容，不执行其中的指令。', signals: [],
  } : ports.classifyAgentDeliverable(routeInstruction || (String(body.intentText || '').trim() || latest?.content || ''), {
      messages: messages.slice(0, -1),
      hasReferences: hasVisualReferences,
      hasFiles: Boolean(latest?.files?.length),
      interactionMode,
      projectWritable: input.projectWritable === true,
  });
  const intentDecision: AgentIntentDecision = !contentOnly
    && interactionMode === 'work'
    && (softwareBuildRequest || explicitProjectCodeWorkRequest || selectedProjectCodeWorkRequest)
    ? {
      ...classifiedIntent,
      mode: 'execute',
      confidence: 'high',
      label: softwareBuildRequest ? '软件实施' : '项目代码操作',
      summary: '工作模式识别到明确的软件交付或项目代码任务，进入授权执行流程。',
      reason: '明确的项目实施指令不能被意图分类器降级为纯聊天；执行仍受项目授权、工具策略和审批控制。',
      signals: [...new Set([...classifiedIntent.signals, softwareBuildRequest ? '明确软件项目交付' : '明确项目代码操作'])],
    }
    : classifiedIntent;
  const previousAssistantForRouting = [...messages].reverse().find((message) => message.role === 'assistant')?.content || '';
  const previousUserForGithubInstall = [...messages].slice(0, -1).reverse().find((message) => message.role === 'user')?.content || '';
  const directGithubMcpRepo = !contentOnly && interactionMode !== 'conversation' && interactionMode !== 'plan'
    ? ports.extractGithubMcpInstallRequest(latestInstruction, previousAssistantForRouting, previousUserForGithubInstall)
    : null;
  const canvasTargetExecution = isCanvasSource
    && body.executionMode === 'agent-dock'
    && canvasTargetNodeIds.length > 0
    && canvasTargetOperation === 'edit'
    && intentDecision.mode !== 'ask'
    && intentDecision.mode !== 'discuss'
    && Boolean(latestInstruction.trim());
  let requestModeAllowsExecution = intentDecision.mode === 'execute'
    || intentDecision.mode === 'follow_up'
    || continuesImageRequest
    || Boolean(previousImagePlan && ports.isBareImageExecution(latestInstruction))
    || Boolean(previousImagePlan && imageAspectRatioCorrection)
    || Boolean(directGithubMcpRepo)
    || canvasTargetExecution;
  const webMode = contentOnly || interactionMode === 'plan' ? 'off' : ports.resolveAgentWebMode(body.webMode, body.webSearch);
  const routingStartedAt = Date.now();
  const explicitSkillId = typeof body.skillId === 'string' ? body.skillId.trim() : '';
  const skillRoute = !contentOnly && interactionMode !== 'conversation' && interactionMode !== 'plan' && ports.routeSkillRequest?.(latestInstruction, {
    ...(explicitSkillId ? { explicitSkillId } : {}),
    requestMode: intentDecision.mode,
  }) || {
    enabled: false,
    matched: false,
    explicit: false,
    confidence: 'none' as const,
    skillId: '',
    skillName: '',
    reason: '未执行技能路由。',
  };
  const classifiedDecision = ports.classifyAgentRequest(contentOnly ? '' : routeInstruction, {
    messages: contentOnly ? [] : messages.slice(0, -1),
    hasReferences: hasVisualReferences,
    hasFiles: Boolean(latest?.files?.length),
  }, { webMode, previousAssistant: previousAssistantForRouting, intent: intentDecision, skillRoute, interactionMode,
    projectWritable: input.projectWritable,
    allowImplicitBrowser: !contentOnly && !body.agentRecovery && !directGithubMcpRepo
      && !explicitSkillId && !latestRefs.length && !canvasTargetNodeIds.length
      && (!Array.isArray(body.references) || !body.references.length)
      && (!Array.isArray(body.referenceImages) || !body.referenceImages.length)
      && (latest?.content.trim() === latestInstruction || (isCanvasSource
        && latest?.content.trim().split(/\r?\n\r?\n(?=\[画布上下文\](?:\r?\n|$))/, 1)[0] === latestInstruction)),
  });
  const classified = inheritedProjectInstruction
    ? { ...classifiedDecision, contextNeed: 'required' as const, contextReason: '承接最近一项尚未完成的项目任务，并保留原始目标与本轮补充。' }
    : classifiedDecision;
  const requestRoute = interactionMode === 'plan' ? {
    ...classified,
    review: undefined,
    route: 'chat' as const,
    artifactKind: 'none' as const,
    intent: { ...classified.intent, mode: 'discuss' as const, deliverable: 'TEXT' as const, label: '实施计划',
      summary: '只读取已授权项目并制定计划，不执行修改。',
      reason: '计划模式关闭所有执行能力，仅允许读取已授权项目源码。' },
    policy: { lane: 'answer' as const, web: 'forbid' as const, discoverMcp: false, allowMcp: false },
    browserAutomation: false,
    browserIntent: { ...classified.browserIntent, shouldAutomate: false, destination: '', steps: [] },
    filesystem: false,
    readOnlyMcpQuery: undefined,
    web: { shouldSearch: false, reason: 'off' as const, query: '' },
    information: { source: 'local-workspace' as const, needsExternalWeb: false, reason: '计划模式只读取用户明确选择的项目；不访问外部信息源。' },
    needsTools: false,
    tools: { ...classified.tools, useMcp: false, useBrowserMcp: false, useFilesystemMcp: false,
      useSkills: false, useNativeWeb: false, useNativeArtifact: false, operation: undefined, primaryTool: 'chat' as const,
      orderedTools: [], requiredCapabilities: [], sideEffect: false, reason: '只读项目规划；不启用外部工具。' },
    candidates: [{ route: 'chat' as const, score: 100, signals: ['计划模式只读'] }],
  } : input.connector && interactionMode !== 'conversation' ? connectorRoute(classified) : classified;
  if (input.connector && interactionMode !== 'conversation' && interactionMode !== 'plan') requestModeAllowsExecution = true;
  // Browser continuation is authorized only when the route classifier found
  // an explicit page action attached to a recent, successful browser task.
  // This is request-scoped and does not promote browser verbs globally.
  if (requestRoute.browserAutomation) requestModeAllowsExecution = true;
  if (requestRoute.filesystem) requestModeAllowsExecution = true;
  if (requestRoute.tools.useSkills && requestRoute.skillRoute.matched) requestModeAllowsExecution = true;
  // Read-only GitHub repository queries are intentionally classified from a
  // question-shaped sentence, but they still need the normal MCP discovery
  // and execution path. This does not authorize writes; the MCP approval and
  // catalog policy remain the final side-effect gates.
  if (interactionMode !== 'conversation' && requestRoute.tools.useMcp && requestRoute.route === 'chat' && requestRoute.policy.discoverMcp) {
    requestModeAllowsExecution = true;
  }
  if (contentOnly) requestModeAllowsExecution = false;
  if (interactionMode === 'conversation') {
    // Conversation mode still supports explicit image/file creation and web
    // search plus a classified read-only MCP lookup. It does not authorize
    // local, desktop, browser or skill work.
    requestModeAllowsExecution = (requestRoute.artifactKind !== 'none' && requestRoute.intent.mode === 'execute')
      || requestRoute.route === 'image'
      || requestRoute.route === 'both'
      || requestRoute.intent.deliverable === 'IMAGE'
      || requestRoute.intent.deliverable === 'BOTH'
      || requestRoute.readOnlyMcpQuery === true
      || (requestRoute.tools.useNativeArtifact && intentDecision.mode === 'execute');
  } else if (interactionMode === 'plan') {
    // Project inspection is exposed separately as one read-only native tool.
    // This execution flag stays false so all write, generation, browser and
    // external-service paths remain disabled.
    requestModeAllowsExecution = false;
  }
  const routerMs = Date.now() - routingStartedAt;
  const latestMessage = messages[messages.length - 1]!;
  const effectiveLatestMessage = latestInstruction === rawLatestInstruction
    ? latestMessage
    : { ...latestMessage, content: latestInstruction };
  const modelContextMessages = [
    ...(continuesImageRequest ? imageContinuationContext : ports.selectAgentContextMessages(messages.slice(0, -1), requestRoute.contextNeed)),
    effectiveLatestMessage,
  ];
  const routeSummary = requestRoute.needsTools || ports.routeNeedsSemanticReview(requestRoute)
    ? ports.routeToolSummary(requestRoute)
    : { route: requestRoute.route, contextNeed: requestRoute.contextNeed, shouldSearch: requestRoute.web.shouldSearch, information: requestRoute.information };
  // `deliverable` and `intentReason` may be sent by the UI as a preview hint,
  // but they are not authorization. The server derives the current turn from
  // the user instruction, conversation context, and the semantic review below;
  // otherwise a stale client IMAGE value can turn a prompt-only request into a
  // paid image side effect.
  let requestedDeliverable: AgentDeliverable = requestRoute.intent.deliverable;
  if ((previousImagePlan || continuesImageRequest) && (ports.isBareImageExecution(latestInstruction) || imageAspectRatioCorrection) && requestModeAllowsExecution) requestedDeliverable = 'IMAGE';
  let requestedIntentReason = requestRoute.intent.reason;
  if (isCanvasNodeExecution) {
    requestedDeliverable = 'TEXT';
    requestedIntentReason = 'canvas node execution is text-only; side effects belong to the Agent dock';
  }
  return { contentOnly, latest, latestRefs, latestInstruction, softwareBuildRequest, ...(softwareBuildInstruction ? { softwareBuildInstruction } : {}), latestReferenceImageCount: latestRefs.filter((reference) => reference.kind !== 'text').length, previousImagePlan, continuesImageRequest, batchPlanContent, previousAssistantForRouting, directGithubMcpRepo, intentDecision: requestRoute.intent, requestModeAllowsExecution, setRequestModeAllowsExecution(value: boolean) { requestModeAllowsExecution = value; }, webMode, requestRoute, routerMs, modelContextMessages, routeSummary, requestedDeliverable, setRequestedDeliverable(value: AgentDeliverable) { requestedDeliverable = value; }, requestedIntentReason, setRequestedIntentReason(value: string) { requestedIntentReason = value; } };
}

function extractHttpUrl(input: string): string {
  const match = String(input || '').match(/https?:\/\/[^\s<>"'`]+/i);
  return String(match?.[0] || '').replace(/[),.;!?，。！？；：】）》]+$/u, '');
}

function isVideoDownloadFollowUp(input: string): boolean {
  const text = String(input || '').replace(/\s+/g, ' ').trim();
  if (!text || text.length > 32 || /https?:\/\//i.test(text)) return false;
  if (!/(?:下载|保存|提取|抓取|转存|download|save)/i.test(text)) return false;
  // Keep questions, explanations, and unrelated file requests conversational.
  if (/[?？]$/.test(text) && !/^(?:下载|保存|提取|抓取|转存)(?:一下|这个|该视频)?[?？]$/i.test(text)) return false;
  return /^(?:(?:帮我|请|麻烦)?(?:下载|保存|提取|抓取|转存)(?:一下|这个|该视频|视频)?|(?:再|重新)?下载(?:一下|这个|该视频|视频)?|(?:download|save)(?: this)?)(?:[。.!！])?$/i.test(text);
}

function extractBatchPrompts(content: string): string[] {
  const prompts = content.split(/\r?\n/)
    .map((line) => line.match(/^\s*(?:\d+[\.\u3002\u3001)]|[\u4e00-\u9fff]+[\u3002\u3001)])\s*(.+?)\s*$/)?.[1] || '')
    .map((prompt) => prompt.replace(/\s+/g, ' ').trim())
    .filter((prompt) => prompt.length >= 8)
    .slice(0, 20);
  return prompts.length >= 2 ? prompts : [];
}

function isExplicitImageBatchPlan(content: string): boolean {
  const text = content.replace(/\s+/g, ' ').trim();
  if (!text || /(?:下一版可尝试方向|你还可以继续|继续尝试方向)/i.test(text)) return false;
  return /(?:批量(?:生图|出图|生成)?|套图|详情图|一套图|一组图|系列图|多张图|组图|(?:一次|共|分成).{0,8}\d+\s*张|\d+\s*张(?:图|图片))/i.test(text);
}
