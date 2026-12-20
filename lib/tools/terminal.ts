import { AGENT_PROJECT_TERMINAL_COMMAND_MAX_LENGTH } from '@/packages/contracts/project-terminal';
import { defineTool, nativeToolId, TOOL_GATE } from './registry';

export const projectTerminalTool = defineTool({
  id: nativeToolId('project_terminal'),
  name: 'project_terminal',
  description: '在当前已授权项目目录的操作系统沙箱中运行一条命令。短命令直接执行；长时间构建、测试或开发服务器可设置 background=true 启动后台任务，再用 project_terminal_jobs 读取输出或等待结束。命令仍遵守当前审批策略，只能写当前项目与临时目录；普通命令默认禁止网络，沙箱不可用时不会退回宿主 Shell。不要把密钥、口令或令牌写进命令。',
  permissions: ['process', 'fs:read', 'fs:write'],
  tags: ['command'],
  source: 'native',
  risk: 'dangerous',
  gating: TOOL_GATE.projectTerminal,
  schema: {
    type: 'object',
    properties: {
      command: { type: 'string', minLength: 1, maxLength: AGENT_PROJECT_TERMINAL_COMMAND_MAX_LENGTH, description: '要运行的完整命令行文本；不需要也不得提供工作目录。' },
      background: { type: 'boolean', description: '耗时命令设为 true，立即返回 jobId；随后使用 project_terminal_jobs 等待并读取真实结果。短命令默认前台执行。' },
    },
    required: ['command'],
    additionalProperties: false,
  },
});
