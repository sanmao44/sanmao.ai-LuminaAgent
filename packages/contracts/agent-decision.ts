import type { AgentDeliverable, AgentRequestMode, AgentRequestRoute } from './planning';

export type AgentExecutionTarget = 'conversation' | 'creative-project' | 'canvas' | 'local-workspace' | 'external-service';

export type AgentDecisionOperation = 'answer' | 'inspect' | 'search' | 'generate' | 'edit' | 'execute' | 'export' | 'clarify' | 'none';

/** Model-proposed capability candidates. They are never permission grants. */
export type AgentDecisionCapability =
  | 'image-generation'
  | 'image-edit'
  | 'artifact-generation'
  | 'filesystem-read'
  | 'filesystem-write'
  | 'project-filesystem'
  | 'project-command'
  | 'browser'
  | 'web-search'
  | 'mcp'
  | 'canvas';

export type AgentBudgetProfile = 'minimal' | 'balanced' | 'quality';

export type AgentRequestedScope = {
  target: AgentExecutionTarget;
  projectId?: string;
  chatId?: string;
  canvasId?: string;
};

/**
 * A bounded interpretation of the user's request.
 *
 * This is a decision record, not an authorization record. Tool Runtime and
 * policy remain the only owners that can grant capabilities or filesystem
 * access.
 */
export type AgentStructuredDecision = {
  version: 1;
  objective: string;
  mode: AgentRequestMode;
  deliverable: AgentDeliverable;
  operation: AgentDecisionOperation;
  toolExecutionRequired: boolean;
  requiredCapabilities: AgentDecisionCapability[];
  requestedScope: AgentRequestedScope;
  constraints: string[];
  acceptanceCriteria: string[];
  budgetProfile: AgentBudgetProfile;
  confidence: 'high' | 'medium' | 'low';
  ambiguities: string[];
  reason: string;
  route: AgentRequestRoute;
};
