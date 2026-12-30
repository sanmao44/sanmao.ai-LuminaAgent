import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createTsRequire } from './ts-require.mjs';

const dataDir = await mkdtemp(path.join(tmpdir(), 'sanmao-connect-'));
process.env.SANMAO_DATA_DIR = process.env.SANMAO_PROVIDER_CONFIG_DIR = dataDir;
process.env.SANMAO_NETWORK_MODE = 'local';
delete process.env.SANMAO_ADMIN_PASSWORD;
after(() => rm(dataDir, { recursive: true, force: true }));

const key = () => randomBytes(32).toString('hex');
const server = { id: 'notes', name: 'Notes', transport: 'http', enabled: true, allowWrite: true,
  url: 'https://invalid.test/notes', headers: { 'X-Private': 'fake-fixture-value' }, enabledTools: ['lookup', 'write'] };
const servers = [server, { ...server, id: 'private', enabled: false }, { ...server, id: 'viewer', allowWrite: false }];
const tools = ['lookup', 'write', 'hidden'].map(name => ({ name, description: name + ' fake-fixture-value',
  annotations: { readOnlyHint: name === 'lookup' }, inputSchema: { type: 'object', properties: { title: { type: 'string' } } } }));
const calls = [];
let duringDiscovery;
const model = (kind, id, capabilities = []) => ({ kind, id, rawId: id, displayName: id, providerId: 'studio', providerName: 'Studio',
  enabled: true, published: true, capabilities });
const state = { settings: { agentModelId: 'another' }, providers: [{ id: 'studio', modelLibraryEnabled: true }], models: [
  model('chat', 'custom'), model('chat', 'another'), model('chat', 'jev-1.14'), model('image', 'photo', ['generate', 'edit']),
  model('video', 'clip', ['video-generate']), model('audio', 'voice', ['speech']), model('audio', 'music', ['music']),
  { ...model('image', 'draft', ['generate']), published: false }, { ...model('chat', 'disabled'), enabled: false },
  { ...model('chat', 'unlinked'), providerId: 'removed' },
] };
const pins = { chat: 'custom', image: 'photo', video: 'clip', audio: 'off' };
const chats = [], videos = [], speeches = [];
let runtimeId;
const load = createTsRequire(process.cwd(), {
  '@/lib/mcp/store': { listMcpServers: () => servers },
  '@/lib/mcp/client': {
    listMcpServerTools: async (target, options) => { await duringDiscovery?.(target, options); return tools; },
    callMcpTool: async (target, name, args) => {
      calls.push({ server: target.id, name, args });
      return { text: 'ok fake-fixture-value', isError: false };
    },
  },
  '@/lib/repositories/provider-config-repository': { providerConfigRepository: { getPublicState: async () => state } },
  '@/lib/store': {
    patchSettings: async patch => Object.assign(state.settings, patch),
    getRuntimeModel: async id => ({ model: state.models.find(item => item.id === (runtimeId ?? id)) }),
  },
  '@/lib/runtime-operation': { beginRuntimeRequest: async () => async () => {}, RuntimeDrainingError: class extends Error {} },
  './agent-composition': { createAgentApplicationComposition: () => ({
    invokeSpecificChatModel: async (selected, body) => {
      chats.push({ id: selected.model.id, body });
      return { choices: [{ message: { content: 'hello' } }] };
    },
  }) },
  '@/apps/worker/task-entry': { runVideoGeneration: async input => { videos.push(input); return { id: 'v1', status: 'queued' }; } },
  '@/apps/api/audio-synthesis-composition': { synthesizeCanvasNarration: async input => {
    speeches.push(input); return { data: new Uint8Array(), modelName: 'Voice', storageUrl: '/api/storage/audio?name=a.mp3', contentType: 'audio/mpeg' };
  } },
  '@/lib/generation-log': { startGenerationLog: async () => 'test', finishGenerationLog: async () => {},
    listGenerationLogsPage: async (limit, offset) => ({ limit, offset, hasMore: true, logs: [
      { id: 'private-log', mode: 'llm', prompt: 'private text' },
      { id: 'img1', mode: 'generate', prompt: 'private text', imageUrls: ['/api/storage/file?name=test.png&extra=private', 'https://invalid.test/result'] },
    ] }),
  },
});
const route = load('./app/api/agent-connect/access/route');
const { createAgentConnectAccess } = load('@/apps/api/agent-connect-access');
const { resolveConnectModel } = load('@/apps/api/agent-connect-models');
const { setToolApprovalPolicy } = load('@/lib/agent/approval');
const origin = 'http://127.0.0.1:3210';
const endpoint = origin + '/api/agent-connect/access';
const request = (url, method, headers, body) => new Request(url, { method,
  headers: { 'content-type': 'application/json', ...headers }, body: method === 'GET' ? undefined : JSON.stringify(body) });
