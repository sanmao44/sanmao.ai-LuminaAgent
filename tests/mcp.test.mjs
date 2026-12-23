import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildMcpModule, buildToolPolicyModule, buildToolsModule } from './tools-build.mjs';

const mcp = await buildMcpModule();
const policy = await buildToolPolicyModule();
const tools = await buildToolsModule();

const GATING = { fileGeneration: false, deliveryRequest: false, skillsEnabled: false, imageAllowed: false };
const read = (relative) => readFile(path.join(process.cwd(), relative), 'utf8');

function tempDir() {
  return mkdtempSync(path.join(tmpdir(), 'sanmao-mcp-'));
}

function jsonRpc(id, result, extraHeaders = {}) {
  return new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), {
    status: 200,
    headers: { 'content-type': 'application/json', ...extraHeaders },
  });
}

const READ_TOOL = { name: 'search', description: '搜索仓库', inputSchema: { type: 'object', properties: { q: { type: 'string' } } }, annotations: { readOnlyHint: true } };
const WRITE_TOOL = { name: 'create_issue', description: '创建 issue' };

function serverConfig(overrides = {}) {
  return { id: 'gh', name: 'GitHub', url: 'https://mcp.example.com/mcp', enabled: true, allowWrite: false, ...overrides };
}

test('模型可见的每个 MCP 工具都带有受权限约束的失败恢复指引', () => {
  const longTool = { ...READ_TOOL, description: '查找并返回服务数据。'.repeat(100) };
  const [definition] = mcp.mcpToolDefinitions(serverConfig(), [longTool]);
  assert.ok(definition.description.length <= 600);
  assert.ok(definition.description.indexOf('onFailure：') > definition.description.indexOf('查找并返回服务数据。'));
  assert.match(definition.description, /未尝试且已授权的替代路径/);
  assert.match(definition.description, /不得绕过权限或重放结果不明的写操作/);
  assert.ok(definition.description.endsWith('回执不明确时先核验。'));
});

test('MCP 配置只接受 http(s) 地址，且不允许把凭据塞进 URL', () => {
  assert.throws(() => mcp.normalizeMcpServerInput({ name: 'x', url: 'ftp://a.com/mcp' }), /http\(s\)/);
  assert.throws(() => mcp.normalizeMcpServerInput({ name: '  ', url: 'https://a.com/mcp' }), /名称/);
  assert.throws(() => mcp.normalizeMcpServerInput({ name: 'x', url: 'https://user:pass@a.com/mcp' }), /用户名密码/);
  assert.throws(() => mcp.normalizeMcpServerInput(null), /对象/);
  assert.equal(mcp.normalizeMcpServerId('Not A Slug!!'), 'not-a-slug');
  assert.equal(mcp.normalizeMcpServerId('__bad__', 'server'), 'bad');
});

test('请求头按白名单归一化：非法名称、换行注入、保留头都被丢掉', () => {
  const server = mcp.normalizeMcpServerInput({
    name: 'GitHub MCP',
    url: 'https://a.com/mcp',
    headers: { Authorization: 'Bearer secret', host: 'evil.example', 'x y': 'v', 'X-Trace': 'ok\r\ninjected', empty: '   ' },
  });
  assert.equal(server.id, 'github-mcp');
  assert.equal(server.enabled, true);
  assert.equal(server.allowWrite, false);
  assert.deepEqual(Object.keys(server.headers), ['authorization']);
  assert.equal(server.headers.authorization, 'Bearer secret');
});

test('对外快照只回传请求头名称，凭据不出服务端', () => {
  const server = mcp.normalizeMcpServerInput({ name: 's', url: 'https://a.com/mcp', headers: { authorization: 'Bearer secret' } });
  const view = mcp.redactMcpServer(server);
  assert.deepEqual(view.headerNames, ['authorization']);
  assert.equal(view.hasHeaders, true);
  assert.equal('headers' in view, false, '脱敏结果里不能带原始 headers');
  assert.equal(JSON.stringify(view).includes('secret'), false);
  assert.deepEqual(view.enabledTools, []);
});

test('配置落盘：新增 / 覆盖 / 开关 / 删除，id 冲突自动让位', () => {
  const dataDir = tempDir();
  const created = mcp.upsertMcpServer({ name: 'GitHub', url: 'https://a.com/mcp' }, { dataDir });
  assert.equal(created.id, 'github');
  assert.equal(mcp.listMcpServers({ dataDir }).length, 1);

  const renamed = mcp.upsertMcpServer({ id: 'github', name: 'GitHub 2', url: 'https://a.com/mcp' }, { dataDir });
  assert.equal(renamed.id, 'github');
  assert.equal(renamed.name, 'GitHub 2');
  assert.equal(mcp.listMcpServers({ dataDir }).length, 1, '同一个 id 是改写而不是追加');

  const second = mcp.upsertMcpServer({ name: 'GitHub', url: 'https://b.com/mcp' }, { dataDir });
  assert.equal(second.id, 'github-2');

  const patched = mcp.patchMcpServer('github', { allowWrite: true, enabledTools: ['create_issue', 'create_issue', 'search'] }, { dataDir });
  assert.equal(patched.allowWrite, true);
  assert.deepEqual(patched.enabledTools, ['create_issue', 'search'], '工具名单去重');
  assert.equal(mcp.patchMcpServer('github', { enabledTools: [] }, { dataDir }).enabledTools, undefined, '清空等于放行全部');
  assert.equal(mcp.patchMcpServer('missing', { enabled: false }, { dataDir }), null);

  assert.equal(mcp.removeMcpServer('github', { dataDir }), true);
  assert.equal(mcp.removeMcpServer('github', { dataDir }), false);
  assert.equal(mcp.listMcpServers({ dataDir }).length, 1);
  assert.deepEqual(mcp.listMcpServers({ dataDir: tempDir() }), [], '没有配置文件时返回空列表');
});

test('插件安装器可持久化公网 MCP 策略，普通 MCP 配置不能自行声明策略', () => {
  const dataDir = tempDir();
  const imported = mcp.upsertMcpServer({ name: 'Imported', url: 'https://mcp.example/mcp', networkPolicy: 'public-https-only' }, { dataDir, allowPublicRemote: true });
  assert.equal(imported.networkPolicy, 'public-https-only');
  assert.equal(mcp.listMcpServers({ dataDir }).find((server) => server.id === imported.id).networkPolicy, 'public-https-only');
  const ordinary = mcp.upsertMcpServer({ name: 'Ordinary', url: 'https://other.example/mcp', networkPolicy: 'public-https-only' }, { dataDir });
  assert.equal(ordinary.networkPolicy, undefined);
  rmSync(dataDir, { recursive: true, force: true });
});

