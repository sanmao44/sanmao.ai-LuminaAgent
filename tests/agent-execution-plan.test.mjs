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
  const inspected = applyAgentPlanToolEvent(plan, { phase: 'completed', toolName: 'read_text_file', ok: true });
  assert.equal(inspected.steps.find((step) => step.id === 'inspect')?.status, 'completed');
  const completed = applyAgentPlanToolEvent(inspected, { phase: 'completed', toolName: 'image_generate', ok: true });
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

test('verification gaps reopen completed plans as needs review and retain the evidence', () => {
  const { applyAgentPlanToolEvent, createAgentExecutionPlan, markAgentExecutionPlanNeedsReview } = load('./packages/agent-core/execution-plan');
  const initial = createAgentExecutionPlan({
    objective: '修复并交付当前项目', route: 'filesystem', deliverable: 'TEXT', mode: 'execute', routeCandidates: ['project-command'],
  });
  const inspected = applyAgentPlanToolEvent(applyAgentPlanToolEvent(initial, { phase: 'started', toolName: 'read_text_file' }), { phase: 'completed', toolName: 'read_text_file', ok: true });
  const executed = applyAgentPlanToolEvent(applyAgentPlanToolEvent(inspected, { phase: 'started', toolName: 'project_terminal' }), { phase: 'completed', toolName: 'project_terminal', ok: true });
  const reviewed = applyAgentPlanToolEvent(applyAgentPlanToolEvent(executed, { phase: 'started', toolName: 'project_terminal' }), { phase: 'completed', toolName: 'project_terminal', ok: true });
  assert.equal(reviewed.status, 'completed');
  const needsReview = markAgentExecutionPlanNeedsReview(reviewed, '生成物缺少用户要求的启动脚本');
  assert.equal(needsReview.status, 'needs_review');
  assert.equal(needsReview.steps.find((step) => step.kind === 'review')?.status, 'failed');
  assert.equal(needsReview.steps.find((step) => step.kind === 'review')?.lastFailure, '生成物缺少用户要求的启动脚本');
  assert.equal(needsReview.budget.spentToolCalls, reviewed.budget.spentToolCalls);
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

test('public plan summaries show only bounded, redacted reasons for a valid replan revision', () => {
  const { createAgentExecutionPlan } = load('./packages/agent-core/execution-plan');
  const { readAgentExecutionPlanSummary } = load('./packages/contracts/agent-plan');
  const plan = createAgentExecutionPlan({
    objective: '修复项目并重新验证', acceptanceCriteria: ['测试通过'], route: 'filesystem', deliverable: 'TEXT', mode: 'execute',
  });
  const summary = readAgentExecutionPlanSummary({
    ...plan,
    revision: 2,
    replannedFromRevision: 1,
    replanReason: '测试发现 C:\\Users\\private\\project\u0000 中存在类型错误',
  });

  assert.equal(summary.replannedFromRevision, 1);
  assert.equal(summary.replanReason, '测试发现 [local path] 中存在类型错误');
  assert.doesNotMatch(JSON.stringify(summary), /private|Users/u);

  const longReason = readAgentExecutionPlanSummary({ ...plan, revision: 2, replannedFromRevision: 1, replanReason: 'x'.repeat(700) });
  assert.equal(longReason.replanReason.length, 500);
  const staleReason = readAgentExecutionPlanSummary({ ...plan, replanReason: '不应显示的陈旧说明' });
  assert.equal('replanReason' in staleReason, false);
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

test('plan updates preserve settled work, the user contract, and execution budget while replacing failed work', () => {
  const { applyAgentPlanToolEvent, createAgentExecutionPlan, updateRemainingAgentExecutionPlan } = load('./packages/agent-core/execution-plan');
  const initial = createAgentExecutionPlan({
    objective: '修复已选项目并验证', acceptanceCriteria: ['原有测试通过', '改动留在选中项目'],
    route: 'filesystem', deliverable: 'TEXT', mode: 'execute', routeCandidates: ['filesystem', 'project-command'],
  });
  assert.deepEqual(initial.steps.map((step) => step.id), ['interpret', 'inspect', 'execute', 'review']);
  const inspected = applyAgentPlanToolEvent(initial, { phase: 'started', toolName: 'read_text_file' });
  const inspectedDone = applyAgentPlanToolEvent(inspected, { phase: 'completed', toolName: 'read_text_file', ok: true });
  const commandStarted = applyAgentPlanToolEvent(inspectedDone, { phase: 'started', toolName: 'project_terminal' });
  const failed = applyAgentPlanToolEvent(commandStarted, { phase: 'completed', toolName: 'project_terminal', ok: false, failure: '检查发现 TypeScript 错误' });
  const update = updateRemainingAgentExecutionPlan(failed, {
    reason: 'project_terminal 返回了真实的 TypeScript 诊断，需要先修复再重跑',
    steps: [
      { id: 'repair', kind: 'repair', label: '修复类型错误', purpose: '按诊断定位并修复代码', expectedOutputs: ['修复后的代码'], dependsOn: ['inspect'] },
      { id: 'verify', kind: 'review', label: '重跑验证', purpose: '运行原检查并确认结果', expectedOutputs: ['通过的检查回执'], dependsOn: ['repair'] },
    ],
  });

  assert.equal(update.ok, true);
  assert.equal(update.plan.revision, 2);
  assert.equal(update.plan.replannedFromRevision, 1);
  assert.equal(update.plan.objective, initial.objective);
  assert.deepEqual(update.plan.acceptanceCriteria, initial.acceptanceCriteria);
  assert.deepEqual(update.plan.steps.map((step) => [step.id, step.status]), [
    ['interpret', 'completed'], ['inspect', 'completed'], ['repair', 'pending'], ['verify', 'pending'],
  ]);
  assert.equal(update.plan.budget.spentToolCalls, 2);
  assert.equal(update.plan.budget.maxToolCalls, initial.budget.maxToolCalls);
  assert.equal(update.plan.steps.at(-1).dependsOn[0], 'repair');
});

test('plan updates reject forged settled steps, bad dependency graphs, and out-of-scope fields', () => {
  const { applyAgentPlanToolEvent, createAgentExecutionPlan, updateRemainingAgentExecutionPlan } = load('./packages/agent-core/execution-plan');
  const plan = createAgentExecutionPlan({ objective: '读取文件并交付', route: 'filesystem', deliverable: 'TEXT', mode: 'execute' });
  const completed = applyAgentPlanToolEvent(applyAgentPlanToolEvent(plan, { phase: 'started', toolName: 'read_text_file' }), { phase: 'completed', toolName: 'read_text_file', ok: true });
  const proposal = (steps, extra = {}) => ({ reason: '得到新的事实', steps, ...extra });
  const step = (id, dependsOn = []) => ({ id, kind: 'inspect', label: id, purpose: '检查新结果', expectedOutputs: ['证据'], dependsOn });

  assert.equal(updateRemainingAgentExecutionPlan(completed, proposal([step('inspect')])).ok, false);
  assert.equal(updateRemainingAgentExecutionPlan(completed, proposal([step('a', ['b']), step('b', ['a'])])).ok, false);
  assert.equal(updateRemainingAgentExecutionPlan(completed, proposal([step('a', ['missing'])])).ok, false);
  assert.equal(updateRemainingAgentExecutionPlan(completed, proposal([step('a')], { acceptanceCriteria: ['伪造验收'] })).ok, false);
  assert.equal(updateRemainingAgentExecutionPlan(completed, proposal(Array.from({ length: 16 }, (_, index) => step(`s${index}`)))).ok, false);
});

test('plan update bookkeeping does not consume an execution step or mark work complete', () => {
  const { applyAgentPlanToolEvent, createAgentExecutionPlan } = load('./packages/agent-core/execution-plan');
  const plan = createAgentExecutionPlan({ objective: '读取资料并执行修改', route: 'filesystem', deliverable: 'TEXT', mode: 'execute' });
  const result = applyAgentPlanToolEvent(plan, { phase: 'completed', toolName: 'agent_plan_update', ok: true });
  assert.equal(result.steps.some((step) => step.status === 'completed' && step.id !== 'interpret'), false);
  assert.equal(result.steps.find((step) => step.id === 'inspect')?.status, 'pending');
  assert.equal(result.budget.spentToolCalls, 1);
});

test('project terminal receipts advance replanned repair and verification steps', () => {
  const { applyAgentPlanToolEvent, createAgentExecutionPlan, updateRemainingAgentExecutionPlan } = load('./packages/agent-core/execution-plan');
  const initial = createAgentExecutionPlan({
    objective: '修复当前项目并验证', acceptanceCriteria: ['检查通过'],
    route: 'filesystem', deliverable: 'TEXT', mode: 'execute', routeCandidates: ['project-command'],
  });
  const inspected = applyAgentPlanToolEvent(initial, { phase: 'started', toolName: 'read_text_file' });
  const inspectedDone = applyAgentPlanToolEvent(inspected, { phase: 'completed', toolName: 'read_text_file', ok: true });
  const commandStarted = applyAgentPlanToolEvent(inspectedDone, { phase: 'started', toolName: 'project_terminal' });
  const commandFailed = applyAgentPlanToolEvent(commandStarted, { phase: 'completed', toolName: 'project_terminal', ok: false, failure: '项目检查返回类型错误' });
  assert.equal(commandFailed.steps.find((item) => item.id === 'execute')?.status, 'failed');

  const revised = updateRemainingAgentExecutionPlan(commandFailed, {
    reason: '终端回执包含需要先修复的类型错误',
    steps: [
      { id: 'repair', kind: 'repair', label: '修复类型错误', purpose: '按终端诊断修复代码', expectedOutputs: ['修复结果'], dependsOn: ['inspect'] },
      { id: 'verify', kind: 'review', label: '重新运行检查', purpose: '复跑原验收并检查实际结果', expectedOutputs: ['通过的检查回执'], dependsOn: ['repair'] },
    ],
  });
  assert.equal(revised.ok, true);

  const repairStarted = applyAgentPlanToolEvent(revised.plan, { phase: 'started', toolName: 'project_terminal' });
  assert.equal(repairStarted.steps.find((item) => item.id === 'repair')?.status, 'running');
  const repairDone = applyAgentPlanToolEvent(repairStarted, { phase: 'completed', toolName: 'project_terminal', ok: true });
  assert.equal(repairDone.steps.find((item) => item.id === 'repair')?.status, 'completed');
  assert.equal(repairDone.steps.find((item) => item.id === 'verify')?.status, 'pending');

  const verificationStarted = applyAgentPlanToolEvent(repairDone, { phase: 'started', toolName: 'project_terminal' });
  assert.equal(verificationStarted.steps.find((item) => item.id === 'verify')?.status, 'running');
  const verified = applyAgentPlanToolEvent(verificationStarted, { phase: 'completed', toolName: 'project_terminal', ok: true });
  assert.equal(verified.steps.map((item) => item.status).every((status) => status === 'completed'), true);
  assert.equal(verified.status, 'completed');
  assert.equal(verified.budget.spentToolCalls, 4);
});

test('revised plans order forward dependencies and advance only dependency-ready steps', () => {
  const { applyAgentPlanToolEvent, createAgentExecutionPlan, updateRemainingAgentExecutionPlan } = load('./packages/agent-core/execution-plan');
  const initial = createAgentExecutionPlan({
    objective: '修复当前项目并验证', acceptanceCriteria: ['检查通过'],
    route: 'filesystem', deliverable: 'TEXT', mode: 'execute', routeCandidates: ['project-command'],
  });
  assert.equal(initial.currentStepId, 'inspect', 'the first actionable plan step is visible before a tool starts');
  const inspected = applyAgentPlanToolEvent(initial, { phase: 'started', toolName: 'read_text_file' });
  const inspectedDone = applyAgentPlanToolEvent(inspected, { phase: 'completed', toolName: 'read_text_file', ok: true });
  const commandStarted = applyAgentPlanToolEvent(inspectedDone, { phase: 'started', toolName: 'project_terminal' });
  const failed = applyAgentPlanToolEvent(commandStarted, { phase: 'completed', toolName: 'project_terminal', ok: false, failure: '项目检查失败' });
  const revised = updateRemainingAgentExecutionPlan(failed, {
    reason: '先修复再复测',
    steps: [
      { id: 'verify', kind: 'review', label: '复测', purpose: '重新运行原检查', expectedOutputs: ['通过回执'], dependsOn: ['repair'] },
      { id: 'repair', kind: 'repair', label: '修复', purpose: '根据真实错误修复', expectedOutputs: ['修复结果'], dependsOn: ['inspect'] },
    ],
  });

  assert.equal(revised.ok, true);
  assert.deepEqual(revised.plan.steps.map((item) => item.id), ['interpret', 'inspect', 'repair', 'verify'],
    'the user-visible order follows the dependency graph even if the proposal listed verification first');
  assert.equal(revised.plan.currentStepId, 'repair');
  const repairStarted = applyAgentPlanToolEvent(revised.plan, { phase: 'started', toolName: 'project_terminal' });
  const repairDone = applyAgentPlanToolEvent(repairStarted, { phase: 'completed', toolName: 'project_terminal', ok: true });
  assert.equal(repairDone.steps.find((item) => item.id === 'repair')?.status, 'completed');
  assert.equal(repairDone.currentStepId, 'verify', 'the next dependent step becomes current only after repair succeeds');
  const verifyStarted = applyAgentPlanToolEvent(repairDone, { phase: 'started', toolName: 'project_terminal' });
  assert.equal(verifyStarted.steps.find((item) => item.id === 'verify')?.status, 'running');
});

test('project-code and browser work receive concrete inspect-execute-review plans', () => {
  const { createAgentExecutionPlan } = load('./packages/agent-core/execution-plan');
  for (const [route, routeCandidates] of [['filesystem', ['project-command']], ['browser', ['browser']]]) {
    const plan = createAgentExecutionPlan({ objective: '完成多步任务并检查结果', acceptanceCriteria: ['结果符合要求'], route, deliverable: 'TEXT', mode: 'execute', routeCandidates });
    assert.deepEqual(plan.steps.map((item) => item.kind), ['interpret', 'inspect', 'execute', 'review']);
    assert.equal(plan.steps[2].dependsOn[0], 'inspect');
    assert.equal(plan.steps[3].dependsOn[0], 'execute');
  }
});
