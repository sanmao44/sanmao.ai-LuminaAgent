export type AgentApprovalPolicy = 'always' | 'trusted' | 'full';

export const AGENT_APPROVAL_POLICIES: Array<{
  id: AgentApprovalPolicy;
  label: string;
  summary: string;
}> = [
  {
    id: 'trusted',
    label: '必要时确认',
    summary: '普通读取自动继续；写入、提交和高风险操作需要确认。',
  },
  {
    id: 'always',
    label: '每次确认',
    summary: '需要审批的外部操作和项目命令都会先停下来等待确认。',
  },
  {
    id: 'full',
    label: '完全访问',
    summary: '新任务可在本轮已授权项目中自动读写文件，并在系统沙箱中运行项目命令；已连接工具不再逐次询问。',
  },
];

export const AGENT_FULL_ACCESS_CONFIRMATION =
  '完全访问是本机全局设置，会应用到之后新开始的 Agent 任务，不改变已开始任务的审批方式。新任务可在本轮已授权的项目目录内自动读写文件，项目命令在系统沙箱内自动运行，已连接的外部工具也会跳过逐次确认，可能执行提交、付款或删除等操作。其他目录授权、工具阻止策略和系统沙箱仍有效。确定启用吗？';

export function confirmAgentFullAccess(): boolean {
  return typeof window !== 'undefined' && window.confirm(AGENT_FULL_ACCESS_CONFIRMATION);
}
