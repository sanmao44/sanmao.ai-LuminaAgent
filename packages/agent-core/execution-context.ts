import type { AgentExecutionContext, AgentDecisionDepth } from '../contracts/agent-execution-context';
import type { CreativeProjectBrief } from '../contracts/creative';
import type { AgentDeliverable, AgentIntentDecision, AgentRequestRoute } from '../contracts/planning';
import type { GenerationSource } from '../contracts/context';
import type { AgentExecutionPlan } from '../contracts/agent-plan';
import type { AgentStructuredDecision } from '../contracts/agent-decision';
import { createAgentExecutionPlan } from './execution-plan';
import { shouldPresentAgentExecutionPlan } from '../contracts/agent-plan';

export type AgentExecutionContextInput = {
  runId?: string | null;
  objective: string;
  acceptanceCriteria?: unknown;
  source: GenerationSource;
  executionMode?: unknown;
  creativeProjectId?: string;
  chatId?: string;
  canvasId?: string;
  projectBrief?: CreativeProjectBrief | null;
  intent: Pick<AgentIntentDecision, 'mode' | 'deliverable' | 'confidence'>;
  route: AgentRequestRoute;
  routeCandidates: readonly string[];
  plan?: AgentExecutionPlan;
  model: { id: string; contextWindow?: number; maxOutputTokens?: number };
  imageReferences: number;
  videoReferences: number;
  textReferences: number;
  files: number;
  hasPriorConversation: boolean;
  hasCanvasTarget: boolean;
  structuredDecision?: AgentStructuredDecision;
};

function boundedText(value: unknown, limit: number) {
  return String(value ?? '').trim().slice(0, limit);
}

