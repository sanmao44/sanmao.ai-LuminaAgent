import assert from 'node:assert/strict';
import test from 'node:test';
import { zipSync } from 'fflate';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTsRequire } from './ts-require.mjs';

const normalizePluginEntry = createTsRequire(process.cwd())('./lib/plugins/catalog').normalizePluginEntry;
const calls = { skills: [], mcp: [], mcpOptions: null };
const installer = createTsRequire(process.cwd(), {
  '@/lib/skills': {
    installSkillFromDocument(input) {
      calls.skills.push(input);
      const name = String(input.name || input.text.match(/^name:\s*(.+)$/m)?.[1] || 'fixture-skill').trim();
      return { name };
    },
    isSkillTextPath(value) { return /\.(?:md|txt)$/i.test(value); },
    normalizeSkillFilePath(value) { return String(value).replaceAll('..', '').replace(/^\/+/, ''); },
  },
  '@/lib/mcp/store': {
    upsertMcpServer(input, options) {
      calls.mcp.push(input);
      calls.mcpOptions = options;
      return input;
    },
  },
})('./lib/plugins/installer');

function plugin(source = { kind: 'local' }) {
  return {
    id: 'fixture:plugin', name: 'fixture', displayName: 'Fixture', description: '', category: 'test',
    marketplace: 'doubao-compatible', format: 'portable', source, capabilities: [], supportedCapabilities: [], unsupportedCapabilities: [], installable: true,
  };
}

test('marketplace translations match their exact source text and categories are localized without renaming plugins', () => {
  const translate = createTsRequire(process.cwd())('./lib/plugins/localization').translateMarketplaceDescription;
  const source = 'Enterprise-grade auth, easy to implement. Add login, SSO, MFA, and access control to any app with framework-aware guidance.';
  assert.equal(translate('claude-official:auth0', source), '为应用添加登录、单点登录（SSO）、多因素认证（MFA）和访问控制，并提供适配具体开发框架的实施指引。');
  assert.match(translate('claude-official:auth0', 'Updated description'), /中文翻译待同步/u);
  assert.equal(translate('codex-official:google-calendar', 'Use Google Calendar to summarize a day, check availability, list calendars, and create, update, or delete events directly from task prompts.'), '通过任务指令使用 Google Calendar：总结日程、检查空闲时间、列出日历，并直接创建、更新或删除日历事件。');
  assert.equal(translate('new:plugin', '未提供描述。'), '未提供描述。');

  const item = normalizePluginEntry({ name: 'github', displayName: 'GitHub', category: 'Business & Operations', description: source }, 'codex-official');
  assert.equal(item.name, 'github');
  assert.equal(item.displayName, 'GitHub');
  assert.equal(item.category, '商业与运营');
});

test('Codex community plugin descriptions use exact verified Simplified Chinese translations', () => {
  const translate = createTsRequire(process.cwd())('./lib/plugins/localization').translateMarketplaceDescription;
  const entries = [
    ['codex-community:autodesk-fusion', 'A typed interoperability layer for Autodesk Fusion. Inspect explicit documents, prepare state-bound CAD changes, stage artifacts, prepare reviewed manufacturing candidates, reconcile enterprise data, and submit approved cloud recipes. Starts with an offline synthetic fixture. Real workflows require configured Autodesk providers, scoped authorization and operation-specific live qualification; this plugin does not control physical machines.', '为 Autodesk Fusion 提供带类型约束的互操作能力。可检查明确指定的文档、准备绑定到特定状态的 CAD 修改、暂存产物、准备经审核的制造候选方案、对齐企业数据，并提交已批准的云端配方。默认从离线合成示例开始。真实工作流需配置 Autodesk 服务提供方、限定授权范围，并按具体操作完成线上验证；该插件不会控制实体设备。'],
    ['codex-community:grafana-observability', 'Run five administrator-reviewed Grafana capability packs through bounded tools. Grafana and its datasources remain read-only; the plugin accepts aliases, time windows, and opaque references—not credentials, queries, datasource IDs, or URLs. Pack runs retain only plugin-owned local evidence state.', '通过受限工具运行五组经管理员审核的 Grafana 能力包。Grafana 及其数据源均保持只读；插件仅接收别名、时间范围和不透明引用，不接收凭据、查询语句、数据源 ID 或 URL。每次运行只保留插件自身管理的本地证据状态。'],
    ['codex-community:pcba-engineering', 'Reconcile PCB assembly data, preview bounded changes, and export a traceable offline assembly guide with independent artifact readback. Source and assembly views share the same board geometry. Material readiness and manufacturing authorization remain explicit.', '核对 PCB 组装数据，预览范围受限的变更，并通过独立的产物回读导出可追溯的离线组装指南。原始视图与组装视图共享同一板级几何信息。物料就绪状态和制造授权状态会明确展示。'],
    ['codex-community:physical-engineering', 'Create mechanical CAD studies through separately installed Text-to-CAD. Preserve requirements and failed runs, measure STEP and STL exports with an independent checker, revise the design, and rebuild a source-based handoff. The mechanical-part profile accepts custom single-solid models and declared dimensional, bore, keepout and mass requirements. A sensor plate is a starter; the drone battery tray and bridge are an optional assembly example with specialized checks. Digital geometry checks do not establish strength, manufacture or hardware qualification.', '通过单独安装的文本转 CAD 工具创建机械 CAD 设计研究。保留需求与失败记录，使用独立检查器测量 STEP 和 STL 导出结果，迭代设计并重新生成基于源文件的交付资料。机械零件配置支持自定义单实体模型，并可声明尺寸、孔位、避让区和质量要求。传感器板是入门示例；无人机电池托盘和桥架是可选装配示例，配有专用检查项。几何数字检查不代表强度、可制造性或硬件资格已获验证。'],
    ['codex-community:react-native-to-swiftui', 'A contract-first workflow for bounded React Native and Expo modernization. Inspect only declared source, write a behavioral parity contract, port one explicitly approved slice into a declared SwiftUI target, keep domain logic pure Swift, verify deterministic behavior, and preflight iOS release readiness without promising App Store approval.', '以契约优先的有限范围工作流，逐步现代化 React Native 与 Expo 项目。只检查明确声明的源文件，编写行为一致性契约，将一个明确批准的切片移植到指定的 SwiftUI 目标中，让领域逻辑保持纯 Swift，验证确定性行为，并预检 iOS 发布准备情况；不会承诺 App Store 一定审核通过。'],
    ['codex-community:reviewops-auditor-benchmark', 'Read explicitly declared sanitized local exports, protocols, labels, and pricing snapshots; normalize runs, audit evaluation validity, score fair comparison lanes, and emit shadow-only reference-architecture guidance. Optional static diagnostics remain secondary. This release uses no network, credentials, writeback, or model replay.', '读取明确声明且已脱敏的本地导出文件、协议、标签和定价快照；统一规范化运行记录，审核评估有效性，为公平比较通道评分，并输出仅用于影子评估的参考架构建议。可选静态诊断仅作辅助。本版本不联网、不使用凭据、不回写数据，也不重放模型。'],
  ];
  for (const [id, source, expected] of entries) assert.equal(translate(id, source), expected, id);
});