const browser = (body, query = '', extra = {}) => {
  const method = body ? 'PATCH' : 'GET';
  return route[method](request(endpoint + query, method, { 'sec-fetch-site': 'same-origin', origin, ...extra }, body));
};
const agent = (secret, body, extra = {}) => route.POST(request(endpoint, 'POST', { authorization: 'Bearer ' + secret, ...extra }, body));
const apply = { action: 'request', client: 'Test MCP' };
const invoke = (tool, serverId = 'notes') => ({ action: 'call', serverId, tool, arguments: { title: 'demo' } });
const revoke = requestId => browser({ action: 'revoke', requestId });
async function approve(code, options = {}) {
  const { connections, services } = await (await browser()).json();
  const { requestId } = connections.find(item => item.code === code);
  const decision = { action: 'approve', requestId, mode: 'read', minutes: 60, mediaModels: false, history: false, chat: false,
    services: services.map(({ id, revision }) => ({ id, revision })), ...options };
  const response = await browser(decision);
  assert.equal(response.status, 200);
  return decision;
}

test('management requires the local same-origin admin; the stdio channel cannot authorize itself', async () => {
  const secret = key();
  assert.equal((await browser(null, '', { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await browser(null, '', { 'x-forwarded-for': '192.0.2.1' })).status, 403);
  assert.equal((await browser(null, '', { host: 'example.test' })).status, 403);
  assert.equal((await browser(pins, '?view=models', { origin: 'http://localhost:3000' })).status, 403);
  process.env.SANMAO_NETWORK_MODE = 'lan';
  try { assert.equal((await browser()).status, 403); } finally { process.env.SANMAO_NETWORK_MODE = 'local'; }
  assert.equal((await agent(secret, apply, { origin })).status, 403);
  assert.equal((await agent(secret, { ...apply, mode: 'full' })).status, 400);
  assert.equal((await agent(secret, { action: 'approve' })).status, 400);
  assert.equal((await agent(secret, { action: 'call', payload: 'x'.repeat(132000) })).status, 413);
  assert.equal((await agent(secret, invoke('lookup'))).status, 403);
  const pending = await (await agent(secret, apply)).json();
  assert.match(pending.code, /^[A-F0-9]{8}$/u);
  assert.equal(pending.requestId, undefined);
  const settings = await (await browser()).json();
  assert.deepEqual(settings.services.map(item => item.id), ['notes', 'viewer']);
  assert.ok(!JSON.stringify(settings).includes(secret));
  assert.doesNotMatch(JSON.stringify(settings), /fake-fixture|invalid\.test/u);
  assert.equal((await agent(secret, { action: 'models' })).status, 403);
  const decision = await approve(pending.code);
  assert.equal((await agent(secret, decision)).status, 400);
  assert.equal((await browser({ ...decision, mode: 'full' })).status, 409);
  const same = await (await agent(secret, { ...apply, client: 'Other' })).json();
  assert.equal(same.mode, 'read');
  assert.equal(same.code, pending.code);
  assert.equal((await agent(key(), invoke('lookup'))).status, 403);
  assert.equal((await agent(secret, { action: 'history' })).status, 403);
  assert.equal((await agent(secret, { action: 'chat', prompt: 'hello' })).status, 403);
  const list = await (await agent(secret, { action: 'list', serverId: 'notes' })).json();
  assert.deepEqual(list.tools.map(item => item.name), ['lookup']);
  assert.doesNotMatch(JSON.stringify(list), /fake-fixture/u);
  assert.equal((await agent(secret, invoke('write'))).status, 403);
  assert.equal((await agent(secret, invoke('lookup', 'private'))).status, 403);
  const result = await (await agent(secret, invoke('lookup'))).json();
  assert.equal(result.result, 'ok ***', JSON.stringify(result));
  assert.deepEqual(calls.map(item => item.name), ['lookup']);
  await revoke(decision.requestId);
  assert.equal((await agent(secret, invoke('lookup'))).status, 403);
});

test('full access still respects server restrictions, tool blocks, configuration revisions and revocation during discovery', async () => {
  const secret = key();
  const { code } = await (await agent(secret, apply)).json();
  const { requestId } = await approve(code, { mode: 'full' });
  const before = calls.length;
  assert.equal((await agent(secret, invoke('write'))).status, 200);
  assert.equal((await agent(secret, invoke('write', 'viewer'))).status, 403);
  assert.equal((await agent(secret, invoke('hidden'))).status, 403);
  setToolApprovalPolicy('mcp:notes:write', 'block');
  try {
    assert.equal((await agent(secret, invoke('write'))).status, 403);
    const list = await (await agent(secret, { action: 'list', serverId: 'notes' })).json();
    assert.deepEqual(list.tools.map(item => item.name), ['lookup']);
  } finally { setToolApprovalPolicy('mcp:notes:write', 'ask'); }
  server.name = 'Changed';
  try { assert.equal((await agent(secret, invoke('write'))).status, 403); } finally { server.name = 'Notes'; }
  duringDiscovery = () => revoke(requestId);
  try { assert.equal((await agent(secret, invoke('write'))).status, 403); } finally { duringDiscovery = undefined; }
  assert.equal(calls.length, before + 1);
});

test('global tool search applies authorization before discovery and searches only redacted, callable results', async t => {
  const secret = key();
  const { code } = await (await agent(secret, apply)).json();
  const { requestId } = await approve(code, { mode: 'full' });
  const visits = [];
  const search = (query, extra) => agent(secret, { action: 'list', query, ...extra });
  t.after(async () => { duringDiscovery = undefined; await revoke(requestId); });
  duringDiscovery = (target, options) => visits.push([target.id, options.retry]);
  await search('   ');
  assert.deepEqual(visits, []);
  const all = await (await search('LOOKUP')).json();
  assert.deepEqual(visits, [['notes', false], ['viewer', false]]);
  assert.deepEqual(all.tools.map(tool => tool.serverId), ['notes', 'viewer']);
  assert.ok(all.untrusted && all.tools.every(tool => tool.readOnly && tool.inputSchema.properties.title));
  assert.doesNotMatch(JSON.stringify(all), /fake-fixture|private/);
  assert.equal((await (await search('viewer lookup')).json()).total, 1);
  assert.equal((await (await search('fake-fixture')).json()).total, 0);
  assert.equal((await (await search('hidden')).json()).total, 0);
  assert.deepEqual((await (await search('write')).json()).tools.map(tool => tool.serverId), ['notes']);
  setToolApprovalPolicy('mcp:notes:write', 'block');
  try { assert.equal((await (await search('write')).json()).total, 0); }
  finally { setToolApprovalPolicy('mcp:notes:write', 'ask'); }
  duringDiscovery = target => { if (target.id === 'viewer') throw new Error('private failure'); };
  const partial = await (await search('lookup')).json();
  assert.deepEqual(partial.unavailableServerIds, ['viewer']);
  assert.deepEqual(partial.tools.map(tool => tool.serverId), ['notes']);
  assert.doesNotMatch(JSON.stringify(partial), /private failure/);
  assert.equal((await search('lookup', { serverId: 'viewer' })).status, 502);
  duringDiscovery = () => { server.name = 'Changed'; };
  try { assert.equal((await search('lookup')).status, 403); } finally { server.name = 'Notes'; }
  duringDiscovery = target => target.id === 'viewer' && revoke(requestId);
  assert.equal((await search('lookup')).status, 403);
});

test('cross-service discovery is bounded, ordered and paginated, and never contacts an ungranted connector', async t => {
  const extra = Array.from({ length: 9 }, (_, i) => ({ ...server, id: 'other-' + i }));
  servers.push(...extra);
  const secret = key();
  const { code } = await (await agent(secret, apply)).json();
  const { services } = await (await browser()).json();
  const granted = services.filter(item => item.id !== 'viewer').map(({ id, revision }) => ({ id, revision }));
  const { requestId } = await approve(code, { services: granted });
  t.after(async () => { duringDiscovery = undefined; servers.splice(-extra.length); await revoke(requestId); });
  let running = 0, max = 0;
  const visited = new Set();
  duringDiscovery = async target => {
    visited.add(target.id);
    max = Math.max(max, ++running);
    await new Promise(resolve => setTimeout(resolve, target.id === 'notes' ? 8 : 1));
    running--;
  };
  const page = async offset => (await agent(secret, { action: 'list', query: 'lookup', offset })).json();
  const first = await page(0);
  assert.equal(first.total, 10);
  assert.equal(first.nextOffset, 8);
  const last = await page(first.nextOffset);
  assert.equal(last.nextOffset, null);
  assert.deepEqual([...first.tools, ...last.tools].map(tool => tool.serverId), granted.map(item => item.id));
  assert.deepEqual([...visited], granted.map(item => item.id));
  assert.ok(max > 1 && max <= 4);
});

test('needs are advisory; only local edits can change active grants, without renewing them', async () => {
  const secret = key();
  const needs = ['chat', 'mcpWrite'];
  for (const invalid of [[], ['all'], ['chat', 'approve'], ['mcpRead', 'mcpWrite', ...needs, ...needs]]) {
    assert.equal((await agent(secret, { ...apply, needs: invalid })).status, 400);
  }
  const request = await (await agent(secret, { ...apply, needs: [...needs, 'chat'] })).json();
  async function row() {
    return (await (await browser()).json()).connections.find(item => item.code === request.code);
  }
  const pending = await row();
  assert.deepEqual(pending.needs, needs);
  assert.equal(pending.state, 'pending');
  const change = { action: 'update', requestId: pending.requestId, mode: 'read', chat: false, mediaModels: true,
    history: false, services: [], revision: pending.revision };
  assert.equal((await browser(change)).status, 409);
  const approval = await approve(request.code, { history: true, services: [] });
  const prior = await row();
  assert.equal(prior.needs, undefined);
  assert.equal(prior.history, true);
  assert.equal(prior.chat, false);
  const repeat = await (await agent(secret, { ...apply, client: 'Other', needs: ['mediaModels'] })).json();
  assert.equal(repeat.code, request.code);
  assert.equal(repeat.mediaModels, false);
  assert.equal(repeat.expiresAt, prior.expiresAt);
  assert.equal(repeat.revision, undefined);
  assert.equal(repeat.requestId, undefined);
  assert.deepEqual((await row()).needs, ['mediaModels']);
  assert.equal((await row()).client, apply.client);
  assert.match((await (await agent(secret, { action: 'models' })).json()).next, /调整权限/);
  const update = { ...change, revision: prior.revision };
  assert.equal((await agent(secret, update)).status, 400);
  assert.equal((await browser(update, '', { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await browser({ ...update, minutes: 480 })).status, 400);
  assert.equal((await browser({ ...update, mediaModels: false })).status, 400);
  assert.equal((await browser({ ...update, services: [{ id: 'notes', revision: '0'.repeat(64) }] })).status, 409);
  assert.equal((await browser(update)).status, 200);
  const edited = await row();
  assert.equal(edited.requestId, approval.requestId);
  assert.equal(edited.code, request.code);
  assert.equal(edited.expiresAt, prior.expiresAt);
  assert.equal(edited.needs, undefined);
  assert.equal(edited.mediaModels, true);
  assert.equal(edited.history, false);
  assert.equal((await browser({ ...update, chat: true })).status, 409);
  assert.equal((await agent(secret, { action: 'history' })).status, 403);
  assert.ok((await (await agent(secret, { action: 'models' })).json()).models.length);
  assert.equal((await revoke(approval.requestId)).status, 200);
  assert.equal((await browser({ ...update, revision: edited.revision })).status, 409);
});

test('changing to read only during discovery invalidates an earlier full-access call without losing the connection', async () => {
  const secret = key();
  const { code } = await (await agent(secret, apply)).json();
  const { requestId, services } = await approve(code, { mode: 'full' });
  const active = (await (await browser()).json()).connections.find(item => item.code === code);
  const before = calls.length;
  duringDiscovery = async () => {
    const response = await browser({ action: 'update', requestId, revision: active.revision, services,
      mode: 'read', chat: false, mediaModels: false, history: false });
    assert.equal(response.status, 200);
  };
  try { assert.equal((await agent(secret, invoke('write'))).status, 403); } finally { duringDiscovery = undefined; }
  assert.equal(calls.length, before);
  assert.equal((await agent(secret, invoke('write'))).status, 403);
  assert.equal((await agent(secret, invoke('lookup'))).status, 200);
  assert.equal(calls.length, before + 1);
  await revoke(requestId);
});

test('pairing expires without renewal; changes to filesystem write roots invalidate both pending and active grants', async () => {
  let time = Date.now(), roots = [];
  const access = createAgentConnectAccess({ now: () => time, servers: () => [{ ...server, catalogId: 'filesystem' }], writeRoots: () => roots });
  const secret = key();
  await access.request(secret, 'Fixture');
  const pending = await access.settings();
  const { requestId } = pending.connections.find(item => item.client === 'Fixture');
  const decision = { action: 'approve', mode: 'full', mediaModels: false, history: false, chat: false, minutes: 60, requestId, services: pending.services };
  roots = ['demo'];
  await assert.rejects(access.decide(decision), { status: 409 });
  time += 300000;
  await assert.rejects(access.decide(decision), { status: 409 });
  assert.equal((await access.status(secret)).state, 'unpaired');
  await access.request(secret, 'Fixture');
  const renewed = await access.settings();
  await access.decide({ ...decision, requestId: renewed.connections[0].requestId, services: renewed.services });
  assert.equal((await access.require(secret)).servers.length, 1);
  roots = [];
  assert.equal((await access.require(secret)).servers.length, 0);
  time += 3599999;
  const active = (await access.settings()).connections[0];
  const update = { action: 'update', requestId: active.requestId, revision: active.revision, mode: 'read', mediaModels: true,
    history: false, chat: false, services: [] };
  await access.decide(update);
  assert.equal((await access.status(secret)).expiresAt, active.expiresAt);
  await access.request(secret, 'Fixture', ['chat']);
  time++;
  await assert.rejects(access.require(secret), { status: 403 });
  await assert.rejects(access.decide({ ...update, revision: active.revision + 1 }), { status: 409 });
});

test('directory-scoped access performs real text edits only with explicit write permission and stops on root change', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'sanmao-connect-edit-'));
  const { addFilesystemRoot, setFilesystemRootWrite, removeFilesystemRoot } = load('@/lib/mcp/filesystem-roots');
  t.after(async () => {
    servers.pop(); tools.pop(); removeFilesystemRoot(dir);
    await rm(dir, { recursive: true, force: true });
  });
  servers.push({ id: 'fs', name: 'Files', catalogId: 'filesystem', transport: 'stdio', enabled: true, allowWrite: true });
  tools.push({ name: 'edit_file', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } });
  addFilesystemRoot(dir, { write: true });
  const file = path.join(dir, 'draft.txt');
  await writeFile(file, 'before');
  const edit = (target, dryRun) => ({ action: 'call', serverId: 'fs', tool: 'edit_file', arguments: {
    path: target, edits: [{ oldText: 'before', newText: 'after' }], dryRun,
  } });
  const secret = key();
  const pair = async mode => approve((await (await agent(secret, apply)).json()).code, { mode });
  const read = await pair('read');
  assert.equal((await agent(secret, edit(file, false))).status, 403);
  await revoke(read.requestId);
  const full = await pair('full');
  assert.ok((await agent(secret, edit(path.join(dir, '.env'), false))).status >= 400);
  assert.ok((await agent(secret, edit(path.join(dataDir, 'not-authorized.txt'), false))).status >= 400);
  assert.ok((await agent(secret, edit(file))).status >= 400);
  assert.equal((await agent(secret, edit(file, true))).status, 200);
  assert.equal(await readFile(file, 'utf8'), 'before');
  const applied = await agent(secret, edit(file, false));
  assert.equal(applied.status, 200, await applied.text());
  assert.equal(await readFile(file, 'utf8'), 'after');
  setFilesystemRootWrite(dir, false);
  assert.equal((await agent(secret, edit(file, false))).status, 403);
  await revoke(full.requestId);
});

