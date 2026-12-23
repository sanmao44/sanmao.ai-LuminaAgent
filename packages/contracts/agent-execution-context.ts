import type { AgentDeliverable, AgentRequestMode, AgentRequestRoute } from './planning';
import type { CreativeProjectBrief } from './creative';
import type { GenerationSource } from './context';
import type { AgentExecutionPlan } from './agent-plan';
import type { AgentExecutionTarget, AgentStructuredDecision } from './agent-decision';

export type AgentDecisionDepth = 'fast' | 'standard' | 'deep';

/** Bounded context for model-assisted routing; capability candidates are not grants. */
export type AgentExecutionContext = {
  version: 1;
  runId?: string;
  objective: string;
  acceptanceCriteria: string[];
  surface: 'agent' | 'canvas-node' | 'canvas-dock';
  executionTarget: AgentExecutionTarget;
  project: {
    kind: 'creative';
    projectId: string;
    chatId?: string;
    canvasId?: string;
    brief?: Partial<Pick<CreativeProjectBrief, 'intent' | 'style' | 'audience' | 'constraints' | 'deliverable'>>;
  } | null;
  intent: {
    mode: AgentRequestMode;
    deliverable: AgentDeliverable;
    confidence: 'high' | 'medium' | 'low';
    route: AgentRequestRoute;
    structured?: AgentStructuredDecision;
  };
  inputs: {
    imageReferences: number;
    videoReferences: number;
    textReferences: number;
    files: number;
    hasPriorConversation: boolean;
    hasCanvasTarget: boolean;
  };
  routeCandidates: string[];
  plan?: AgentExecutionPlan;
  decision: {
    depth: AgentDecisionDepth;
    maxOutputTokens: number;
  };
  authorization: {
    enforcement: 'tool-runtime';
    routeCandidatesAreGrants: false;
    modelMayExpandPermissions: false;
    filesystemPathsIncluded: false;
    filesystem: 'not-requested' | 'candidate' | 'tool-runtime-gated';
    externalServices: 'not-requested' | 'candidate' | 'tool-runtime-gated';
    shell: 'unavailable' | 'controlled-tool-only';
  };
  model: {
    id: string;
    contextWindow?: number;
    maxOutputTokens?: number;
  };
};
