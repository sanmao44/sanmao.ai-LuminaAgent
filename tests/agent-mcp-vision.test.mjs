import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { parseMcpCallResult, resultText } = load('./lib/mcp/protocol');
const { MCP_IMAGE_LIMITS, validateMcpImage } = load('./packages/contracts/mcp');
const { executeMcpTool, createMcpVisionContext } = load('./packages/tool-runtime/mcp-executor');
const { executeMcpCapability } = load('./packages/tool-runtime/mcp-capability');
const { ToolRuntime } = load('./packages/tool-runtime/runtime');
const { importLocalImage, isLocalImageRead } = load('./lib/agent/local-image');
const { boundAgentChatPayload } = load('./lib/agent/context-budget');
const { chatCompletion } = createTsRequire(process.cwd(), {
  './signed-media': { preparePublicMediaUrl: () => assert.fail('inline pixels must not require a relay') },
})('./lib/providers');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=';
const pixel = { type: 'image', mimeType: 'image/png', data: PNG };
const server = { id: 'vision-test', name: 'Vision Test', url: 'https://mcp.test/mcp', enabled: true, allowWrite: false };
const meta = { serverId: server.id, serverName: server.name, toolName: 'capture', readOnly: true, blocked: false };
const definition = { id: 'mcp:vision-test:capture', name: 'vision__capture', description: 'capture', schema: { type: 'object' },
  permissions: [], tags: ['mcp'], source: 'mcp', risk: 'read', gating: () => true, mcp: meta };
const toolCall = { id: 'capture-1', type: 'function', function: { name: definition.name, arguments: '{}' } };
const imageParts = (messages) => messages.flatMap((message) => Array.isArray(message.content) ? message.content.filter((part) => part.type === 'image_url') : []);

function capabilityContext({ capabilities = ['vision'], result, controller = new AbortController(), target, roots = [] } = {}) {
  const audits = [];
  const events = [];
  const state = { mcpToolCallCount: 0, mcpTurnBudget: 60_000, usedMcpTools: [], browserUses: [], recentPageText: '',
    generated: [], generatedFiles: [], browserDownloadCount: 0 };
  const vision = createMcpVisionContext(() => capabilities, controller.signal);
  const localServer = target ? { ...server, catalogId: 'filesystem' } : server;
  const localMeta = target ? { ...meta, toolName: 'read_media_file' } : meta;
  const input = {
    state, vision, call: toolCall, args: target ? { path: target } : {}, policy: { tool: { ...definition, mcp: localMeta } },
    stepCalls: [toolCall], callIndex: 0, requestController: controller, mcpToolCallLimit: 10, mcpTurnBudgetLimit: 60_000,
    mcpServerById: new Map([[server.id, localServer]]), mcpFilesystemRoots: roots, browserMutationBatches: new WeakSet(),
    executionPublicState: { settings: {} }, mcpCallTimeoutMs: 10_000, reportProgress() {},
    observer: { emit: (event) => events.push(event) }, auditMcpCall: (auditMeta, details) => audits.push({ auditMeta, details }),
    mcpCall: async () => result || parseMcpCallResult({ content: [{ type: 'text', text: 'capture returned' }, pixel] }),
    importLocalImage, isLocalImageRead, persistImageBuffer: async () => ({ url: '/api/storage/file?name=image.png' }),
    verifyFilesystemMove: async () => null, noteRemoteCatalogCallSuccess() {}, noteRemoteCatalogCallFailure() {},
    shouldImportBrowserArtifacts: () => false, appendPageContext: (_current, _source, text) => text,
    mcpRepeatTracker: new Map(), browserMetrics: { record: (_name, _ok, text) => text },
  };
  return { state, vision, input, audits, events, controller };
}

test('MCP protocol preserves valid pixels separately and redacts binary text/structured mirrors', () => {
  const result = parseMcpCallResult({ content: [pixel, { type: 'text', text: `echo ${PNG}` }], structuredContent: { data: PNG, nested: { blob: PNG } } });
  assert.equal(result.images.length, 1);
  assert.equal(result.images[0].data, PNG);
  assert.equal(result.images[0].byteLength, Buffer.from(PNG, 'base64').length);
  assert.doesNotMatch(result.text, /\[image\]|已查看|displayed/);
  assert.equal(result.text.includes(PNG), false);
  assert.equal(resultText({ content: [pixel] }), '');
});

test('binary policy rejects MIME spoofing, invalid base64, SVG, oversize and too many images', () => {
  for (const value of [
    { ...pixel, mimeType: 'image/svg+xml' }, { ...pixel, mimeType: 'image/jpeg' }, { ...pixel, data: 'bad base64' },
    { ...pixel, data: Buffer.alloc(MCP_IMAGE_LIMITS.maxImageBytes + 1).toString('base64') },
    { ...pixel, data: Buffer.from('<svg>private</svg>').toString('base64') },
  ]) assert.equal(validateMcpImage(value), null);
  const result = parseMcpCallResult({ content: Array.from({ length: 6 }, () => pixel) });
  assert.equal(result.images.length, 4);
  assert.equal(result.imageRejections, 2);
  const large = Buffer.alloc(1700 * 1024);
  Buffer.from(PNG, 'base64').copy(large);
  const limited = parseMcpCallResult({ content: [pixel, ...Array.from({ length: 2 }, () => ({ ...pixel, data: large.toString('base64') }))] });
  assert.equal(limited.images.length, 2);
  assert.equal(limited.imageRejections, 1);
});

