import assert from 'node:assert/strict';
import test from 'node:test';
import { zipSync } from 'fflate';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTsRequire } from './ts-require.mjs';

const normalizePluginEntry = createTsRequire(process.cwd())('./lib/plugins/catalog').normalizePluginEntry;
const { readGitPluginSubtree } = createTsRequire(process.cwd())('./lib/plugins/github-git');
const calls = { skills: [], mcp: [], mcpOptions: null };
const installerOverrides = {
  '@/lib/skills': {
    installSkillFromDocument(input) {
      calls.skills.push(input);
      const name = String(input.name || input.text.match(/^name:\s*(.+)$/m)?.[1] || 'fixture-skill').trim();
      return { name };
    },
    parseSkillDocument(text) { return { description: String(text).match(/^description:\s*(.+)$/m)?.[1] || '' }; },
    listSkills() { return []; },
    isSkillTextPath(value) { return /\.(?:md|txt)$/i.test(value); },
    normalizeSkillFilePath(value) { return String(value).replaceAll('..', '').replace(/^\/+/, ''); },
  },
  '@/lib/mcp/store': {
    listMcpServers() { return []; },
    upsertMcpServer(input, options) {
      calls.mcp.push(input);
      calls.mcpOptions = options;
      return input;
    },
  },
};

function createInstaller(gitAdapter = { downloadGitHubPluginSubtree: async () => { throw new Error('fixture Git fallback unavailable'); } }, overrides = {}) {
  return createTsRequire(process.cwd(), {
    ...installerOverrides,
    ...overrides,
    '@/lib/plugins/github-git': gitAdapter,
  })('./lib/plugins/installer');
}

const installer = createInstaller();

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
  assert.deepEqual(calls.mcpOptions, { allowPublicRemote: true, allowPluginOrigin: true }, 'only the plugin installer can enable remote and provenance policy');
  assert.match(calls.skills[0].pluginOrigin.key, /^[a-f0-9]{64}$/);
  assert.equal(calls.skills[0].pluginOrigin.componentId, 'skill:skills/demo');
  assert.equal(calls.skills[0].pluginOrigin.key, calls.mcp[0].pluginOrigin.key);
  assert.equal(calls.mcp[0].pluginOrigin.componentId, 'mcp:docs');
  assert.equal('headers' in calls.mcp[0], false);
  assert.ok(result.warnings.some((warning) => /交互式 OAuth/.test(warning)));
  assert.ok(result.skipped.some((item) => item.component === 'hooks'));
  assert.ok(result.skipped.some((item) => item.component === 'local-runtime'));
  assert.deepEqual(result.plugin.supportedCapabilities, ['skills', 'remote-mcp']);
  assert.equal(result.plugin.format, 'portable');
});

test('repacking identical local plugin files remains idempotent and preserves reviewed Skills', async () => {
  const skillState = new Map();
  const installCalls = [];
  const scopedInstaller = createInstaller(undefined, {
    '@/lib/skills': {
      ...installerOverrides['@/lib/skills'],
      listSkills() { return [...skillState.values()]; },
      installSkillFromDocument(input) {
        installCalls.push(input);
        const name = String(input.name || input.text.match(/^name:\s*(.+)$/m)?.[1] || 'fixture-skill').trim();
        const id = String(input.id || name);
        const record = { ...input, id, name, enabled: false, pending: Boolean(input.pending) };
        skillState.set(id, record);
        return record;
      },
    },
  });
  const manifest = Buffer.from(JSON.stringify({ name: 'demo', skills: ['skills/demo'] }));
  const skill = Buffer.from('---\nname: demo-skill\ndescription: fixture\n---\n\n# Demo\n');
  const firstArchive = zipSync({
    'bundle-a/plugin.json': manifest,
    'bundle-a/skills/demo/SKILL.md': skill,
  });
  const repackedArchive = zipSync({
    'bundle-b/skills/demo/SKILL.md': skill,
    'bundle-b/plugin.json': manifest,
  });

  const first = await scopedInstaller.installPluginArchive(plugin(), firstArchive, { allowSkillOnly: true });
  const repeated = await scopedInstaller.installPluginArchive(plugin(), repackedArchive, { allowSkillOnly: true });
  assert.equal(first.installedSkills.length, 1);
  assert.equal(repeated.installedSkills.length, 1);
  assert.equal(installCalls.length, 1, 'a ZIP with the same normalized files must not create a second Skill');
  assert.equal(skillState.size, 1);
  assert.equal(first.installedSkills[0], repeated.installedSkills[0]);

  const [saved] = skillState.values();
  skillState.set(saved.id, { ...saved, enabled: true, pending: false });
  const reviewed = await scopedInstaller.installPluginArchive(plugin(), repackedArchive, { allowSkillOnly: true, overwrite: true });
  assert.equal(installCalls.length, 1, 'reinstall must not overwrite an already reviewed Skill');
  assert.equal(skillState.get(saved.id).enabled, true);
  assert.equal(skillState.get(saved.id).pending, false);
  assert.ok(reviewed.warnings.some((warning) => /已审核启用/u.test(warning)));
});