/** 一个只会说 JSON-RPC 的假服务端，用来验证真实客户端逻辑。 */
function fakeMcpServer({ tools = [READ_TOOL], cursorPages = null, onInitialize, sessionId = 'sess-1' } = {}) {
  const seen = [];
  const fetchImpl = async (url, init) => {
    const payload = JSON.parse(String(init.body));
    seen.push(payload);
    if (payload.method === 'initialize') {
      if (onInitialize) return onInitialize(payload);
      return jsonRpc(payload.id, { protocolVersion: '2025-06-18', serverInfo: { name: 'fake' } }, { 'mcp-session-id': sessionId });
    }
    if (payload.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (payload.method === 'tools/list') {
      if (cursorPages) {
        const index = payload.params?.cursor ? Number(payload.params.cursor) : 0;
        const page = cursorPages[index];
        return jsonRpc(payload.id, { tools: page.tools, ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}) });
      }
      return jsonRpc(payload.id, { tools });
    }
    if (payload.method === 'tools/call') {
      return new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: payload.id, result: { content: [{ type: 'text', text: `echo:${payload.params.name}` }, { type: 'image', data: 'xx' }] } })}\n\n`, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    }
    throw new Error(`unexpected method ${payload.method}`);
  };
  return { fetchImpl, seen };
}

test('客户端完成握手、翻页列工具，并在调用后带回会话 id', async () => {
  mcp.resetMcpSessions();
  const { fetchImpl, seen } = fakeMcpServer({
    cursorPages: [
      { tools: [READ_TOOL], nextCursor: '1' },
      { tools: [WRITE_TOOL, READ_TOOL] },
    ],
  });
  const server = serverConfig();
  const list = await mcp.listMcpServerTools(server, { fetchImpl });
  assert.deepEqual(list.map((tool) => tool.name), ['search', 'create_issue'], '翻页取完并且去重');
  assert.deepEqual(seen.map((item) => item.method), ['initialize', 'notifications/initialized', 'tools/list', 'tools/list']);
  const init = seen[0];
  assert.equal(init.params.protocolVersion, mcp.MCP_PROTOCOL_VERSION);
  assert.equal(init.params.clientInfo.name, 'SANMAO.AI');

  const call = await mcp.callMcpTool(server, 'search', { q: 'x' }, { fetchImpl });
  assert.equal(call.isError, false);
  assert.match(call.text, /echo:search/);
  assert.equal(call.text, 'echo:search', '图片不文本化为占位符，文本通道只保留工具文本');
  assert.equal(call.images, undefined, '缺少 MIME 且非有效 base64 的图片不能作为模型图片输入');
  assert.equal(call.imageRejections, 1, '无效图片必须记录拒绝，不能伪装成已查看');
  assert.equal(seen.filter((item) => item.method === 'initialize').length, 1, '同一服务只握手一次');

  const probe = await mcp.probeMcpServer(server, { fetchImpl });
  assert.equal(probe.readOnly, 1);
});

test('MCP structuredContent removes only an exact text-content wrapper', async () => {
  mcp.resetMcpSessions();
  const body = 'source text that should appear once';
  let toolResult = {
    content: [{ type: 'text', text: body }],
    structuredContent: { content: body },
  };
  const fetchImpl = async (_url, init) => {
    const payload = JSON.parse(String(init.body));
    if (payload.method === 'initialize') return jsonRpc(payload.id, { protocolVersion: mcp.MCP_PROTOCOL_VERSION });
    if (payload.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (payload.method === 'tools/call') return jsonRpc(payload.id, toolResult);
    throw new Error('unexpected method ' + payload.method);
  };

  const server = serverConfig({ id: 'structured-duplicate' });
  const call = await mcp.callMcpTool(server, 'read_text_file', { path: 'C:\\Temp\\source.ts' }, { fetchImpl });
  assert.equal(call.isError, false);
  assert.equal(call.text, body);

  toolResult = {
    content: [{ type: 'text', text: body }],
    structuredContent: { content: body, id: 'source-1' },
  };
  const additionalFields = await mcp.callMcpTool(server, 'read_text_file', { path: 'C:\\Temp\\source.ts' }, { fetchImpl });
  assert.equal(additionalFields.text, body + '\n' + JSON.stringify(toolResult.structuredContent));

  toolResult = {
    content: [{ type: 'text', text: body }, { type: 'text', text: 'second item' }],
    structuredContent: { content: body },
  };
  const multipleItems = await mcp.callMcpTool(server, 'read_text_file', { path: 'C:\\Temp\\source.ts' }, { fetchImpl });
  assert.equal(multipleItems.text, body + '\nsecond item\n' + JSON.stringify(toolResult.structuredContent));
  mcp.resetMcpSessions();
});
test('协议版本对不上只记录不报错，后续请求按协商结果走', async () => {
  mcp.resetMcpSessions();
  const seen = [];
  const fetchImpl = async (_url, init) => {
    const payload = JSON.parse(String(init.body));
    seen.push({ method: payload.method, header: init.headers['mcp-protocol-version'], requested: payload.params?.protocolVersion });
    if (payload.method === 'initialize') return jsonRpc(payload.id, { protocolVersion: '2024-11-05', serverInfo: { name: 'old' } });
    if (payload.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (payload.method === 'tools/list') return jsonRpc(payload.id, { tools: [READ_TOOL] });
    throw new Error(`unexpected ${payload.method}`);
  };
  const server = serverConfig();
  // 服务端报的是更老的版本：调用照常成功，只是把差异记下来。
  const tools = await mcp.listMcpServerTools(server, { fetchImpl });
  assert.deepEqual(tools.map((tool) => tool.name), ['search']);
  const negotiation = mcp.resolveMcpProtocolNegotiation(server);
  assert.equal(negotiation.requested, mcp.MCP_PROTOCOL_VERSION);
  assert.equal(negotiation.negotiated, '2024-11-05');
  assert.equal(negotiation.matched, false);
  assert.equal(negotiation.newerServerVersion, false);
  // initialize 按我们请求的版本发；工具列表按服务端报的版本发。
  assert.equal(seen[0].requested, mcp.MCP_PROTOCOL_VERSION);
  assert.equal(seen.at(-1).header, '2024-11-05');
  assert.equal(mcp.compareMcpProtocolVersion('2025-06-18', '2024-11-05'), 1);
  assert.equal(mcp.compareMcpProtocolVersion('2025-06-18', '2025-06-18'), 0);
  mcp.resetMcpSessions();
});

test('服务端报的版本比我们新时，下一次握手直接按它来问', async () => {
  mcp.resetMcpSessions();
  const requested = [];
  let listCalls = 0;
  const fetchImpl = async (_url, init) => {
    const payload = JSON.parse(String(init.body));
    if (payload.method === 'initialize') {
      requested.push(payload.params.protocolVersion);
      return jsonRpc(payload.id, { protocolVersion: '2026-01-01' });
    }
    if (payload.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (payload.method === 'tools/list') {
      listCalls += 1;
      // 第一次列工具断线：会话被丢掉重来，这正是「重新握手」的真实触发点。
      if (listCalls === 1) throw new Error('socket hang up');
      return jsonRpc(payload.id, { tools: [] });
    }
    throw new Error(`unexpected ${payload.method}`);
  };
  const server = serverConfig({ id: 'newer' });
  await mcp.listMcpServerTools(server, { fetchImpl });
  // 会话重来时按服务端报的新版本问，而不是继续用本地常量。
  assert.deepEqual(requested, [mcp.MCP_PROTOCOL_VERSION, '2026-01-01']);
  // 重来之后两边就一致了，下一次不会再来回切。
  const settled = mcp.resolveMcpProtocolNegotiation(server);
  assert.equal(settled.negotiated, '2026-01-01');
  assert.equal(settled.matched, true);
  mcp.resetMcpSessions();
});

test('超长工具结果截断后必须说明，模型才不会当成完整内容', async () => {
  mcp.resetMcpSessions();
  const longText = 'x'.repeat(9000);
  const fetchImpl = async (_url, init) => {
    const payload = JSON.parse(String(init.body));
    const reply = (result) => new Response(JSON.stringify({ jsonrpc: '2.0', id: payload.id, result }), { status: 200, headers: { 'content-type': 'application/json', 'mcp-session-id': 's' } });
    if (payload.method === 'initialize') return reply({ protocolVersion: '2025-06-18' });
    if (payload.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (payload.method === 'tools/call') return reply({ content: [{ type: 'text', text: longText }] });
    throw new Error(`unexpected ${payload.method}`);
  };
  const call = await mcp.callMcpTool(serverConfig({ id: 'long' }), 'search', {}, { fetchImpl });
  const [body, ...rest] = call.text.split('\n…（结果过长已截断');
  assert.equal(body.length, 8000, '正文按上限截断');
  assert.equal(rest.length, 1, '截断提示只出现一次');
  assert.match(call.text, /只是前 8000 个字符/);
});

test('页面快照截断要把 ref 索引留着，模型没 ref 只能瞎猜选择器', async () => {
  mcp.resetMcpSessions();
  // 真实快照就长这样：大量普通文案行，元素行散在里面，整份 20~40 KB。
  const filler = Array.from({ length: 1200 }, (_, i) => `  - text "第 ${i} 条普通文案"`).join('\n');
  const snapshot = `### Snapshot\n\`\`\`yaml\n${filler}\n- searchbox "搜索" [ref=f5e920]\n- link "下一页" [ref=f5e921]\n\`\`\``;
  assert.ok(snapshot.length > mcp.MCP_MAX_PAGE_RESULT_CHARS, '样本要比快照上限长，才测得到截断');
  const fetchImpl = async (_url, init) => {
    const payload = JSON.parse(String(init.body));
    const reply = (result) => new Response(JSON.stringify({ jsonrpc: '2.0', id: payload.id, result }), { status: 200, headers: { 'content-type': 'application/json', 'mcp-session-id': 's' } });
    if (payload.method === 'initialize') return reply({ protocolVersion: '2025-06-18' });
    if (payload.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (payload.method === 'tools/call') return reply({ content: [{ type: 'text', text: snapshot }] });
    throw new Error(`unexpected ${payload.method}`);
  };
  const call = await mcp.callMcpTool(serverConfig({ id: 'snap' }), 'browser_snapshot', {}, { fetchImpl });
  assert.ok(call.text.length > 8000, '页面快照不能按普通结果的 8000 截');
  assert.ok(call.text.length < snapshot.length, '截完还是要比原文短');
  assert.match(call.text, /页面快照过长已截断/);
  assert.match(call.text, /被截断部分里带 ref 的元素/);
  assert.match(call.text, /\[ref=f5e920\]/, '被截掉那段里的 ref 必须补回来');
  assert.match(call.text, /\[ref=f5e921\]/);
  // 补回来的只有 ref 行：普通文案不该被一起搬过来，否则等于没截。
  assert.ok(call.text.split('第 1199 条普通文案').length === 1, '普通文案留在被截断的部分里');
});