test('HTTP MCP transport retains pixels through the production client without using text placeholders', async () => {
  const { callMcpTool } = load('./lib/mcp/client');
  const result = await callMcpTool(server, 'capture', {}, { fetchImpl: async (_url, options) => {
    const body = JSON.parse(options.body);
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id,
      result: body.method === 'initialize' ? { protocolVersion: '2025-06-18' } : { content: [pixel] } }),
    { headers: { 'content-type': 'application/json', 'mcp-session-id': 'vision-http-test' } });
  } });
  assert.equal(result.images[0].data, PNG);
  assert.equal(result.text, '');
});

test('stdio MCP transport retains pixels from a real JSON-RPC child process', async () => {
  const { callStdioTool, closeStdioServer } = load('./lib/mcp/stdio');
  const script = `const rl = require('node:readline').createInterface({input:process.stdin});
    rl.on('line', line => { const q=JSON.parse(line); if(q.id===undefined)return;
    const result=q.method==='initialize'?{protocolVersion:'2025-06-18'}:{content:[${JSON.stringify(pixel)}]};
    process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:q.id,result})+'\\n'); });`;
  const config = { ...server, id: 'vision-stdio-test', transport: 'stdio', command: process.execPath, args: ['-e', script] };
  try {
    const result = await callStdioTool(config, 'capture', {});
    assert.equal(result.images[0].data, PNG);
    assert.equal(result.text, '');
  } finally { closeStdioServer(config.id); }
});

test('Tool Runtime to actual provider serializer sends MCP pixels in the next HTTP request only for explicit vision', async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const capabilities of [['vision'], [], ['tool-use']]) {
      const ctx = capabilityContext({ capabilities });
      const bodies = [];
      globalThis.fetch = async (url, options) => {
        assert.equal(url, 'https://provider.test/v1/chat/completions');
        bodies.push(JSON.parse(options.body));
        return new Response(JSON.stringify({ choices: [{ message: bodies.length === 1 ? { tool_calls: [toolCall] } : { content: 'done' } }] }),
          { headers: { 'content-type': 'application/json' } });
      };
      const runtime = new ToolRuntime({ context: { fileGeneration: false, deliveryRequest: false, skillsEnabled: false, imageAllowed: false },
        extraTools: [definition], authorize: () => ({ allow: true }), execute: ({ call, policy, args }) => executeMcpCapability({ ...ctx.input, call, policy, args }) });
      const messages = [{ role: 'user', content: 'Capture and inspect the image.' }];
      const outcome = await runtime.runLoop({ messages, maxSteps: 2, maxCalls: 1,
        runCalls: async (calls) => (await runtime.executeCalls(calls)).results,
        callModel: async ({ messages: history }) => {
        const payload = boundAgentChatPayload({ messages: ctx.vision.messages(history, capabilities) }, { rawId: 'stub-vision' }, { currentTurnStart: 0 });
        const response = await chatCompletion({ id: 'stub', name: 'stub', type: 'openai', platform: 'openai', baseUrl: 'https://provider.test/v1', apiKey: 'test-only' }, 'stub-vision', payload, ctx.controller.signal);
        return response.choices[0].message;
      } });
      assert.equal(outcome.text, 'done');
      assert.equal(bodies.length, 2);
      assert.equal(imageParts(bodies[0].messages).length, 0);
      const images = imageParts(bodies[1].messages);
      assert.equal(images.length, capabilities.includes('vision') ? 1 : 0);
      if (images.length) assert.deepEqual(Buffer.from(images[0].image_url.url.split(',')[1], 'base64'), Buffer.from(PNG, 'base64'));
      const receipt = JSON.parse(messages.find((message) => message.role === 'tool').content);
      assert.equal(receipt.imageInput.status, capabilities.includes('vision') ? 'pending_model_input' : 'skipped_model_unsupported');
      assert.equal(JSON.stringify({ messages, audits: ctx.audits, events: ctx.events, state: ctx.state }).includes(PNG), false);
      assert.equal(ctx.state.mcpToolCallCount, 1);
      assert.equal(ctx.audits.length, 1);
      assert.equal(ctx.audits[0].details.ok, true);
    }
  } finally { globalThis.fetch = originalFetch; }
});

