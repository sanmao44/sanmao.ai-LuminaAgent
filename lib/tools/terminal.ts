import { AGENT_PROJECT_TERMINAL_COMMAND_MAX_LENGTH } from '@/packages/contracts/project-terminal';
import { defineTool, nativeToolId, TOOL_GATE } from './registry';

export const projectTerminalTool = defineTool({
  id: nativeToolId('project_terminal'),
  name: 'project_terminal',
  description: '在当前选中的项目目录运行一条命令行指令。每次都要用户在审批卡确认，之后可展开查看限长、脱敏的实时输出。命令以本机应用用户权限执行；工作目录绑定项目并不构成操作系统沙箱，命令仍可能访问项目外文件。不要把密钥、口令或令牌写进命令。',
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
