import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { createProviderCoordinator } = load('./packages/model-runtime/provider-coordinator');
const { createAgentModelInvoker } = load('./packages/model-runtime/agent-invoker');
const { chatCompletion } = load('./lib/providers');
const { parseMcpCallResult } = load('./lib/mcp/protocol');
const approval = load('./lib/agent/approval');
const normalizeAgentRunId = load('./lib/agent/progress').normalizeAgentRunId;
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=';
const noop = () => {};
const imageParts = (messages) => messages.flatMap((message) => Array.isArray(message.content) ? message.content.filter((part) => part.type === 'image_url') : []);

function harness(capabilities, { failAfterImage = false, deferAfterImage = false } = {}) {
  const bodies = [];
  const persistedPreviews = [];
  const audits = [];
  const logs = [];
  const approvals = [];
  const model = { id: 'vision-chat', rawId: 'vision-chat', displayName: 'Vision Test', kind: 'chat', capabilities };
  const provider = { id: 'stub', name: 'Stub', type: 'openai', platform: 'openai', baseUrl: 'https://vision-provider.test/v1', apiKey: 'test-only', enabled: true };
  const runtime = { model, provider };
  const server = { id: 'observation', name: 'Observation', url: 'https://mcp.test/mcp', enabled: true, allowWrite: true };
  const meta = { serverId: server.id, serverName: server.name, toolName: 'capture', readOnly: true, blocked: false };
  const tool = { id: 'mcp:observation:capture', name: 'observation__capture', description: '获取观测图片', schema: { type: 'object' }, permissions: [], tags: ['mcp'], source: 'mcp', risk: 'read', gating: () => true, mcp: meta };
  const writeTool = { ...tool, id: 'mcp:observation:write', name: 'observation__write', risk: 'external_side_effect', mcp: { ...meta, toolName: 'write', readOnly: false } };
  const call = { id: 'image-call', type: 'function', function: { name: tool.name, arguments: '{}' } };
  const infrastructure = {
    projectCommand: { listAuthorizedRoots: () => [] }, projectTerminal: { listAuthorizedRoots: () => [] }, projectTypecheck: {}, assetDiscovery: {}, creativeReview: {},
    provider: { chatCompletion, describeProviderFailure: (error) => error.message, supportsChatReasoningEffort: () => false },
    artifacts: { isValidArtifactId: () => false, getStorageRoots: () => [] }, transcription: {},
    models: {
      getRuntimeModelCandidates: async () => [runtime], getRuntimeModel: async () => runtime,
      getPublicState: async () => ({ settings: { skillsEnabled: false }, models: [model], providers: [provider] }),
      getRuntimeImageModelCandidates: async () => [], getRuntimeImageGenerationModel: async () => null,
      getRuntimeImageModelForCapability: async () => null, getRuntimeIntentClassifierModel: async () => null,
      filterModelsByActiveProviders: (models) => models, getProviderPreset: () => ({ label: 'Test' }),
    },
    persistence: { startGenerationLog: async () => 'test-log', finishGenerationLog: async (_id, patch) => logs.push(patch), appendGenerationLog: noop },
    web: { planSearch: () => ({ intent: { entities: [] }, queries: [] }) },
    mcp: {
      callMcpTool: async () => parseMcpCallResult({ content: [{ type: 'image', mimeType: 'image/png', data: PNG }] }),
      MCP_CALL_TIMEOUT_MS: 10_000, MCP_TOOL_MAX_CALLS_PER_TURN: 8, MCP_TURN_TIME_BUDGET_MS: 60_000,
      listMcpServers: () => [server], mcpServersForTurn: (servers) => servers,
      discoverMcpForRequest: async () => ({ serverIds: [server.id], unavailable: [] }),
      loadMcpToolRuntime: async () => ({ servers: [server], tools: deferAfterImage ? [tool, writeTool] : [tool] }), lazyMcpGroupKeywords: () => new Map(),
      guardMcpServerCall: (_server, _name, args) => ({ ok: true, args }),
      listFilesystemRoots: () => [], listFilesystemWriteRoots: () => [], recordMcpCall: (record) => audits.push(record), summarizeMcpAuditText: (text) => String(text),
      shouldImportBrowserArtifacts: () => false, noteRemoteCatalogCallFailure: noop, noteRemoteCatalogCallSuccess: noop,
      browserExternalBlocker: () => '', browserTextNeedsContinuation: () => false, browserTextSubmissionGap: () => '',
      BROWSER_TOOL_GUIDE: '', TABBIT_BROWSER_TOOL_GUIDE: '', isMcpRuntimeAction: () => false,
    },
    browser: { isTabbitCliAvailable: () => false },
    filesystem: { isLocalImageRead: () => false, isFilesystemEditCall: () => false, persistImageBuffer: async (buffer, mimeType) => {
      persistedPreviews.push({ bytes: buffer.byteLength, mimeType });
      return { url: '/api/storage/file?name=mcp-observation-preview.png' };
    } },
    skills: { createCapabilityPorts: () => ({}), buildAgentSkillContext: () => ({ settings: { enabled: false }, skills: [], indexSection: '', toolHint: '' }),
      routeSkillRequest: () => ({ enabled: false, matched: false, confidence: 'none' }), stripToolCallMarkup: (text) => String(text || '') },
    search: { nativeSearchIsEnabled: () => false }, data: { resolveLocalDataDir: () => '/unused-vision-test' },
    video: { getDefaultVideoStoragePath: () => '/unused-vision-test' },
    health: { orderAgentModelCandidates: (candidates) => candidates, noteAgentModelSuccess: noop, noteAgentModelFailure: noop },
  };
  const { runAgentApplication } = createTsRequire(process.cwd(), {
    '@/lib/runtime-operation': { beginRuntimeRequest: async () => async () => {}, RuntimeDrainingError: class extends Error {} },
    '@/lib/agent/progress': { beginAgentRun: async () => null, finishAgentRun: async () => null, normalizeAgentRunId, reportAgentProgress: noop, agentToolProgress: () => null },
    '@/lib/agent/approval': { ...approval, toolApprovalPolicy: () => 'ask',
      assessToolApproval: ({ definition }) => ({ blocked: false, required: deferAfterImage && definition?.mcp?.toolName === 'write', reason: 'test write approval' }),
      createApproval: (record) => { approvals.push(record); return { ...record, id: 'test-approval', expiresAt: Date.now() + 60_000 }; } },
    '@/apps/api/agent-composition': {
      AGENT_BROWSER_EXECUTION_LIMITS: { maxSteps: 8, maxCalls: 12, toolTimeMs: 60_000, deadlineMs: 90_000, recoveryPrompts: 1 },
      createAgentRuntimeObserver: () => ({ emit: noop }),
      createAgentApplicationComposition: (options) => {
        const invoker = createAgentModelInvoker({ coordinator: createProviderCoordinator({ ...options,
          health: { order: options.orderCandidates, onSuccess: options.onModelHealthSuccess, onFailure: options.onModelHealthFailure } }),
        defaultSignal: options.signal, invoke: options.invokeProvider, onCurrent: options.onCurrent });
        return { observer: { emit: noop }, invokeChatModel: invoker.invoke, invokeSpecificChatModel: invoker.invokeSpecific };
      },
    },
  })('./apps/api/agent-application');
  const fetchStub = async (url, options) => {
    assert.equal(url, 'https://vision-provider.test/v1/chat/completions');
    const body = JSON.parse(options.body);
    bodies.push(body);
    const hasToolResult = body.messages.some((message) => message.role === 'tool');
    if (hasToolResult && failAfterImage) return new Response(JSON.stringify({ error: { message: `echo ${PNG}` } }), { status: 400 });
    return new Response(JSON.stringify({ choices: [{ message: hasToolResult ? { content: '根据收到的输入完成回答。' }
      : { tool_calls: [call, ...(deferAfterImage ? [{ id: 'write-call', type: 'function', function: { name: writeTool.name, arguments: '{}' } }] : [])] } }] }),
    { headers: { 'content-type': 'application/json' } });
  };
  return { bodies, audits, logs, approvals, persistedPreviews, fetchStub,
    run: () => runAgentApplication({ body: { model: model.id, webMode: 'off', stream: false,
      messages: [{ role: 'user', content: '使用 MCP observation 服务的 capture 工具获取观测图片，然后描述图中内容。' }] }, signal: new AbortController().signal }, infrastructure) };
}

