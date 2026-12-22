import type { McpToolMeta } from './mcp';

export type ToolPermissions = 'network' | 'artifact:read' | 'artifact:write' | 'fs:read' | 'fs:write' | 'external:write' | 'process' | 'agent:plan';
export type ToolSource = 'native' | 'mcp' | 'plugin';
export type ToolTag = 'artifact' | 'archive' | 'image' | 'file' | 'project-filesystem' | 'project-git-review' | 'project-worktree' | 'project-worktree-create' | 'project-worktree-apply' | 'video' | 'web' | 'skill' | 'tabbit' | 'mcp' | 'mcp-admin' | 'canvas' | 'command' | 'plan';
export type ToolRisk = 'read' | 'write' | 'external_side_effect' | 'dangerous';

export type ToolGatingContext = {
  fileGeneration: boolean;
  deliveryRequest: boolean;
  skillsEnabled: boolean;
  imageAllowed: boolean;
  mcpAdmin: boolean;
  canvas: boolean;
  commandExecution?: boolean;
  /** A selected project exists for an explicitly approved terminal command. */
  projectTerminalExecution?: boolean;
  projectFilesystemRead?: boolean;
  /** This turn may inspect Git diffs through fixed read-only commands in the selected project. */
  projectGitReview?: boolean;
  /** This turn explicitly asks to inspect registered Git worktrees in the selected project. */
  projectWorktreeInventory?: boolean;
  /** This turn explicitly asks to create and use an isolated Git worktree. */
  projectWorktreeCreate?: boolean;
  /** This turn explicitly asks to apply the current AgentRun worktree diff back to its selected project. */
  projectWorktreeApply?: boolean;
  projectFilesystemWrite?: boolean;
  /** A multi-step AgentRun may revise its uncompleted execution plan. */
  agentPlanUpdate?: boolean;
  /** The current request explicitly asks to download a public video URL. */
  videoDownload?: boolean;
};

export type ToolDefinition = {
  id: string;
  name: string;
  description: string;
  schema: Record<string, unknown>;
  permissions: readonly ToolPermissions[];
  tags: readonly ToolTag[];
  source: ToolSource;
  risk: ToolRisk;
  gating: (context: ToolGatingContext) => boolean;
  enabled?: boolean;
  mcp?: McpToolMeta;
};

export type ToolPolicyDecision = {
  allowed: boolean;
  reason: string;
  name: string;
  source: ToolSource | null;
  permissions: readonly ToolPermissions[];
  tool: ToolDefinition | null;
};

export type ToolPolicyResolver = (name: unknown, context: ToolGatingContext, extraTools?: readonly ToolDefinition[]) => ToolPolicyDecision;

/** Safe fallback resolver used by isolated runtime tests; production injects the full registry resolver. */
export const resolveExtraToolPolicy: ToolPolicyResolver = (name, context, extraTools = []) => {
  const toolName = String(name || '').trim();
  const tool = extraTools.find((candidate) => candidate.name === toolName) || null;
  if (!tool) return { allowed: false, reason: `未知工具 ${toolName || '(空)'}`, name: toolName, source: null, permissions: [], tool: null };
  if (tool.mcp?.blocked) return { allowed: false, reason: tool.mcp.blockedReason || `MCP 工具 ${tool.name} 当前被阻止`, name: toolName, source: tool.source, permissions: tool.permissions, tool };
  if (!tool.gating(context)) return { allowed: false, reason: `本轮没有下发工具 ${toolName}`, name: toolName, source: tool.source, permissions: tool.permissions, tool };
  return { allowed: true, reason: '', name: toolName, source: tool.source, permissions: tool.permissions, tool };
};

export function parseToolArguments(value: unknown): unknown {
  try { return JSON.parse(String(value || '{}')); } catch { return {}; }
}
