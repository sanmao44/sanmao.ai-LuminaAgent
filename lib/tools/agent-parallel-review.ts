import { AGENT_REVIEW_COUNT, AGENT_REVIEW_FOCUSES } from '@/packages/contracts/agent-parallel-review';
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
