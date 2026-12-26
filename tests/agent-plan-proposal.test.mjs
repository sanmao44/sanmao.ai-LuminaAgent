import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const planModule = createTsRequire(process.cwd())('./apps/api/agent-plan-proposal');
const interactionModeModule = createTsRequire(process.cwd())('./packages/agent-core/interaction-mode');

test('explicit plan requests enter plan mode while plan questions and negative instructions stay conversational', () => {
  assert.equal(interactionModeModule.isAgentExplicitPlanRequest('请继续生成这套离线待办网页的完整执行计划，回执后我将确认执行。'), true);
  assert.equal(interactionModeModule.isAgentExplicitPlanRequest('请问计划模式具体怎么运作？'), false);
  assert.equal(interactionModeModule.isAgentExplicitPlanRequest('不要生成执行计划，直接回答我这个问题。'), false);
});

test('malformed model output still produces a concrete clarification plan', () => {
  const proposal = planModule.planModeFallbackProposal('修复上传失败并验证');
  assert.equal(proposal.state, 'clarifying');
  assert.equal(proposal.objective, '修复上传失败并验证');
  assert.equal(proposal.steps.length, 3);
  assert.match(proposal.steps[1].details, /授权范围内完成核心工作/);
  assert.equal(proposal.questions.length, 1);
  assert.equal(proposal.questions[0].options[0].recommended, true);
  assert.equal(proposal.assumptions.some(item => item.includes('还没有执行')), true);
});

test('fallback keeps concrete action steps from a prose model response', () => {
  const proposal = planModule.planModeFallbackProposal('完成网站改版', [
    '1. 检查当前页面和样式。',
    '2. 调整导航与布局。',
    '3. 运行检查并核对页面。',
  ].join('\n'));
  assert.equal(proposal.state, 'ready');
  assert.equal(proposal.questions.length, 0);
  assert.deepEqual(proposal.steps.map(step => step.title), [
    '检查当前页面和样式。',
    '调整导航与布局。',
    '运行检查并核对页面。',
  ]);
});

test('fallback still asks when model prose explicitly leaves a decision open', () => {
  const proposal = planModule.planModeFallbackProposal('完成网站改版', [
    '1. 检查当前页面和样式。',
    '2. 调整导航与布局。',
    '3. 运行检查并核对页面。',
    '请确认是否需要同时改版移动端。',
  ].join('\n'));
  assert.equal(proposal.state, 'clarifying');
  assert.equal(proposal.questions.length, 1);
});

test('structured ready plans parse and render a user-readable execution table', () => {
  const expected = { version: 1, state: 'ready', revision: 3, objective: '修复上传问题', summary: '确认后修复并核验。',
    assumptions: ['只改上传路径'], questions: [],
    steps: [{ id: 'fix', title: '修复上传', details: '调整分片请求并复核重试逻辑', outputs: ['成功上传'] }],
    acceptanceCriteria: ['大文件上传成功'], risks: ['检查是否影响旧调用方'] };
  const parsed = planModule.planModeProposalFromText(JSON.stringify(expected));
  assert.deepEqual(parsed, expected);
  const message = planModule.planProposalMessage(parsed);
  assert.match(message, /修复上传问题/);
  assert.match(message, /调整分片请求并复核重试逻辑/);
  assert.match(message, /大文件上传成功/);
  assert.match(message, /确认后才会切换到工作模式执行/);
});