test('Agent Application wiring injects real pixels at the provider boundary and skips unsupported models', async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const capabilities of [['vision'], []]) {
      const ctx = harness(capabilities);
      globalThis.fetch = ctx.fetchStub;
      const output = await ctx.run();
      assert.equal(output.body.ok, true, JSON.stringify(output));
      assert.equal(ctx.bodies.length, 2);
      const images = imageParts(ctx.bodies[1].messages);
      assert.equal(images.length, capabilities.length ? 1 : 0);
      if (images.length) assert.equal(images[0].image_url.url, `data:image/png;base64,${PNG}`);
      const imageSteps = output.body.commandSteps?.filter((step) => step.kind === 'image') || [];
      if (capabilities.length) {
        assert.equal(imageSteps.length, 1);
        assert.equal(imageSteps[0].modelInput, 'received');
        assert.deepEqual(imageSteps[0].previewUrls, ['/api/storage/file?name=mcp-observation-preview.png']);
        assert.deepEqual(ctx.persistedPreviews, [{ bytes: Buffer.from(PNG, 'base64').byteLength, mimeType: 'image/png' }]);
      } else assert.equal(imageSteps.length, 0, 'an unsupported model is never described as having received the image');
      assert.equal(JSON.stringify({ output, audits: ctx.audits, logs: ctx.logs }).includes(PNG), false);
      assert.equal(ctx.bodies[1].messages.filter((message) => message.role === 'tool').some((message) => message.content.includes(PNG)), false);
    }
  } finally { globalThis.fetch = originalFetch; }
});

test('Agent Application never serializes pending pixels into an approval checkpoint', async () => {
  const ctx = harness(['vision'], { deferAfterImage: true });
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = ctx.fetchStub;
    const output = await ctx.run();
    assert.equal(output.body.needsApproval, true, JSON.stringify(output));
    assert.equal(ctx.approvals.length, 1);
    assert.equal(ctx.bodies.length, 1, 'no visual model request was made before the write approval');
    assert.equal(JSON.stringify({ output, approvals: ctx.approvals, audits: ctx.audits, logs: ctx.logs }).includes(PNG), false);
    assert.equal(imageParts(ctx.approvals[0].messages).length, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test('a rejected provider request cannot echo MCP image base64 into user output or generation logs', async () => {
  const ctx = harness(['vision'], { failAfterImage: true });
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = ctx.fetchStub;
    const output = await ctx.run();
    assert.equal(ctx.bodies.length, 2);
    assert.equal(imageParts(ctx.bodies[1].messages).length, 1);
    assert.equal(output.body.commandSteps?.find((step) => step.kind === 'image')?.modelInput, 'unavailable');
    assert.equal(JSON.stringify({ output, audits: ctx.audits, logs: ctx.logs }).includes(PNG), false);
  } finally { globalThis.fetch = originalFetch; }
});
