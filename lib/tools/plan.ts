import { AGENT_PLAN_UPDATE_MAX_REMAINING_STEPS, AGENT_PLAN_UPDATE_MAX_STEPS } from '@/packages/contracts/agent-plan-update';
import { defineTool, nativeToolId, TOOL_GATE } from './registry';

export const agentPlanUpdateTool = defineTool({
  id: nativeToolId('agent_plan_update'),
  name: 'agent_plan_update',
  description: '只在现场检查、真实工具回执或用户补充改变后续工作路径时调用。提交新的未完成步骤及其依赖；已完成与正在执行的步骤会由系统保留。不能修改用户目标、验收标准、授权范围或工具权限，也不能把步骤标成完成。更新成功后继续执行计划，不要停在计划文本。',
  permissions: ['agent:plan'],
  tags: ['plan'],
  source: 'native',
  risk: 'write',
  gating: TOOL_GATE.planUpdate,
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      reason: { type: 'string', minLength: 1, maxLength: 500, description: '根据哪条现场证据或结果调整计划' },
      steps: {
        type: 'array', minItems: 1, maxItems: AGENT_PLAN_UPDATE_MAX_REMAINING_STEPS,
        description: `调整后的未完成步骤；完成或正在执行的步骤会由系统保留。整个计划最多 ${AGENT_PLAN_UPDATE_MAX_STEPS} 步。`,
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            id: { type: 'string', minLength: 1, maxLength: 80 },
            kind: { type: 'string', enum: ['inspect', 'generate', 'review', 'repair', 'export', 'answer', 'clarify', 'execute'] },
            label: { type: 'string', minLength: 1, maxLength: 160 },
            purpose: { type: 'string', minLength: 1, maxLength: 500 },
            expectedOutputs: { type: 'array', minItems: 1, maxItems: 6, items: { type: 'string', minLength: 1, maxLength: 180 } },
            dependsOn: { type: 'array', maxItems: AGENT_PLAN_UPDATE_MAX_STEPS, items: { type: 'string', minLength: 1, maxLength: 80 } },
          },
          required: ['id', 'kind', 'label', 'purpose', 'expectedOutputs', 'dependsOn'],
        },
      },
    },
    required: ['reason', 'steps'],
  },
});