test('model search ranks exact IDs above fuzzy hits, filters before paging and hides other grants and inactive models', async t => {
  const secret = key();
  const { code } = await (await agent(secret, apply)).json();
  const { requestId } = await approve(code, { services: [], mediaModels: true });
  const additions = Array.from({ length: 23 }, (_, i) => ({ ...model('image', 'art-' + i, ['edit']), displayName: '海报 Art ' + i }));
  additions.push(model('image', 'art', ['edit']));
  state.models.push(...additions);
  t.after(async () => { state.models.splice(-additions.length); await revoke(requestId); });
  const search = async filters => (await agent(secret, { action: 'models', ...filters })).json();
  const results = await search({ kind: 'image', capability: 'EDIT', query: 'ＡＲＴ' });
  assert.equal(results.total, 24);
  assert.equal(results.models[0].id, 'art');
  assert.equal(results.nextOffset, 20);
  const last = await search({ query: 'art', offset: results.nextOffset });
  assert.equal(last.models.length, 4);
  assert.equal(last.nextOffset, null);
  assert.equal((await search({ query: '海报 art', limit: 1 })).nextOffset, 1);
  assert.equal((await search({})).models.length, 27);
  assert.equal((await search({ query: 'draft' })).total, 0);
  assert.equal((await search({ query: 'custom' })).total, 0);
  assert.match((await search({ kind: 'chat' })).next, /调整权限/);
  assert.doesNotMatch(JSON.stringify(results), /providerName|Studio|custom|draft/);
  for (const invalid of [{ kind: 'all' }, { limit: 51 }, { offset: -1 }, { capability: '' }]) {
    assert.equal((await agent(secret, { action: 'models', ...invalid })).status, 400);
  }
});

