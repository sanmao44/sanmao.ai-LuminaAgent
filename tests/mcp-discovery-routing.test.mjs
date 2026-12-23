import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createTsRequire } from './ts-require.mjs';

const requireTs = createTsRequire(fileURLToPath(new URL('../lib', import.meta.url)));
const { mcpServersForTurn } = requireTs('./mcp/tools');
const { discoverMcpForRequest } = requireTs('./mcp/discovery');

const github = {
  id: 'github-main', name: 'GitHub', catalogId: 'github', enabled: true, allowWrite: false, url: 'https://github.example.test/mcp',
};
const context7 = {
  id: 'context-docs', name: '开发文档', catalogId: 'context7', enabled: true, allowWrite: false, url: 'https://context.example.test/mcp',
};
const windows = {
  id: 'desktop-control', name: 'Windows 桌面控制', catalogId: 'windows-mcp', enabled: true, allowWrite: true, url: 'http://windows.example.test/mcp',
};

test('catalog candidate prefilter discovers only the matching MCP and keeps it executable', async () => {
  const candidates = mcpServersForTurn(
    [github, context7],
    '查看我 GitHub 仓库中的 Issue',
    [],
    { prefilterCatalogCandidates: true },
  );
  const loads = [];
  const result = await discoverMcpForRequest({
    servers: candidates,
    scheduleUpdates: () => {},
    load: async ({ servers }) => {
      loads.push(servers.map((server) => server.id));
      return {
        servers: [],
        tools: [{
          name: 'list_issues',
          description: 'List repository issues',
          mcp: { serverId: 'github-main', serverName: 'GitHub', toolName: 'list_issues', readOnly: true, blocked: false },
        }],
      };
    },
    select: async () => [],
  });

  assert.deepEqual(loads, [['github-main']]);
  assert.deepEqual(result.serverIds, ['github-main']);
  assert.deepEqual(result.unavailable, []);
});

test('explicit local connector priority survives catalog filtering', () => {
  const candidates = mcpServersForTurn(
    [github, context7, windows],
    '查看 GitHub 仓库中的 Issue，然后打开计算器',
    ['desktop-control'],
    { prefilterCatalogCandidates: true },
  );

  assert.deepEqual(candidates.map((server) => server.id), ['github-main', 'desktop-control']);
});

test('unknown MCP intent retains existing discovery fallback', () => {
  const candidates = mcpServersForTurn(
    [github, context7],
    '帮我处理一下这个任务',
    [],
    { prefilterCatalogCandidates: true },
  );

  assert.deepEqual(candidates.map((server) => server.id), ['github-main', 'context-docs']);
});