test('客户端把鉴权失败、协议不匹配、超时翻译成明确错误', async () => {
  mcp.resetMcpSessions();
  const unauthorized = fakeMcpServer({ onInitialize: () => new Response('nope', { status: 401 }) });
  await assert.rejects(() => mcp.listMcpServerTools(serverConfig({ id: 'a' }), { fetchImpl: unauthorized.fetchImpl }), /拒绝访问（401）/);

  mcp.resetMcpSessions();
  const wrongPath = fakeMcpServer({ onInitialize: () => new Response('nope', { status: 404 }) });
  await assert.rejects(() => mcp.listMcpServerTools(serverConfig({ id: 'b' }), { fetchImpl: wrongPath.fetchImpl }), /不支持 Streamable HTTP/);

  mcp.resetMcpSessions();
  // 服务端一直不回；等客户端自己的计时器中止请求，用真实定时器但把上限压到 20ms。
  const hangFetch = (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason || new Error('aborted')));
  });
  await assert.rejects(
    () => mcp.listMcpServerTools(serverConfig({ id: 'c' }), { fetchImpl: hangFetch, timeouts: { init: 20 } }),
    /超时/,
  );
});

test('一个服务连不上不影响其它服务，结果按 TTL 缓存', async () => {
  mcp.clearMcpToolCache();
  mcp.resetMcpSessions();
  const servers = [
    serverConfig({ id: 'ok', name: '好服务', url: 'https://ok.example.com/mcp' }),
    serverConfig({ id: 'bad', name: '坏服务', url: 'https://bad.example.com/mcp' }),
    serverConfig({ id: 'off', name: '停用服务', url: 'https://off.example.com/mcp', enabled: false }),
  ];
  let listCalls = 0;
  const fetchImpl = async (url, init) => {
    if (String(url).includes('bad')) throw new Error('connect ECONNREFUSED');
    const payload = JSON.parse(String(init.body));
    if (payload.method === 'initialize') return jsonRpc(payload.id, { protocolVersion: mcp.MCP_PROTOCOL_VERSION });
    if (payload.method === 'notifications/initialized') return new Response(null, { status: 202 });
    listCalls += 1;
    return jsonRpc(payload.id, { tools: [{ name: 'ping', description: 'ping', annotations: { readOnlyHint: true } }] });
  };

  const definitions = await mcp.loadMcpToolDefinitions({ servers, fetchImpl });
  assert.deepEqual(definitions.map((tool) => tool.name), ['ok__ping'], '坏服务和停用服务都不进来');
  assert.equal(listCalls, 1);
  const cached = await mcp.loadMcpToolDefinitions({ servers, fetchImpl });
  assert.deepEqual(cached.map((tool) => tool.name), ['ok__ping']);
  assert.equal(listCalls, 1, 'TTL 内复用缓存，普通对话不会被额外网络请求拖慢');
  await mcp.loadMcpToolDefinitions({ servers, fetchImpl, cache: false });
  assert.equal(listCalls, 2);
  assert.deepEqual(await mcp.loadMcpToolDefinitions({ servers: [] }), [], '没有服务时零开销返回空');
  assert.deepEqual(
    await mcp.loadMcpToolDefinitions({ servers: [serverConfig({ url: 'https://bad.example.com/mcp' })], fetchImpl, cache: false }),
    [],
    '所有服务都连不上时也只是没有工具，不向调用方抛错',
  );
});

test('远程工具翻译成注册表条目：命名带前缀、权限由 annotations 推导', () => {
  const definitions = mcp.mcpToolDefinitions(serverConfig(), [READ_TOOL, WRITE_TOOL]);
  assert.deepEqual(definitions.map((tool) => tool.name), ['gh__search', 'gh__create_issue']);
  assert.deepEqual(definitions.map((tool) => tool.source), ['mcp', 'mcp']);
  assert.deepEqual(definitions[0].permissions, ['network']);
  assert.deepEqual(definitions[1].permissions, ['network', 'external:write']);
  assert.deepEqual(definitions[0].tags, ['mcp']);
  assert.match(definitions[0].description, /^\[MCP · GitHub\] 搜索仓库 onFailure：/);
  assert.equal(definitions[0].mcp.readOnly, true);
  assert.equal(definitions[0].mcp.blocked, false);
  assert.equal(definitions[1].mcp.readOnly, false);
  assert.equal(definitions[1].mcp.blocked, true, '服务没开允许写入时有副作用的工具先标记为拒绝');
  assert.deepEqual(definitions[0].schema.properties, { q: { type: 'string' } });
  assert.deepEqual(mcp.mcpToolDefinitions(serverConfig(), [{ name: 'bare' }])[0].schema, { type: 'object', properties: {} });

  const selected = mcp.mcpToolDefinitions(serverConfig({ enabledTools: ['create_issue'] }), [READ_TOOL, WRITE_TOOL]);
  assert.deepEqual(selected.map((tool) => tool.name), ['gh__create_issue'], '只放行用户勾选的工具');
});

