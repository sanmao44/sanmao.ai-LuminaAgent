import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const { agentPlanMessageState } = createTsRequire(process.cwd())('./lib/conversation/agent-plan-message');

const planProposal = {
  version: 1,
  state: 'ready',
  revision: 1,
  objective: '交付离线待办网页',
  summary: '确认后开始执行。',
  assumptions: [],
  questions: [],
  steps: [{ id: 'build', title: '创建并核验项目', details: '生成文件并运行 smoke test。', outputs: ['可运行项目'] }],
  acceptanceCriteria: ['HTTP smoke test 通过'],
  risks: [],
};

function waitingStatus(runId, proposal = planProposal) {
  return {
    runId,
    state: 'waiting_for_input',
    completedToolCalls: 0,
    updatedAt: '2026-12-14T00:00:00.000Z',
    inputRequest: {
      questionId: 'question-1',
      kind: proposal.state === 'ready' ? 'plan_confirmation' : 'plan_clarification',
      prompt: '请确认计划。',
      planProposal: proposal,
      askedAt: '2026-12-14T00:00:00.000Z',
    },
  };
}

test('a live waiting AgentRun exposes its saved plan and run ID to the conversation card', () => {
  const status = waitingStatus('run-1');
  const message = { role: 'assistant', pending: true, assistantRun: { runId: 'run-1' } };

  assert.deepEqual(agentPlanMessageState(message, status), {
    runId: 'run-1',
    request: status.inputRequest,
  });
});

test('the message keeps its own plan when another conversation run is active', () => {
  const savedStatus = waitingStatus('run-1');
  const message = { role: 'assistant', needsInput: true, agentRunStatus: savedStatus };

  assert.deepEqual(agentPlanMessageState(message, waitingStatus('run-2')), {
    runId: 'run-1',
    request: savedStatus.inputRequest,
  });
});

test('generic questions and user messages never produce a plan confirmation card', () => {
  const genericStatus = waitingStatus('run-1');
  genericStatus.inputRequest = { questionId: 'question-1', prompt: '请提供目录。', askedAt: genericStatus.updatedAt };
  assert.equal(agentPlanMessageState({ role: 'assistant', assistantRun: { runId: 'run-1' } }, genericStatus), undefined);
  assert.equal(agentPlanMessageState({ role: 'user', assistantRun: { runId: 'run-1' } }, waitingStatus('run-1')), undefined);
});