test('GitHub plugin and Skill component identities preserve case-sensitive source paths', async () => {
  calls.skills.length = 0;
  const archiveFor = (sourcePath, skillPath = 'skills/demo') => zipSync({
    [`repo/${sourcePath}/.claude-plugin/plugin.json`]: Buffer.from(JSON.stringify({ name: 'demo', skills: [skillPath] })),
    [`repo/${sourcePath}/${skillPath}/SKILL.md`]: Buffer.from('---\nname: demo-skill\ndescription: fixture\n---\n\n# Demo\n'),
  });
  const upperPath = 'Plugins/Tool';
  const lowerPath = 'plugins/tool';
  const upper = await installer.installPluginArchive(plugin({ kind: 'github', owner: 'org', repo: 'repo', path: upperPath }), archiveFor(upperPath));
  const lower = await installer.installPluginArchive(plugin({ kind: 'github', owner: 'org', repo: 'repo', path: lowerPath }), archiveFor(lowerPath));
  assert.notEqual(calls.skills[0].pluginOrigin.key, calls.skills[1].pluginOrigin.key, 'case-distinct GitHub subdirectories are distinct plugin origins');
  assert.equal(calls.skills[0].pluginOrigin.componentId, 'skill:skills/demo');
  assert.equal(calls.skills[1].pluginOrigin.componentId, 'skill:skills/demo');
  assert.equal(upper.installedSkills.length, 1);
  assert.equal(lower.installedSkills.length, 1);

  calls.skills.length = 0;
  const caseVariantSkills = zipSync({
    'repo/.claude-plugin/plugin.json': Buffer.from(JSON.stringify({ name: 'demo', skills: ['skills'] })),
    'repo/skills/Review/SKILL.md': Buffer.from('---\nname: review-upper\ndescription: fixture\n---\n\n# Review\n'),
    'repo/skills/review/SKILL.md': Buffer.from('---\nname: review-lower\ndescription: fixture\n---\n\n# Review\n'),
  });
  await installer.installPluginArchive(plugin(), caseVariantSkills);
  assert.deepEqual(calls.skills.map((input) => input.pluginOrigin.componentId).sort(), ['skill:skills/Review', 'skill:skills/review']);
});

