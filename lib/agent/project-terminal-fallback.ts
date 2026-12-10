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
  '工具能力兜底：先检查本轮实际下发的工具 schema 和调用结果，不要凭记忆说平台没有能力。用户要求的插件/MCP 工具未连接、未下发或明确调用失败时，在当前已授权项目中用 project_terminal 盘点真实可用替代项：检查 package.json 的 scripts/dependencies、项目 node_modules/.bin，再用 Get-Command -All 或 where.exe 查本机 CLI；平台随包提供的工具也要按实际路径检查。',
  '只使用已发现且与任务相符的工具或 CLI；本地 CLI 不能冒充需要远程账号、付费服务或外部提交的插件能力。命令失败时依据真实退出码和 stderr 调整方案，不原样重放；完成后核对生成物或状态再汇报。',
].join('\n');