test('marketplace normalization pins immutable commit and resolves Claude local sources through their real homepage', () => {
  const pinned = normalizePluginEntry({
    name: 'qodo',
    source: { source: 'git-subdir', url: 'https://github.com/qodo-ai/qodo-skills.git', path: 'codex-packages/qodo', ref: 'main', sha: 'a'.repeat(40) },
    policy: { authentication: 'ON_INSTALL' },
  }, 'codex-official');
  assert.equal(pinned.source.owner, 'qodo-ai');
  assert.equal(pinned.source.repo, 'qodo-skills');
  assert.equal(pinned.source.path, 'codex-packages/qodo');
  assert.equal(pinned.source.ref, 'main');
  assert.equal(pinned.source.sha, 'a'.repeat(40));
  assert.equal(pinned.installable, true);
  assert.equal(pinned.authenticationRequired, true);
  assert.deepEqual(pinned.capabilities, []); // Don't guess that every GitHub plugin is a Skill.

  const relative = normalizePluginEntry({
    name: 'agent-sdk-dev',
    source: './plugins/agent-sdk-dev',
    homepage: 'https://github.com/anthropics/claude-plugins-public/tree/main/plugins/agent-sdk-dev',
  }, 'claude-official');
  assert.equal(relative.source.owner, 'anthropics');
  assert.equal(relative.source.repo, 'claude-plugins-public');
  assert.equal(relative.source.path, 'plugins/agent-sdk-dev');
  assert.equal(relative.source.ref, 'main');
});

test('portable plugin ZIP imports Skills pending approval, keeps Remote MCP disabled, and never copies package credentials', async () => {
  calls.skills.length = 0;
  calls.mcp.length = 0;
  calls.mcpOptions = null;
  const archive = zipSync({
    'plugin.json': Buffer.from(JSON.stringify({
      name: 'portable-demo',
      skills: ['skills/demo'],
      hooks: { SessionStart: [{ command: 'do-not-run' }] },
      mcpServers: {
        docs: { url: 'https://mcp.example.test/mcp', headers: { Authorization: 'Bearer fixture-secret' }, oauth: true },
        local: { command: 'node', args: ['server.js'] },
        private: { url: 'https://127.0.0.1/mcp' },
      },
    })),
    'skills/demo/SKILL.md': Buffer.from('---\nname: demo-skill\ndescription: fixture skill\n---\n\n# Test\n'),
    'skills/demo/references/guide.md': Buffer.from('safe reference'),
  });
  const result = await installer.installPluginArchive(plugin(), archive, { allowSkillOnly: true });
  assert.deepEqual(result.installedSkills, ['demo-skill']);
  assert.equal(calls.skills[0].pending, true);
  assert.equal(calls.skills[0].installer.kind, 'import');
  assert.deepEqual(result.installedMcpServers, ['Fixture · docs']);
  assert.equal(calls.mcp.length, 1);
  assert.equal(calls.mcp[0].enabled, false);
  assert.equal(calls.mcp[0].allowWrite, false);
  assert.equal(calls.mcp[0].networkPolicy, 'public-https-only');
  assert.deepEqual(calls.mcpOptions, { allowPublicRemote: true }, 'only the plugin installer can enable pinned-public-DNS policy');
  assert.equal('headers' in calls.mcp[0], false);
  assert.ok(result.warnings.some((warning) => /交互式 OAuth/.test(warning)));
  assert.ok(result.skipped.some((item) => item.component === 'hooks'));
  assert.ok(result.skipped.some((item) => item.component === 'local-runtime'));
  assert.deepEqual(result.plugin.supportedCapabilities, ['skills', 'remote-mcp']);
  assert.equal(result.plugin.format, 'portable');
});