test('MCP manifest keys differing only by case remain distinct plugin components', async () => {
  calls.mcp.length = 0;
  const archive = zipSync({
    'plugin.json': Buffer.from(JSON.stringify({
      name: 'demo',
      mcpServers: {
        docs: { url: 'https://mcp.example.test/docs' },
        Docs: { url: 'https://mcp.example.test/docs' },
      },
    })),
  });
  const result = await installer.installPluginArchive(plugin(), archive, { allowSkillOnly: true });
  assert.equal(result.installedMcpServers.length, 2);
  assert.deepEqual(calls.mcp.map((server) => server.pluginOrigin.componentId).sort(), ['mcp:Docs', 'mcp:docs']);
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
  assert.deepEqual(calls.mcpOptions, { allowPublicRemote: true, allowPluginOrigin: true, allowCatalogId: true });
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

const pluginCommit = 'a'.repeat(40);
const publisherCommit = 'b'.repeat(40);
const pluginDir = 'plugins/demo';
const pluginFiles = {
  'plugin.json': JSON.stringify({ name: 'fixture', version: '1.2.0', skills: './skills' }),
  'skills/brief/SKILL.md': '---\nname: imported-brief\ndescription: fixture\n---\n\n# Make a brief\n',
  'skills/brief/references/video.md': '# Video reference\n',
};

function gitBlob(path, body) {
  const size = Buffer.byteLength(body);
  const sha = createHash('sha1').update(`blob ${size}\0`).update(body).digest('hex');
  return { path, size, sha, type: 'blob', mode: '100644' };
}

function jsDelivrFile(name, body) {
  return { name: `/${name}`, size: Buffer.byteLength(body), hash: createHash('sha256').update(body).digest('base64') };
}

function gitApi(repo, route) {
  return `https://api.github.com/repos/${repo}/${route}`;
}

test('the lightweight Git reader returns exact, SHA-verified files from a local plugin tree', async (context) => {
  const root = mkdtempSync(path.join(tmpdir(), 'sanmao-plugin-git-test-'));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '--quiet'], { cwd: root, stdio: 'ignore' });
  const content = {
    'plugins/demo/.codex-plugin/plugin.json': JSON.stringify({ name: 'fixture', version: '1.2.0' }),
    'plugins/demo/skills/brief/SKILL.md': '---\nname: imported-brief\n---\n\n# Brief\n',
    'plugins/demo/data.bin': Buffer.from([0, 255, 4, 128]),
  };
  for (const [name, bytes] of Object.entries(content)) {
    const filename = path.join(root, name);
    mkdirSync(path.dirname(filename), { recursive: true });
    writeFileSync(filename, bytes);
  }
  execFileSync('git', ['add', '--all'], { cwd: root, stdio: 'ignore' });
  execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'fixture'], { cwd: root, stdio: 'ignore' });
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const files = await readGitPluginSubtree(root, sha, 'plugins/demo', { files: 10, fileBytes: 1024, unpackedBytes: 2048 });
  assert.deepEqual(files.map((file) => file.path).sort(), ['.codex-plugin/plugin.json', 'data.bin', 'skills/brief/SKILL.md']);
  assert.deepEqual(files.find((file) => file.path === 'data.bin').data, content['plugins/demo/data.bin']);
  assert.equal(files.find((file) => file.path === '.codex-plugin/plugin.json').data.toString('utf8'), content['plugins/demo/.codex-plugin/plugin.json']);
  await assert.rejects(readGitPluginSubtree(root, sha, 'plugins/demo', { files: 2, fileBytes: 1024, unpackedBytes: 2048 }), /文件数超过安全上限/);
});

function subtreeUrl(repo, commit, path) {
  return gitApi(repo, `git/trees/${encodeURIComponent(`${commit}:${path}`)}?recursive=1`);
}

function withPluginFetch(context, fetcher) {
  const original = globalThis.fetch;
  globalThis.fetch = (url) => fetcher(String(url));
  context.after(() => { globalThis.fetch = original; });
  calls.skills.length = 0;
}

function catalogPlugin(repo, options = {}) {
  const [owner, name] = repo.split('/');
  return {
    ...plugin({ kind: 'github', owner, repo: name, ref: 'main', path: pluginDir, ...(options.sha ? { sha: options.sha } : {}) }),
    name: 'fixture',
    marketplace: 'codex-official',
    version: '1.2.0',
    ...(options.repositoryUrl ? { repositoryUrl: options.repositoryUrl } : {}),
  };
}

