import { defineTool, nativeToolId, TOOL_GATE } from './registry';

export const projectGitReviewTool = defineTool({
  id: nativeToolId('project_git_review'),
  name: 'project_git_review',
  description: '只读检查当前已授权项目的 Git 状态，以及暂存区和工作区真实差异。命令固定在项目沙箱运行，禁用外部 diff 和 textconv；不提交、不改文件、不访问网络。代码任务修改并完成验证后必须调用一次，依据实际差异复核本轮改动；本轮范围外的文件不会返回。用户明确要求审查现有改动时才检查整个项目。未跟踪文件只列出路径，请用 project_files_read 读取；被隐藏的敏感路径或行不得猜测、补全或复述。',
  permissions: ['fs:read'],
  tags: ['project-git-review'],
  source: 'native',
  risk: 'read',
  gating: TOOL_GATE.projectGitReview,
  schema: {
    type: 'object',
    properties: {},
    additionalProperties: false,
  },
});
