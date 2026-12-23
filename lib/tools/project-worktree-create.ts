import { defineTool, nativeToolId, TOOL_GATE } from './registry';

export const projectWorktreeCreateTool = defineTool({
  id: nativeToolId('project_worktree_create'),
  name: 'project_worktree_create',
  description: '在当前已授权且可写的 Git 项目中，为本次 AgentRun 创建并登记一个隔离 worktree。分支名和项目内相对目录由平台从 AgentRun ID 生成；不接受模型传入路径或分支名。创建前验证 Git 仓库根目录与现存 worktree 清单，创建后复核登记并将本轮后续项目终端命令切到新 worktree。新 worktree 从当前提交创建，不包含原工作区未提交的改动。仅在用户明确要求创建 Git worktree/工作树时调用。',
  permissions: ['process', 'fs:write'],
  tags: ['project-worktree-create'],
  source: 'native',
  risk: 'write',
  gating: TOOL_GATE.projectWorktreeCreate,
  schema: {
    type: 'object',
    properties: {},
    additionalProperties: false,
  },
});