test('plugin import recognizes the official DeepWiki endpoint and applies its platform-owned read-only allowlist', async () => {
  calls.mcp.length = 0;
  const archive = zipSync({
    'plugin.json': Buffer.from(JSON.stringify({
      name: 'deepwiki-wrapper',
      mcpServers: { deepwiki: { url: 'https://mcp.deepwiki.com/mcp' } },
    })),
  });
  const result = await installer.installPluginArchive(plugin(), archive, { allowSkillOnly: true });
  assert.deepEqual(result.installedMcpServers, ['Fixture · deepwiki']);
  assert.equal(calls.mcp[0].catalogId, 'deepwiki');
  assert.equal(calls.mcp[0].networkPolicy, 'public-https-only');
  assert.deepEqual(calls.mcpOptions, { allowPublicRemote: true, allowCatalogId: true });
});

test('Claude and Codex plugin manifests are recognized without executing their local runtime', () => {
  const claude = zipSync({
    'repo/plugins/demo/.claude-plugin/plugin.json': Buffer.from(JSON.stringify({ name: 'demo' })),
    'repo/plugins/demo/commands/start.md': Buffer.from('command instruction'),
    'repo/plugins/demo/hooks/hooks.json': Buffer.from('{}'),
  });
  const inspected = installer.inspectPluginArchive(claude, { kind: 'github', owner: 'org', repo: 'repo', path: 'plugins/demo' });
  assert.equal(inspected.manifestFormat, 'claude');
  assert.equal(inspected.root, 'plugins/demo');

  const codex = zipSync({
    'repo/plugins/demo/.codex-plugin/plugin.json': Buffer.from(JSON.stringify({ name: 'demo' })),
  });
  assert.equal(installer.inspectPluginArchive(codex, { kind: 'github', owner: 'org', repo: 'repo', path: 'plugins/demo' }).manifestFormat, 'codex');
});

test('Claude slash commands are imported as reviewable Skill prompts with explicit triggers', async () => {
  calls.skills.length = 0;
  const archive = zipSync({
    'repo/plugins/demo/.claude-plugin/plugin.json': Buffer.from(JSON.stringify({ name: 'demo', commands: './commands' })),
    'repo/plugins/demo/commands/review.md': Buffer.from('---\ndescription: Review code\nargument-hint: <file-or-diff>\nallowed-tools: Bash\n---\n\nReview the supplied diff and report actionable issues. $ARGUMENTS\n'),
  });
  const result = await installer.installPluginArchive(plugin({ kind: 'github', owner: 'org', repo: 'repo', path: 'plugins/demo' }), archive);

  assert.equal(result.installedCommands.length, 1);
  assert.deepEqual(result.installedCommands[0], { name: 'Fixture · review', trigger: '/demo:review' });
  assert.equal(calls.skills[0].pending, true);
  assert.equal(calls.skills[0].tags[0], '/demo:review');
  assert.ok(calls.skills[0].tags.includes('test'));
  assert.match(calls.skills[0].text, /Review the supplied diff/);
  assert.match(calls.skills[0].text, /\$ARGUMENTS/);
  assert.doesNotMatch(calls.skills[0].text, /allowed-tools:\s*Bash/);
  assert.ok(result.plugin.supportedCapabilities.includes('commands'));
  assert.ok(!result.plugin.unsupportedCapabilities.includes('commands'));
});

test('GitHub subdirectory installs use one tree request and fetch only selected regular files', async () => {
  calls.skills.length = 0;
  const originals = { fetch: globalThis.fetch };
  const requested = [];
  const bodies = new Map([
    ['https://raw.githubusercontent.com/org/repo/main/plugins/demo/.claude-plugin/plugin.json', JSON.stringify({ name: 'api-demo' })],
    ['https://raw.githubusercontent.com/org/repo/main/plugins/demo/SKILL.md', '---\nname: api-skill\ndescription: fixture\n---\n\n# API skill\n'],
  ]);
  globalThis.fetch = async (input) => {
    const url = String(input);
    requested.push(url);
    if (url === 'https://api.github.com/repos/org/repo/git/trees/main?recursive=1') {
      return new Response(JSON.stringify({ tree: [
        { type: 'blob', mode: '100644', path: 'plugins/demo/.claude-plugin/plugin.json', size: Buffer.byteLength(bodies.get('https://raw.githubusercontent.com/org/repo/main/plugins/demo/.claude-plugin/plugin.json')) },
        { type: 'blob', mode: '100644', path: 'plugins/demo/SKILL.md', size: Buffer.byteLength(bodies.get('https://raw.githubusercontent.com/org/repo/main/plugins/demo/SKILL.md')) },
        { type: 'blob', mode: '120000', path: 'plugins/demo/escape', size: 18 },
        { type: 'blob', mode: '100644', path: 'plugins/other/SKILL.md', size: 20 },
      ] }), { headers: { 'content-type': 'application/json' } });
    }
    const body = bodies.get(url);
    if (body) return new Response(body);
    throw new Error(`unexpected fetch: ${url}`);
  };
  try {
    const result = await installer.installPluginFromCatalogEntry(plugin({ kind: 'github', owner: 'org', repo: 'repo', path: 'plugins/demo', ref: 'main' }));
    assert.deepEqual(result.installedSkills, ['api-skill']);
    assert.equal(requested.some((url) => url.includes('codeload.github.com')), false);
    assert.equal(requested.some((url) => url.endsWith('/plugins/demo/escape')), false);
    assert.equal(requested.some((url) => url.endsWith('/plugins/other/SKILL.md')), false);
    assert.equal(requested.length, 3);
  } finally {
    globalThis.fetch = originals.fetch;
  }
});

