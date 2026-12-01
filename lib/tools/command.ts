import { AGENT_PROJECT_COMMAND_IDS } from '@/packages/contracts/project-command';
import { defineTool, nativeToolId, TOOL_GATE } from './registry';

export const projectCommandTool = defineTool({
  id: nativeToolId('project_command'),
  name: 'project_command',
  description: '在用户明确要求且已授权的项目范围内运行一个固定项目脚本。只能选择 test、lint、build 或 check；目录可省略，由运行时从当前授权范围唯一确定。不得传入任意命令、参数、环境变量、管道、重定向或其他目录。运行前会停在审批卡，返回真实退出码、stdout、stderr、耗时和超时/环境错误证据。',
  permissions: ['process', 'fs:read', 'fs:write'],
  tags: ['command'],
  source: 'native',
  risk: 'dangerous',
  gating: TOOL_GATE.command,
  schema: {
    type: 'object',
    properties: {
      commandId: { type: 'string', enum: [...AGENT_PROJECT_COMMAND_IDS], description: '固定项目脚本名称' },
      directory: { type: 'string', description: '已授权项目目录的绝对路径' },
    },
    required: ['commandId'],
    additionalProperties: false,
  },
});
