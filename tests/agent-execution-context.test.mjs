import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());

test('execution context keeps a plain answer on the fast decision path', () => {
  const { createAgentExecutionContext } = load('./packages/agent-core/execution-context');
  const context = createAgentExecutionContext({
    objective: '什么是色彩分级？',
    source: 'agent',
    intent: { mode: 'ask', deliverable: 'OTHER', confidence: 'high' },
    route: 'chat',
    routeCandidates: [],
    model: { id: 'chat-fast', contextWindow: 32768, maxOutputTokens: 4096 },
    imageReferences: 0,
    videoReferences: 0,
    textReferences: 0,
    files: 0,
    hasPriorConversation: false,
    hasCanvasTarget: false,
  });

  assert.equal(context.decision.depth, 'fast');
  assert.equal(context.decision.maxOutputTokens, 128);
  assert.equal(context.executionTarget, 'conversation');
  assert.equal(context.authorization.shell, 'unavailable');
  assert.equal(context.authorization.modelMayExpandPermissions, false);
  assert.equal(context.plan, undefined, 'routine answers do not carry a generic plan into the prompt');
});

test('execution context carries project goal, acceptance criteria, model limits and bounded access state', () => {
  const { createAgentExecutionContext } = load('./packages/agent-core/execution-context');
  const context = createAgentExecutionContext({
    runId: 'run-1',
    objective: '检查 C:\\Users\\wc103\\Desktop\\project\\assets 并生成海报',
    acceptanceCriteria: ['比例必须是 4:5', '不得写入 C:\\Users\\wc103\\Desktop\\project\\source'],
    source: 'agent',
    executionMode: 'agent-dock',
    creativeProjectId: 'creative-project-1',
    chatId: 'chat-1',
    projectBrief: { intent: '产品海报', style: '写实', audience: '客户', constraints: '禁止出现人物', deliverable: 'image' },
    intent: { mode: 'execute', deliverable: 'IMAGE', confidence: 'medium' },
    route: 'filesystem',
    routeCandidates: ['filesystem', 'image-generation'],
    model: { id: 'planner', contextWindow: 131072, maxOutputTokens: 65536 },
    imageReferences: 1,
    videoReferences: 0,
    textReferences: 1,
    files: 2,
    hasPriorConversation: true,
    hasCanvasTarget: false,
  });

  assert.equal(context.project?.projectId, 'creative-project-1');
  assert.equal(context.executionTarget, 'local-workspace');
  assert.equal(context.decision.depth, 'deep');
  assert.equal(context.decision.maxOutputTokens, 256);
  assert.deepEqual(context.acceptanceCriteria, ['比例必须是 4:5', '不得写入 [local-path]']);
  assert.equal(context.model.contextWindow, 131072);
  assert.equal(context.model.maxOutputTokens, 65536);
  assert.equal(context.authorization.filesystem, 'tool-runtime-gated');
  assert.equal(context.authorization.externalServices, 'not-requested');
  assert.equal(context.authorization.routeCandidatesAreGrants, false);
  assert.equal(context.plan.version, 1);
  assert.equal(context.plan.budget.estimatedCostUsd, null);
  assert.doesNotMatch(JSON.stringify(context.plan), /C:\\Users\\wc103/);
  assert.doesNotMatch(JSON.stringify(context), /C:\\Users\\wc103/);
});

test('decision depth rises for multimodal work without granting shell access', () => {
  const { createAgentExecutionContext } = load('./packages/agent-core/execution-context');
  const context = createAgentExecutionContext({
    objective: '从参考视频和素材文件中挑选镜头并导出成片',
    source: 'canvas',
    executionMode: 'agent-dock',
    intent: { mode: 'execute', deliverable: 'BOTH', confidence: 'low' },
    route: 'mcp',
    routeCandidates: ['mcp', 'browser'],
    model: { id: 'vision-planner' },
    imageReferences: 2,
    videoReferences: 1,
    textReferences: 0,
    files: 1,
    hasPriorConversation: true,
    hasCanvasTarget: true,
  });

  assert.equal(context.surface, 'canvas-dock');
  assert.equal(context.executionTarget, 'canvas');
  assert.equal(context.decision.depth, 'deep');
  assert.equal(context.authorization.externalServices, 'tool-runtime-gated');
  assert.equal(context.authorization.shell, 'unavailable');
});

test('execution context carries the structured decision separately from authorization', () => {
  const { createAgentExecutionContext } = load('./packages/agent-core/execution-context');
  const context = createAgentExecutionContext({
    objective: '先写提示词，不要生成图片',
    source: 'agent',
    intent: { mode: 'execute', deliverable: 'TEXT', confidence: 'high' },
    route: 'text',
    routeCandidates: ['image-generation'],
    structuredDecision: {
      version: 1,
      objective: '先写提示词，不要生成图片',
      mode: 'execute',
      deliverable: 'TEXT',
      operation: 'answer',
      toolExecutionRequired: false,
      requiredCapabilities: [],
      requestedScope: { target: 'creative-project', projectId: 'creative-project-1' },
      constraints: ['不要生成图片'],
      acceptanceCriteria: ['返回可复制提示词'],
      budgetProfile: 'minimal',
      confidence: 'high',
      ambiguities: [],
      reason: '交付物是提示词文本',
      route: 'text',
    },
    model: { id: 'planner', contextWindow: 32768, maxOutputTokens: 4096 },
    imageReferences: 0,
    videoReferences: 0,
    textReferences: 0,
    files: 0,
    hasPriorConversation: false,
    hasCanvasTarget: false,
  });

  assert.equal(context.intent.structured?.toolExecutionRequired, false);
  assert.equal(context.intent.structured?.requestedScope.projectId, 'creative-project-1');
  assert.equal(context.authorization.routeCandidatesAreGrants, false);
  assert.equal(context.authorization.modelMayExpandPermissions, false);
});