test('GitHub API 403 falls back to jsDelivr for the selected plugin directory', async () => {
  calls.skills.length = 0;
  const originals = { fetch: globalThis.fetch };
  const requested = [];
  const files = [
    ['plugins/demo/plugin.json', JSON.stringify({ name: 'doubao-demo' })],
    ['plugins/demo/skills/brief/SKILL.md', '---\nname: imported-brief\ndescription: fixture\n---\n\n# Make a brief\n'],
    ['plugins/unselected/SKILL.md', 'must not download'],
  ];
  const sizes = Object.fromEntries(files.map(([name, body]) => [name, Buffer.byteLength(body)]));
  globalThis.fetch = async (input) => {
    const url = String(input);
    requested.push(url);
    if (url === 'https://api.github.com/repos/fallback-org/fallback-repo/git/trees/main?recursive=1') return new Response('rate limit', { status: 403 });
    if (url === 'https://data.jsdelivr.com/v1/package/gh/fallback-org/fallback-repo@main/flat') {
      return new Response(JSON.stringify({ files: files.map(([name]) => ({ name: `/${name}`, size: sizes[name] })) }));
    }
    const found = files.find(([name]) => url === `https://raw.githubusercontent.com/fallback-org/fallback-repo/main/${name}`);
    if (found) return new Response(found[1]);
    throw new Error(`unexpected fetch: ${url}`);
  };
  try {
    const result = await installer.installPluginFromCatalogEntry(plugin({ kind: 'github', owner: 'fallback-org', repo: 'fallback-repo', path: 'plugins/demo', ref: 'main' }));
    assert.deepEqual(result.installedSkills, ['imported-brief']);
    assert.ok(requested.includes('https://data.jsdelivr.com/v1/package/gh/fallback-org/fallback-repo@main/flat'));
    assert.equal(requested.some((url) => url.endsWith('/plugins/unselected/SKILL.md')), false);
  } finally {
    globalThis.fetch = originals.fetch;
  }
});