test('GitHub subdirectory installs pin the commit, scope to regular files, and recover from raw HTTP 429', async (context) => {
  const repo = 'org/repo';
  const requested = [];
  const rawPrefix = `https://raw.githubusercontent.com/${repo}/${pluginCommit}/${pluginDir}/`;
  const cdnPrefix = `https://cdn.jsdelivr.net/gh/${repo}@${pluginCommit}/${pluginDir}/`;
  const reference = 'skills/brief/references/video.md';
  withPluginFetch(context, async (url) => {
    requested.push(url);
    if (url === gitApi(repo, 'commits/main')) return Response.json({ sha: pluginCommit });
    if (url === subtreeUrl(repo, pluginCommit, pluginDir)) {
      return Response.json({ sha: 'c'.repeat(40), tree: [
        ...Object.entries(pluginFiles).map(([path, body]) => gitBlob(path, body)),
        { ...gitBlob('escape', 'not a regular file'), mode: '120000' },
      ] });
    }
    if (url === rawPrefix + reference) return new Response(null, { status: 429 });
    if (url === cdnPrefix + reference) return new Response(pluginFiles[reference]);
    if (url.startsWith(rawPrefix) && Object.hasOwn(pluginFiles, url.slice(rawPrefix.length))) return new Response(pluginFiles[url.slice(rawPrefix.length)]);
    assert.fail(`unexpected fetch: ${url}`);
  });
  const result = await installer.installPluginFromCatalogEntry(catalogPlugin(repo));
  assert.deepEqual(result.installedSkills, ['imported-brief']);
  assert.equal(result.plugin.source.sha, pluginCommit);
  assert.equal(calls.skills[0].pending, true);
  assert.ok(calls.skills[0].files.some((file) => file.path === 'references/video.md'));
  assert.deepEqual(requested.slice(0, 2), [gitApi(repo, 'commits/main'), subtreeUrl(repo, pluginCommit, pluginDir)]);
  assert.ok(requested.includes(cdnPrefix + reference));
  assert.equal(requested.some((url) => url.endsWith('/escape') || url.includes('codeload.github.com')), false);
});

test('GitHub API 403 falls back to the matching jsDelivr file inventory', async (context) => {
  const repo = 'fallback-org/fallback-repo';
  const prefix = `https://cdn.jsdelivr.net/gh/${repo}@main/${pluginDir}/`;
  const requested = [];
  withPluginFetch(context, async (url) => {
    requested.push(url);
    if (url === gitApi(repo, 'commits/main')) return new Response(null, { status: 403 });
    if (url === `https://data.jsdelivr.com/v1/package/gh/${repo}@main/flat`) {
      return Response.json({ files: [
        ...Object.entries(pluginFiles).map(([path, body]) => jsDelivrFile(`${pluginDir}/${path}`, body)),
        jsDelivrFile('plugins/other/SKILL.md', 'must not download'),
      ] });
    }
    if (url.startsWith(prefix) && Object.hasOwn(pluginFiles, url.slice(prefix.length))) return new Response(pluginFiles[url.slice(prefix.length)]);
    assert.fail(`unexpected fetch: ${url}`);
  });
  const result = await installer.installPluginFromCatalogEntry(catalogPlugin(repo));
  assert.deepEqual(result.installedSkills, ['imported-brief']);
  assert.equal(requested.length, 2 + Object.keys(pluginFiles).length);
  assert.equal(requested.some((url) => url.includes('/other/')), false);
});

function gitRefPacket(line) {
  return `${(Buffer.byteLength(line) + 4).toString(16).padStart(4, '0')}${line}`;
}

function gitRefAdvertisement() {
  return '001e# service=git-upload-pack\n0000' + gitRefPacket(`${publisherCommit} HEAD\0multi_ack\n`)
    + gitRefPacket(`${pluginCommit} refs/heads/main\n`) + '0000';
}