function redactLocalPaths(value: string) {
  return value
    .replace(/[A-Za-z]:\\[^\s"'`]+/g, '[local-path]')
    .replace(/(?:^|\s)(?:\\\\|\/(?:Users|home|tmp|var|workspace|work|project|projects)\/)[^\s"'`]*/gi, (match) => match.replace(/[^\s]+$/, '[local-path]'));
}

function boundedCount(value: number) {
  return Number.isFinite(value) ? Math.max(0, Math.min(64, Math.floor(value))) : 0;
}

function boundedCriteria(value: unknown) {
  const values = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[\r\n]+/) : [];
  return [...new Set(values
    .map((item) => redactLocalPaths(boundedText(item, 600)))
    .filter(Boolean))].slice(0, 12);
}

function executionTarget(input: AgentExecutionContextInput): AgentExecutionContext['executionTarget'] {
  if (input.source === 'canvas') return 'canvas';
  if (input.route === 'filesystem') return 'local-workspace';
  if (input.route === 'browser' || input.route === 'web' || input.routeCandidates.includes('mcp')) return 'external-service';
  if (input.creativeProjectId) return 'creative-project';
  return 'conversation';
}

function decisionDepth(input: AgentExecutionContextInput): AgentDecisionDepth {
  const hasProjectConstraints = Boolean(boundedText(input.projectBrief?.constraints, 500));
  const hasExecutableRoute = input.routeCandidates.some((candidate) => candidate !== 'image-generation');
  if (input.files > 0 || input.videoReferences > 0 || hasProjectConstraints || hasExecutableRoute) return 'deep';
  if (input.imageReferences > 0 || input.textReferences > 0 || input.hasPriorConversation || input.hasCanvasTarget) return 'standard';
  return 'fast';
}

const decisionOutputBudget: Readonly<Record<AgentDecisionDepth, number>> = {
  fast: 128,
  standard: 192,
  deep: 256,
};

function boundedBrief(value: CreativeProjectBrief | null | undefined) {
  if (!value) return undefined;
  const brief = {
    ...(value.intent ? { intent: redactLocalPaths(boundedText(value.intent, 1000)) } : {}),
    ...(value.style ? { style: redactLocalPaths(boundedText(value.style, 500)) } : {}),
    ...(value.audience ? { audience: redactLocalPaths(boundedText(value.audience, 300)) } : {}),
    ...(value.constraints ? { constraints: redactLocalPaths(boundedText(value.constraints, 1000)) } : {}),
    ...(value.deliverable ? { deliverable: value.deliverable } : {}),
  };
  return Object.keys(brief).length ? brief : undefined;
}

function boundedStructuredDecision(value: AgentStructuredDecision | undefined): AgentStructuredDecision | undefined {
  if (!value) return undefined;
  return {
    version: 1,
    objective: redactLocalPaths(boundedText(value.objective, 4000)),
    mode: value.mode,
    deliverable: value.deliverable,
    operation: value.operation,
    toolExecutionRequired: value.toolExecutionRequired === true,
    requiredCapabilities: [...new Set(value.requiredCapabilities)].slice(0, 12),
    requestedScope: {
      target: value.requestedScope.target,
      ...(value.requestedScope.projectId ? { projectId: boundedText(value.requestedScope.projectId, 300) } : {}),
      ...(value.requestedScope.chatId ? { chatId: boundedText(value.requestedScope.chatId, 300) } : {}),
      ...(value.requestedScope.canvasId ? { canvasId: boundedText(value.requestedScope.canvasId, 300) } : {}),
    },
    constraints: boundedCriteria(value.constraints),
    acceptanceCriteria: boundedCriteria(value.acceptanceCriteria),
    budgetProfile: value.budgetProfile,
    confidence: value.confidence,
    ambiguities: boundedCriteria(value.ambiguities),
    reason: redactLocalPaths(boundedText(value.reason, 500)),
    route: value.route,
  };
}

/** Builds a deterministic, path-free context. It describes routing candidates, never authority. */
export function createAgentExecutionContext(input: AgentExecutionContextInput): AgentExecutionContext {
  const projectId = boundedText(input.creativeProjectId, 300);
  const depth = decisionDepth(input);
  const surface = input.source === 'canvas'
    ? input.executionMode === 'agent-dock' ? 'canvas-dock' : 'canvas-node'
    : 'agent';
  const brief = boundedBrief(input.projectBrief);
  const structuredDecision = boundedStructuredDecision(input.structuredDecision);
  const plan = input.plan || createAgentExecutionPlan({
    objective: input.objective,
    acceptanceCriteria: boundedCriteria(input.acceptanceCriteria),
    route: input.route,
    deliverable: input.intent.deliverable,
    mode: input.intent.mode,
    routeCandidates: input.routeCandidates,
    imageReferences: input.imageReferences,
    videoReferences: input.videoReferences,
    files: input.files,
  });
  return {
    version: 1,
    ...(input.runId ? { runId: boundedText(input.runId, 120) } : {}),
    objective: redactLocalPaths(boundedText(input.objective, 4000)),
    acceptanceCriteria: boundedCriteria(input.acceptanceCriteria),
    surface,
    executionTarget: executionTarget(input),
    project: projectId ? {
      kind: 'creative',
      projectId,
      ...(input.chatId ? { chatId: boundedText(input.chatId, 300) } : {}),
      ...(input.canvasId ? { canvasId: boundedText(input.canvasId, 300) } : {}),
      ...(brief ? { brief } : {}),
    } : null,
    intent: {
      mode: input.intent.mode,
      deliverable: input.intent.deliverable,
      confidence: input.intent.confidence,
      route: input.route,
      ...(structuredDecision ? { structured: structuredDecision } : {}),
    },
    inputs: {
      imageReferences: boundedCount(input.imageReferences),
      videoReferences: boundedCount(input.videoReferences),
      textReferences: boundedCount(input.textReferences),
      files: boundedCount(input.files),
      hasPriorConversation: input.hasPriorConversation,
      hasCanvasTarget: input.hasCanvasTarget,
    },
    routeCandidates: [...new Set(input.routeCandidates.map((candidate) => boundedText(candidate, 64)).filter(Boolean))].slice(0, 12),
    ...(shouldPresentAgentExecutionPlan(plan) ? { plan } : {}),
    decision: { depth, maxOutputTokens: decisionOutputBudget[depth] },
    authorization: {
      enforcement: 'tool-runtime',
      routeCandidatesAreGrants: false,
      modelMayExpandPermissions: false,
      filesystemPathsIncluded: false,
      filesystem: input.route === 'filesystem' ? 'tool-runtime-gated' : input.routeCandidates.includes('filesystem') ? 'candidate' : 'not-requested',
      externalServices: input.routeCandidates.some((candidate) => ['browser', 'mcp', 'web-search'].includes(candidate)) ? 'tool-runtime-gated' : 'not-requested',
      shell: input.routeCandidates.includes('command') ? 'controlled-tool-only' : 'unavailable',
    },
    model: {
      id: boundedText(input.model.id, 160),
      ...(Number.isFinite(input.model.contextWindow) && input.model.contextWindow! > 0 ? { contextWindow: Math.floor(input.model.contextWindow!) } : {}),
      ...(Number.isFinite(input.model.maxOutputTokens) && input.model.maxOutputTokens! > 0 ? { maxOutputTokens: Math.floor(input.model.maxOutputTokens!) } : {}),
    },
  };
}