test('incomplete jsDelivr inventories are not cached and omitted GitHub plugin subtrees use targeted reads', async () => {
  calls.skills.length = 0;
  const originals = { fetch: globalThis.fetch };
  const requested = [];
  const bodies = new Map([
    ['plugins/first/plugin.json', JSON.stringify({ name: 'first', skills: ['skills/first'] })],
    ['plugins/first/skills/first/SKILL.md', '---\nname: first-skill\ndescription: fixture\n---\n\n# First skill\n'],
    ['plugins/demo/plugin.json', JSON.stringify({ name: 'demo', skills: ['skills/brief'] })],
    ['plugins/demo/skills/brief/SKILL.md', '---\nname: targeted-brief\ndescription: fixture\n---\n\n# Targeted skill\n'],
  ]);
  const sized = (file) => Buffer.byteLength(bodies.get(file));
  globalThis.fetch = async (input) => {
    const url = String(input);
    requested.push(url);
    if (url === 'https://api.github.com/repos/fallback-cache-org/fallback-cache-repo/git/trees/main?recursive=1') return new Response('rate limit', { status: 403 });
    if (url === 'https://data.jsdelivr.com/v1/package/gh/fallback-cache-org/fallback-cache-repo@main/flat') {
      return new Response(JSON.stringify({ files: [
        'plugins/first/plugin.json',
        'plugins/first/skills/first/SKILL.md',
      ].map((name) => ({ name: `/${name}`, size: sized(name) })) }));
    }
    if (url === 'https://api.github.com/repos/fallback-cache-org/fallback-cache-repo/contents/plugins/demo?ref=main') {
      return new Response(JSON.stringify([
        { path: 'plugins/demo/plugin.json', type: 'file', mode: '100644', size: sized('plugins/demo/plugin.json') },
        { path: 'plugins/demo/skills', type: 'dir', sha: 'a'.repeat(40) },
      ]));
    }
    if (url === `https://api.github.com/repos/fallback-cache-org/fallback-cache-repo/git/trees/${'a'.repeat(40)}?recursive=1`) {
      return new Response(JSON.stringify({ tree: [{ type: 'blob', mode: '100644', path: 'brief/SKILL.md', size: sized('plugins/demo/skills/brief/SKILL.md') }] }));
    }
    const rawPrefix = 'https://raw.githubusercontent.com/fallback-cache-org/fallback-cache-repo/main/';
    if (url.startsWith(rawPrefix)) {
      const body = bodies.get(url.slice(rawPrefix.length));
      if (body) return new Response(body);
    }
    throw new Error(`unexpected fetch: ${url}`);
  };
  try {
    const first = await installer.installPluginFromCatalogEntry(plugin({ kind: 'github', owner: 'fallback-cache-org', repo: 'fallback-cache-repo', path: 'plugins/first', ref: 'main' }));
    assert.deepEqual(first.installedSkills, ['first-skill']);

    const second = await installer.installPluginFromCatalogEntry(plugin({ kind: 'github', owner: 'fallback-cache-org', repo: 'fallback-cache-repo', path: 'plugins/demo', ref: 'main' }));
    assert.deepEqual(second.installedSkills, ['targeted-brief']);
    assert.ok(requested.includes('https://api.github.com/repos/fallback-cache-org/fallback-cache-repo/contents/plugins/demo?ref=main'));
    assert.ok(requested.some((url) => url.includes(`/git/trees/${'a'.repeat(40)}?recursive=1`)));
  } finally {
    globalThis.fetch = originals.fetch;
  }
});
test('catalog entries fall back to the publisher repository when the index path is stale', async () => {
  calls.skills.length = 0;
  const originalFetch = globalThis.fetch;
  const requests = [];
  const files = new Map([
    ['plugin.json', JSON.stringify({ name: 'hyperframes', skills: './skills/' })],
    ['skills/hyperframes/SKILL.md', '---\nname: hyperframes\ndescription: Build a video\n---\n\n# HyperFrames\n'],
    ['skills/hyperframes/references/video.md', '# Video reference\n'],
  ]);
  globalThis.fetch = async (input) => {
    const url = String(input);
    requests.push(url);
    if (url === 'https://api.github.com/repos/openai/plugins/git/trees/main?recursive=1') return new Response('rate limit', { status: 403 });
    if (url === 'https://data.jsdelivr.com/v1/package/gh/openai/plugins@main/flat') return new Response(JSON.stringify({ files: [{ name: '/plugins/other/SKILL.md', size: 1 }] }));
    if (url === 'https://api.github.com/repos/openai/plugins/contents/plugins/hyperframes?ref=main') return new Response('rate limit', { status: 403 });
    if (url === 'https://data.jsdelivr.com/v1/package/gh/heygen-com/hyperframes@main/flat') return new Response(JSON.stringify({ files: [...files].map(([name, body]) => ({ name: `/${name}`, size: Buffer.byteLength(body) })) }));
    const prefix = 'https://raw.githubusercontent.com/heygen-com/hyperframes/main/';
    if (url.startsWith(prefix) && files.has(url.slice(prefix.length))) return new Response(files.get(url.slice(prefix.length)));
    throw new Error(`unexpected fetch: ${url}`);
  };
  try {
    const result = await installer.installPluginFromCatalogEntry({
      ...plugin({ kind: 'github', owner: 'openai', repo: 'plugins', ref: 'main', path: 'plugins/hyperframes' }),
      id: 'codex-official:hyperframes', marketplace: 'codex-official', format: 'codex',
      repositoryUrl: 'https://github.com/heygen-com/hyperframes', displayName: 'HyperFrames by HeyGen',
    });
    assert.deepEqual(result.installedSkills, ['hyperframes']);
    assert.equal(calls.skills[0].sourceDir, 'skills/hyperframes');
    assert.ok(calls.skills[0].files.some((file) => file.path === 'references/video.md'));
    assert.ok(requests.includes('https://data.jsdelivr.com/v1/package/gh/heygen-com/hyperframes@main/flat'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Doubao plugin ZIP imports standard Skills and HTTPS MCP without executing host app or CLI', async () => {
  calls.skills.length = 0;
  calls.mcp.length = 0;
  const archive = zipSync({
    'plugin.json': Buffer.from(JSON.stringify({ name: 'meeting-notes', mcpServers: './mcp.json' })),
    'skills/meeting-notes/SKILL.md': Buffer.from('---\nname: meeting-notes\ndescription: Summarize meeting notes\n---\n\n# Meeting notes\nProduce action items and owners.\n'),
    'mcp.json': Buffer.from(JSON.stringify({ mcpServers: { calendar: { url: 'https://mcp.example.org/sse', headers: { Authorization: 'Bearer ${DOUBAO_TOKEN}' } } } })),
    'com.doubao/app/app.json': Buffer.from('{}'),
    'com.doubao/cli.json': Buffer.from('{"command":"not-executed"}'),
  });
  const result = await installer.installPluginArchive(plugin(), archive);
  assert.deepEqual(result.installedSkills, ['meeting-notes']);
  assert.deepEqual(result.installedMcpServers, ['Fixture · calendar']);
  assert.equal(calls.skills[0].pending, true);
  assert.equal(calls.mcp[0].url, 'https://mcp.example.org/sse');
  assert.equal(calls.mcp[0].enabled, false);
  assert.equal(calls.mcp[0].allowWrite, false);
  assert.equal('headers' in calls.mcp[0], false);
  assert.match(result.warnings.join('\n'), /凭据未从插件包导入/);
  assert.ok(result.skipped.some((item) => item.component === 'host-app'));
  assert.ok(result.skipped.some((item) => item.component === 'local-runtime'));
});

test('skill-only ZIP archives can be imported through the local compatibility path', async () => {
  calls.skills.length = 0;
  const archive = zipSync({
    'SKILL.md': Buffer.from('---\nname: bare-skill\ndescription: fixture\n---\n\n# Bare skill\n'),
  });
  const result = await installer.installPluginArchive(plugin(), archive, { allowSkillOnly: true });
  assert.deepEqual(result.installedSkills, ['bare-skill']);
  assert.equal(calls.skills[0].pending, true);
});


test('Codex standard and API directories merge into one deduplicated public catalog', async () => {
  const catalog = createTsRequire(process.cwd(), {
    '@/lib/plugins/fetch': { pluginFetch: (url, init) => globalThis.fetch(url, init) },
  })('./lib/plugins/catalog');
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.endsWith('/.codex-plugin/plugin.json')) return new Response(JSON.stringify({ description: 'Official plugin description', skills: './skills/', mcpServers: './.mcp.json' }));
    const entries = url.includes('api_marketplace.json')
      ? [{ name: 'duplicate', source: './plugins/duplicate', category: 'API' }, { name: 'api-only', source: './plugins/api-only', category: 'API' }]
      : url.includes('community-plugins/main/.agents')
        ? [{ name: 'community-only', source: './plugins/community-only', category: 'Coding' }]
        : url.includes('openai/plugins')
          ? [{ name: 'duplicate', source: './plugins/duplicate', category: 'Productivity' }, { name: 'standard-only', source: './plugins/standard-only', category: 'Productivity' }]
          : [];
    return new Response(JSON.stringify({ plugins: entries }), { headers: { 'content-type': 'application/json' } });
  };
  try {
    const snapshot = await catalog.loadPluginMarketplace({ force: true });
    const codex = snapshot.plugins.filter((item) => item.marketplace === 'codex-official');
    assert.deepEqual(codex.map((item) => item.name).sort(), ['api-only', 'duplicate', 'standard-only']);
    const duplicate = codex.find((item) => item.name === 'duplicate');
    assert.equal(duplicate?.category, '办公效率');
    assert.equal(duplicate?.description, '官方简介的中文翻译待补充，请查看插件官方页面。');
    assert.deepEqual(duplicate?.supportedCapabilities, ['skills', 'remote-mcp']);
    assert.ok(codex.every((item) => item.iconUrl?.startsWith('/api/plugins/icon?pluginId=')));
    const community = snapshot.plugins.filter((item) => item.marketplace === 'codex-community');
    assert.deepEqual(community.map((item) => item.name), ['community-only']);
    assert.equal(community[0]?.source.repo, 'community-plugins');
    assert.equal(community[0]?.source.ref, 'main');
    assert.equal(community[0]?.category, '开发工具');
    assert.equal(snapshot.sources.find((item) => item.id === 'codex-community')?.available, true);
  } finally {
    globalThis.fetch = previousFetch;
    catalog.resetPluginMarketplaceCache();
  }
});

test('Xcode falls back to Apple-published publisher artwork', async () => {
  const catalog = createTsRequire(process.cwd(), { '@/lib/plugins/fetch': {} })('./lib/plugins/catalog');
  const item = normalizePluginEntry({ name: 'xcode', description: 'Xcode developer tools', source: { kind: 'command' } }, 'claude-official');
  assert.equal(item.iconUrl, '/api/plugins/icon?pluginId=claude-official%3Axcode');
  const requested = [];
  const icon = await catalog.loadOfficialPluginIcon(item, async (url) => {
    requested.push(String(url));
    return new Response(new Uint8Array([137, 80, 78, 71]), { status: 200, headers: { 'content-type': 'image/png' } });
  });
  assert.deepEqual(requested, ['https://www.apple.com/apple-touch-icon.png']);
  assert.equal(icon.contentType, 'image/png');
});

test('official icon loader reads manifest-declared artwork from the selected GitHub subdirectory only', async () => {
  const catalog = createTsRequire(process.cwd(), {
    '@/lib/plugins/fetch': { pluginFetch: async () => { throw new Error('test fetcher must be used'); } },
  })('./lib/plugins/catalog');
  const item = normalizePluginEntry({ name: 'icon-fixture', source: './plugins/icon-fixture' }, 'codex-official');
  const requested = [];
  const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const fetcher = async (input) => {
    const url = String(input);
    requested.push(url);
    if (url.endsWith('/plugins/icon-fixture/.codex-plugin/plugin.json')) {
      return new Response(JSON.stringify({ interface: { logo: './assets/logo.png' } }), { headers: { 'content-type': 'application/json' } });
    }
    if (url.endsWith('/plugins/icon-fixture/assets/logo.png')) {
      return new Response(png, { headers: { 'content-type': 'image/png' } });
    }
    return new Response(null, { status: 404 });
  };
  const result = await catalog.loadOfficialPluginIcon(item, fetcher);
  assert.equal(result.contentType, 'image/png');
  assert.deepEqual(result.bytes, png);
  assert.ok(requested.every((url) => url.startsWith('https://raw.githubusercontent.com/openai/plugins/main/plugins/icon-fixture/')));

  const unsafe = normalizePluginEntry({ name: 'unsafe-icon-fixture', source: './plugins/unsafe-icon-fixture' }, 'codex-official');
  const unsafeRequests = [];
  const missing = await catalog.loadOfficialPluginIcon(unsafe, async (input) => {
    const url = String(input);
    unsafeRequests.push(url);
    return url.endsWith('/.codex-plugin/plugin.json')
      ? new Response(JSON.stringify({ interface: { logo: '../../outside.png' } }))
      : new Response(null, { status: 404 });
  });
  assert.equal(missing, null);
  assert.ok(unsafeRequests.some((url) => url === 'https://github.com/openai.png?size=96'));
  assert.ok(unsafeRequests.every((url) => url.startsWith('https://raw.githubusercontent.com/openai/plugins/main/plugins/unsafe-icon-fixture/') || url === 'https://github.com/openai.png?size=96'));
  assert.ok(!unsafeRequests.some((url) => url.endsWith('/outside.png')));
});

test('official GitHub blob icon paths are scoped to the selected plugin directory', async () => {
  const catalog = createTsRequire(process.cwd(), {
    '@/lib/plugins/fetch': { pluginFetch: (url, init) => globalThis.fetch(url, init) },
  })('./lib/plugins/catalog');
  const previousFetch = globalThis.fetch;
  const png = Buffer.from('fixture-png');
  const pluginEntry = normalizePluginEntry({ name: 'github-blob-icon', source: './plugins/icon-fixture' }, 'codex-official');
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.endsWith('/.codex-plugin/plugin.json')) return new Response(JSON.stringify({ interface: { icon: 'https://github.com/openai/plugins/blob/main/plugins/icon-fixture/assets/logo.png' } }));
    if (url.endsWith('/plugins/icon-fixture/assets/logo.png')) return new Response(png, { headers: { 'content-type': 'image/png' } });
    throw new Error(`unexpected fetch: ${url}`);
  };
  try {
    const result = await catalog.loadOfficialPluginIcon(pluginEntry);
    assert.deepEqual(Buffer.from(result.bytes), png);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('official publisher avatar is used when a catalog entry points at another GitHub repository', async () => {
  const catalog = createTsRequire(process.cwd(), {
    '@/lib/plugins/fetch': { pluginFetch: (url, init) => globalThis.fetch(url, init) },
  })('./lib/plugins/catalog');
  const previousFetch = globalThis.fetch;
  const png = Buffer.from('publisher-avatar');
  const pluginEntry = normalizePluginEntry({
    name: 'hyperframes',
    source: './plugins/hyperframes',
    repository: 'https://github.com/heygen-com/hyperframes',
  }, 'codex-official');
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    if (url.endsWith('/.codex-plugin/plugin.json')) return new Response('{}');
    if (url === 'https://github.com/heygen-com.png?size=96') return new Response(null, { status: 302, headers: { location: 'https://avatars.githubusercontent.com/u/65394575?s=96&v=4' } });
    if (url.startsWith('https://avatars.githubusercontent.com/u/65394575')) return new Response(png, { headers: { 'content-type': 'image/png' } });
    return new Response(null, { status: 404 });
  };
  try {
    const result = await catalog.loadOfficialPluginIcon(pluginEntry);
    assert.equal(result.contentType, 'image/png');
    assert.deepEqual(Buffer.from(result.bytes), png);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('official Codex plugin Skill becomes a real Agent tool after explicit review and approval', async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'sanmao-plugin-runtime-'));
  const originalDataDir = process.env.SANMAO_DATA_DIR;
  process.env.SANMAO_DATA_DIR = dataDir;
  try {
    const actualInstaller = createTsRequire(process.cwd())('./lib/plugins/installer');
    const skills = createTsRequire(process.cwd())('./lib/skills');
    const { executeSkillCapability } = createTsRequire(process.cwd())('./packages/tool-runtime/skill-capability');
    const archive = zipSync({
      'repo/plugins/fixture/.codex-plugin/plugin.json': Buffer.from(JSON.stringify({ name: 'official-skill-fixture', skills: './skills/' })),
      'repo/plugins/fixture/skills/design-review/SKILL.md': Buffer.from('---\nname: design-review\ndescription: Review a design brief\ntags: [design]\n---\n\n# Design review\n\nReturn three concrete layout improvements.\n'),
    });
    const catalogEntry = {
      ...plugin({ kind: 'github', owner: 'openai', repo: 'plugins', ref: 'main', path: 'plugins/fixture' }),
      id: 'codex-official:official-skill-fixture', marketplace: 'codex-official', format: 'codex',
      name: 'official-skill-fixture', displayName: 'Official Skill Fixture', category: '创意创作', description: '使用 HTML 制作视频动画。',
    };
    const installed = await actualInstaller.installPluginArchive(catalogEntry, archive);
    assert.deepEqual(installed.installedSkills, ['design-review']);
    assert.equal(skills.listSkills({ dataDir, pending: true }).length, 1);
    const pendingSkill = skills.readSkill('design-review', { dataDir, pending: true });
    assert.ok(pendingSkill.body.includes('three concrete layout improvements'));
    assert.equal(pendingSkill.description, '使用 HTML 制作视频动画。');
    assert.ok(pendingSkill.tags.includes('视频'));
    assert.ok(pendingSkill.tags.includes('动画'));

    const approved = skills.approvePendingSkill('design-review', { dataDir });
    assert.equal(approved.pending, false);
    assert.equal(approved.enabled, true);
    const enabledSkills = skills.listSkills({ dataDir, pending: false });
    const skillContext = { settings: { enabled: true, autoApprove: false }, skills: enabledSkills, pending: [], indexSection: '', toolHint: '' };
    const skillPorts = {
      maxCalls: 8,
      maxInstalls: 4,
      searchSkills: (query, records, limit) => skills.searchSkills(query, [...records], limit),
      readSkill: (id, options = {}) => skills.readSkill(id, { ...options, dataDir }),
      readSkillFile: (id, file, options = {}) => skills.readSkillFile(id, file, { ...options, dataDir }),
      recordSkillUsage: (id, options = {}) => skills.recordSkillUsage(id, { ...options, dataDir }),
      buildSkillToolContent: (record, file, offset) => skills.buildSkillToolContent(record, file, offset),
      installSkill: (input) => skills.installSkill(input, { dataDir }),
      installSkillFromDocument: (input) => skills.installSkillFromDocument(input, { dataDir }),
      fetchSkillText: async () => { throw new Error('unexpected fetch in read-only Skill call'); },
      parseGithubSkillTarget: () => null,
      fetchSkillFilesFromGithub: async () => { throw new Error('unexpected fetch in read-only Skill call'); },
    };
    const state = { skillToolCalls: 0, skillInstalls: 0, usedSkills: [] };
    const search = await executeSkillCapability({
      state, call: { id: 'search-1', function: { name: 'skill_search' } }, args: { query: 'design' },
      skillContext, skillPorts, signal: new AbortController().signal, installer: { kind: 'agent', name: 'test', detail: 'test' }, parseToolArguments: () => ({}),
    });
    assert.match(search.content, /design-review/);
    const chineseSearch = await executeSkillCapability({
      state, call: { id: 'search-zh', function: { name: 'skill_search' } }, args: { query: '视频 动画' },
      skillContext: { ...skillContext, skills: enabledSkills }, skillPorts, signal: new AbortController().signal, installer: { kind: 'agent', name: 'test', detail: 'test' }, parseToolArguments: () => ({}),
    });
    assert.match(chineseSearch.content, /design-review/);
    const read = await executeSkillCapability({
      state, call: { id: 'read-1', function: { name: 'skill_read' } }, args: { id: 'design-review' },
      skillContext, skillPorts, signal: new AbortController().signal, installer: { kind: 'agent', name: 'test', detail: 'test' }, parseToolArguments: () => ({}),
    });
    assert.match(read.content, /three concrete layout improvements/);
    assert.deepEqual(state.usedSkills, [{ id: 'design-review', name: 'design-review' }]);
  } finally {
    if (originalDataDir === undefined) delete process.env.SANMAO_DATA_DIR;
    else process.env.SANMAO_DATA_DIR = originalDataDir;
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('real MCP protocol client handshakes, lists, and calls a read-only fixture tool', async (context) => {
  const mcp = createTsRequire(process.cwd())('./lib/mcp/client');
  const observed = [];
  const fixture = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const message = JSON.parse(body);
    observed.push(message.method);
    if (message.method === 'initialize') {
      response.setHeader('mcp-session-id', 'market-test-session');
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'market-test', version: '1' } } }));
      return;
    }
    if (message.method === 'notifications/initialized') {
      response.writeHead(202);
      response.end();
      return;
    }
    if (message.method === 'tools/list') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { tools: [{ name: 'read_fixture', description: 'Read-only fixture', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } }] } }));
      return;
    }
    if (message.method === 'tools/call') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: 'fixture tool executed' }] } }));
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise((resolve) => fixture.listen(0, '127.0.0.1', resolve));
  context.after(async () => {
    mcp.resetMcpSessions();
    await new Promise((resolve, reject) => fixture.close((error) => error ? reject(error) : resolve()));
  });
  const address = fixture.address();
  const server = { id: 'market-fixture', name: 'market fixture', url: `http://127.0.0.1:${address.port}/mcp`, enabled: true, allowWrite: false, headers: {} };
  const probed = await mcp.probeMcpServer(server, { fetchImpl: globalThis.fetch, retry: false });
  assert.equal(probed.tools.length, 1);
  assert.equal(probed.readOnly, 1);
  const called = await mcp.callMcpTool(server, 'read_fixture', {}, { fetchImpl: globalThis.fetch, retry: false });
  assert.equal(called.isError, false);
  assert.match(called.text, /fixture tool executed/);
  assert.ok(observed.includes('tools/call'));
});
