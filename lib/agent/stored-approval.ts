import type { AgentApproval, AgentApprovalCall, AgentMcpToolUse } from '@/lib/agent-client';

/* 本地存下来的确认卡与工具徽标只用于显示：字段对不上就整段丢掉，别把坏数据渲染进面板。 */
export function readStoredApproval(value: unknown): AgentApproval | undefined {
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
      ...(call.operation?.type === "project-terminal" && typeof call.operation.directory === "string" && typeof call.operation.command === "string"
        ? { operation: { type: "project-terminal" as const, directory: call.operation.directory, command: call.operation.command } }
        : {}),
      ...(call.operation?.type === "project-typecheck" && typeof call.operation.directory === "string"
        ? { operation: { type: "project-typecheck" as const, directory: call.operation.directory } }
        : {}),
      ...(call.operation?.type === "install-package" && typeof call.operation.packageId === "string" && typeof call.operation.version === "string"
        ? { operation: { type: "install-package" as const, packageId: call.operation.packageId, version: call.operation.version } }
        : {}),
      ...(call.operation?.type === "project-command" && typeof call.operation.directory === "string"
        ? { operation: { type: "project-command" as const, directory: call.operation.directory, commandId: call.operation.commandId } }
        : {}),
    }));
  return { id, expiresAt: Number(approval.expiresAt || 0) || 0, message: String(approval.message || ""), calls,
    ...(["always", "trusted", "full"].includes(approval.policy || "") ? { policy: approval.policy } : {}) };
}

export function readStoredMcpTools(value: unknown): AgentMcpToolUse[] {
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
