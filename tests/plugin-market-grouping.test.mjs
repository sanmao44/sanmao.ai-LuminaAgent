import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const { groupInstalledComponents, groupInstalledSkills } = createTsRequire(process.cwd())('./components/plugin-market-grouping');

function pluginSkill(id, name, options = {}) {
  return {
    id,
    name,
    enabled: options.enabled ?? false,
    pending: options.pending ?? true,
    source: options.source ?? 'zip',
    sourceUrl: options.sourceUrl ?? 'https://github.com/example/remotion-plugin',
    installer: {
      kind: options.installerKind ?? 'import',
      detail: options.detail ?? 'Remotion by HeyGen（codex 插件）',
    },
    ...(options.pluginOrigin ? { pluginOrigin: options.pluginOrigin } : {}),
  };
}

test('skills from one verified plugin origin collapse into one group with accurate per-skill states', () => {
  const base = origin('a', 'Remotion by HeyGen');
  const skills = [
    pluginSkill('captions', 'remotion-captions', { pending: true, pluginOrigin: { ...base, componentId: 'skill:captions' } }),
    pluginSkill('render', 'remotion-render', { pending: false, enabled: true, pluginOrigin: { ...base, componentId: 'skill:render' } }),
    pluginSkill('disabled', 'remotion-disabled', { pending: false, enabled: false, pluginOrigin: { ...base, componentId: 'skill:disabled' } }),
    pluginSkill('command', 'remotion-command', { pluginOrigin: { ...base, componentId: 'command:review' } }),
  ];

  const groups = groupInstalledSkills(skills);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].kind, 'plugin');
  assert.equal(groups[0].name, 'Remotion by HeyGen');
  assert.equal(groups[0].format, 'Codex 插件');
  assert.deepEqual(groups[0].skills.map((skill) => skill.id), ['captions', 'render', 'disabled', 'command']);
  assert.deepEqual(
    { pending: groups[0].pendingCount, enabled: groups[0].enabledCount, disabled: groups[0].disabledCount },
    { pending: 2, enabled: 1, disabled: 1 },
  );
});

test('legacy plugin-looking Skills stay standalone when their source identity is unavailable', () => {
  const skills = [
    pluginSkill('a', 'skill-a'),
    pluginSkill('b', 'skill-b'),
    pluginSkill('c', 'skill-c', { detail: 'Other plugin（codex 插件）' }),
    pluginSkill('d', 'skill-d', { detail: 'Remotion by HeyGen（claude 插件）' }),
  ];

  const groups = groupInstalledSkills(skills);
  assert.equal(groups.length, 4);
  assert.deepEqual(groups.map((group) => group.kind), ['skill', 'skill', 'skill', 'skill']);
});

test('ordinary imports and plugin-like records without a trustworthy package identity stay standalone', () => {
  const skills = [
    pluginSkill('local', 'local-skill', { source: 'local' }),
    pluginSkill('github', 'github-skill', { source: 'github' }),
    pluginSkill('manual', 'manual-skill', { detail: 'ZIP：skills.zip' }),
    pluginSkill('no-source', 'no-source-skill', { sourceUrl: '' }),
    pluginSkill('not-importer', 'not-importer-skill', { installerKind: 'user' }),
  ];

  const groups = groupInstalledSkills(skills);
  assert.equal(groups.length, skills.length);
  assert.ok(groups.every((group) => group.kind === 'skill'));
  assert.deepEqual(groups.map((group) => group.skill.id), skills.map((skill) => skill.id));
});

test('plugin groups merge non-adjacent skills without moving standalone skills', () => {
  const base = origin('a', 'Plugin');
  const skills = [
    pluginSkill('first', 'plugin-first', { pluginOrigin: { ...base, componentId: 'skill:first' } }),
    { id: 'standalone', name: 'Standalone', enabled: true, pending: false, source: 'local' },
    pluginSkill('second', 'plugin-second', { pluginOrigin: { ...base, componentId: 'skill:second' } }),
  ];

  const groups = groupInstalledSkills(skills);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map((group) => group.kind), ['plugin', 'skill']);
  assert.deepEqual(groups[0].skills.map((skill) => skill.id), ['first', 'second']);
  assert.equal(groups[1].skill.id, 'standalone');
});


function origin(key, name = 'Same name', componentId) {
  return { key: key.repeat(64).slice(0, 64), pluginId: 'codex-official:same-name', marketplace: 'codex-official', name, format: 'codex', ...(componentId ? { componentId } : {}) };
}

test('every supported marketplace keeps one plugin card for all of its skills and MCP components', () => {
  const marketplaces = ['codex-official', 'codex-community', 'claude-official', 'doubao-compatible', 'sanmao-mcp'];
  const skills = [];
  const mcpServers = [];

  marketplaces.forEach((marketplace, index) => {
    const key = (index + 1).toString(16).repeat(64);
    const base = { key, pluginId: `${marketplace}:same-name`, marketplace, name: '同名插件', format: 'unknown' };
    skills.push(
      { id: `${marketplace}-skill-a`, name: 'skill A', enabled: true, pending: false, pluginOrigin: { ...base, componentId: 'skill:a' } },
      { id: `${marketplace}-skill-b`, name: 'skill B', enabled: false, pending: false, pluginOrigin: { ...base, componentId: 'skill:b' } },
    );
    mcpServers.push({ id: `${marketplace}-mcp`, name: 'MCP', url: 'https://example.test/mcp', enabled: true, pluginOrigin: { ...base, componentId: 'mcp:docs' } });
  });

  const groups = groupInstalledComponents(skills, mcpServers);
  const plugins = groups.filter((group) => group.kind === 'plugin');

  assert.equal(plugins.length, marketplaces.length, 'same display names from different plugin sources must not merge');
  assert.deepEqual(plugins.map((group) => [group.skills.length, group.mcpServers.length]), marketplaces.map(() => [2, 1]));
  assert.deepEqual(new Set(plugins.map((group) => group.key)).size, marketplaces.length);
  assert.equal(groups.length, marketplaces.length, 'no component from a plugin should leak into standalone rows');
});
test('stable plugin origin groups skills and MCP under one plugin while preserving standalone records', () => {
  const firstOrigin = origin('a', 'Same name');
  const secondOrigin = origin('b', 'Same name');
  const skills = [
    { id: 'review', name: 'review', enabled: true, pending: false, pluginOrigin: { ...firstOrigin, componentId: 'skill:review' } },
    { id: 'other', name: 'other', enabled: true, pending: false, pluginOrigin: { ...secondOrigin, componentId: 'skill:other' } },
    { id: 'manual', name: 'manual', enabled: true, pending: false },
  ];
  const mcpServers = [
    { id: 'docs', name: 'Docs', enabled: false, hasHeaders: false, pluginOrigin: { ...firstOrigin, componentId: 'mcp:docs' } },
    { id: 'personal', name: 'Personal MCP', enabled: true, hasHeaders: true },
  ];
  const groups = groupInstalledComponents(skills, mcpServers);
  const plugins = groups.filter((group) => group.kind === 'plugin');
  assert.equal(plugins.length, 2, 'same display names from distinct sources stay separate');
  assert.deepEqual(plugins.map((group) => [group.name, group.skills.length, group.mcpServers.length]), [['Same name', 1, 1], ['Same name', 1, 0]]);
  assert.deepEqual(groups.filter((group) => group.kind !== 'plugin').map((group) => group.kind), ['skill', 'mcp']);
  assert.equal(plugins[0].disabledMcpCount, 1);
});
