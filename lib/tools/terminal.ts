import { AGENT_PROJECT_TERMINAL_COMMAND_MAX_LENGTH } from '@/packages/contracts/project-terminal';
import { defineTool, nativeToolId, TOOL_GATE } from './registry';

export const projectTerminalTool = defineTool({
  id: nativeToolId('project_terminal'),
  name: 'project_terminal',
  description: '在当前已授权项目目录的操作系统沙箱中运行一条命令。默认审批策略下需要确认；完全访问仅在项目仍授权时自动执行。沙箱只允许写当前项目与临时目录，普通命令默认禁止网络；通过锁文件校验的固定 npm ci 恢复命令会跳过安装脚本并使用专用网络策略。输出会受限，沙箱不可用时不会退回宿主 Shell。展开执行步骤可查看经过筛选的进度。不要把密钥、口令或令牌写进命令。',
  permissions: ['process', 'fs:read', 'fs:write'],
  tags: ['command'],
  source: 'native',
  risk: 'dangerous',
  gating: TOOL_GATE.projectTerminal,
  schema: {
    type: 'object',
    properties: {
      command: { type: 'string', minLength: 1, maxLength: AGENT_PROJECT_TERMINAL_COMMAND_MAX_LENGTH, description: '要运行的完整命令行文本；不需要也不得提供工作目录。' },
    },
    required: ['command'],
    additionalProperties: false,
  },
});