function pinnedPluginZip(repo, files = pluginFiles, comment = pluginCommit, extra = {}) {
  const root = `${repo.split('/')[1]}-${pluginCommit}`;
  const entries = Object.fromEntries(Object.entries(files).map(([name, body]) => [`${root}/${pluginDir}/${name}`, Buffer.from(body)]));
  for (const [name, body] of Object.entries(extra)) entries[`${root}/${name}`] = Buffer.from(body);
  const zip = Buffer.from(zipSync(entries, { level: 0 }));
  zip.writeUInt16LE(Buffer.byteLength(comment), zip.length - 2);
  return Buffer.concat([zip, Buffer.from(comment)]);
}

test('403 and a stale mirror import only the requested directory from the exact GitHub ZIP fallback', async (context) => {
  const repo = 'archive-org/archive-repo';
  const requested = [];
  const extras = Object.fromEntries(Array.from({ length: 1401 }, (_, i) => [`plugins/other/assets/file-${i}.txt`, 'outside scope']));
  extras[`${pluginDir}-other/.codex-plugin/plugin.json`] = '{"name":"unrelated-plugin"}';
  extras[`${pluginDir}-other/skills/stranger/SKILL.md`] = '---\nname: unrelated-skill\n---\nNO';
  const staleMirror = `https://data.jsdelivr.com/v1/package/gh/${repo}@main/flat`;
  const refs = `https://github.com/${repo}.git/info/refs?service=git-upload-pack`;
  const zipUrl = `https://codeload.github.com/${repo}/zip/${pluginCommit}`;
  withPluginFetch(context, async (url) => {
    requested.push(url);
    if (url === gitApi(repo, 'commits/main')) return new Response(null, { status: 403 });
    if (url === staleMirror) return Response.json({ files: [jsDelivrFile('plugins/other/SKILL.md', 'unrelated')] });
    if (url === refs) return new Response(gitRefAdvertisement());
    if (url === zipUrl) return new Response(pinnedPluginZip(repo, pluginFiles, pluginCommit, extras));
    assert.fail(`unexpected fetch: ${url}`);
  });
  const result = await installer.installPluginFromCatalogEntry(catalogPlugin(repo, { repositoryUrl: 'https://github.com/publisher/repo' }));
  assert.equal(result.plugin.source.sha, pluginCommit);
  assert.deepEqual(result.installedSkills, ['imported-brief']);
  assert.equal(calls.skills.length, 1);
  assert.equal(calls.skills[0].pending, true);
  assert.equal(calls.skills[0].overwrite, false);
  assert.ok(calls.skills[0].files.some((file) => file.path === 'references/video.md'));
  assert.deepEqual(requested, [gitApi(repo, 'commits/main'), staleMirror, refs, zipUrl]);
});

test('GitHub API 403 and a stale mirror install from the exact lightweight Git tree', async (context) => {
  const repo = 'fallback-org/git-tree-repo';
  const requested = [];
  const staleMirror = `https://data.jsdelivr.com/v1/package/gh/${repo}@main/flat`;
  const lightweightInstaller = createInstaller({
    async downloadGitHubPluginSubtree(owner, name, ref, selectedPath) {
      assert.equal(owner, 'fallback-org');
      assert.equal(name, 'git-tree-repo');
      assert.equal(ref, 'main');
      assert.equal(selectedPath, pluginDir);
      return {
        sha: pluginCommit,
        files: Object.entries(pluginFiles).map(([name, body]) => ({ path: `${pluginDir}/${name}`, data: Buffer.from(body) })),
      };
    },
  });
  withPluginFetch(context, async (url) => {
    requested.push(url);
    if (url === gitApi(repo, 'commits/main')) return new Response(null, { status: 403 });
    if (url === staleMirror) return Response.json({ files: [jsDelivrFile('plugins/other/SKILL.md', 'unrelated')] });
    assert.fail(`unexpected fetch: ${url}`);
  });
  const result = await lightweightInstaller.installPluginFromCatalogEntry(catalogPlugin(repo));
  assert.equal(result.plugin.source.sha, pluginCommit);
  assert.deepEqual(result.installedSkills, ['imported-brief']);
  assert.equal(calls.skills.at(-1).pending, true);
  assert.deepEqual(requested, [gitApi(repo, 'commits/main'), staleMirror]);
});