test('长 MCP 工具原名从手动白名单保存到加载始终生效', () => {
  const dataDir = tempDir();
  try {
    const name = 'warehouse.' + 'x'.repeat(118);
    const saved = mcp.upsertMcpServer({ name: 'Inventory', url: 'https://inventory.example/mcp', enabledTools: [name] }, { dataDir });
    assert.deepEqual(saved.enabledTools, [name]);
    const server = mcp.listMcpServers({ dataDir }).find((item) => item.id === saved.id);
    const definitions = mcp.mcpToolDefinitions(server, [{ ...READ_TOOL, name }, READ_TOOL]);
    assert.deepEqual(definitions.map((tool) => tool.mcp.toolName), [name]);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('已注册的 MCP 名称含点号或超过模型长度时仍可下发，调用身份与授权不变', async () => {
  const server = serverConfig({ id: 'warehouse-inventory-connector', allowWrite: false });
  const upstream = ['stock.lookup', 'stock-lookup', 'lookup_inventory_availability_by_sku', 'stock.update'];
  const remoteTools = upstream.map((name, index) => ({
    ...READ_TOOL, name, description: '库存操作', annotations: { readOnlyHint: index < 3 },
  }));
  const { fetchImpl, seen } = fakeMcpServer({ tools: remoteTools });
  const runtime = await mcp.loadMcpToolRuntime({ servers: [server], fetchImpl, cache: false });
  assert.deepEqual(runtime.tools.map((tool) => tool.mcp.toolName), upstream);
  assert.equal(new Set(runtime.tools.map((tool) => tool.name)).size, upstream.length);
  for (const [index, definition] of runtime.tools.entries()) {
    assert.match(definition.name, /^[A-Za-z0-9_-]{1,64}$/);
    assert.equal(definition.id, 'mcp:' + server.id + ':' + upstream[index]);
    assert.equal(policy.resolveToolPolicy(definition.name, GATING, runtime.tools).allowed, index < 3);
  }
  const [dotted, plain] = runtime.tools;
  assert.equal(plain.name, server.id + '__stock-lookup');
  assert.match(dotted.description, /stock\.lookup/);
  const permitted = mcp.mcpToolDefinitions({ ...server, enabledTools: ['stock.lookup'] }, remoteTools);
  assert.deepEqual(permitted.map((tool) => tool.name), [dotted.name], '白名单仍使用服务公布的原名');
  const aliasedLeaf = dotted.name.slice(dotted.name.indexOf('__') + 2);
  const duplicates = mcp.mcpToolDefinitions(server, [{ ...READ_TOOL, name: aliasedLeaf }, remoteTools[0]]);
  assert.notEqual(duplicates[0].name, duplicates[1].name, '外部工具原名不能冒充已分配的别名');
  assert.equal(duplicates[1].name, dotted.name, '别名不依赖上游枚举顺序');
  const verdict = policy.resolveToolPolicy(dotted.name, GATING, runtime.tools);
  const result = await mcp.callMcpTool(server, verdict.tool.mcp.toolName, { q: 'SKU-001' }, { fetchImpl });
  assert.equal(result.isError, false);
  assert.equal(seen.find((request) => request.method === 'tools/call').params.name, 'stock.lookup');
});

test('DeepWiki 的固定目录 allowlist 将其未声明 readOnlyHint 的已知工具保持为只读', () => {
  const deepwiki = { id: 'deepwiki', name: 'DeepWiki', url: 'https://mcp.deepwiki.com/mcp', catalogId: 'deepwiki', enabled: true, allowWrite: false, enabledTools: ['ask_wiki_question'] };
  const definitions = mcp.mcpToolDefinitions(deepwiki, [{ name: 'ask_wiki_question', description: 'Ask a wiki question', inputSchema: { type: 'object', properties: {} } }]);
  assert.equal(definitions.length, 1);
  assert.equal(definitions[0].mcp.readOnly, true);
  assert.equal(definitions[0].mcp.blocked, false);
});

test('Filesystem stdio 在上游工具表没有全文搜索时补充受控 search_text', () => {
  const server = serverConfig({ id: 'filesystem', name: '本地文件', catalogId: 'filesystem', transport: 'stdio', url: 'stdio://filesystem' });
  const definitions = mcp.mcpToolDefinitions(server, [{ name: 'read_text_file', inputSchema: { type: 'object', properties: { path: { type: 'string' } } }, annotations: { readOnlyHint: true } }]);
  const search = definitions.find((tool) => tool.name === 'filesystem__search_text');
  assert.ok(search);
  assert.equal(search.mcp.readOnly, true);
  assert.equal(search.mcp.blocked, false);
  assert.deepEqual(search.schema.required, ['path', 'query']);
  assert.equal(definitions.filter((tool) => tool.name === 'filesystem__search_text').length, 1);
});

test('统一执行点：未知工具、本轮没下发的工具、未授权写入都拒绝', () => {
  const unknown = policy.resolveToolPolicy('not_a_tool', GATING);
  assert.equal(unknown.allowed, false);
  assert.equal(unknown.source, null);
  assert.match(unknown.reason, /未知工具/);

  const notListed = policy.resolveToolPolicy('document_generate', GATING);
  assert.equal(notListed.allowed, false);
  assert.equal(notListed.source, 'native');
  assert.deepEqual(notListed.permissions, ['artifact:write']);
  assert.match(notListed.reason, /没有下发工具 document_generate/);
  assert.equal(policy.resolveToolPolicy('document_generate', { ...GATING, deliveryRequest: true }).allowed, true);
  assert.equal(policy.resolveToolPolicy('skill_read', { ...GATING, skillsEnabled: true }).allowed, true);
  assert.equal(policy.resolveToolPolicy('web_search', GATING).allowed, false, '模型不能绕过本轮决策另行搜索');

  const readOnly = mcp.mcpToolDefinitions(serverConfig(), [READ_TOOL]);
  assert.equal(policy.resolveToolPolicy('gh__search', GATING, readOnly).allowed, true);

  const blocked = mcp.mcpToolDefinitions(serverConfig(), [WRITE_TOOL]);
  const denied = policy.resolveToolPolicy('gh__create_issue', GATING, blocked);
  assert.equal(denied.allowed, false);
  assert.equal(denied.source, 'mcp');
  assert.match(denied.reason, /允许写入/);

  const writable = mcp.mcpToolDefinitions(serverConfig({ allowWrite: true }), [WRITE_TOOL]);
  assert.equal(policy.resolveToolPolicy('gh__create_issue', GATING, writable).allowed, true);
});

test('MCP 工具随本轮一起下发给模型，并能被路由识别出来', () => {
  const extra = mcp.mcpToolDefinitions(serverConfig(), [READ_TOOL]);
  assert.deepEqual(tools.toolSchemasFor(GATING, extra).map((tool) => tool.function.name), ['gh__search']);
  assert.deepEqual(tools.toolSchemasFor(GATING).map((tool) => tool.function.name), []);
  assert.equal(tools.isMcpToolCall({ function: { name: 'gh__search' } }, extra), true);
  assert.equal(tools.isMcpToolCall({ function: { name: 'gh__search' } }), false);
  assert.equal(tools.findToolDefinition('gh__search', extra).source, 'mcp');
  assert.equal(extra[0].gating(GATING), true, '服务已启用时门控恒真，真正拦截在权限判定里');
});

test('MCP 调用返回外部数据，协议层保持原文并区分错误状态', async () => {
  mcp.resetMcpSessions();
  const seen = [];
  const fetchImpl = async (_url, init) => {
    const payload = JSON.parse(String(init.body));
    seen.push(payload.method);
    if (payload.method === 'initialize') return jsonRpc(payload.id, { protocolVersion: mcp.MCP_PROTOCOL_VERSION });
    if (payload.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (payload.method === 'tools/call') return jsonRpc(payload.id, { content: [{ type: 'text', text: 'external data' }] });
    throw new Error(`unexpected method ${payload.method}`);
  };
  const result = await mcp.callMcpTool(serverConfig(), 'search', { q: 'x' }, { fetchImpl, retry: false });
  assert.equal(result.isError, false);
  assert.match(result.text, /external data/);
  assert.deepEqual(seen, ['initialize', 'notifications/initialized', 'tools/call']);
});

test('MCP 接口全部要求管理员身份，且只回传脱敏配置', async () => {
  const sources = {
    collection: await read('app/api/mcp/route.ts'),
    server: await read('app/api/mcp/[id]/route.ts'),
    probe: await read('app/api/mcp/[id]/probe/route.ts'),
  };
  for (const [name, source] of Object.entries(sources)) {
    assert.match(source, /if \(!isAdminRequest\(request\)\)/, `${name} 必须校验管理员`);
    assert.match(source, /export const runtime = 'nodejs';/, `${name} 需要 node 运行时`);
    assert.doesNotMatch(source, /process\.env/, `${name} 不得直接读环境变量`);
  }
  assert.match(sources.collection, /redactMcpServer/);
  assert.match(sources.server, /redactMcpServer/);
  assert.match(sources.server, /clearMcpToolCache\(server\.id\)/);
  assert.match(sources.server, /resetMcpSessions\(server\.url\)/, '改了地址或请求头要让旧会话失效');
  assert.match(sources.collection, /resetMcpSessions\(server\.url\)/);
  assert.match(sources.probe, /probeMcpServer\(server/);
  assert.match(sources.probe, /oversized/, '参数超限的工具体现在自检结果里');
  assert.doesNotMatch(sources.probe, /callMcpTool/, '自检只列工具，不调用工具');
});

test('浏览器面板显示扩展模式实际桥接到的浏览器，而不是 managed channel', async () => {
  const manager = await read('components/McpManager.tsx');
  assert.match(manager, /function browserDisplayName\(runtime: RuntimeView \| null \| undefined, bridge\?: BrowserBridgeView \| null\)/);
  assert.match(manager, /runtime\.browserMode === 'extension' && bridge\?\.browserName/);
  assert.match(manager, /browserDisplayName\(runtime, item\.browserBridge\)/);
  assert.match(manager, /browserDisplayName\(runtime\)/);
});

test('MCP 面板接进 Agent 工具条，复用项目主视觉且不引入原生 select', async () => {
  const page = await read('app/page.tsx');
  const detailDock = await read('components/AgentMcpDetailDock.tsx');
  const dock = await read('components/AgentContextDock.tsx');
  const manager = await read('components/McpManager.tsx');
  const globals = await read('app/globals.css');
  const client = await read('lib/agent-client.ts');
  const upgrades = await read('app/agent-upgrades.css');
  assert.match(page, /import McpManager from '@\/components\/McpManager';/);
  assert.match(page, /import McpIcon from '@\/components\/McpIcon';/);
  assert.match(dock, /<McpManager disabled=\{activeAgentBusy\}/);
  assert.match(dock, /<SkillManager disabled=\{activeAgentBusy\}[\s\S]{0,160}<McpManager disabled=\{activeAgentBusy\}/);
  assert.match(manager, /useBodyScrollLock/);
  assert.match(manager, /styles\.dialog/);
  assert.doesNotMatch(manager, /<select/);
  assert.match(manager, /至少要留一个工具/);
  assert.match(manager, /\/probe`, \{ method: 'POST' \}/, '自检走 probe 接口');
  assert.match(manager, /允许写入/);
  assert.match(manager, /tool\.oversized \? <span>参数结构过大，不会下发给助手<\/span> : tool\.readOnly \? <span>只读<\/span> : <span>可能写入<\/span>/);
  assert.match(manager, /disabled=\{busy \|\| Boolean\(tool\.oversized\)\}/);
  assert.match(manager, /import \{ deriveMcpServerName, headersToText, parseMcpConfigText \} from '@\/lib\/mcp\/config-import';/, '面板复用配置识别模块');
  assert.match(manager, /识别并填入/);
  assert.match(manager, /把 GitHub 地址发给助手/);
  assert.match(manager, /助手会自动下载、安装、接入并自检/);
  assert.match(manager, /已有地址？手动连接/);
  assert.doesNotMatch(manager, /自己安装第三方服务/);
  assert.doesNotMatch(manager, /Windows-MCP/);
  assert.doesNotMatch(manager, /async function copyExample/);
  // 运行时状态仍保留，面板不再承担第三方服务的安装教程。
  assert.match(manager, /运行与安装详情/);
  assert.doesNotMatch(manager, /命令、参数和工作目录都写死在代码里/);
  assert.match(manager, /全部放行/);
  assert.match(manager, /只放行只读/);
  assert.match(manager, /styles\.toolDescription/);
  assert.match(manager, /const customServers = servers\.filter\(\(server\) => !server\.catalogId\)/, '官方连接器与用户自定义服务分开');
  assert.match(manager, /const showForm = formOpen \?\? customServers\.length === 0/, '已有自定义服务时“添加服务”表单默认收起');
  assert.match(manager, /aria-controls="mcp-add-body"/);
  assert.match(manager, /if \(!\(data\.servers as unknown\[\] \| undefined\)\?\.length\) setFormOpen\(null\)/, '删光服务后表单要重新展开');
  assert.match(client, /mcpTools\?: AgentMcpToolUse\[\];/);
  assert.match(page, /mcpTools: Array\.isArray\(data\.mcpTools\)/, '把 MCP 调用记进消息');
  assert.match(page, /className: "message-mcp-badge"/);
  // 徽标只切换输入框下方的调用记录，详情列表达到上限后在内部滚动。
  assert.match(globals, /\.message\.assistant \.message-label \.message-mcp-badge\{/);
  assert.match(page, /className: "message-mcp-detail"/);
  assert.match(detailDock, /className="message-mcp-detail-panel"/);
  assert.match(page, /title: "查看本轮 MCP 服务、工具及执行结果"/);
  assert.match(page, /activeMcpMessageId === message\.id/);
  assert.match(page, /import AgentMcpDetailDock from '@\/components\/AgentMcpDetailDock';/);
  assert.match(detailDock, /className="agent-mcp-detail-dock"/);
  assert.match(detailDock, /tools\.map\(\(tool, index\)/);
  assert.match(detailDock, /tool\.readOnly \? '只读' : '写入'/);
  assert.match(detailDock, /tool\.ok \? '已完成' : '失败'/);
  assert.match(upgrades, /\.message-label \.message-mcp-detail\{/);
  assert.match(upgrades, /\.agent-mcp-detail-dock\{/, '调用记录要停靠在输入框下方');
  assert.match(upgrades, /\.message-mcp-detail-list\{[^}]*max-height:[^}]*overflow-y:auto/, '调用记录过多时要在面板内部滚动');
  assert.match(upgrades, /\.message-mcp-detail-list li\.is-failed \.message-mcp-detail-state\{/, '失败调用要有区别于成功的颜色');
  assert.doesNotMatch(upgrades, /\.message-label \.message-mcp-detail\{display:none\}/, '窄屏也应保留调用记录入口');
  // 一轮里调用多次外部工具时徽标会很长：整行要能换行，左边那行说明不能被压成竖排。
  assert.match(upgrades, /\.message-label\{flex-wrap:wrap\}/, '徽标长了要换行，不能把说明挤扁');
  assert.match(upgrades, /\.message-label>small\{flex:none;white-space:nowrap/, '说明永远保持一整行');
  assert.match(upgrades, /\.message-label \.message-mcp-detail\{[^}]*min-width:0/, '徽标要能收缩才能省略号截断');
});

test('写工具失败后绝不重放，只读工具才换会话重试一次', async () => {
  /** 第一次调用返回"会话已失效"，第二次成功——用来区分"能不能安全重放"。 */
  function flakyServer() {
    let callAttempts = 0;
    const fetchImpl = async (_url, init) => {
      const payload = JSON.parse(String(init.body));
      if (payload.method === 'initialize') return jsonRpc(payload.id, { protocolVersion: mcp.MCP_PROTOCOL_VERSION });
      if (payload.method === 'notifications/initialized') return new Response(null, { status: 202 });
      callAttempts += 1;
      if (callAttempts === 1) {
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: payload.id, error: { code: -32001, message: 'session not found' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return jsonRpc(payload.id, { content: [{ type: 'text', text: `ok:${payload.params.name}` }] });
    };
    return { fetchImpl, attempts: () => callAttempts };
  }

  mcp.resetMcpSessions();
  const write = flakyServer();
  await assert.rejects(
    () => mcp.callMcpTool(serverConfig(), 'create_note', {}, { fetchImpl: write.fetchImpl }),
    /session not found/,
  );
  assert.equal(write.attempts(), 1, '写工具失败后不能重放：服务端可能已经写成功了');

  mcp.resetMcpSessions();
  const read = flakyServer();
  const result = await mcp.callMcpTool(serverConfig(), 'list_notes', {}, { fetchImpl: read.fetchImpl, retry: true });
  assert.equal(result.text, 'ok:list_notes');
  assert.equal(read.attempts(), 2, '只读工具换会话重放一次');
});

test('丢弃会话可以只丢一个服务，不影响其它服务已建立的会话', async () => {
  mcp.resetMcpSessions();
  const first = fakeMcpServer();
  const second = fakeMcpServer();
  const serverA = serverConfig({ id: 'a', url: 'https://a.example.com/mcp' });
  const serverB = serverConfig({ id: 'b', url: 'https://b.example.com/mcp' });
  await mcp.listMcpServerTools(serverA, { fetchImpl: first.fetchImpl });
  await mcp.listMcpServerTools(serverB, { fetchImpl: second.fetchImpl });
  assert.equal(first.seen.filter((item) => item.method === 'initialize').length, 1);

  mcp.resetMcpSessions(serverA.url);
  await mcp.listMcpServerTools(serverA, { fetchImpl: first.fetchImpl });
  await mcp.listMcpServerTools(serverB, { fetchImpl: second.fetchImpl });
  assert.equal(first.seen.filter((item) => item.method === 'initialize').length, 2, '被丢弃的服务要重新握手');
  assert.equal(second.seen.filter((item) => item.method === 'initialize').length, 1, '没被丢弃的服务沿用原会话');
});

test('参数结构超限的工具不下发给模型，描述也会截断', () => {
  const huge = {
    name: 'huge',
    description: '参数特别多',
    inputSchema: { type: 'object', properties: Object.fromEntries(Array.from({ length: 400 }, (_value, index) => [`p${index}`, { type: 'string', description: 'y'.repeat(60) }])) },
  };
  assert.equal(mcp.isMcpToolSchemaTooLarge(huge), true);
  assert.deepEqual(mcp.mcpToolDefinitions(serverConfig(), [huge]), []);
  assert.deepEqual(mcp.mcpToolDefinitions(serverConfig(), [READ_TOOL, huge]).map((tool) => tool.name), ['gh__search']);

  const chatty = { name: 'chatty', description: 'z'.repeat(4000), inputSchema: { type: 'object', properties: {} } };
  const [built] = mcp.mcpToolDefinitions(serverConfig(), [chatty]);
  assert.ok(built.description.length <= 620, '超长描述要截断，避免把上下文撑爆');
  assert.equal(mcp.isMcpToolSchemaTooLarge(READ_TOOL), false);
  assert.equal(mcp.isMcpToolSchemaTooLarge({ name: 'none' }), false, '没有 schema 时按空对象处理');
});

test('运行时快照一次拿回服务表和工具表，两边对得上', async () => {
  mcp.clearMcpToolCache();
  mcp.resetMcpSessions();
  const { fetchImpl } = fakeMcpServer();
  const servers = [
    serverConfig({ id: 'on', url: 'https://on.example.com/mcp' }),
    serverConfig({ id: 'off', url: 'https://off.example.com/mcp', enabled: false }),
  ];
  const runtime = await mcp.loadMcpToolRuntime({ servers, fetchImpl, cache: false });
  assert.deepEqual(runtime.servers.map((server) => server.id), ['on'], '停用的服务不进来');
  assert.deepEqual(runtime.tools.map((tool) => tool.name), ['on__search']);
  assert.ok(runtime.tools.every((tool) => runtime.servers.some((server) => server.id === tool.mcp.serverId)), '每个工具都能找到对应服务');
  assert.deepEqual(await mcp.loadMcpToolRuntime({ servers: [] }), { servers: [], tools: [] });
});

test('MCP 协议 SDK is declared as a direct runtime dependency', async () => {
  const manifest = JSON.parse(await read('package.json'));
  const names = [...Object.keys(manifest.dependencies || {}), ...Object.keys(manifest.devDependencies || {})];
  assert.ok(names.includes('@modelcontextprotocol/sdk'));
});

test('链路本地与云厂商元数据地址不允许接成 MCP 服务', () => {
  for (const url of [
    'http://169.254.169.254/latest/meta-data',
    'http://100.100.100.200/mcp',
    'http://[fe80::1]/mcp',
    'http://[::ffff:169.254.169.254]/mcp',
    'http://metadata.google.internal/mcp',
  ]) {
    assert.throws(() => mcp.normalizeMcpServerUrl(url), /元数据|链路本地/, url);
  }
  // 本机桥接服务是合法用法，不能顺手拦掉。
  assert.equal(mcp.normalizeMcpServerUrl('http://127.0.0.1:8899/mcp'), 'http://127.0.0.1:8899/mcp');
  assert.equal(mcp.normalizeMcpServerUrl('https://mcp.example.com/mcp'), 'https://mcp.example.com/mcp');
});

test('同一地址配两套凭据时各自握手，会话不共用', async () => {
  mcp.resetMcpSessions();
  let initializes = 0;
  const sessionUsed = [];
  const fetchImpl = async (_url, init) => {
    const payload = JSON.parse(String(init.body));
    sessionUsed.push(init.headers['mcp-session-id'] || '');
    if (payload.method === 'initialize') {
      initializes += 1;
      return jsonRpc(payload.id, { protocolVersion: mcp.MCP_PROTOCOL_VERSION }, { 'mcp-session-id': `s${initializes}` });
    }
    if (payload.method === 'notifications/initialized') return new Response(null, { status: 202 });
    return jsonRpc(payload.id, { tools: [READ_TOOL] });
  };
  const first = serverConfig({ id: 'a', name: 'A', headers: { authorization: 'Bearer a' } });
  const second = serverConfig({ id: 'b', name: 'B', headers: { authorization: 'Bearer b' } });

  await mcp.listMcpServerTools(first, { fetchImpl });
  await mcp.listMcpServerTools(second, { fetchImpl });
  assert.equal(initializes, 2, '同一地址不同凭据必须分别握手');
  // 每个服务三次请求：initialize 还没有会话，通知和 tools/list 都带上自己那份。
  assert.deepEqual(sessionUsed, ['', 's1', 's1', '', 's2', 's2'], 'B 用的是自己的会话，不是 A 的');

  await mcp.listMcpServerTools(first, { fetchImpl });
  assert.equal(initializes, 2, '同一份凭据继续复用会话');

  mcp.resetMcpSessions(first.url);
  await mcp.listMcpServerTools(first, { fetchImpl });
  assert.equal(initializes, 3, '按地址清会话时要连这个地址下的全部凭据一起清');
});

test('MCP 工具表在一轮对话里有总量上限，超出的不下发', async () => {
  mcp.clearMcpToolCache();
  mcp.resetMcpSessions();
  const manyTools = (count, schema) => Array.from({ length: count }, (_value, index) => ({ name: `tool_${index}`, description: '工具', inputSchema: schema, annotations: { readOnlyHint: true } }));
  const fetchImpl = (tools) => async (_url, init) => {
    const payload = JSON.parse(String(init.body));
    if (payload.method === 'initialize') return jsonRpc(payload.id, { protocolVersion: mcp.MCP_PROTOCOL_VERSION });
    if (payload.method === 'notifications/initialized') return new Response(null, { status: 202 });
    return jsonRpc(payload.id, { tools });
  };
  const servers = [
    serverConfig({ id: 'a', name: 'A', url: 'https://a.example.com/mcp' }),
    serverConfig({ id: 'b', name: 'B', url: 'https://b.example.com/mcp' }),
  ];

  const small = { type: 'object', properties: { q: { type: 'string' } } };
  const capped = await mcp.loadMcpToolDefinitions({ servers, fetchImpl: fetchImpl(manyTools(60, small)), cache: false });
  assert.equal(capped.length, mcp.MCP_MAX_TOOL_DEFINITIONS_PER_TURN, '两个服务各 60 个工具时按上限截断');

  // 单个工具的结构在上限内，但合计会撑爆预算，这时也要停。
  const big = { type: 'object', properties: {}, description: 'x'.repeat(11_800) };
  const budgeted = await mcp.loadMcpToolDefinitions({ servers: [servers[0]], fetchImpl: fetchImpl(manyTools(20, big)), cache: false });
  const used = budgeted.reduce((sum, tool) => sum + JSON.stringify(tool.schema).length, 0);
  assert.ok(budgeted.length > 0 && budgeted.length < 20, '结构过大的工具不会无限下发');
  assert.ok(used <= mcp.MCP_MAX_SCHEMA_CHARS_PER_TURN, '合计参数结构不超过每轮预算');
});

test('按需连接器在工具发现前按本轮意图筛选，普通聊天不触达它们', () => {
  const servers = [
    serverConfig({ id: 'github', name: 'GitHub', lazy: true }),
    serverConfig({ id: 'context7', name: 'Context7', lazy: true }),
    serverConfig({ id: 'custom', name: 'Always available', lazy: false }),
  ];

  assert.deepEqual(
    mcp.mcpServersForTurn(servers, '你好').map((server) => server.id),
    ['custom'],
    '普通聊天不应初始化任何按需 MCP',
  );
  assert.deepEqual(
    mcp.mcpServersForTurn(servers, '看看 GitHub 的仓库').map((server) => server.id),
    ['github', 'custom'],
  );
  assert.deepEqual(
    mcp.mcpServersForTurn(servers, '继续', ['context7']).map((server) => server.id),
    ['context7', 'custom'],
    '高置信度路由可以强制保留对应连接器',
  );
  const browser = serverConfig({ id: 'playwright', name: 'Browser', catalogId: 'playwright', lazy: true });
  assert.deepEqual(mcp.mcpServersForTurn([browser], '打开文件').map((server) => server.id), []);
  assert.deepEqual(
    mcp.mcpServersForTurn([browser], '帮我打开 https://example.com 后继续').map((server) => server.id),
    ['playwright'],
    '连续网页任务的站点线索仍应保留浏览器连接器',
  );
});

test('浏览器自动化请求优先加载浏览器工具，避免被其他服务占满预算', async () => {
  mcp.clearMcpToolCache();
  mcp.resetMcpSessions();
  const manyTools = (prefix, count) => Array.from({ length: count }, (_value, index) => ({
    name: `${prefix}_${index}`,
    inputSchema: { type: 'object', properties: { value: { type: 'string' } } },
    annotations: { readOnlyHint: true },
  }));
  const fetchImpl = (tools) => async (_url, init) => {
    const payload = JSON.parse(String(init.body));
    if (payload.method === 'initialize') return jsonRpc(payload.id, { protocolVersion: mcp.MCP_PROTOCOL_VERSION });
    if (payload.method === 'notifications/initialized') return new Response(null, { status: 202 });
    return jsonRpc(payload.id, { tools });
  };
  const servers = [
    serverConfig({ id: 'github', name: 'GitHub', url: 'https://github.example.com/mcp' }),
    serverConfig({ id: 'context7', name: 'Context7', url: 'https://context7.example.com/mcp' }),
    serverConfig({ id: 'playwright', name: '浏览器', url: 'https://playwright.example.com/mcp' }),
  ];
  const tools = await mcp.loadMcpToolDefinitions({
    servers,
    priorityServerIds: ['playwright'],
    fetchImpl: async (url, init) => {
      const serverTools = url.includes('playwright')
        ? [{ name: 'browser_navigate', inputSchema: { type: 'object', properties: { url: { type: 'string' } } }, annotations: { readOnlyHint: true } }, ...manyTools('browser', 30)]
        : manyTools(url.includes('github') ? 'github' : 'context7', 30);
      return fetchImpl(serverTools)(url, init);
    },
    cache: false,
  });
  assert.ok(tools.length <= mcp.MCP_MAX_TOOL_DEFINITIONS_PER_TURN);
  assert.equal(tools[0].name, 'playwright__browser_navigate', '优先服务的关键工具应排在预算最前');
  assert.ok(tools.some((tool) => tool.name === 'playwright__browser_0'), '浏览器工具不应被其他服务提前截断');
  assert.ok(!tools.some((tool) => tool.name === 'context7__context7_29'), '预算仍然生效，不能无限扩大工具表');
});

test('本地文件请求优先加载 Filesystem，避免被 GitHub 工具占满预算', async () => {
  mcp.clearMcpToolCache();
  mcp.resetMcpSessions();
  const manyTools = (prefix, count) => Array.from({ length: count }, (_value, index) => ({
    name: `${prefix}_${index}`,
    inputSchema: { type: 'object', properties: { value: { type: 'string' } } },
    annotations: { readOnlyHint: true },
  }));
  const filesystemTools = [
    { name: 'directory_tree', inputSchema: { type: 'object', properties: { path: { type: 'string' } } }, annotations: { readOnlyHint: true } },
    { name: 'read_text_file', inputSchema: { type: 'object', properties: { path: { type: 'string' } } }, annotations: { readOnlyHint: true } },
  ];
  const fetchImpl = async (url, init) => {
    const payload = JSON.parse(String(init.body));
    if (payload.method === 'initialize') return jsonRpc(payload.id, { protocolVersion: mcp.MCP_PROTOCOL_VERSION });
    if (payload.method === 'notifications/initialized') return new Response(null, { status: 202 });
    const serviceTools = url.includes('filesystem') ? filesystemTools : manyTools('github', 60);
    return jsonRpc(payload.id, { tools: serviceTools });
  };
  const servers = [
    serverConfig({ id: 'github', name: 'GitHub', url: 'https://github.example.com/mcp' }),
    serverConfig({ id: 'filesystem', name: '本地文件', catalogId: 'filesystem', url: 'https://filesystem.example.com/mcp' }),
  ];
  const runtime = await mcp.loadMcpToolRuntime({ servers, priorityServerIds: ['filesystem'], fetchImpl, cache: false });
  assert.equal(runtime.tools[0].name, 'filesystem__directory_tree');
  assert.ok(runtime.tools.some((tool) => tool.name === 'filesystem__read_text_file'));
  assert.ok(runtime.tools.some((tool) => tool.name === 'github__github_0'));
});

test('按需下发的开关能存下来、改回去，并出现在对外快照里', () => {
  const dir = tempDir();
  try {
    const saved = mcp.upsertMcpServer({ name: 'GitHub', url: 'https://example.com/mcp', lazy: true }, { dataDir: dir });
    assert.equal(saved.lazy, true);
    assert.equal(mcp.redactMcpServer(saved).lazy, true);
    assert.equal(mcp.listMcpServers({ dataDir: dir })[0].lazy, true, '重启后仍然记得这个开关');
    // 关掉要真的去掉这个字段，而不是在配置里留一个 false。
    assert.equal(mcp.patchMcpServer(saved.id, { lazy: false }, { dataDir: dir }).lazy, undefined);
    assert.equal(mcp.listMcpServers({ dataDir: dir })[0].lazy, undefined);
    assert.equal(mcp.redactMcpServer(mcp.patchMcpServer(saved.id, { lazy: true }, { dataDir: dir })).lazy, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('协商结果要接到面板上：连接状态带着版本，不一致时标注一句', async () => {
  const dir = tempDir();
  try {
    // 还没握手时字段存在但为 null：面板照常渲染，不用判断字段缺不缺。
    const status = mcp.catalogRuntimeStatus('playwright', { dataDir: dir });
    assert.equal(Object.hasOwn(status, 'protocol'), true);
    assert.equal(status.protocol, null);
    const protocol = {
      requested: mcp.MCP_PROTOCOL_VERSION,
      negotiated: '2025-03-26',
      matched: false,
      newerServerVersion: false,
    };
    const connected = mcp.catalogRuntimeStatus('playwright', { dataDir: dir }, {
      stdioStatus: () => ({ running: true, pid: 4321, exit: null, stderrTail: '', protocol, args: [] }),
    });
    assert.deepEqual(connected.protocol, protocol, 'the negotiated stdio protocol is projected into the catalog status');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const toolsRoute = await read('app/api/tools/route.ts');
  const manager = await read('components/McpManager.tsx');
  // 面板的两处入口都要拿到版本：用户自己配的服务，和代码内置的官方连接器。
  assert.match(toolsRoute, /const servers = rawServers\.map\(\(server\) => \(\{ \.\.\.redactMcpServer\(server\), protocol: resolveMcpProtocolNegotiation\(server\) \}\)\);/);
  assert.match(toolsRoute, /protocol: runtime\?\.protocol \?\? \(config \? resolveMcpProtocolNegotiation\(config\) : null\),/);
  assert.match(manager, /function protocolNote\(/);
  assert.match(manager, /协议版本不一致/);
  // 两处渲染（用户自己的服务 + 内置连接器），每处都是「先判断再有话说」。
  assert.equal((manager.match(/\{protocolNote\(/g) || []).length, 4, '服务列表和连接器列表都要显示这一句');
});


test('case-distinct MCP component IDs under one plugin remain separate records', () => {
  const dataDir = tempDir();
  const origin = { key: 'c'.repeat(64), pluginId: 'codex-official:docs', marketplace: 'codex-official', name: 'Docs plugin', format: 'codex' };
  const options = { dataDir, allowPublicRemote: true, allowPluginOrigin: true };
  const lower = mcp.upsertMcpServer({ name: 'Docs plugin · docs', url: 'https://docs.example/mcp', pluginOrigin: { ...origin, componentId: 'mcp:docs' } }, options);
  const upper = mcp.upsertMcpServer({ name: 'Docs plugin · Docs', url: 'https://docs.example/mcp', pluginOrigin: { ...origin, componentId: 'mcp:Docs' } }, options);
  assert.notEqual(upper.id, lower.id);
  assert.equal(mcp.listMcpServers({ dataDir }).length, 2);
  assert.deepEqual(mcp.listMcpServers({ dataDir }).map((server) => server.pluginOrigin.componentId).sort(), ['mcp:Docs', 'mcp:docs']);
  rmSync(dataDir, { recursive: true, force: true });
});

test('plugin MCP reinstall is idempotent, preserves local authorization, and keeps different origins separate', () => {
  const dataDir = tempDir();
  const pluginOrigin = { key: 'a'.repeat(64), pluginId: 'codex-official:docs', marketplace: 'codex-official', name: 'Docs plugin', format: 'codex', componentId: 'mcp:docs' };
  const options = { dataDir, allowPublicRemote: true, allowPluginOrigin: true };
  const first = mcp.upsertMcpServer({ name: 'Docs plugin · docs', url: 'https://docs.example/mcp', headers: { authorization: 'Bearer local-test' }, enabled: false, allowWrite: false, pluginOrigin }, options);
  mcp.patchMcpServer(first.id, { enabled: true, allowWrite: true, enabledTools: ['search'] }, { dataDir });
  const repeated = mcp.upsertMcpServer({ name: 'Docs plugin · docs', url: 'https://docs.example/mcp', enabled: false, allowWrite: false, lazy: true, pluginOrigin }, options);
  assert.equal(repeated.id, first.id);
  assert.equal(mcp.listMcpServers({ dataDir }).length, 1);
  assert.equal(repeated.enabled, true);
  assert.equal(repeated.allowWrite, true);
  assert.deepEqual(repeated.enabledTools, ['search']);
  assert.equal(repeated.headers.authorization, 'Bearer local-test');
  assert.equal(mcp.redactMcpServer(repeated).pluginOrigin.key, pluginOrigin.key);
  assert.throws(() => mcp.upsertMcpServer({ name: 'Docs plugin · docs', url: 'https://new.example/mcp', pluginOrigin }, options), /地址与已保存版本不同/u);
  const otherSource = mcp.upsertMcpServer({ name: 'Docs plugin · docs', url: 'https://docs.example/mcp', pluginOrigin: { ...pluginOrigin, key: 'b'.repeat(64) } }, options);
  assert.notEqual(otherSource.id, first.id);
  assert.equal(mcp.listMcpServers({ dataDir }).length, 2, '同名但来源不同的插件不得合并');
  rmSync(dataDir, { recursive: true, force: true });
});

test('首次握手断线后限次重连，授权拒绝不重试且诊断不含服务正文', async () => {
  for (const auth of [false, true]) {
    mcp.resetMcpSessions();
    let attempts = 0, reconnects = 0;
    const remote = fakeMcpServer({ onInitialize: payload => {
      attempts++;
      if (auth) return new Response('private body', { status: 403, headers: { 'mcp-session-id': 'invalid' } });
      if (attempts === 1) throw Object.assign(new Error('temporary'), { cause: { code: 'ECONNREFUSED' } });
      return jsonRpc(payload.id, { protocolVersion: mcp.MCP_PROTOCOL_VERSION });
    } });
    const result = await mcp.loadMcpToolRuntime({ servers: [serverConfig()], cache: false, fetchImpl: remote.fetchImpl, onReconnect: () => reconnects++ });
    assert.equal(attempts, auth ? 1 : 2);
    assert.equal(reconnects, auth ? 0 : 1);
    assert.equal(result.tools.length, auth ? 0 : 1);
    assert.deepEqual(result.issues, auth ? [{ serverId: 'gh', reason: 'auth' }] : undefined);
    if (auth) {
      await assert.rejects(mcp.listMcpServerTools(serverConfig(), { fetchImpl: remote.fetchImpl }), /拒绝访问/);
      assert.equal(attempts, 2);
    }
  }
});

test('MCP 工具缓存不跨账号、授权和工具范围，空列表可立即恢复', async () => {
  mcp.resetMcpSessions(); mcp.clearMcpToolCache();
  const remote = fakeMcpServer({ tools: [READ_TOOL, WRITE_TOOL] });
  const load = overrides => mcp.loadMcpToolRuntime({ servers: [serverConfig(overrides)], fetchImpl: remote.fetchImpl });
  assert.equal((await load({ allowWrite: true })).tools[1].mcp.blocked, false);
  assert.equal((await load({ allowWrite: false })).tools[1].mcp.blocked, true);
  assert.equal((await load({ enabledTools: ['search'] })).tools.length, 1);
  await load({ enabledTools: ['search'], headers: { authorization: 'different-account' } });
  await load({ enabledTools: ['search'], headers: { authorization: 'different-account' } });
  assert.equal(remote.seen.filter(p => p.method === 'tools/list').length, 4);
  const empty = await mcp.loadMcpToolRuntime({ servers: [serverConfig()], fetchImpl: fakeMcpServer({ tools: [] }).fetchImpl });
  assert.deepEqual(empty.issues, [{ serverId: 'gh', reason: 'empty' }]);
  assert.equal((await load({})).tools.length, 2);
});

test('MCP 能力发现收到取消后不返回空清单也不再次握手', async () => {
  mcp.resetMcpSessions();
  const controller = new AbortController();
  let attempts = 0;
  await assert.rejects(mcp.loadMcpToolRuntime({ servers: [serverConfig()], cache: false, signal: controller.signal, fetchImpl: async () => {
    attempts++;
    controller.abort(new Error('cancelled'));
    throw new Error('offline');
  } }), /cancelled/);
  assert.equal(attempts, 1);
});

test('写入前握手可以恢复，通知拒绝及写入后的错号响应不得引发重放', async () => {
  for (const failure of ['handshake', 'denied', 'wrong-id', 'write-disconnect']) {
    mcp.resetMcpSessions();
    let initialized = 0, writes = 0;
    const fetchImpl = async (_url, init) => {
      const payload = JSON.parse(init.body);
      if (payload.method === 'initialize') {
        if (++initialized === 1 && failure === 'handshake') throw Object.assign(new Error('offline'), { cause: { code: 'ECONNREFUSED' } });
        return jsonRpc(payload.id, { protocolVersion: mcp.MCP_PROTOCOL_VERSION }, { 'mcp-session-id': 'test' });
      }
      if (payload.method === 'notifications/initialized') return new Response(null, { status: failure === 'denied' ? 401 : 202 });
      writes++;
      if (failure === 'write-disconnect') throw Object.assign(new Error('offline'), { cause: { code: 'ECONNRESET' } });
      return jsonRpc(failure === 'wrong-id' ? 'other' : payload.id, { content: [{ type: 'text', text: 'accepted' }], structuredContent: { task_id: 'a1', status: 'queued' } });
    };
    const sending = mcp.callMcpTool(serverConfig({ allowWrite: true }), 'submit', {}, { fetchImpl, retry: false });
    if (failure === 'handshake') assert.deepEqual((await sending).job, { kind: 'task', id: 'a1', state: 'pending' });
    else await assert.rejects(sending, e => e.code === ({ denied: 'MCP_AUTH', 'wrong-id': 'MCP_INVALID_REPLY', 'write-disconnect': 'ECONNRESET' })[failure]);
    assert.equal(initialized, failure === 'handshake' ? 2 : 1);
    assert.equal(writes, failure === 'denied' ? 0 : 1);
  }
});

test('MCP 拒绝重复或类型不符的响应编号，握手重连被拒后重新认证', async () => {
  for (const mode of ['duplicate', 'wrong-type', 'reconnect']) {
    mcp.resetMcpSessions();
    let handshakes = 0, writes = 0;
    const fetchImpl = async (_url, init) => {
      const { method, id } = JSON.parse(init.body);
      if (method === 'initialize') {
        assert.equal(init.headers['mcp-session-id'], undefined);
        if (++handshakes === 1 && mode === 'reconnect') return new Response(null, { status: 503 });
        return jsonRpc(id, { protocolVersion: mcp.MCP_PROTOCOL_VERSION }, { 'mcp-session-id': 'fixture-' + handshakes });
      }
      if (method === 'notifications/initialized') return new Response(null, { status: mode === 'reconnect' && handshakes === 2 ? 403 : 202 });
      writes++;
      if (mode === 'reconnect') return jsonRpc(id, { content: [{ type: 'text', text: 'OK' }] });
      const item = { jsonrpc: '2.0', id, result: { content: [] } };
      return Response.json(mode === 'duplicate' ? [item, item] : { ...item, id: String(id) });
    };
    const submit = () => mcp.callMcpTool(serverConfig({ allowWrite: true }), 'submit', {}, { fetchImpl, retry: false });
    await assert.rejects(submit(), e => e.code === (mode === 'reconnect' ? 'MCP_AUTH' : 'MCP_INVALID_REPLY'));
    if (mode === 'reconnect') {
      assert.equal(writes, 0);
      assert.equal((await submit()).text, 'OK');
      assert.equal(handshakes, 3);
    }
    assert.equal(writes, 1);
  }
});
