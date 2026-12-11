export type ProjectTerminalFallbackGate = {
  executionAllowed: boolean;
  canvasExecution: boolean;
  projectSelected: boolean;
  actionNeedsTools: boolean;
};

/** Offer the local terminal only for tool-backed actions in an authorized project. */
export function shouldOfferProjectTerminalFallback(input: ProjectTerminalFallbackGate): boolean {
  return input.executionAllowed
    && !input.canvasExecution
    && input.projectSelected
    && input.actionNeedsTools;
}

export const PROJECT_TERMINAL_FALLBACK_INSTRUCTIONS = [
  '工具能力兜底：先检查本轮实际下发的工具 schema 和调用结果，不要凭记忆说平台没有能力。用户要求的插件/MCP 工具未连接、未下发或明确调用失败时，在当前已授权项目中用 project_terminal 盘点真实可用替代项：检查 package.json 的 scripts/dependencies、项目 node_modules/.bin，再用 Get-Command -All 或 where.exe 查本机 CLI；平台随包提供的工具也要按实际路径检查。若 PowerShell 执行策略阻止 .ps1 包装器，使用同一工具的 .cmd/.exe 入口（如 npm.cmd），不要修改执行策略。',
  '只使用已发现且与任务相符的工具或 CLI；本地 CLI 不能冒充需要远程账号、付费服务或外部提交的插件能力。project_terminal 在当前已授权项目的操作系统沙箱中运行：默认策略需要审批，完全访问只在授权有效且工具未被封锁时自动执行；沙箱不可用不得降级宿主 Shell。',
  '命令失败后仅依据结构化、脱敏诊断调整方案；只有明确非零退出码且处于完全访问时，才可自动尝试一次不同命令。超时、取消、沙箱不可用或未知状态不得重试；不得重放原命令。完成后核对生成物或状态再汇报。',
].join('\n');
