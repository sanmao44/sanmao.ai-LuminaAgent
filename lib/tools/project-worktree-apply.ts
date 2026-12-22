import { defineTool, nativeToolId, TOOL_GATE } from './registry';

export const projectWorktreeApplyTool = defineTool({
  id: nativeToolId('project_worktree_apply'),
  name: 'project_worktree_apply',
  description: '把当前 AgentRun 自己创建并核验的 Git worktree 改动带回原项目。平台复核项目授权、worktree 登记、分支与提交基线，限制目标文件路径，先执行 git apply --check，再应用完整二进制补丁并反向核验；冲突时不覆盖，Git 提交不会创建，worktree 保留供复查。只有用户明确要求将 worktree 改动合并、应用或带回当前/原项目时调用。',
  permissions: ['process', 'fs:write'],
  tags: ['project-worktree-apply'],
  source: 'native',
  risk: 'write',
  gating: TOOL_GATE.projectWorktreeApply,
  schema: {
    type: 'object',
    properties: {},
    additionalProperties: false,
  },
});