test('custom selections only accept published models of the right kind and do not change studio defaults', async () => {
  const query = '?view=models';
  const { selection, options } = await (await browser(undefined, query)).json();
  assert.deepEqual(selection, { chat: 'auto', image: 'auto', video: 'auto', audio: 'auto' });
  assert.deepEqual(options.map(item => item.id), ['custom', 'another', 'photo', 'clip', 'voice']);
  for (const chat of ['photo', 'disabled', 'jev-1.14', 'unlinked']) {
    assert.equal((await browser({ ...pins, chat }, query)).status, 400);
  }
  assert.equal((await browser(pins, query)).status, 200);
  assert.deepEqual((await (await browser(undefined, query)).json()).selection, pins);
  assert.equal(state.settings.agentModelId, 'another');
  assert.deepEqual(await resolveConnectModel('image', 'auto'), { id: 'photo', exact: true });
  assert.ok((await resolveConnectModel('chat', 'another')).error);
  assert.ok((await resolveConnectModel('audio', 'voice')).error);
  state.models[0].enabled = false;
  try { assert.ok((await resolveConnectModel('chat')).error); } finally { state.models[0].enabled = true; }
});

test('media model selection does not require access to private generation history or other services', async () => {
  await browser(pins, '?view=models');
  const secret = key();
  const { code } = await (await agent(secret, apply)).json();
  const { requestId } = await approve(code, { services: [], mediaModels: true });
  const catalog = await (await agent(secret, { action: 'models' })).json();
  assert.deepEqual(catalog.models.map(item => item.id), ['photo', 'clip']);
  assert.equal((await agent(secret, { action: 'history' })).status, 403);
  assert.equal((await agent(secret, { action: 'chat', prompt: 'test' })).status, 403);
  assert.equal((await agent(secret, invoke('lookup'))).status, 403);
  await revoke(requestId);
});

