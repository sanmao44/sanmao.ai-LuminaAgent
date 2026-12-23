import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

function plugin(id = 'deepwiki') {
  return {
    id: `sanmao-mcp:${id}`, name: id, displayName: id, description: '', category: '工具连接器',
    marketplace: 'sanmao-mcp', format: 'mcp', source: { kind: 'url', url: 'https://example.test' },
    capabilities: ['remote-mcp'], supportedCapabilities: ['remote-mcp'], unsupportedCapabilities: [], installable: true,
    connector: { kind: 'mcp-catalog', catalogId: id, transport: 'http', authentication: { required: false } },
  };
}

function connectorApp(entry, overrides = {}) {
  const calls = { connect: [], verify: [] };
  const defaults = {
    findEntry: (id) => id === entry.id ? entry : null,
    connect: async (candidate, token) => { calls.connect.push({ candidate, token }); return { state: 'connected', error: null }; },
    verify: async (input) => { calls.verify.push(input); return { status: 200, body: { ok: true, result: 'live smoke result', durationMs: 27 } }; },
  };
  const run = createTsRequire(process.cwd(), {
    '@/lib/mcp/catalog': { findCatalogEntry: () => entry, isRemoteCatalogEntry: (candidate) => candidate?.transport === 'http' },
    '@/lib/mcp/catalog-remote': { connectRemoteCatalogEntry: defaults.connect },
    '@/apps/api/plugin-marketplace-mcp-application': { testPluginMarketplaceMcpTool: defaults.verify },
  })('./apps/api/plugin-marketplace-connector-application').createPluginMarketplaceConnectorApplication({ ...defaults, ...overrides });
  return { run, calls };
}

test('marketplace connector projection exposes supported MCP, auth instructions and brand-icon proxy', () => {
  const entries = [
    { id: 'github', name: 'GitHub', summary: 'Repo tools', publisher: 'GitHub', homepage: 'https://github.com/github/github-mcp-server', url: 'https://api.githubcopilot.com/mcp/', setup: { requiresAuth: true }, auth: { label: 'PAT', helpUrl: 'https://github.com/settings/tokens' }, transport: 'http' },
    { id: 'context7', name: 'Context7', summary: 'Docs', publisher: 'Upstash', homepage: 'https://github.com/upstash/context7', url: 'https://mcp.context7.com/mcp', setup: { requiresAuth: false }, auth: { label: 'API key', optional: true }, transport: 'http' },
    { id: 'deepwiki', name: 'DeepWiki', summary: 'Wiki', publisher: 'DeepWiki', homepage: 'https://docs.devin.ai/work-with-devin/deepwiki-mcp', url: 'https://mcp.deepwiki.com/mcp', setup: { requiresAuth: false }, auth: { kind: 'none' }, transport: 'http' },
  ];
  const catalog = createTsRequire(process.cwd(), {
    '@/lib/mcp/catalog': { catalogEntryAvailable: () => true, remoteCatalogEntries: () => entries },
    '@/lib/plugins/fetch': {},
  })('./lib/plugins/catalog');
  const projected = catalog.mcpConnectorPluginEntries();
  assert.equal(projected.length, 3);
  assert.deepEqual(projected.map((item) => item.format), ['mcp', 'mcp', 'mcp']);
  assert.ok(projected.every((item) => item.connector?.kind === 'mcp-catalog' && item.iconUrl));
  assert.equal(projected[0].connector.authentication.required, true);
  assert.equal(projected[0].connector.authentication.helpUrl, 'https://github.com/settings/tokens');
  assert.equal(projected[1].connector.authentication.optional, true);
  assert.equal(projected[2].marketplace, 'sanmao-mcp');
});

test('marketplace connector reports verified only after the curated real-tool call succeeds', async () => {
  const entry = { id: 'deepwiki', name: 'DeepWiki', transport: 'http', setup: { requiresAuth: false }, marketplaceVerification: { toolName: 'read_wiki_structure', arguments: { repoName: 'openai/plugins' }, label: 'read public wiki' } };
  const { run, calls } = connectorApp(entry);
  const outcome = await run(plugin(), '');
  assert.equal(outcome.status, 200);
  assert.equal(outcome.body.verification.status, 'verified');
  assert.equal(outcome.body.verification.kind, 'tool-call');
  assert.equal(outcome.body.verification.toolName, 'read_wiki_structure');
  assert.equal(outcome.body.verification.resultPreview, 'live smoke result');
  assert.deepEqual(calls.verify[0], { serverId: 'deepwiki', toolName: 'read_wiki_structure', arguments: { repoName: 'openai/plugins' } });
  assert.deepEqual(outcome.body.installedMcpServers, ['deepwiki']);
});

test('marketplace never labels a handshake as verified and preserves a failed smoke call', async () => {
  const entry = { id: 'deepwiki', name: 'DeepWiki', transport: 'http', setup: { requiresAuth: false }, marketplaceVerification: { toolName: 'read_wiki_structure', arguments: { repoName: 'openai/plugins' }, label: 'read public wiki' } };
  const { run } = connectorApp(entry, { verify: async () => ({ status: 502, body: { ok: false, error: 'upstream unavailable' } }) });
  const failed = await run(plugin(), '');
  assert.equal(failed.body.verification.status, 'connected');
  assert.equal(failed.body.verification.ok, false);
  assert.match(failed.body.verification.message, /真实调用未通过.*upstream unavailable/);

  const noPlan = { id: 'github', name: 'GitHub', transport: 'http', setup: { requiresAuth: true } };
  const noPlanApp = connectorApp(noPlan);
  const connected = await noPlanApp.run(plugin('github'));
  assert.equal(connected.body.verification.status, 'connected');
  assert.equal(connected.body.verification.kind, 'handshake');
  assert.equal(connected.body.verification.ok, true);
  assert.equal(noPlanApp.calls.verify.length, 0);
});

