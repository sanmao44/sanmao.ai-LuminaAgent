import { randomUUID } from 'node:crypto';
import { applicationJson } from '@/apps/api/agent-application-contract';
import { createAgentRuntimeObserver } from '@/apps/api/agent-composition';
import { createApproval, describePendingCall, toolApprovalPolicy, type PendingToolCall } from '@/lib/agent/approval';
import { isHyperframesRequest } from '@/packages/agent-core/hyperframes-request';
import { HYPERFRAMES_TOOL, HYPERFRAMES_VERSION, type HyperframesPort, type HyperframesRequest, type HyperframesResult } from '@/packages/contracts/local-command';
import type { ToolDefinition, ToolGatingContext } from '@/packages/contracts/tool';
import { ToolRuntime } from '@/packages/tool-runtime/runtime';

const context: ToolGatingContext = {
  fileGeneration: false, deliveryRequest: false, skillsEnabled: false, imageAllowed: false,
  mcpAdmin: false, canvas: false, commandExecution: true,
};
const tool: ToolDefinition = {
  id: `native:${HYPERFRAMES_TOOL}`, name: HYPERFRAMES_TOOL, description: '在独立临时目录用 HyperFrames 渲染空白模板并核验 MP4。',
  source: 'native', risk: 'dangerous', tags: ['command', 'video'], permissions: ['process', 'artifact:write'],
  gating: (gating) => gating.commandExecution === true,
  schema: {
    type: 'object', additionalProperties: false, required: ['project', 'output'],
    properties: { project: { type: 'string' }, output: { type: 'string' } },
  },
};

export function prepareHyperframesApproval(request: HyperframesRequest, recovery: unknown) {
  if (recovery) return applicationJson({ error: '旧渲染任务不能自动重放。请核对结果后重新发起。' }, { status: 409 });
  if (toolApprovalPolicy(tool.id) === 'block') return applicationJson({ error: '本地 HyperFrames 渲染已被工具策略禁用。' }, { status: 403 });
  const message = `将在新建的临时项目中渲染空白模板，完成后交付 ${request.output}。`;
  const pending: PendingToolCall = {
    callId: randomUUID(), name: tool.name, toolId: tool.id, serverId: tool.id, serverName: '本地命令',
    toolName: `HyperFrames ${HYPERFRAMES_VERSION}`, readOnly: false, risk: tool.risk,
    reason: '初始化空白模板，渲染并核验 MP4。成品保存在平台的视频目录。',
    args: {}, hyperframes: request,
  };
  const approval = createApproval({
    model: '', provider: '', messages: [], assistant: { content: null, tool_calls: [] }, executed: [],
    pending: [pending], gating: context,
  });
  return applicationJson({
    ok: true, message, needsApproval: true, files: [], deliverable: 'TEXT',
    approval: { id: approval.id, expiresAt: approval.expiresAt, message, calls: [describePendingCall(pending)] },
  });
}

export function approvedHyperframesExecutor(port: HyperframesPort): HyperframesPort {
  return async (request, options) => {
    const execution: { result?: HyperframesResult } = {};
    const runtime = new ToolRuntime({
      context, extraTools: [tool], observer: createAgentRuntimeObserver(),
      authorize: ({ args }) => isHyperframesRequest(args) && Object.keys(args).length === 2
        && args.project === request.project && args.output === request.output && toolApprovalPolicy(tool.id) !== 'block'
        ? 'allow' : { deny: '待确认的渲染参数无效或已被工具策略禁用。' },
      execute: async ({ call }) => {
        execution.result = await port(request, options);
        return { results: [{ role: 'tool', tool_call_id: call.id, content: JSON.stringify(execution.result) }] };
      },
    });
    const outcome = await runtime.execute({ id: options.callId, function: { name: tool.name, arguments: JSON.stringify(request) } });
    return execution.result || { ok: false, error: outcome.failure?.message || '本地渲染未获得执行授权。' };
  };
}
