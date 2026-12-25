import type {
  AgentDeliverable,
  AgentExecutionPlan,
  AgentPlanStep,
  AgentPlanStepKind,
  AgentPlanToolEvent,
  AgentRequestMode,
  AgentRequestRoute,
} from '../contracts';
import { AGENT_PLAN_UPDATE_MAX_STEPS, AGENT_PLAN_UPDATE_TOOL_NAME, parseAgentPlanUpdateRequest } from '../contracts/agent-plan-update';

export type AgentExecutionPlanInput = {
  objective: string;
  acceptanceCriteria?: readonly string[];
  route: AgentRequestRoute;
  deliverable: AgentDeliverable;
  mode: AgentRequestMode;
  routeCandidates?: readonly string[];
  imageReferences?: number;
  videoReferences?: number;
  files?: number;
  revision?: number;
  replanReason?: string;
  replannedFromRevision?: number;
};

function boundedText(value: unknown, maxChars: number) {
  return redactLocalPaths(String(value ?? '').trim().slice(0, maxChars));
}

function redactLocalPaths(value: string) {
  return value
    .replace(/[A-Za-z]:\\[^\s"'`]+/g, '[local-path]')
    .replace(/(?:^|\s)(?:\\\\|\/(?:Users|home|tmp|var|workspace|work|project|projects)\/)[^\s"'`]*/gi, (match) => match.replace(/[^\s]+$/, '[local-path]'));
}

function boundedList(values: readonly string[] | undefined) {
  return [...new Set((values || []).map((value) => boundedText(value, 600)).filter(Boolean))].slice(0, 12);
}

function boundedCount(value: number | undefined) {
  return Number.isFinite(value) ? Math.max(0, Math.min(64, Math.floor(value as number))) : 0;
}

function step(
  id: string,
  kind: AgentPlanStepKind,
  label: string,
  purpose: string,
  expectedOutputs: string[],
  dependsOn: string[] = [],
  status: AgentPlanStep['status'] = 'pending',
): AgentPlanStep {
  return { id, kind, label, purpose, expectedOutputs, dependsOn, status, attempts: 0 };
}

function toolKind(toolName: string): AgentPlanStepKind | null {
  if (toolName === AGENT_PLAN_UPDATE_TOOL_NAME) return null;
  const name = toolName.toLowerCase();
  if (/image_(generate|edit|upscale)|video_generate|audio_(generate|synthesize)|clone_/.test(name)) return 'generate';
  if (/document_generate|spreadsheet_generate|presentation_generate|archive_generate|file_generate/.test(name)) return 'export';
  if (/review|inspect|probe|snapshot|screenshot|search|read|list|metadata|analy/.test(name)) return 'inspect';
  if (/repair|correct|patch|replace|edit/.test(name)) return 'repair';
  return 'execute';
}

function dependenciesCompleted(steps: readonly AgentPlanStep[], item: AgentPlanStep) {
  return item.dependsOn.every((id) => steps.some((dependency) => dependency.id === id && dependency.status === 'completed'));
}

function currentPlanStepId(steps: readonly AgentPlanStep[]) {
  return steps.find((item) => item.status === 'running')?.id
    || steps.find((item) => item.status === 'pending' && dependenciesCompleted(steps, item))?.id;
}

function findStepIndex(plan: AgentExecutionPlan, kind: AgentPlanStepKind) {
  const current = plan.currentStepId ? plan.steps.findIndex((item) => item.id === plan.currentStepId) : -1;
  const candidates = plan.steps
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item.kind === kind && (item.status === 'pending' || item.status === 'running' || item.status === 'failed')
      && dependenciesCompleted(plan.steps, item));
  return candidates.find(({ index }) => index >= current)?.index ?? candidates[0]?.index ?? -1;
}

function findProjectTerminalStepIndex(plan: AgentExecutionPlan) {
  // project_terminal is intentionally one low-level tool for arbitrary project
  // commands, so its name cannot distinguish repair from verification. Attribute
  // each receipt to the next active step in the current plan instead.
  const actionable = new Set<AgentPlanStepKind>(['inspect', 'execute', 'repair', 'review', 'generate', 'export']);
  const current = plan.currentStepId ? plan.steps.findIndex((item) => item.id === plan.currentStepId) : -1;
  const candidates = plan.steps
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => actionable.has(item.kind)
      && (item.status === 'pending' || item.status === 'running' || item.status === 'failed')
      && dependenciesCompleted(plan.steps, item));
  return candidates.find(({ index }) => index >= current)?.index ?? candidates[0]?.index ?? -1;
}

function withStep(plan: AgentExecutionPlan, index: number, patch: Partial<AgentPlanStep>) {
  if (index < 0 || index >= plan.steps.length) return plan.steps;
  return plan.steps.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item);
}

function planStatus(steps: readonly AgentPlanStep[]): AgentExecutionPlan['status'] {
  if (steps.some((item) => item.status === 'blocked')) return 'blocked';
  if (steps.some((item) => item.status === 'failed')) return 'needs_review';
  if (steps.length > 0 && steps.every((item) => item.status === 'completed' || item.status === 'skipped')) return 'completed';
  if (steps.some((item) => item.status === 'running' || item.status === 'completed')) return 'running';
  return 'ready';
}

function buildSteps(input: AgentExecutionPlanInput): AgentPlanStep[] {
  const steps: AgentPlanStep[] = [
    step('interpret', 'interpret', '确认意图与边界', '确认本轮交付物、项目范围和授权边界。', ['结构化意图', '授权范围'], [], 'completed'),
  ];

  if (input.mode === 'ask' || input.mode === 'discuss') {
    steps.push(step('answer', 'answer', '组织回答', '根据当前问题和已确认上下文形成可验证的回答。', ['回答正文'], ['interpret']));
    return steps;
  }
  if (input.deliverable === 'CLARIFY' || input.mode === 'unknown') {
    steps.push(step('clarify', 'clarify', '补齐关键约束', '只询问会改变执行路径的缺失信息，不调用副作用工具。', ['明确的下一步指令'], ['interpret']));
    return steps;
  }
  const hasInteractiveRoute = input.route === 'browser' || input.routeCandidates?.includes('browser') || input.routeCandidates?.includes('project-command');
  const hasExternalRoute = input.route === 'filesystem' || input.route === 'browser' || input.route === 'web' || input.routeCandidates?.includes('mcp') || input.routeCandidates?.includes('project-command');
  if (input.route === 'filesystem' || input.routeCandidates?.includes('filesystem') || hasInteractiveRoute) {
    steps.push(step('inspect', 'inspect', '检查输入素材', '读取可授权的参考素材、项目输入或外部页面，记录可用性与排除理由。', ['输入清单', '排除理由'], ['interpret']));
  }
  if (input.deliverable === 'IMAGE' || input.deliverable === 'BOTH') {
    const dependency = steps.some((item) => item.id === 'inspect') ? ['inspect'] : ['interpret'];
    steps.push(step('generate', 'generate', '生成候选产物', '使用已确认的素材和约束生成候选结果，不扩大权限或改变未授权范围。', ['候选产物'], dependency));
  }
  if (hasExternalRoute) {
    const dependency = steps.at(-1)?.id || 'interpret';
    steps.push(step('execute', 'execute', '执行授权动作', '按工具能力、授权目录和审批策略执行外部动作，并保留输入输出。', ['工具结果'], [dependency]));
  }
  if (hasInteractiveRoute) {
    const dependency = steps.at(-1)?.id || 'interpret';
    steps.push(step('review', 'review', '核验实际结果', '对照用户目标和工具真实回执检查结果；未通过时依据诊断重排后续步骤。', ['目标核对结果', '下一步或完成依据'], [dependency]));
  }
  const producesArtifact = ['word', 'excel', 'ppt', 'archive', 'file'].includes(input.route);
  if (producesArtifact) {
    const dependency = steps.at(-1)?.id || 'interpret';
    steps.push(step('export', 'export', '交付结果', '核对产物和验收结果后交付，不在工具成功前声称完成。', ['可验收交付物'], [dependency]));
  }
  if (steps.length === 1) steps.push(step('answer', 'answer', '组织回答', '根据当前请求形成可验证的回答。', ['回答正文'], ['interpret']));
  return steps;
}

export function createAgentExecutionPlan(input: AgentExecutionPlanInput): AgentExecutionPlan {
  const steps = buildSteps(input);
  const estimatedGenerations = steps.filter((item) => item.kind === 'generate').length;
  const estimatedToolCalls = Math.max(0, steps.filter((item) => !['interpret', 'answer', 'clarify'].includes(item.kind)).length);
  const maxToolCalls = estimatedToolCalls > 0 ? estimatedToolCalls + 2 : 0;
  const maxGenerations = estimatedGenerations;
  return {
    version: 1,
    revision: input.revision || 1,
    status: 'ready',
    objective: boundedText(input.objective, 4000),
    acceptanceCriteria: boundedList(input.acceptanceCriteria),
    route: input.route,
    deliverable: input.deliverable,
    mode: input.mode,
    steps,
    ...(currentPlanStepId(steps) ? { currentStepId: currentPlanStepId(steps) } : {}),
    budget: {
      currency: 'USD',
      maxToolCalls,
      maxGenerations,
      maxCostUsd: null,
      estimatedToolCalls,
      estimatedGenerations,
      estimatedCostUsd: null,
      spentToolCalls: 0,
      spentGenerations: 0,
      spentCostUsd: null,
      costStatus: 'unknown',
    },
    ...(input.replanReason ? { replanReason: boundedText(input.replanReason, 500) } : {}),
    ...(input.replannedFromRevision ? { replannedFromRevision: input.replannedFromRevision } : {}),
  };
}

export function replanAgentExecutionPlan(plan: AgentExecutionPlan, input: Omit<AgentExecutionPlanInput, 'revision' | 'replannedFromRevision'> & { reason: string }): AgentExecutionPlan {
  const next = createAgentExecutionPlan({ ...input, revision: plan.revision + 1, replannedFromRevision: plan.revision, replanReason: input.reason });
  const completed = new Set(plan.steps.filter((item) => item.status === 'completed').map((item) => item.id));
  const steps = next.steps.map((item) => completed.has(item.id) ? { ...item, status: 'completed' as const } : item);
  return {
    ...next,
    steps,
    status: planStatus(steps),
    budget: { ...next.budget, spentToolCalls: plan.budget.spentToolCalls, spentGenerations: plan.budget.spentGenerations, spentCostUsd: plan.budget.spentCostUsd, costStatus: plan.budget.costStatus },
  };
}

export type AgentExecutionPlanUpdate = { ok: true; plan: AgentExecutionPlan } | { ok: false; error: string };

/** Apply a model proposal to remaining work while preserving the original goal, limits, and settled steps. */
export function updateRemainingAgentExecutionPlan(plan: AgentExecutionPlan, value: unknown): AgentExecutionPlanUpdate {
  const proposal = parseAgentPlanUpdateRequest(value);
  if (!proposal) return { ok: false, error: '计划内容无效或超出长度限制；请只提交未完成步骤。' };
  const protectedSteps = plan.steps.filter((item) => item.status === 'completed' || item.status === 'running');
  if (protectedSteps.length + proposal.steps.length > AGENT_PLAN_UPDATE_MAX_STEPS) {
    return { ok: false, error: `计划最多保留 ${AGENT_PLAN_UPDATE_MAX_STEPS} 个步骤。` };
  }
  const protectedIds = new Set(protectedSteps.map((item) => item.id));
  if (proposal.steps.some((item) => protectedIds.has(item.id))) {
    return { ok: false, error: '不能替换已完成或正在执行的步骤。' };
  }
  const ids = new Set(protectedIds);
  for (const item of proposal.steps) {
    if (ids.has(item.id) || new Set(item.dependsOn).size !== item.dependsOn.length) {
      return { ok: false, error: '计划步骤 ID 必须唯一，依赖项不能重复。' };
    }
    ids.add(item.id);
  }
  const steps: AgentPlanStep[] = [
    ...protectedSteps,
    ...proposal.steps.map((item): AgentPlanStep => {
      const previous = plan.steps.find((step) => step.id === item.id && step.status === 'failed');
      return {
        ...item,
        status: 'pending',
        attempts: previous?.attempts || 0,
        ...(previous?.lastToolName ? { lastToolName: previous.lastToolName } : {}),
        ...(previous?.lastFailure ? { lastFailure: previous.lastFailure } : {}),
      };
    }),
  ];
  const byId = new Map(steps.map((item) => [item.id, item]));
  for (const item of steps) {
    if (item.dependsOn.some((dependency) => !byId.has(dependency) || dependency === item.id)) {
      return { ok: false, error: '计划包含不存在或自引用的步骤依赖。' };
    }
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const hasCycle = (id: string): boolean => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    for (const dependency of byId.get(id)?.dependsOn || []) if (hasCycle(dependency)) return true;
    visiting.delete(id);
    visited.add(id);
    return false;
  };
  if (steps.some((item) => hasCycle(item.id))) return { ok: false, error: '计划步骤之间存在循环依赖。' };
  const orderedProposal: AgentPlanStep[] = [];
  const orderedIds = new Set(protectedIds);
  const remaining = steps.slice(protectedSteps.length);
  while (remaining.length) {
    const readyIndex = remaining.findIndex((item) => item.dependsOn.every((dependency) => orderedIds.has(dependency)));
    if (readyIndex < 0) return { ok: false, error: '计划依赖无法按可执行顺序排列。' };
    const [ready] = remaining.splice(readyIndex, 1);
    orderedProposal.push(ready);
    orderedIds.add(ready.id);
  }
  const orderedSteps = [...protectedSteps, ...orderedProposal];
  const currentStepId = currentPlanStepId(orderedSteps);
  return {
    ok: true,
    plan: {
      ...plan,
      revision: plan.revision + 1,
      status: planStatus(steps),
      steps: orderedSteps,
      ...(currentStepId ? { currentStepId } : {}),
      replanReason: boundedText(proposal.reason, 500),
      replannedFromRevision: plan.revision,
    },
  };
}

export function applyAgentPlanToolEvent(plan: AgentExecutionPlan, event: AgentPlanToolEvent): AgentExecutionPlan {
  const kind = toolKind(event.toolName);
  const index = event.toolName.toLowerCase() === 'project_terminal'
    ? findProjectTerminalStepIndex(plan)
    : kind ? findStepIndex(plan, kind) : -1;
  if (index < 0) {
    // A second command may not have a dedicated plan step, but still consumes budget.
    if (event.phase !== 'completed') return plan;
    return { ...plan, budget: { ...plan.budget, spentToolCalls: plan.budget.spentToolCalls + 1,
      spentGenerations: plan.budget.spentGenerations + (kind === 'generate' ? 1 : 0) } };
  }
  const current = plan.steps[index];
  const nextStep = event.phase === 'started'
    ? { ...current, status: 'running' as const, attempts: current.attempts + 1, lastToolName: boundedText(event.toolName, 200) }
    : { ...current, status: event.ok === false ? 'failed' as const : 'completed' as const, lastToolName: boundedText(event.toolName, 200), ...(event.failure ? { lastFailure: boundedText(event.failure, 500) } : {}) };
  const steps = withStep(plan, index, nextStep);
  const currentStepId = event.phase === 'started' ? current.id : currentPlanStepId(steps);
  const isGeneration = kind === 'generate';
  const budget = event.phase === 'completed'
    ? { ...plan.budget, spentToolCalls: plan.budget.spentToolCalls + 1, spentGenerations: plan.budget.spentGenerations + (isGeneration ? 1 : 0) }
    : plan.budget;
  return { ...plan, status: planStatus(steps), steps, ...(currentStepId ? { currentStepId } : {}), budget };
}

/** Record that the tool calls settled but the requested outcome could not be verified. */
export function markAgentExecutionPlanNeedsReview(plan: AgentExecutionPlan, reason: string): AgentExecutionPlan {
  if (plan.status === 'blocked' || plan.status === 'needs_review') return plan;
  const failure = boundedText(reason, 500) || '最终结果尚未通过核验。';
  const activeReviewIndex = plan.steps.findIndex((item) => item.kind === 'review'
    && (item.status === 'pending' || item.status === 'running' || item.status === 'completed'));
  if (activeReviewIndex >= 0) {
    const review = plan.steps[activeReviewIndex];
    const steps = withStep(plan, activeReviewIndex, {
      status: 'failed', attempts: Math.max(1, review.attempts), lastFailure: failure,
    });
    return { ...plan, status: 'needs_review', steps, currentStepId: review.id };
  }
  if (plan.steps.length >= AGENT_PLAN_UPDATE_MAX_STEPS) {
    return { ...plan, status: 'needs_review' };
  }
  const priorStep = [...plan.steps].reverse().find((item) => item.status !== 'skipped');
  let id = 'verify-result';
  let suffix = 2;
  while (plan.steps.some((item) => item.id === id)) id = 'verify-result-' + suffix++;
  const verificationStep = {
    ...step(
      id,
      'review',
      '核验最终结果',
      '对照用户目标确认实际产物、项目改动或外部操作结果。',
      ['可复核的验收结果'],
      priorStep ? [priorStep.id] : [],
      'failed',
    ),
    attempts: 1,
    lastFailure: failure,
  };
  return { ...plan, status: 'needs_review', steps: [...plan.steps, verificationStep], currentStepId: id };
}