test('marketplace auth failures stop before real calls and unsafe connector entries are refused', async () => {
  const entry = { id: 'github', name: 'GitHub', transport: 'http', setup: { requiresAuth: true }, marketplaceVerification: { toolName: 'get_me', arguments: {}, label: 'read account' } };
  const authApp = connectorApp(entry, { connect: async () => ({ state: 'auth_required', error: 'invalid token' }) });
  const auth = await authApp.run(plugin('github'));
  assert.equal(auth.body.verification.status, 'auth_required');
  assert.equal(authApp.calls.verify.length, 0);

  const invalid = await authApp.run({ ...plugin('github'), connector: { kind: 'mcp-catalog', catalogId: 'github', transport: 'stdio' } });
  assert.equal(invalid.status, 409);
  const longToken = await authApp.run(plugin('github'), 'x'.repeat(4001));
  assert.equal(longToken.status, 400);
  assert.equal(authApp.calls.connect.length, 0, 'the overridden auth connector does not write to the default call log');
});

test('connector icon proxy permits only the fixed GitHub avatar redirect host', async () => {
  const icons = createTsRequire(process.cwd(), {
    '@/lib/mcp/catalog': { catalogEntryAvailable: () => true, remoteCatalogEntries: () => [] },
    '@/lib/plugins/fetch': {},
  })('./lib/plugins/catalog');
  const calls = [];
  const safeFetch = async (url) => {
    calls.push(String(url));
    if (calls.length === 1) return new Response(null, { status: 302, headers: { location: 'https://avatars.githubusercontent.com/u/9919?s=96&v=4' } });
    return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/png' } });
  };
  const safe = await icons.loadOfficialPluginIcon(plugin('github'), safeFetch);
  assert.equal(safe.contentType, 'image/png');
  assert.equal(calls.length, 2);

  const unsafe = await icons.loadOfficialPluginIcon({ ...plugin('github'), id: 'sanmao-mcp:github-unsafe' }, async () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/admin' } }));
  assert.equal(unsafe, null);
});



test('official plugin artwork wins, otherwise a GitHub publisher avatar is used through a pinned redirect', async () => {
  const icons = createTsRequire(process.cwd(), {
    '@/lib/mcp/catalog': { catalogEntryAvailable: () => true, remoteCatalogEntries: () => [] },
    '@/lib/plugins/fetch': {},
  })('./lib/plugins/catalog');
  const calls = [];
  const officialPlugin = {
    ...plugin('manifest-icon'),
    connector: undefined,
    source: { kind: 'github', owner: 'example-org', repo: 'demo', ref: 'main', path: 'plugins/demo', url: 'https://github.com/example-org/demo' },
  };
  const official = await icons.loadOfficialPluginIcon(officialPlugin, async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith('/.claude-plugin/plugin.json')) return Response.json({ interface: { logo: 'assets/logo.png' } });
    if (url.endsWith('/assets/logo.png')) return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/png' } });
    return new Response(null, { status: 404 });
  });
  assert.equal(official.contentType, 'image/png');
  assert.ok(calls.some((url) => url.endsWith('/assets/logo.png')));
  assert.ok(!calls.some((url) => url.includes('example-org.png')));

  const fallbackPlugin = { ...officialPlugin, id: 'sanmao-mcp:owner-avatar-fallback', source: { ...officialPlugin.source, path: 'missing/plugin' } };
  const fallbackCalls = [];
  const fallback = await icons.loadOfficialPluginIcon(fallbackPlugin, async (input) => {
    const url = String(input);
    fallbackCalls.push(url);
    if (url.includes('/.codex-plugin/') || url.includes('/.claude-plugin/') || url.endsWith('/plugin.json')) return new Response(null, { status: 404 });
    if (url === 'https://github.com/example-org.png?size=96') return new Response(null, { status: 302, headers: { location: 'https://avatars.githubusercontent.com/u/12345?s=96' } });
    if (url.startsWith('https://avatars.githubusercontent.com/u/12345')) return new Response(new Uint8Array([4, 5, 6]), { status: 200, headers: { 'content-type': 'image/png' } });
    return new Response(null, { status: 404 });
  });
  assert.equal(fallback.contentType, 'image/png');
  assert.ok(fallbackCalls.includes('https://github.com/example-org.png?size=96'));
  assert.ok(fallbackCalls.some((url) => url.startsWith('https://avatars.githubusercontent.com/u/12345')));

  const blocked = await icons.loadOfficialPluginIcon({ ...fallbackPlugin, id: 'sanmao-mcp:owner-avatar-unsafe' }, async (input) => {
    if (String(input).includes('.png?size=96')) return new Response(null, { status: 302, headers: { location: 'https://evil.example/u/1' } });
    return new Response(null, { status: 404 });
  });
  assert.equal(blocked, null);
});