test('external video and speech routes enforce user choices, but normal platform calls keep their own models', async () => {
  await browser(pins, '?view=models');
  const video = load('./app/api/video/generate/route');
  const speech = load('./app/api/audio/speech/route');
  const marked = { 'x-sanmao-agent-connect': 'stdio' };
  const makeVideo = (model, headers = marked) => video.POST(request(origin + '/api/video/generate', 'POST', headers, { model, input: { prompt: 'demo' } }));
  const speak = (headers = marked) => speech.POST(request(origin + '/api/audio/speech', 'POST', headers, { text: 'demo' }));
  assert.equal((await makeVideo('custom')).status, 403);
  assert.equal((await makeVideo('auto')).status, 202);
  assert.equal((await makeVideo('other', {})).status, 202);
  assert.deepEqual(videos.map(({ modelId, exactModel }) => [modelId, exactModel]), [['clip', true], ['other', undefined]]);
  assert.equal((await speak()).status, 403);
  assert.equal((await speak({})).status, 200);
  await browser({ ...pins, audio: 'voice' }, '?view=models');
  assert.equal((await speak()).status, 200);
  assert.deepEqual(speeches.map(item => item.modelId), [undefined, 'voice']);
});

test('real MCP stdio transport pairs, discovers services, invokes approved tools and chat, and loses access on revoke', async t => {
  await browser(pins, '?view=models');
  const images = [], upstream = [];
  let refreshes = 0;
  const store = load('@/lib/video-task-store');
  // Exercise the real HTTP, worker, task service and repository; only the provider and media IO are fixtures.
  const videoLoad = createTsRequire(process.cwd(), {
    '@/lib/runtime-operation': load('@/lib/runtime-operation'),
    '@/apps/api/agent-connect-models': load('@/apps/api/agent-connect-models'),
    '@/apps/worker/task-entry': { runVideoGeneration: options => videoLoad('./apps/worker/video-task')
      .runVideoGeneration(options, undefined, { emit() {} }) },
    './video-task-store': store,
    './generation-log': load('@/lib/generation-log'),
    './store': { getRuntimeVideoModel: async () => ({ model: state.models.find(item => item.id === 'clip'),
      provider: { id: 'studio', name: 'Studio', platform: 'custom', videoTransport: 'openai-videos' } }) },
    './video-input-media': { prepareVideoInputMedia: async input => input },
    './video-providers': {
      VideoProviderError: class extends Error {},
      submitRemoteVideo: async (_provider, _model, input, key) => {
        upstream.push(key);
        if (input.prompt === 'reject') return { status: 'failed', error: 'private upstream rejection', videos: [] };
        return { status: 'pending', providerTaskId: 'private-upstream', videos: [] };
      },
    },
  });
  const videoRoute = videoLoad('./app/api/video/generate/route');
  const http = createServer(async (req, res) => {
    try {
      if (req.url === '/api/health') return res.end(JSON.stringify({ service: 'sanmao-ai-studio', version: 'test' }));
      if (req.url.startsWith('/api/video/tasks/')) {
        refreshes++;
        return res.end(JSON.stringify({ task: {
          id: req.url.split('/').at(-1), status: 'done', input: { prompt: 'private' }, providerResponse: { detail: 'private' },
          localVideoPaths: ['private'], videoUrls: ['/api/storage/video?name=demo.mp4'],
        } }));
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      if (req.url === '/api/agent-connect/access') {
        const response = await route.POST(request('http://' + req.headers.host + req.url, 'POST', req.headers, body));
        res.writeHead(response.status);
        return res.end(await response.text());
      }
      if (req.url === '/api/video/generate') {
        const response = await videoRoute.POST(request('http://' + req.headers.host + req.url, 'POST', req.headers, body));
        if (body.input.prompt === 'disconnect') return res.destroy();
        res.writeHead(response.status);
        return res.end(await response.text());
      }
      if (req.url === '/api/generate') {
        images.push({ body, source: req.headers['x-sanmao-agent-connect'] });
        return res.end(JSON.stringify({ images: [{ url: '/api/storage/file?name=result.png' }] }));
      }
      res.writeHead(404).end();
    } catch { res.writeHead(500).end(); }
  });
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + http.address().port;
  const client = new Client({ name: 'Test stdio', version: '1.0.0' });
  t.after(async () => { await client.close(); http.close(); http.closeAllConnections(); });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.resolve('scripts/sanmao-agent-mcp-server.mjs')],
    env: { SANMAO_AGENT_URL: url } }));
  const call = async (name, args = {}, error = false) => {
    const reply = await client.callTool({ name, arguments: args });
    const text = reply.content[0].text;
    assert.equal(Boolean(reply.isError), error, name + ': ' + text);
    return error ? text : JSON.parse(text);
  };
  assert.equal((await client.listTools()).tools.length, 11);
  const status = await call('sanmao_platform_status');
  assert.equal(status.connection.state, 'unpaired');
  assert.equal(status.connection.modelPolicy.audio, 'off');
  assert.equal(status.connection.modelPolicy.chat, 'pinned');
  assert.ok(!status.capabilities.includes('文字配音'));
  assert.ok(!JSON.stringify(status).includes('custom'));
  await call('sanmao_chat', { prompt: 'test' }, true);
  await call('sanmao_list_models', {}, true);
  await call('sanmao_generate_image', { prompt: 'demo', referenceImage: 'https://invalid.test/result' }, true);
  await call('sanmao_generate_image', { prompt: 'demo' });
  assert.equal(images[0].body.model, 'auto');
  assert.equal(images[0].source, 'stdio');
  const pending = await call('sanmao_request_access');
  assert.equal(pending.state, 'pending');
  const hinted = await call('sanmao_request_access', { needs: ['mediaModels', 'mcpRead'] });
  assert.equal(hinted.code, pending.code);
  const currentRow = async () => (await (await browser()).json()).connections.find(item => item.code === pending.code);
  assert.deepEqual((await currentRow()).needs, ['mediaModels', 'mcpRead']);
  const { requestId } = await approve(pending.code, { mediaModels: true, history: true, chat: true });
  assert.equal((await call('sanmao_platform_status')).connection.state, 'active');
  const list = await call('sanmao_list_models');
  assert.deepEqual(list.models.map(item => item.id), ['custom', 'photo', 'clip']);
  assert.ok(list.models.every(item => item.pinned));
  const filtered = await call('sanmao_list_models', { kind: 'video', query: 'CLIP', capability: 'video-generate', limit: 1 });
  assert.deepEqual(filtered.models.map(item => item.id), ['clip']);
  assert.equal((await call('sanmao_list_models', { kind: 'chat', query: 'another' })).total, 0);
  const found = await call('sanmao_list_tools', { query: 'lookup' });
  assert.deepEqual(found.tools.map(tool => tool.serverId), ['notes', 'viewer']);
  assert.equal((await call('sanmao_list_tools')).services.length, 2);
  assert.equal((await call('sanmao_list_tools', { serverId: 'notes', query: 'lookup' })).total, 1);
  const toolArgs = { serverId: 'notes', tool: 'lookup', arguments: { title: 'demo' } };
  assert.equal((await call('sanmao_call_tool', toolArgs)).result, 'ok ***');
  await call('sanmao_call_tool', { ...toolArgs, tool: 'write' }, true);
  const page = await call('sanmao_list_generations', { limit: 2 });
  assert.equal(page.nextOffset, 2);
  assert.deepEqual(page.logs[0].urls, [url + '/api/storage/file?name=test.png']);
  assert.doesNotMatch(JSON.stringify(page), /invalid\.test|private/u);
  await call('sanmao_chat', { prompt: 'test', modelId: 'another' }, true);
  runtimeId = 'another';
  try { await call('sanmao_chat', { prompt: 'test' }, true); } finally { runtimeId = undefined; }
  assert.equal((await call('sanmao_chat', { prompt: 'test' })).text, 'hello');
  assert.deepEqual(chats, [{ id: 'custom', body: { messages: [{ role: 'user', content: 'test' }] } }]);
  await call('sanmao_generate_image', { prompt: 'demo', modelId: 'clip' }, true);
  const image = await call('sanmao_generate_image', { prompt: 'demo', modelId: 'photo', referenceImages: [page.logs[0].urls[0]], aspectRatio: '16:9' });
  assert.equal(image.images[0].url, url + '/api/storage/file?name=result.png');
  assert.deepEqual(images[1].body.references, ['/api/storage/file?name=test.png']);
  assert.equal(images[1].body.model, 'photo');
  await call('sanmao_generate_image', { prompt: 'demo', referenceMode: 'reference-generate' }, true);
  await call('sanmao_generate_image', { prompt: 'demo', referenceImage: page.logs[0].urls[0], referenceMode: 'reference-generate' });
  assert.equal(images[2].body.imageOperation, 'reference-generate');
  const submission = await call('sanmao_generate_video', { prompt: 'private', modelId: 'clip' });
  assert.equal(submission.task.modelId, 'clip');
  assert.doesNotMatch(JSON.stringify(submission), /private/u);
  const receipt = { requestId: submission.requestId };
  assert.ok(receipt.requestId);
  const duplicate = await call('sanmao_generate_video', { ...receipt, prompt: 'private', modelId: 'clip' });
  assert.equal(duplicate.task.id, submission.task.id);
  const conflict = await call('sanmao_generate_video', { ...receipt, prompt: 'different' }, true);
  assert.match(conflict, /409/);
  assert.ok(!conflict.includes(submission.task.id));
  assert.equal(upstream.length, 1);
  await call('sanmao_get_video_task', {}, true);
  await call('sanmao_get_video_task', { ...receipt, taskId: 'other' }, true);
  await call('sanmao_get_video_task', { requestId: 'invalid' }, true);
  assert.match(await call('sanmao_get_video_task', { requestId: randomUUID() }, true), /勿自动重发/);
  const lost = JSON.parse(await call('sanmao_generate_video', { prompt: 'disconnect' }, true));
  assert.ok(lost.requestId && !lost.taskId);
  const recovered = await call('sanmao_get_video_task', { requestId: lost.requestId });
  assert.ok(recovered.snapshot && recovered.task.id);
  assert.equal(recovered.task.status, 'pending');
  await store.updateVideoTask(recovered.task.id, { status: 'done', providerResponse: { detail: 'private' },
    videoUrls: ['/api/storage/video?name=safe.mp4&signature=private', 'https://invalid.test/private'] });
  const saved = await call('sanmao_get_video_task', { requestId: lost.requestId });
  assert.deepEqual(saved.task.videoUrls, [url + '/api/storage/video?name=safe.mp4']);
  assert.doesNotMatch(JSON.stringify([lost, recovered, saved]), /requestFingerprint|private|disconnect|idempotencyKey/);
  assert.equal(upstream.length, 2);
  const failed = JSON.parse(await call('sanmao_generate_video', { prompt: 'reject' }, true));
  assert.ok(failed.taskId && failed.requestId);
  assert.doesNotMatch(JSON.stringify(failed), /private/);
  assert.equal((await call('sanmao_get_video_task', { requestId: failed.requestId })).task.id, failed.taskId);
  assert.equal(upstream.length, 3);
  assert.equal(refreshes, 0);
  const task = await call('sanmao_get_video_task', { taskId: submission.task.id });
  assert.deepEqual(task.task.videoUrls, [url + '/api/storage/video?name=demo.mp4']);
  assert.doesNotMatch(JSON.stringify(task), /private/u);
  const active = await call('sanmao_request_access', { needs: ['mcpWrite'] });
  assert.equal(active.mode, 'read');
  assert.match(active.message, /调整权限/);
  const { revision } = await currentRow();
  assert.equal((await browser({ action: 'update', requestId, revision, services: [], mode: 'read',
    chat: false, mediaModels: true, history: false })).status, 200);
  const { connection } = await call('sanmao_platform_status');
  assert.equal(connection.code, pending.code);
  assert.equal(connection.expiresAt, active.expiresAt);
  assert.equal(connection.chat, false);
  assert.equal(connection.history, false);
  assert.match(await call('sanmao_get_video_task', receipt, true), /生成记录/);
  assert.equal(refreshes, 1);
  assert.equal(upstream.length, 3);
  assert.deepEqual(connection.services, []);
  assert.match((await call('sanmao_list_tools')).next, /调整权限/);
  await call('sanmao_chat', { prompt: 'test' }, true);
  await revoke(requestId);
  await call('sanmao_call_tool', toolArgs, true);
  await call('sanmao_chat', { prompt: 'test' }, true);
  assert.equal(chats.length, 1);
});