test('actual selected model is rechecked after failover; failed or unrelated receipts never acquire pixels', async () => {
  const ctx = capabilityContext();
  const result = await executeMcpCapability(ctx.input);
  const history = result.results;
  assert.equal(imageParts(ctx.vision.messages(history, ['vision'])).length, 1);
  const downgraded = ctx.vision.messages(history, []);
  assert.equal(imageParts(downgraded).length, 0);
  assert.match(downgraded.at(-1).content, /未注入/);
  assert.deepEqual(ctx.vision.imageCallIds(history), [toolCall.id]);
  assert.deepEqual(ctx.vision.modelInputCallIds(history, []), []);
  assert.equal(imageParts(ctx.vision.messages([{ role: 'tool', tool_call_id: toolCall.id, content: '{"ok":false}' }], ['vision'])).length, 0);
  assert.equal(imageParts(ctx.vision.messages([{ ...history[0], tool_call_id: 'different-call' }], ['vision'])).length, 0);
});

test('failed image tools remain audited failures, reject pixels, and do not leak mirrored base64', async () => {
  const ctx = capabilityContext({ result: { ...parseMcpCallResult({ content: [pixel] }), text: `failed ${PNG}`, isError: true } });
  const result = await executeMcpCapability(ctx.input);
  assert.equal(JSON.parse(result.results[0].content).imageInput.status, 'skipped_tool_failed');
  assert.equal(ctx.audits[0].details.ok, false);
  assert.equal(ctx.state.usedMcpTools[0].ok, false);
  assert.equal(imageParts(ctx.vision.messages(result.results, ['vision'])).length, 0);
  assert.equal(JSON.stringify({ result, audits: ctx.audits, events: ctx.events, state: ctx.state }).includes(PNG), false);
});

test('late cancellation prevents pixel registration while preserving call budget and a failed MCP audit', async () => {
  const ctx = capabilityContext();
  ctx.input.mcpCall = async () => {
    await new Promise((resolve) => setTimeout(resolve, 12));
    ctx.controller.abort(new Error('AGENT_CANCELLED'));
    return parseMcpCallResult({ content: [pixel] });
  };
  await assert.rejects(executeMcpCapability(ctx.input), /AGENT_CANCELLED/);
  assert.equal(ctx.state.mcpToolCallCount, 1);
  assert.ok(ctx.state.mcpTurnBudget < 60_000);
  assert.equal(ctx.audits.length, 1);
  assert.equal(ctx.audits[0].details.ok, false);
  assert.equal(ctx.events.at(-1).phase, 'failed');
  assert.throws(() => ctx.vision.messages([], ['vision']), /AGENT_CANCELLED/);
  assert.equal(JSON.stringify({ audits: ctx.audits, events: ctx.events, state: ctx.state }).includes(PNG), false);
});

test('transport failures redact echoed binary from returned tool messages and audit', async () => {
  const audits = [];
  const result = await executeMcpTool({ callId: 'error', server, meta, args: {}, timeoutMs: 5000, decision: 'call', retry: false,
    dependencies: { call: async () => { throw new Error(`failed data:image/png;base64,${PNG}`); }, onAudit: (audit) => audits.push(audit) } });
  assert.equal(result.ok, false);
  assert.equal(JSON.stringify({ result, audits }).includes(PNG), false);
});

test('authorized local image bytes enter the vision request; unsupported models keep metadata only', async () => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'sanmao-vision-local-'));
  try {
    const root = path.join(base, 'allowed');
    await mkdir(root);
    const target = path.join(root, 'pixel.png');
    await writeFile(target, Buffer.from(PNG, 'base64'));
    for (const capabilities of [['vision'], []]) {
      const ctx = capabilityContext({ capabilities, target, roots: [root] });
      const result = await executeMcpCapability(ctx.input);
      const receipt = JSON.parse(result.results[0].content);
      assert.equal(receipt.ok, true);
      assert.equal(result.results[0].content.includes('displayed'), false);
      assert.equal(imageParts(ctx.vision.messages(result.results, capabilities)).length, capabilities.length ? 1 : 0);
      assert.equal(JSON.stringify({ result, state: ctx.state, audits: ctx.audits }).includes(PNG), false);
    }
    const denied = capabilityContext({ target, roots: [] });
    const failure = await executeMcpCapability(denied.input);
    assert.equal(JSON.parse(failure.results[0].content).ok, false);
    assert.equal(denied.audits.length, 1);
    assert.equal(denied.audits[0].details.ok, false);
    assert.equal(imageParts(denied.vision.messages(failure.results, ['vision'])).length, 0);
    await writeFile(target, '<svg>not a png</svg>');
    const spoofed = capabilityContext({ target, roots: [root] });
    assert.equal(JSON.parse((await executeMcpCapability(spoofed.input)).results[0].content).ok, false);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('request-local binary count and aggregate size remain bounded across multiple tool calls', () => {
  const vision = createMcpVisionContext(() => ['vision']);
  const result = parseMcpCallResult({ content: [pixel, pixel, pixel] });
  assert.equal(vision.accept('a', result).count, 3);
  assert.deepEqual(vision.accept('b', result), { status: 'pending_model_input', count: 1, rejected: 2 });
  assert.deepEqual(vision.accept('c', result), { status: 'rejected', count: 0, rejected: 3 });
});
