import type { CreativeReference } from './creative';
import type { SkillRouteDecision } from './skill';
import type { AgentDecisionCapability, AgentDecisionOperation, AgentExecutionTarget } from './agent-decision';
export type { CreativeReference } from './creative';

export type AgentDeliverable = 'IMAGE' | 'TEXT' | 'BOTH' | 'CLARIFY' | 'OTHER';
export type AgentRequestMode = 'execute' | 'ask' | 'discuss' | 'follow_up' | 'unknown';
/** Per-turn interaction preference; never an authorization grant. */
export type AgentInteractionMode = 'auto' | 'conversation' | 'plan' | 'work';
export type AgentInteractionModeProvenance = 'composer' | 'queued-start' | 'retry-original' | 'interrupted-resume' | 'plan-confirmed' | 'intent-inferred' | 'legacy-default';
export function isAgentInteractionMode(value: unknown): value is AgentInteractionMode {
  return value === 'auto' || value === 'conversation' || value === 'plan' || value === 'work';
}
export function isAgentInteractionModeProvenance(value: unknown): value is AgentInteractionModeProvenance {
  return value === 'composer' || value === 'queued-start' || value === 'retry-original'
    || value === 'interrupted-resume' || value === 'plan-confirmed' || value === 'intent-inferred' || value === 'legacy-default';
}
export function resolveAgentInteractionMode(value: unknown): AgentInteractionMode {
  return isAgentInteractionMode(value) ? value : 'auto';
}
export type AgentContextNeed = 'none' | 'recent' | 'required';
export type AgentWebMode = 'auto' | 'always' | 'off';
export type AgentWebDecisionReason = 'off' | 'always' | 'explicit-search' | 'fact-verification' | 'time-sensitive' | 'recommendation' | 'comparison' | 'location-sensitive' | 'context-follow-up' | 'semantic-route' | 'ordinary-chat';
export type AgentWebDecision = { shouldSearch: boolean; reason: AgentWebDecisionReason; query: string };
export type AgentWebContextMessage = { role?: 'user' | 'assistant'; content?: string };
export type AgentExternalRoute = 'none' | 'web' | 'mcp';
/** Resolved from the instruction and local configuration. Never a client authorization. */
export type AgentConnectorSelection = {
  name: string;
  instruction: string;
  generatesMedia: boolean;
} & ({ state: 'ready'; serverId: string } | { state: 'missing' | 'disabled' | 'ambiguous' });
export type AgentExternalRouteDecision = { route: AgentExternalRoute; reason: string };
export type AgentRequestRoutingOptions = { webMode?: AgentWebMode; previousAssistant?: string; intent?: AgentIntentDecision; skillRoute?: SkillRouteDecision; allowImplicitBrowser?: boolean; projectWritable?: boolean; interactionMode?: AgentInteractionMode };
export type AgentInformationSource = 'conversation' | 'model-knowledge' | 'internal-capability' | 'external-web' | 'external-service' | 'browser' | 'local-workspace' | 'local-device';
export type AgentInformationDecision = {
  source: AgentInformationSource;
  needsExternalWeb: boolean;
  reason: string;
  capabilityTopic?: string;
};
export type BrowserAutomationStep = 'navigate' | 'inspect' | 'search' | 'select' | 'sort' | 'download' | 'interact';
export type AgentPlanningMessage = { role: 'user' | 'assistant'; content: string; references?: CreativeReference[] | string[]; files?: { name: string; content?: string; artifactId?: string }[] };
export type AgentIntentContext = {
  messages?: AgentPlanningMessage[];
  hasReferences?: boolean;
  hasFiles?: boolean;
  interactionMode?: AgentInteractionMode;
  /** Derived by the server from the selected project and current filesystem grants. */
  projectWritable?: boolean;
};
export type AgentIntentDecision = { deliverable: AgentDeliverable; mode: AgentRequestMode; label: string; summary: string; reason: string; confidence: 'high' | 'medium' | 'low'; signals: string[] };
export type AgentArtifactKind = 'none' | 'word' | 'excel' | 'ppt' | 'archive' | 'file';
export type AgentRequestRoute = 'chat' | 'text' | 'image' | 'both' | 'word' | 'excel' | 'ppt' | 'archive' | 'file' | 'browser' | 'filesystem' | 'web' | 'clarify';
export type AgentIntentPreviewRoute = AgentRequestRoute | 'mcp' | 'native-web' | 'skill';
export type AgentIntentPreview = Pick<AgentIntentDecision, 'deliverable' | 'mode' | 'reason' | 'confidence'> & {
  /** Sanitized route and small execution summary; full candidates and permissions stay server-side. */
  route: AgentIntentPreviewRoute;
  /** Separates a software build from plain text even though source files are text. */
  workProduct?: 'software';
  contextNeed: AgentContextNeed;
  /** Small user-visible execution summary; authorization remains in Tool Runtime. */
  operation?: AgentDecisionOperation;
  tool?: AgentToolTarget;
  orderedTools?: AgentToolTarget[];
};
export type AgentWebPolicy = 'forbid' | 'allow' | 'require';
export type AgentToolTarget = 'chat' | 'native-web' | 'browser' | 'filesystem' | 'project-command' | 'mcp' | 'skill' | 'image-generation' | 'image-edit' | 'artifact-generation' | 'local-device';
export type AgentToolCapability = AgentDecisionCapability | 'local-device' | 'skill';
export type AgentToolPlan = {
  useMcp: boolean;
  useBrowserMcp: boolean;
  useFilesystemMcp: boolean;
  useSkills: boolean;
  useNativeWeb: boolean;
  useNativeArtifact: boolean;
  reason: string;
  /** The resolved execution intent; these fields are routing evidence, not permissions. */
  operation?: AgentDecisionOperation;
  primaryTool?: AgentToolTarget;
  orderedTools?: AgentToolTarget[];
  requiredCapabilities?: AgentToolCapability[];
  executionTarget?: AgentExecutionTarget;
  requiresContext?: boolean;
  sideEffect?: boolean;
};
export type AgentRequestCandidate = { route: AgentRequestRoute; score: number; signals: string[] };
export type AgentRequestDecision = {
  /** The decision model can confirm the proposed capability or decline it. */
  review?: Exclude<AgentExternalRoute, 'none'>;
  policy: { lane: 'answer' | 'search' | 'action'; web: AgentWebPolicy; discoverMcp: boolean; allowMcp: boolean };
  intent: AgentIntentDecision;
  route: AgentRequestRoute;
  artifactKind: AgentArtifactKind;
  contextNeed: AgentContextNeed;
  contextReason: string;
  desktopAutomation: boolean;
  browserAutomation: boolean;
  browserIntent: { shouldAutomate: boolean; destination: string; steps: BrowserAutomationStep[]; confidence: 'high' | 'medium' | 'low'; reason: string };
  filesystem: boolean;
  /** Read-only MCP lookup approved by the request intent; never a write grant. */
  readOnlyMcpQuery?: boolean;
  web: AgentWebDecision;
  information: AgentInformationDecision;
  needsTools: boolean;
  tools: AgentToolPlan;
  skillRoute: SkillRouteDecision;
  candidates: AgentRequestCandidate[];
};