test('a wrong commit, different plugin version or damaged GitHub archive writes no components', async (context) => {
  const repo = 'archive-org/invalid-archive';
  const archiveUrl = `https://codeload.github.com/${repo}/zip/${pluginCommit}`;
  const corrupt = pinnedPluginZip(repo);
  const offset = corrupt.indexOf('# Video reference\n');
  assert.notEqual(offset, -1);
  corrupt[offset + 2] = 'B'.charCodeAt(0);
  const cases = [
    [pinnedPluginZip(repo, pluginFiles, publisherCommit), /归档的提交或目录校验失败/],
    [pinnedPluginZip(repo, { ...pluginFiles, 'plugin.json': pluginFiles['plugin.json'].replace('1.2.0', '1.3.0') }), /官方归档插件版本与市场目录不符/],
    [corrupt, /官方归档文件校验失败：plugins\/demo\/skills\/brief\/references\/video\.md/],
  ];
  let zip;
  calls.mcp.length = 0;
  withPluginFetch(context, async (url) => {
    if (url === subtreeUrl(repo, pluginCommit, pluginDir)) return new Response(null, { status: 403 });
    if (url === `https://data.jsdelivr.com/v1/package/gh/${repo}@${pluginCommit}/flat`) return new Response(null, { status: 403 });
    if (url === archiveUrl) return new Response(zip);
    assert.fail(`unexpected fetch: ${url}`);
  });
  for (const [archive, error] of cases) {
    zip = archive;
    await assert.rejects(installer.installPluginFromCatalogEntry(catalogPlugin(repo, { sha: pluginCommit })), error);
    assert.deepEqual(calls.skills, []);
    assert.deepEqual(calls.mcp, []);
  }
});

test('files of the same size from a different commit are rejected before any components are imported', async (context) => {
  const repo = 'mixed-org/mixed-repo';
  const path = 'skills/brief/references/video.md';
  calls.mcp.length = 0;
  withPluginFetch(context, async (url) => {
    if (url === subtreeUrl(repo, pluginCommit, pluginDir)) return Response.json({ tree: Object.entries(pluginFiles).map(([path, body]) => gitBlob(path, body)) });
    const relative = url.split(`/${pluginDir}/`)[1];
    if (relative === path) {
      if (url.startsWith('https://raw.githubusercontent.com/')) return new Response(pluginFiles[path].replace('Video', 'Audio'));
      return new Response(null, { status: 404 });
    }
    if (Object.hasOwn(pluginFiles, relative)) return new Response(pluginFiles[relative]);
    assert.fail(`unexpected fetch: ${url}`);
  });
  await assert.rejects(installer.installPluginFromCatalogEntry(catalogPlugin(repo, { sha: pluginCommit, repositoryUrl: 'https://github.com/publisher/repo' })), /references\/video\.md.*文件内容与清单校验值不符.*HTTP 404/);
  assert.deepEqual(calls.skills, []);
  assert.deepEqual(calls.mcp, []);
});

test('GitHub 403 and a stale mirror do not switch to a different publisher repository', async (context) => {
  const repo = 'official-org/official-plugin-index';
  const publisher = 'publisher/different-release-repo';
  const requested = [];
  const emptyMirrorUrl = `https://data.jsdelivr.com/v1/package/gh/${repo}@${pluginCommit}/flat`;
  const archiveUrl = `https://codeload.github.com/${repo}/zip/${pluginCommit}`;
  const installerWithFailedGit = createInstaller({
    async downloadGitHubPluginSubtree(owner, name, ref, selectedPath) {
      assert.equal(owner, 'official-org');
      assert.equal(name, 'official-plugin-index');
      assert.equal(ref, pluginCommit);
      assert.equal(selectedPath, pluginDir);
      throw new Error('系统 Git 无法读取该 GitHub 提交');
    },
  });
  withPluginFetch(context, async (url) => {
    requested.push(url);
    if (url === gitApi(repo, 'commits/main')) return Response.json({ sha: pluginCommit });
    if (url === subtreeUrl(repo, pluginCommit, pluginDir)) return new Response(null, { status: 403 });
    if (url === emptyMirrorUrl) return Response.json({ files: [jsDelivrFile('plugins/other/SKILL.md', 'unrelated')] });
    if (url === archiveUrl) return new Response(null, { status: 404 });
    assert.fail(`unexpected fetch: ${url}`);
  });
  await assert.rejects(
    installerWithFailedGit.installPluginFromCatalogEntry(catalogPlugin(repo, { repositoryUrl: `https://github.com/${publisher}` })),
    /HTTP 403.*备用目录未包含该插件.*GitHub 轻量回退失败.*官方归档回退失败/,
  );
  assert.ok(requested.every((url) => !url.includes(publisher)));
  assert.deepEqual(calls.skills, []);
  assert.deepEqual(calls.mcp, []);
});

