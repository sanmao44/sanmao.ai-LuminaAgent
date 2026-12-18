import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());

test('image execution plans contain only inspection and generation steps with runtime receipts', () => {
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
  assert.deepEqual(plan.steps.map((step) => step.id), ['interpret', 'inspect', 'generate']);
  assert.equal(plan.steps[0].status, 'completed');
  assert.equal(plan.budget.estimatedGenerations, 1);
  assert.equal(plan.budget.estimatedCostUsd, null);
  assert.equal(plan.budget.costStatus, 'unknown');
  assert.deepEqual(plan.acceptanceCriteria, ['比例 4:5', '不得出现人物']);
  const { applyAgentPlanToolEvent } = load('./packages/agent-core/execution-plan');
  const completed = applyAgentPlanToolEvent(plan, { phase: 'completed', toolName: 'image_generate', ok: true });
  assert.equal(completed.steps.find((step) => step.id === 'generate')?.status, 'completed');
  assert.equal(completed.steps.some((step) => ['review', 'repair', 'export'].includes(step.id)), false);
});

test('clarification and ordinary conversation plans are never presented as execution plans', () => {
  const { createAgentExecutionPlan } = load('./packages/agent-core/execution-plan');
  const { readAgentExecutionPlanSummary } = load('./packages/contracts/agent-plan');
  for (const [mode, deliverable] of [['ask', 'CLARIFY'], ['discuss', 'OTHER'], ['unknown', 'OTHER']]) {
    const plan = createAgentExecutionPlan({ objective: '你好', acceptanceCriteria: ['不要猜测'], route: 'chat', deliverable, mode });
    assert.equal(readAgentExecutionPlanSummary(plan), undefined, `${mode}/${deliverable}`);
  }
});

test('one-step external actions do not publish a padded multi-step plan', () => {
  const { createAgentExecutionPlan } = load('./packages/agent-core/execution-plan');
  const { readAgentExecutionPlanSummary } = load('./packages/contracts/agent-plan');
  for (const [input, expectedSteps] of [
    [{ objective: '打开 D 盘', route: 'chat', deliverable: 'OTHER', mode: 'execute', routeCandidates: ['mcp'] }, 1],
    [{ objective: '检查这个文件', route: 'filesystem', deliverable: 'TEXT', mode: 'execute', routeCandidates: ['filesystem'] }, 2],
  ]) {
    const plan = createAgentExecutionPlan(input);
    assert.equal(plan.steps.filter((step) => !['interpret', 'answer', 'clarify'].includes(step.kind)).length, expectedSteps);
    assert.equal(readAgentExecutionPlanSummary(plan), undefined);
  }
});

test('a mistaken executable label cannot turn a clarification into a visible plan', () => {
  const { createAgentExecutionPlan } = load('./packages/agent-core/execution-plan');
  const { readAgentExecutionPlanSummary } = load('./packages/contracts/agent-plan');
  const plan = createAgentExecutionPlan({
    objective: '你好', acceptanceCriteria: ['不要猜测用户意图'], route: 'chat', deliverable: 'OTHER', mode: 'execute',
  });
  assert.equal(readAgentExecutionPlanSummary(plan), undefined);
});

test('text answers do not receive an artifact export step', () => {
  const { createAgentExecutionPlan } = load('./packages/agent-core/execution-plan');
  const plan = createAgentExecutionPlan({
    objective: '联网搜索官方安装说明', route: 'web', deliverable: 'TEXT', mode: 'execute', routeCandidates: ['web-search'],
  });
  assert.equal(plan.steps.some((step) => step.kind === 'export'), false);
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

test('public plan summaries retain task evidence and exclude private execution details', () => {
  const { createAgentExecutionPlan } = load('./packages/agent-core/execution-plan');
  const { readAgentExecutionPlanSummary } = load('./packages/contracts/agent-plan');
  const plan = createAgentExecutionPlan({
    objective: '修复项目并运行测试',
    acceptanceCriteria: ['测试通过'],
    route: 'filesystem',
    deliverable: 'TEXT',
    mode: 'execute',
  });
  const summary = readAgentExecutionPlanSummary({
    ...plan,
    objective: '修复 C:\\Users\\private\\project 并运行测试',
    budget: { ...plan.budget, maxCostUsd: 99 },
    steps: plan.steps.map((step) => ({
      ...step,
      lastToolName: 'internal_tool_name',
      lastFailure: 'private error body',
      expectedOutputs: ['C:\\Users\\private\\secret.txt'],
    })),
  });

  assert.equal(summary.objective, '修复 [local path] 并运行测试');
  assert.equal(summary.steps[0].label, plan.steps[0].label);
  assert.equal('budget' in summary, false);
  assert.equal('lastFailure' in summary.steps[0], false);
  assert.doesNotMatch(JSON.stringify(summary), /private|internal_tool_name|secret\.txt/u);
  assert.equal(readAgentExecutionPlanSummary({ ...plan, steps: [] }), undefined);
});

test('verification receipts validate revision-bound criterion evidence', () => {
  const { readAgentVerificationSummary } = load('./packages/contracts/agent-plan');
  const summary = {
    planRevision: 3,
    passed: ['test'],
    pending: [],
    verifiedReadbacks: 0,
    pendingReadbacks: 0,
    pendingRetests: 0,
    unconfirmed: false,
    criteriaEvidence: [
      { criterionIndex: 0, status: 'passed', checks: ['test'] },
      { criterionIndex: 1, status: 'unlinked', checks: [] },
    ],
  };
  assert.deepEqual(readAgentVerificationSummary(summary).criteriaEvidence, summary.criteriaEvidence);
  assert.equal(readAgentVerificationSummary({ ...summary, planRevision: undefined }), undefined);
  assert.equal(readAgentVerificationSummary({ ...summary, criteriaEvidence: [summary.criteriaEvidence[0], summary.criteriaEvidence[0]] }), undefined);
  assert.equal(readAgentVerificationSummary({ ...summary, criteriaEvidence: [{ criterionIndex: 12, status: 'passed', checks: ['test'] }] }), undefined);
});
