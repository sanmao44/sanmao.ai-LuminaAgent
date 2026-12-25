import { AGENT_PROJECT_WORKTREE_TOOL_NAME } from '@/packages/contracts/project-worktree';
import { defineTool, nativeToolId, TOOL_GATE } from './registry';

export const projectWorktreeTool = defineTool({
  id: nativeToolId(AGENT_PROJECT_WORKTREE_TOOL_NAME),
  name: AGENT_PROJECT_WORKTREE_TOOL_NAME,
  description: '管理当前 AgentRun 专属的 Git worktree。create 只在干净的已授权 Git 主工作区创建或恢复隔离分支；inspect 查看隔离区变更；apply 先生成差异并运行 git apply --check，通过后才写入当前项目。失败或取消会保留隔离区供恢复，不会自动提交或删除。仅用于多文件、并行或用户明确要求隔离的代码工作。',
  permissions: ['process', 'fs:read', 'fs:write'],
  tags: ['command'],
  source: 'native',
  risk: 'dangerous',
  gating: TOOL_GATE.projectWorktree,
  schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['create', 'inspect', 'apply'], description: 'create 创建或续接本 AgentRun 的隔离区；inspect 核对变更；apply 先检查差异再安全应用。' },
    },
    required: ['action'],
    additionalProperties: false,
  },
});