test('a missing official directory can use the publisher only at the listed version and preserves the original error', async (context) => {
  const repo = 'index-org/index-repo';
  const publisher = 'publisher/pinned-repo';
  const requested = [];
  let manifest = pluginFiles['plugin.json'];
  const emptyMirrorUrl = `https://data.jsdelivr.com/v1/package/gh/${repo}@${pluginCommit}/flat`;
  const rawPrefix = `https://raw.githubusercontent.com/${publisher}/${publisherCommit}/`;
  withPluginFetch(context, async (url) => {
    requested.push(url);
    if (url === gitApi(repo, 'commits/main')) return Response.json({ sha: pluginCommit });
    if (url === subtreeUrl(repo, pluginCommit, pluginDir)) return new Response(null, { status: 404 });
    if (url === emptyMirrorUrl) return Response.json({ files: [jsDelivrFile('plugins/other/SKILL.md', 'not the requested plugin')] });
    if (url === `https://codeload.github.com/${repo}/zip/${pluginCommit}`) return new Response(null, { status: 404 });
    if (url === gitApi(publisher, 'commits/HEAD')) return Response.json({ sha: publisherCommit });
    if (url === gitApi(publisher, `git/trees/${publisherCommit}?recursive=1`)) {
      return Response.json({ tree: Object.entries({ ...pluginFiles, 'plugin.json': manifest }).map(([path, body]) => gitBlob(path, body)) });
    }
    if (url === rawPrefix + 'plugin.json') return new Response(manifest);
    if (url.startsWith(rawPrefix) && Object.hasOwn(pluginFiles, url.slice(rawPrefix.length))) return new Response(pluginFiles[url.slice(rawPrefix.length)]);
    assert.fail(`unexpected fetch: ${url}`);
  });
  const entry = catalogPlugin(repo, { repositoryUrl: `https://github.com/${publisher}` });
  await assert.rejects(installer.installPluginFromCatalogEntry({ ...entry, source: { ...entry.source, sha: pluginCommit } }), /HTTP 404.*备用目录未包含该插件/);
  assert.ok(requested.every((url) => !url.includes(publisher)));
  assert.deepEqual(calls.skills, []);

  manifest = manifest.replace('1.2.0', '1.3.0');
  await assert.rejects(installer.installPluginFromCatalogEntry(entry), /HTTP 404.*备用目录未包含该插件.*发布仓库插件版本与市场目录不符/);
  assert.deepEqual(calls.skills, []);

  manifest = pluginFiles['plugin.json'];
  const result = await installer.installPluginFromCatalogEntry(entry);
  assert.deepEqual(result.installedSkills, ['imported-brief']);
  assert.equal(result.plugin.source.sha, publisherCommit);
  assert.ok(calls.skills[0].files.some((file) => file.path === 'references/video.md'));
  assert.equal(requested.some((url) => url.includes('/master')), false);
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
    assert.equal(pendingSkill.description, 'Review a design brief');
    assert.equal(pendingSkill.pluginOrigin.description, '使用 HTML 制作视频动画。', '插件级简介仍保存在插件来源元数据中');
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
