import { AGENT_DELEGATION_COUNT, AGENT_DELEGATION_TASK_MAX_CHARS, AGENT_DELEGATION_TOOL, AGENT_REVIEW_COUNT, AGENT_REVIEW_FOCUSES } from '@/packages/contracts/agent-parallel-review';
import { defineTool, nativeToolId, TOOL_GATE } from './registry';

export const agentParallelReviewTool = defineTool({
  id: nativeToolId('agent_parallel_review'),
  name: 'agent_parallel_review',
  description: '并行启动两个只读文字复核员。他们只收到本轮用户原话，不会获得你的方案、历史或附件。仅当复杂创作请求的原话包含独立复核所需背景时才调用；简单问答、只要提示词、用户要求不要使用子智能体时直接回答。选择两个不同维度。报告只是建议，由主助手综合并负责最终回复。每轮最多一次。',
  permissions: ['network'],
  tags: [],
  source: 'native',
  // No workspace writes, but the provider can bill the two model calls.
  risk: 'external_side_effect',
  gating: TOOL_GATE.parallelReview,
  schema: {
    type: 'object',
    properties: {
      focuses: { type: 'array', minItems: AGENT_REVIEW_COUNT, maxItems: AGENT_REVIEW_COUNT,
        items: { type: 'string', enum: [...AGENT_REVIEW_FOCUSES] } },
    },
    required: ['focuses'],
    additionalProperties: false,
  },
});

export const agentDelegationTool = defineTool({
  id: nativeToolId(AGENT_DELEGATION_TOOL),
  name: AGENT_DELEGATION_TOOL,
  description: 'Ultra 模式下并行委派两个范围独立的子任务。适合独立调研、排查和复核。每轮一次。简单请求或用户要求独立完成时无需调用。子智能体只收到本轮请求和对应分工。主智能体负责核对回执、完成变更和交付。不得委派修改文件、网络或外部账户操作。',
  permissions: ['network'],
  tags: [],
  source: 'native',
  risk: 'external_side_effect',
  gating: (context) => context.delegation === true,
  schema: {
    type: 'object',
    properties: { tasks: { type: 'array', minItems: AGENT_DELEGATION_COUNT, maxItems: AGENT_DELEGATION_COUNT,
      items: { type: 'string', minLength: 1, maxLength: AGENT_DELEGATION_TASK_MAX_CHARS } } },
    required: ['tasks'],
    additionalProperties: false,
  },
});
