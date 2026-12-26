import { AGENT_PROJECT_WORKTREE_TOOL_NAME } from '@/packages/contracts/project-worktree';
import { defineTool, nativeToolId, TOOL_GATE } from './registry';

export const projectWorktreeTool = defineTool({
  id: nativeToolId(AGENT_PROJECT_WORKTREE_TOOL_NAME),
  name: AGENT_PROJECT_WORKTREE_TOOL_NAME,
  description: '管理 SANMAO AgentRun 专属的 Git worktree。create 只在干净的已授权 Git 主工作区创建或恢复当前隔离分支；inspect/apply 可省略 worktreeKey 操作当前 Run，也可在用户明确指定时用 24 位 worktreeKey 检查或应用另一个 SANMAO worktree；cleanup 只允许回收经核验且没有未提交文件的指定 worktree，保留分支，绝不强制删除。失败或取消时保留隔离区供恢复，不自动提交或清理。只用于多文件、并行或用户明确要求隔离的代码工作。',
  permissions: ['process', 'fs:read', 'fs:write'],
  tags: ['command'],
  source: 'native',
  risk: 'dangerous',
  gating: TOOL_GATE.projectWorktree,
  schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['create', 'inspect', 'apply', 'cleanup'], description: 'create 创建或续接当前 Run 的隔离区；inspect 查看隔离区；apply 检查差异后应用；cleanup 仅回收无未提交内容的指定隔离区。' },
      worktreeKey: { type: 'string', pattern: '^[a-f0-9]{24}$', description: '仅在用户明确指定历史隔离区时填写；来自项目面板显示的 24 位 key。cleanup 必填。' },
    },
    required: ['action'],
    additionalProperties: false,
  },
});
