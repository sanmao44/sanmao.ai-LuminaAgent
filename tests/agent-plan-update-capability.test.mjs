import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAgentPlanUpdateCapabilityModule } from './tools-build.mjs';

const { executeAgentPlanUpdateCapability } = await buildAgentPlanUpdateCapabilityModule();
const signal = new AbortController().signal;

function callTool(port) {
  return executeAgentPlanUpdateCapability({
    callId: 'plan-call', signal, port,
    args: { reason: '工具结果改变了后续路径', steps: [
      { id: 'repair', kind: 'repair', label: '修复', purpose: '按真实诊断修复', expectedOutputs: ['修复结果'], dependsOn: ['inspect'] },
    ] },
  });
}

test('agent_plan_update capability calls the authoritative application port and returns its updated plan receipt', () => {
  const requests = [];
  const result = callTool({ updatePlan(request) {
    requests.push(request);
    return { ok: true, revision: 3, steps: request.steps };
  } });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].reason, '工具结果改变了后续路径');
  const receipt = JSON.parse(String(result.message.content));
  assert.deepEqual([receipt.ok, receipt.tool, receipt.revision, receipt.steps[0].id], [true, 'agent_plan_update', 3, 'repair']);
});

test('agent_plan_update capability reports bad proposals and does not claim an update', () => {
  let calls = 0;
  const result = executeAgentPlanUpdateCapability({
    callId: 'plan-call', signal,
    port: { updatePlan() { calls += 1; return { ok: true, revision: 1, steps: [] }; } },
    args: { reason: '', steps: [] },
  });
  assert.equal(calls, 0);
  const receipt = JSON.parse(String(result.message.content));
  assert.equal(receipt.ok, false);
  assert.equal(receipt.errorCode, 'INVALID_TOOL_ARGUMENTS');
});

test('agent plan update receipt feeds the next real ToolRuntime turn and execution continues', async () => {
  const { buildToolRuntimeModule, buildToolsModule } = await import('./tools-build.mjs');
  const [{ ToolRuntime }, toolRegistry] = await Promise.all([buildToolRuntimeModule(), buildToolsModule()]);
  let revision = 1;
  let nextCallRan = false;
  const updateTool = toolRegistry.getToolDefinition('agent_plan_update');
  const actionTool = {
    id: 'native:inspect_result', name: 'inspect_result', description: 'inspect result',
    schema: { type: 'object', properties: {}, additionalProperties: false }, permissions: ['artifact:read'],
    tags: [], source: 'native', risk: 'read', gating: () => true,
  };
  const runtime = new ToolRuntime({
    context: { fileGeneration: false, deliveryRequest: false, skillsEnabled: false, imageAllowed: false, mcpAdmin: false, canvas: false, agentPlanUpdate: true },
    extraTools: [updateTool, actionTool],
    execute: async ({ call }) => {
      if (call.function.name === 'agent_plan_update') {
        const capabilityResult = executeAgentPlanUpdateCapability({
          callId: call.id, signal,
          port: { updatePlan(request) { revision += 1; return { ok: true, revision, steps: request.steps }; } },
          args: JSON.parse(call.function.arguments || '{}'),
        });
        return { results: [capabilityResult.message] };
      }
      nextCallRan = true;
      return { results: [{ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ ok: true, inspected: true }) }] };
    },
  });
  const updateCall = { id: 'update-1', function: { name: 'agent_plan_update', arguments: JSON.stringify({ reason: '工具回执改变后续步骤', steps: [
    { id: 'inspect', kind: 'inspect', label: '检查', purpose: '按现场结果检查', expectedOutputs: ['检查回执'], dependsOn: [] },
  ] }) } };
  const actionCall = { id: 'inspect-2', function: { name: 'inspect_result', arguments: '{}' } };
  const messages = [{ role: 'system', content: '计划 revision 1' }];
  let secondTurnSawUpdatedPlan = false;
  const outcome = await runtime.runLoop({
    messages,
    maxSteps: 3,
    maxCalls: 3,
    callModel: async ({ step, messages: currentMessages }) => {
      if (step === 0) return { tool_calls: [updateCall] };
      if (step === 1) {
        secondTurnSawUpdatedPlan = revision === 2
          && currentMessages.some((message) => message.role === 'tool' && message.tool_call_id === updateCall.id
            && JSON.parse(String(message.content)).revision === 2);
        return { tool_calls: [actionCall] };
      }
      return { content: '完成并依据工具回执核对。' };
    },
    runCalls: async (calls) => (await runtime.executeCalls(calls)).results,
  });

  assert.equal(secondTurnSawUpdatedPlan, true);
  assert.equal(nextCallRan, true);
  assert.equal(outcome.text, '完成并依据工具回执核对。');
  assert.equal(outcome.toolCallCount, 2);
});