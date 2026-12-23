import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const server = { id: 'docs', name: 'Docs MCP', url: 'https://docs.example/mcp', enabled: false, allowWrite: false };
const readTool = { name: 'search_docs', annotations: { readOnlyHint: true } };
const writeTool = { name: 'create_doc', annotations: { readOnlyHint: false } };

function createApplication(overrides = {}) {
  const state = { calls: [], audits: [] };
  const dependencies = {
    listServers: () => [server],
    listTools: async () => [readTool],
    definitions: (_server, tools) => tools.map((tool) => ({ mcp: { serverId: 'docs', toolName: tool.name, readOnly: tool.annotations.readOnlyHint, blocked: !tool.annotations.readOnlyHint } })),
    call: async (...args) => { state.calls.push(args); return { isError: false, text: 'actual fixture MCP result' }; },
    audit: (row) => state.audits.push(row),
    now: (() => { let at = 100; return () => at += 12; })(),
    ...overrides,
  };
  const run = createTsRequire(process.cwd(), {
    '@/lib/mcp/client': {},
    '@/lib/mcp/audit': { recordMcpCall: () => undefined, summarizeMcpAuditText: (value) => String(value).slice(0, 200) },
    '@/lib/mcp/store': { listMcpServers: () => [], normalizeMcpServerId: (value) => String(value) },
    '@/lib/mcp/tools': { mcpToolDefinitions: () => [] },
  })('./apps/api/plugin-marketplace-mcp-application').createPluginMarketplaceMcpApplication(dependencies);
  return { run, state };
}

test('marketplace MCP application makes and audits a real read-only MCP client call', async () => {
  const { run, state } = createApplication();
  const result = await run({ serverId: 'docs', toolName: 'search_docs', arguments: { query: 'agent API' } });
  assert.equal(result.status, 200);
  assert.equal(result.body.ok, true);
  assert.equal(result.body.result, 'actual fixture MCP result');
  assert.equal(state.calls.length, 1);
  assert.equal(state.calls[0][1], 'search_docs');
  assert.deepEqual(state.calls[0][2], { query: 'agent API' });
  assert.equal(state.calls[0][3].retry, false);
  assert.equal(state.audits.length, 1);
  assert.equal(state.audits[0].ok, true);
  assert.equal(state.audits[0].decision, 'call');
});

test('marketplace MCP application uses the platform allowlist for trusted tools with no read-only annotation', async () => {
  const { run, state } = createApplication({
    listTools: async () => [{ name: 'ask_wiki_question' }],
    definitions: () => [{ mcp: { serverId: 'deepwiki', toolName: 'ask_wiki_question', readOnly: true, blocked: false } }],
  });
  const result = await run({ serverId: 'docs', toolName: 'ask_wiki_question', arguments: { repoName: 'openai/plugins', question: 'Summarize this repository.' } });
  assert.equal(result.status, 200);
  assert.equal(state.calls.length, 1);
});

test('marketplace MCP application refuses unlisted and write tools before calling the server', async () => {
  const { run, state } = createApplication({ listTools: async () => [readTool, writeTool] });
  const write = await run({ serverId: 'docs', toolName: 'create_doc', arguments: { title: 'test' } });
  const unknown = await run({ serverId: 'docs', toolName: 'not-advertised', arguments: {} });
  assert.equal(write.status, 409);
  assert.equal(unknown.status, 409);
  assert.equal(state.calls.length, 0);
  assert.equal(state.audits.length, 0);
});

test('marketplace MCP application preserves remote execution failures as failures', async () => {
  const { run, state } = createApplication({ call: async () => ({ isError: true, text: 'remote tool failed' }) });
  const result = await run({ serverId: 'docs', toolName: 'search_docs', arguments: {} });
  assert.equal(result.status, 502);
  assert.equal(result.body.ok, false);
  assert.match(result.body.error, /remote tool failed/);
  assert.equal(state.audits[0].ok, false);
});

test('marketplace MCP call route bounds chunked bodies before JSON parsing', async () => {
  let applicationCalls = 0;
  const route = createTsRequire(process.cwd(), {
    '@/lib/auth': { isAdminRequest: () => true },
    '@/apps/api/plugin-marketplace-mcp-application': {
      testPluginMarketplaceMcpTool: async (input) => { applicationCalls += 1; return { status: 200, body: { ok: true, ...input } }; },
    },
  })('./app/api/plugins/mcp/[id]/call/route');

  const text = 'x'.repeat(24 * 1024 + 1);
  const body = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(text)); controller.close(); } });
  const oversized = await route.POST(new Request('http://localhost/call', { method: 'POST', body, duplex: 'half' }), { params: Promise.resolve({ id: 'docs' }) });
  assert.equal(oversized.status, 413);
  assert.equal(applicationCalls, 0);

  const success = await route.POST(new Request('http://localhost/call', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ toolName: 'search_docs', arguments: { query: 'mcp' } }),
  }), { params: Promise.resolve({ id: 'docs%2Fsafe' }) });
  assert.equal(success.status, 200);
  assert.equal(applicationCalls, 1);
  assert.equal((await success.json()).serverId, 'docs/safe');
});

test('marketplace MCP call route checks admin before consuming request bodies', async () => {
  let bodyRead = false;
  const route = createTsRequire(process.cwd(), {
    '@/lib/auth': { isAdminRequest: () => false },
    '@/apps/api/plugin-marketplace-mcp-application': { testPluginMarketplaceMcpTool: async () => { throw new Error('must not run'); } },
  })('./app/api/plugins/mcp/[id]/call/route');
  const request = { headers: new Headers(), get body() { bodyRead = true; return null; } };
  const response = await route.POST(request, { params: Promise.resolve({ id: 'docs' }) });
  assert.equal(response.status, 401);
  assert.equal(bodyRead, false);
});
