import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());

test('creative execution plans expose inspect, generate, review, repair and delivery steps', () => {
  const { createAgentExecutionPlan } = load('./packages/agent-core/execution-plan');
  const plan = createAgentExecutionPlan({
    objective: '从素材目录挑选参考图并交付一张产品海报',
    acceptanceCriteria: ['比例 4:5', '不得出现人物'],
    route: 'image',
    deliverable: 'IMAGE',
    mode: 'execute',
    routeCandidates: ['image-generation', 'filesystem'],
    imageReferences: 3,
    files: 1,
  });

  assert.equal(plan.status, 'ready');
  assert.deepEqual(plan.steps.map((step) => step.id), ['interpret', 'inspect', 'generate', 'review', 'repair', 'export']);
  assert.equal(plan.steps[0].status, 'completed');
  assert.equal(plan.budget.estimatedGenerations, 1);
  assert.equal(plan.budget.estimatedCostUsd, null);
  assert.equal(plan.budget.costStatus, 'unknown');
  assert.deepEqual(plan.acceptanceCriteria, ['比例 4:5', '不得出现人物']);
});

test('plan execution updates remain bounded and count generation attempts', () => {
  const { applyAgentPlanToolEvent, createAgentExecutionPlan } = load('./packages/agent-core/execution-plan');
  const initial = createAgentExecutionPlan({
    objective: '生成一张图',
    route: 'image',
    deliverable: 'IMAGE',
    mode: 'execute',
  });
  const started = applyAgentPlanToolEvent(initial, { phase: 'started', toolName: 'image_generate' });
  const completed = applyAgentPlanToolEvent(started, { phase: 'completed', toolName: 'image_generate', ok: true });

  assert.equal(started.status, 'running');
  assert.equal(started.currentStepId, 'generate');
  assert.equal(started.steps.find((step) => step.id === 'generate')?.attempts, 1);
  assert.equal(completed.steps.find((step) => step.id === 'generate')?.status, 'completed');
  assert.equal(completed.budget.spentToolCalls, 1);
  assert.equal(completed.budget.spentGenerations, 1);
  assert.equal(completed.budget.spentCostUsd, null);
  const again = applyAgentPlanToolEvent(completed, { phase: 'started', toolName: 'image_generate' });
  const retried = applyAgentPlanToolEvent(again, { phase: 'completed', toolName: 'image_generate', ok: false });
  assert.equal(again.budget.spentToolCalls, 1);
  assert.equal(retried.budget.spentToolCalls, 2);
  assert.equal(retried.budget.spentGenerations, 2);
});

test('semantic changes replan without discarding completed interpretation', () => {
  const { applyAgentPlanToolEvent, createAgentExecutionPlan, replanAgentExecutionPlan } = load('./packages/agent-core/execution-plan');
  const initial = createAgentExecutionPlan({
    objective: '帮我处理这个视觉需求',
    route: 'image',
    deliverable: 'IMAGE',
    mode: 'execute',
  });
  const running = applyAgentPlanToolEvent(initial, { phase: 'started', toolName: 'image_generate' });
  const replanned = replanAgentExecutionPlan(running, {
    objective: '只输出生图提示词，不要生成图片',
    acceptanceCriteria: ['不调用生图工具'],
    route: 'text',
    deliverable: 'TEXT',
    mode: 'execute',
    reason: 'semantic-intent-review',
  });

  assert.equal(replanned.revision, 2);
  assert.equal(replanned.replannedFromRevision, 1);
  assert.equal(replanned.replanReason, 'semantic-intent-review');
  assert.equal(replanned.route, 'text');
  assert.equal(replanned.deliverable, 'TEXT');
  assert.equal(replanned.steps.find((step) => step.id === 'interpret')?.status, 'completed');
  assert.equal(replanned.steps.some((step) => step.id === 'generate'), false);
  assert.equal(replanned.budget.spentToolCalls, 0);
});
