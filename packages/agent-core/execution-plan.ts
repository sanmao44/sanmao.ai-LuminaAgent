import type {
  AgentDeliverable,
  AgentExecutionPlan,
  AgentPlanStep,
  AgentPlanStepKind,
  AgentPlanToolEvent,
  AgentRequestMode,
  AgentRequestRoute,
} from '../contracts';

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

function toolKind(toolName: string): AgentPlanStepKind {
  const name = toolName.toLowerCase();
  if (/image_(generate|edit|upscale)|video_generate|audio_(generate|synthesize)|clone_/.test(name)) return 'generate';
  if (/document_generate|spreadsheet_generate|presentation_generate|archive_generate|file_generate/.test(name)) return 'export';
  if (/review|inspect|probe|snapshot|screenshot|search|read|list|metadata|analy/.test(name)) return 'inspect';
  if (/repair|correct|patch|replace|edit/.test(name)) return 'repair';
  return 'execute';
}

function findStepIndex(plan: AgentExecutionPlan, kind: AgentPlanStepKind) {
  const current = plan.currentStepId ? plan.steps.findIndex((item) => item.id === plan.currentStepId) : -1;
  const candidates = plan.steps
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item.kind === kind && (item.status === 'pending' || item.status === 'running' || item.status === 'failed'));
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
  const hasReferences = boundedCount(input.imageReferences) > 0 || boundedCount(input.videoReferences) > 0;
  const hasFiles = boundedCount(input.files) > 0;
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
  const hasExternalRoute = input.route === 'filesystem' || input.route === 'browser' || input.route === 'web' || input.routeCandidates?.includes('mcp');
  if (hasReferences || hasFiles || hasExternalRoute) {
    steps.push(step('inspect', 'inspect', '检查输入素材', '读取可授权的参考素材、项目输入或外部页面，记录可用性与排除理由。', ['输入清单', '排除理由'], ['interpret']));
  }
  if (input.deliverable === 'IMAGE' || input.deliverable === 'BOTH') {
    const dependency = steps.some((item) => item.id === 'inspect') ? ['inspect'] : ['interpret'];
    steps.push(step('generate', 'generate', '生成候选产物', '使用已确认的素材和约束生成候选结果，不扩大权限或改变未授权范围。', ['候选产物'], dependency));
    steps.push(step('review', 'review', '按验收标准评审', '对比例、内容约束、主体一致性和 brief 逐项检查，输出维度、阈值和实测值。', ['评审报告'], ['generate']));
    steps.push(step('repair', 'repair', '定向修正', '只修复评审报告定位出的失败维度；同因连续失败时停止并交回。', ['修正后的候选产物'], ['review']));
  }
  if (hasExternalRoute) {
    const dependency = steps.at(-1)?.id || 'interpret';
    steps.push(step('execute', 'execute', '执行授权动作', '按工具能力、授权目录和审批策略执行外部动作，并保留输入输出。', ['工具结果'], [dependency]));
  }
  if (input.deliverable !== 'OTHER') {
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

export function applyAgentPlanToolEvent(plan: AgentExecutionPlan, event: AgentPlanToolEvent): AgentExecutionPlan {
  const kind = toolKind(event.toolName);
  const index = findStepIndex(plan, kind);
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
  const isGeneration = kind === 'generate';
  const budget = event.phase === 'completed'
    ? { ...plan.budget, spentToolCalls: plan.budget.spentToolCalls + 1, spentGenerations: plan.budget.spentGenerations + (isGeneration ? 1 : 0) }
    : plan.budget;
  return { ...plan, status: planStatus(steps), steps, currentStepId: current.id, budget };
}
