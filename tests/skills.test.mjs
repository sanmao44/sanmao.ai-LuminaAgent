import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ts from 'typescript';

const source = await readFile(new URL('../lib/skills.ts', import.meta.url), 'utf8');
const builtInSource = await readFile(new URL('../packages/contracts/sanmao-docs.ts', import.meta.url), 'utf8');
const pluginSource = await readFile(new URL('../packages/contracts/plugin.ts', import.meta.url), 'utf8');
const dataPathsSource = await readFile(new URL('../lib/data-paths.ts', import.meta.url), 'utf8');
const skillRoutingSource = await readFile(new URL('../packages/agent-core/skill-routing.ts', import.meta.url), 'utf8');
const dataPathsCompiled = ts.transpileModule(dataPathsSource, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const skillRoutingCompiled = ts.transpileModule(skillRoutingSource, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const dataPathsUrl = `data:text/javascript;base64,${Buffer.from(dataPathsCompiled).toString('base64')}`;
const skillRoutingUrl = `data:text/javascript;base64,${Buffer.from(skillRoutingCompiled).toString('base64')}`;
const photoshopSource = await readFile(new URL('../packages/contracts/photoshop.ts', import.meta.url), 'utf8');
const photoshopCompiled = ts.transpileModule(photoshopSource, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const photoshopUrl = `data:text/javascript;base64,${Buffer.from(photoshopCompiled).toString('base64')}`;
const ps2aeSource = (await readFile(new URL('../packages/contracts/ps2ae.ts', import.meta.url), 'utf8'))
  .replace("from './photoshop'", `from '${photoshopUrl}'`);
const ps2aeCompiled = ts.transpileModule(ps2aeSource, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const ps2aeUrl = `data:text/javascript;base64,${Buffer.from(ps2aeCompiled).toString('base64')}`;
const builtInCompiled = ts.transpileModule(builtInSource, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const builtInUrl = `data:text/javascript;base64,${Buffer.from(builtInCompiled).toString('base64')}`;
const pluginCompiled = ts.transpileModule(pluginSource, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const pluginUrl = `data:text/javascript;base64,${Buffer.from(pluginCompiled).toString('base64')}`;
const compiled = ts.transpileModule(source.replace("from '@/packages/contracts/ps2ae'", `from '${ps2aeUrl}'`).replace("from '@/packages/contracts/sanmao-docs'", `from '${builtInUrl}'`).replace("from '@/packages/contracts/plugin'", `from '${pluginUrl}'`).replace("from './data-paths'", `from '${dataPathsUrl}'`).replace("from '../packages/agent-core/skill-routing'", `from '${skillRoutingUrl}'`).replaceAll("import('undici')", `import('${import.meta.resolve('undici')}')`), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const skillsModuleUrl = `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`;
const skills = await import(skillsModuleUrl);
const skillRouting = await import(`data:text/javascript;base64,${Buffer.from(skillRoutingCompiled).toString('base64')}`);

async function tempStore() {
  const dir = await mkdtemp(path.join(tmpdir(), 'sanmao-skills-'));
  return { store: { dataDir: dir }, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

test('技能标识与路径安全', () => {
  assert.equal(skills.normalizeSkillId('My Skill!!'), 'my-skill');
  assert.equal(skills.normalizeSkillId('../../etc/passwd'), 'etc-passwd');
  assert.equal(skills.skillIdFromName('Color Grade'), 'color-grade');
  assert.match(skills.skillIdFromName('影视调色'), /^skill-[0-9a-f]{10}$/);
  assert.equal(skills.resolveSkillId('RAG 检索'), 'rag');
  assert.equal(skills.normalizeSkillFilePath('references/a.md'), 'references/a.md');
  assert.equal(skills.normalizeSkillFilePath('../a.md'), '');
  assert.equal(skills.normalizeSkillFilePath('a/../../b.md'), '');
  assert.equal(skills.normalizeSkillFilePath('C:/x.md'), '');
  assert.equal(skills.isReservedSkillPath('SKILL.md'), true);
  assert.equal(skills.isReservedSkillPath('references/meta.json'), true);
  assert.equal(skills.shouldSkipSkillPath('node_modules/x/y.md'), true);
  assert.equal(skills.shouldSkipSkillPath('.git/config'), true);
  assert.equal(skills.shouldSkipSkillPath('references/a.md'), false);
});

test('frontmatter 解析与生成保持兼容', () => {
  const parsed = skills.parseSkillDocument(['---', 'name: demo', 'description: >', '  第一行', '  第二行', 'version: 1.2', '---', '', '# 标题', '', '正文内容'].join('\n'));
  assert.equal(parsed.name, 'demo');
  assert.equal(parsed.description, '第一行 第二行');
  assert.equal(parsed.version, '1.2');
  assert.equal(parsed.body, '# 标题\n\n正文内容');
  const fallback = skills.parseSkillDocument('# 我的技能\n\n做事情的方法。');
  assert.equal(fallback.name, '我的技能');
  assert.equal(fallback.description, '做事情的方法。');
  const composed = skills.composeSkillDocument({ name: 'demo', description: 'a: b', version: '' }, '# 标题');
  assert.match(composed, /^---\nname: demo\ndescription: "a: b"\n---\n/);
  assert.equal(skills.parseSkillDocument(composed).description, 'a: b');
});

test('内置 SANMAO.AI 平台指南可发现，启停不改正文', async (t) => {
  const { store, cleanup } = await tempStore();
  t.after(cleanup);
  const { SANMAO_DOCS_SKILL_ID: id, SANMAO_DOCS_SKILL_NAME: name, SANMAO_DOCS_TOOL: tool } = await import(builtInUrl);
  const snapshot = () => skills.skillsSnapshot(store).skills.find((skill) => skill.id === id);
  const builtin = snapshot();
  assert.equal(builtin?.builtIn, true);
  assert.equal(builtin.enabled, true);
  const initial = skills.readSkill(id, store);
  assert.equal(builtin.name, name);
  assert.deepEqual(builtin.tools, [tool]);
  assert.equal(builtin.files.length, 7);
  assert.match(initial.body, /\/sanmao-docs/);
  assert.match(skills.readSkillFile(id, 'references/commands.md', store).text, /退出码/);
  assert.equal(skills.readSkillFile(id, '../SKILL.md', store), null);
  assert.equal(skills.searchSkills('平台指南', skills.listSkills(store))[0].id, id);
  assert.throws(() => skills.installSkill({ id, name, body: '替换正文', overwrite: true }, store), /内置技能标识已保留/);
  assert.throws(() => skills.deleteSkill(id, store), /内置技能/);
  assert.equal(skills.recordSkillUsage(id, store).useCount, 1);
  assert.throws(() => skills.updateSkill(id, { body: '替换正文' }, store), /内置技能正文只读/);
  skills.setSkillEnabled(id, false, store);
  assert.equal(snapshot().enabled, false);
  assert.equal(skills.skillsSnapshot(store).pending.length, 0);
  const index = skills.buildSkillIndexSection(skills.listSkills(store));
  assert.ok(!index.includes(id));
  assert.match(index, /builtin-ps2ae/);
  skills.setSkillEnabled(id, true, store);
  assert.equal(snapshot().enabled, true);
  assert.equal(skills.readSkill(id, store).body, initial.body);
});

test('安装、读取、启用、确认与删除', async () => {
  const { store, cleanup } = await tempStore();
  const installedStore = { ...store, includeBuiltIn: false };
  try {
    const installed = skills.installSkill({
      name: 'RAG 检索',
      description: '检索增强流程',
      body: '# 步骤\n\n先切分再检索。',
      files: [{ path: 'references/a.md', text: '参考资料' }, { path: '../evil.md', text: '坏文件' }],
    }, store);
    assert.equal(installed.id, 'rag');
    assert.equal(installed.enabled, true);
    assert.equal(installed.pending, false);
    assert.ok(installed.warnings.some((warning) => warning.includes('../evil.md')));
    assert.equal(installed.files.length, 1);

    const onDisk = await readFile(path.join(store.dataDir, 'skills', 'rag', 'SKILL.md'), 'utf8');
    assert.match(onDisk, /^---\nname: RAG 检索\n/);
    assert.equal(skills.parseSkillDocument(onDisk).name, 'RAG 检索');
    assert.match(onDisk, /先切分再检索。/);

    assert.equal(skills.listSkills({ ...installedStore, pending: false }).length, 1);
    assert.equal(skills.listSkills({ ...installedStore, pending: true }).length, 0);
    assert.equal(skills.readSkillFile('rag', 'references/a.md', store).text, '参考资料');
    assert.equal(skills.readSkillFile('rag', '../evil.md', store), null);
    assert.equal(skills.readSkillFile('rag', 'SKILL.md', store), null);
    assert.equal(skills.readSkill('missing', store), null);
    assert.throws(() => skills.installSkill({ name: 'RAG 检索', body: 'x' }, store), /已存在/);

    assert.equal(skills.setSkillEnabled('rag', false, store).enabled, false);
    assert.equal(skills.readSkill('rag', store).enabled, false);
    assert.equal(skills.buildSkillIndexSection(skills.listSkills(installedStore)), '');
    assert.equal(skills.setSkillEnabled('rag', true, store).enabled, true);

    const pending = skills.installSkill({ id: 'agent-made', name: 'Agent 自建', body: '自主沉淀的流程', pending: true, source: 'agent' }, store);
    assert.equal(pending.pending, true);
    assert.equal(pending.enabled, false);
    assert.equal(skills.listSkills({ ...installedStore, pending: false }).length, 1);
    assert.equal(skills.listSkills({ ...installedStore, pending: true }).length, 1);
    assert.equal(skills.readSkill('agent-made', { ...store, pending: false }), null);

    const approved = skills.approvePendingSkill('agent-made', store);
    assert.equal(approved.pending, false);
    assert.equal(approved.enabled, true);
    assert.equal(skills.listSkills({ ...installedStore, pending: true }).length, 0);
    assert.equal(skills.listSkills({ ...installedStore, pending: false }).length, 2);
    skills.installSkill({ id: 'throwaway', name: '丢弃技能', body: '待确认后丢弃', pending: true }, store);
    assert.equal(skills.listSkills({ ...installedStore, pending: true }).length, 1);
    assert.equal(skills.discardPendingSkill('throwaway', store), 'throwaway');
    assert.equal(skills.listSkills({ ...installedStore, pending: true }).length, 0);
    assert.equal(skills.listSkills({ ...installedStore, pending: false }).length, 2);
    assert.equal(skills.deleteSkill('rag', store), 'rag');
    assert.equal(skills.listSkills({ ...installedStore, pending: false }).length, 1);
  } finally {
    await cleanup();
  }
});

test('技能索引只列出已启用技能并受条数上限约束', () => {
  const records = [
    { id: 'a', name: 'A 技能', description: '做 A', enabled: true, pending: false, files: [], body: 'A 流程' },
    { id: 'b', name: 'B 技能', description: '做 B', enabled: false, pending: false, files: [], body: 'B 流程' },
    { id: 'c', name: 'C 技能', description: '做 C', enabled: true, pending: true, files: [], body: 'C 流程' },
  ];
  const section = skills.buildSkillIndexSection(records);
  assert.match(section, /## 可用技能（渐进披露）/);
  assert.ok(section.includes('- a：A 技能 —— 做 A'));
  assert.ok(!section.includes('B 技能'));
  assert.ok(!section.includes('C 技能'));
  assert.ok(section.includes(skills.SKILL_UNTRUSTED_RULES));

  const many = Array.from({ length: 30 }, (_, index) => ({ id: 'skill-' + index, name: 'S' + index, description: '', enabled: true, pending: false, files: [], body: '' }));
  const capped = skills.buildSkillIndexSection(many);
  assert.ok(capped.includes('另有 ' + (30 - skills.SKILL_INDEX_MAX) + ' 个技能未列出'));

  assert.equal(skills.searchSkills('A', records)[0].id, 'a');
  assert.equal(skills.searchSkills('B 流程', records)[0].id, 'b');
  assert.equal(skills.searchSkills('完全无关', records).length, 0);
});

test('Agent 技能上下文包含索引与工具说明', async () => {

  const { store, cleanup } = await tempStore();
  try {
    skills.installSkill({ id: 'demo', name: '演示技能', description: '演示用', body: '步骤' }, store);
    const context = skills.buildAgentSkillContext({ settings: { skillsEnabled: true }, dataDir: store.dataDir });
    assert.equal(context.settings.enabled, true);
    assert.deepEqual(context.skills.map((skill) => skill.id).sort(), ['builtin-ps2ae', 'builtin-sanmao-docs', 'demo']);
    assert.match(context.indexSection, /演示技能/);
    assert.match(context.toolHint, /skill_read/);
    const disabled = skills.buildAgentSkillContext({ settings: { skillsEnabled: false }, dataDir: store.dataDir });
    assert.equal(disabled.indexSection, '');
    assert.equal(disabled.toolHint, '');
    assert.equal(disabled.skills.length, 0);
  } finally {
    await cleanup();
  }
});

test('插件级技能上下文只暴露该插件已启用的子技能', async () => {
  const { store, cleanup } = await tempStore();
  try {
    const pluginOrigin = { key: 'a'.repeat(64), pluginId: 'demo-plugin', marketplace: 'codex-community', format: 'codex', name: 'Demo Plugin' };
    skills.installSkill({ id: 'plugin-child', name: '插件子技能', description: '插件内部流程', body: '插件步骤', pluginOrigin }, store);
    skills.installSkill({ id: 'other-child', name: '其他技能', description: '不应暴露', body: '其他步骤', pluginOrigin: { ...pluginOrigin, key: 'b'.repeat(64), pluginId: 'other-plugin', name: 'Other Plugin' } }, store);

    const context = skills.buildAgentSkillContext({ settings: { skillsEnabled: true }, dataDir: store.dataDir, skillIds: ['plugin-child'] });
    assert.deepEqual(context.skills.map((skill) => skill.id), ['plugin-child']);
    assert.deepEqual(context.allowedSkillIds, ['plugin-child']);
    assert.match(context.indexSection, /插件内部流程/);
    assert.doesNotMatch(context.indexSection, /不应暴露/);
  } finally {
    await cleanup();
  }
});

test('已安装技能通过元数据路由到自然语言请求', async () => {
  const { store, cleanup } = await tempStore();
  try {
    skills.installSkill({ id: 'luxun-voice', name: 'luxun-voice', description: '用鲁迅口吻写作', tags: ['鲁迅', '口吻', '风格'], body: '正文' }, store);
    const route = skillRouting.routeSkillRequest('用鲁迅的口吻赞美一位女生', skills.listSkills({ dataDir: store.dataDir, pending: false }));
    assert.equal(route.matched, true);
    assert.equal(route.skillId, 'luxun-voice');
  } finally {
    await cleanup();
  }
});

test('导入地址与主机安全校验', () => {
  for (const blocked of ['127.0.0.1', '10.0.0.5', '192.168.1.10', '172.16.3.4', '169.254.169.254', '[::1]', 'localhost', 'skill.internal', 'foo.local']) {
    assert.equal(skills.isBlockedSkillHost(blocked), true, blocked + ' 应当被拦截');
  }
  for (const allowed of ['example.com', 'raw.githubusercontent.com', 'github.com', '8.8.8.8']) {
    assert.equal(skills.isBlockedSkillHost(allowed), false, allowed + ' 不应当被拦截');
  }
  assert.throws(() => skills.assertSkillImportUrl('http://example.com/a.md'), /https/);
  assert.throws(() => skills.assertSkillImportUrl('https://user:pass@example.com/a.md'), /账号密码/);
  assert.throws(() => skills.assertSkillImportUrl('https://localhost/a.md'), /内网/);
  assert.throws(() => skills.assertSkillImportUrl('https://example.com:8080/a.md'), /443/);
  assert.equal(skills.assertSkillImportUrl('https://example.com/a.md').hostname, 'example.com');
});

test('解析 allowed-tools 并写入技能文档', async () => {
  assert.deepEqual(skills.normalizeSkillTools('image_generate, file_generate'), ['image_generate', 'file_generate']);
  assert.deepEqual(skills.normalizeSkillTools(['Read', 'Read', 'none']), ['Read']);
  assert.deepEqual(skills.normalizeSkillTools('非法 工具*名'), []);
  assert.deepEqual(skills.normalizeSkillTools(''), []);
  const parsed = skills.parseSkillDocument(['---', 'name: demo', 'allowed-tools: image_generate file_generate', '---', '', '正文'].join('\n'));
  assert.deepEqual(parsed.tools, ['image_generate', 'file_generate']);
  const composed = skills.composeSkillDocument({ name: 'demo', description: '', version: '', tools: parsed.tools }, '正文');
  assert.match(composed, /allowed-tools: image_generate, file_generate/);
  assert.deepEqual(skills.parseSkillDocument(composed).tools, ['image_generate', 'file_generate']);
  const { store, cleanup } = await tempStore();
  try {
    const installed = skills.installSkill({ id: 'demo', name: 'demo', body: '正文', tools: 'image_generate' }, store);
    assert.deepEqual(installed.tools, ['image_generate']);
    assert.match(skills.buildSkillToolContent(installed), /image_generate/);
    const reloaded = skills.readSkill('demo', store);
    assert.deepEqual(reloaded.tools, ['image_generate']);
  } finally {
    await cleanup();
  }
});

test('本机技能目录按标识去重', async () => {
  const first = await mkdtemp(path.join(tmpdir(), 'sanmao-local-a-'));
  const second = await mkdtemp(path.join(tmpdir(), 'sanmao-local-b-'));
  try {
    for (const [root, description] of [[first, '项目内'], [second, '用户目录']]) {
      await mkdir(path.join(root, 'demo-skill'), { recursive: true });
      await writeFile(path.join(root, 'demo-skill', 'SKILL.md'), ['---', 'name: 演示技能', 'description: ' + description, '---', '', '正文'].join('\n'));
    }
    const found = skills.listLocalAgentSkills({ dirs: [first, second] });
    assert.equal(found.length, 1);
    assert.equal(found[0].description, '项目内');
    await mkdir(path.join(second, 'other-skill'), { recursive: true });
    await writeFile(path.join(second, 'other-skill', 'SKILL.md'), '# 另一个\n\n正文');
    assert.equal(skills.listLocalAgentSkills({ dirs: [first, second] }).length, 2);
  } finally {
    await rm(first, { recursive: true, force: true });
    await rm(second, { recursive: true, force: true });
  }
});

test('repo skills directory can be explicitly imported into the runtime store', async () => {
  const dirs = skills.localAgentSkillDirs(process.cwd(), '');
  assert.ok(dirs.includes(path.join(process.cwd(), 'skills')));
  const found = skills.listLocalAgentSkills({ dirs: [path.join(process.cwd(), 'skills')] });
  const candidate = found.find((item) => item.id === 'video-download');
  assert.ok(candidate);
  const { store, cleanup } = await tempStore();
  try {
    assert.equal(skills.readSkill(candidate.id, store), null, 'repo template should need explicit import');
    const installed = skills.installSkillFromDocument({
      text: skills.readLocalSkillDocument(candidate.dir),
      id: candidate.id,
      files: skills.skillFilesFromDirectory(candidate.dir),
      source: 'local',
    }, store);
    assert.equal(installed.id, 'video-download');
    assert.equal(installed.source, 'local');
    assert.ok(installed.tools.includes('video_download'));
    assert.ok(skills.readSkill('video-download', store)?.body.includes('video_download'));
    assert.ok(skills.listSkills({ ...store, pending: false }).some((item) => item.id === 'video-download'));
  } finally {
    await cleanup();
  }
});

test('known executable repositories use the reviewed bundled integration Skill', async () => {
  const { store, cleanup } = await tempStore();
  try {
    const installed = skills.installBundledSkillForGithub({
      owner: 'yt-dlp',
      repo: 'yt-dlp',
      sourceUrl: 'https://github.com/yt-dlp/yt-dlp',
      pending: false,
    }, store);
    assert.ok(installed);
    assert.equal(installed.id, 'video-download');
    assert.equal(installed.source, 'local');
    assert.equal(installed.sourceUrl, 'https://github.com/yt-dlp/yt-dlp');
    assert.ok(installed.tools.includes('video_download'));
    assert.match(installed.body, /video_download/);
    const repeated = skills.installBundledSkillForGithub({ owner: 'yt-dlp', repo: 'yt-dlp', pending: true }, store);
    assert.equal(repeated.id, installed.id);
    assert.equal(repeated.pending, false);
    assert.equal(repeated.enabled, true);
    assert.equal(repeated.updatedAt, installed.updatedAt);
    assert.equal(skills.readSkill('video-download', { ...store, pending: true }), null);
    assert.equal(skills.installBundledSkillForGithub({ owner: 'yt-dlp', repo: 'yt-dlp', dir: 'other' }, store), null);
  } finally {
    await cleanup();
  }
});

test('GitHub 目标解析与归档地址', () => {
  assert.deepEqual(skills.parseGithubSkillTarget('owner/repo'), { owner: 'owner', repo: 'repo', ref: '', dir: '' });
  assert.deepEqual(skills.parseGithubSkillTarget('https://github.com/owner/repo'), { owner: 'owner', repo: 'repo', ref: '', dir: '' });
  assert.deepEqual(skills.parseGithubSkillTarget('https://github.com/owner/repo/tree/main/skills/demo'), { owner: 'owner', repo: 'repo', ref: 'main', dir: 'skills/demo' });
  assert.equal(skills.parseGithubSkillTarget('https://example.com/x'), null);
  assert.equal(skills.parseGithubSkillTarget('owner'), null);
  const target = skills.parseGithubSkillTarget('owner/repo');
  assert.deepEqual(skills.githubArchiveUrls(target), [
    'https://codeload.github.com/owner/repo/zip/HEAD',
    'https://codeload.github.com/owner/repo/zip/main',
    'https://codeload.github.com/owner/repo/zip/master',
  ]);
});

test('技能别名标签参与检索并写入文档', async () => {
  const parsed = skills.parseSkillDocument([
    '---', 'name: Bug Fixing', 'description: 定位并修复缺陷', 'tags: 报错, 修bug', 'aliases: 调试', '---', '', '正文',
  ].join('\n'));
  assert.deepEqual(parsed.tags, ['报错', '修bug', '调试']);
  const listed = skills.parseSkillDocument(['---', 'name: demo', 'tags:', '  - 剪辑', '  - 调色', '---', '', '正文'].join('\n'));
  assert.deepEqual(listed.tags, ['剪辑', '调色']);
  assert.deepEqual(skills.normalizeSkillTags('调色 剪辑'), ['调色', '剪辑']);
  assert.deepEqual(skills.normalizeSkillTags(['报错', '报错', '调试']), ['报错', '调试']);
  assert.deepEqual(skills.normalizeSkillTags('a, 报错'), ['报错']);

  const composed = skills.composeSkillDocument({ name: 'demo', description: '', version: '', tags: ['剪辑', '调色'] }, '正文');
  assert.match(composed, /tags: 剪辑, 调色/);
  assert.deepEqual(skills.parseSkillDocument(composed).tags, ['剪辑', '调色']);

  const { store, cleanup } = await tempStore();
  try {
    const installed = skills.installSkill({ id: 'bug-fixing', name: 'Bug Fixing', description: 'fix defects', tags: ['报错', '调试'], body: '正文' }, store);
    assert.deepEqual(installed.tags, ['报错', '调试']);
    const reloaded = skills.readSkill('bug-fixing', store);
    assert.deepEqual(reloaded.tags, ['报错', '调试']);
    assert.match(skills.buildSkillIndexSection([reloaded]), /（别名：报错、调试）/);
    const toolContent = JSON.parse(skills.buildSkillToolContent(reloaded));
    assert.deepEqual(toolContent.tags, ['报错', '调试']);
    assert.equal(skills.searchSkills('报错', [reloaded])[0].id, 'bug-fixing');
    assert.equal(skills.searchSkills('调试', [reloaded]).length, 1);
    assert.equal(skills.searchSkills('修一下这个报错', [reloaded])[0].id, 'bug-fixing');
  } finally {
    await cleanup();
  }
});

test('技能正文与附件支持按 offset 分段续读', async () => {
  const { store, cleanup } = await tempStore();
  try {
    const body = 'A'.repeat(12000) + 'B'.repeat(8000);
    const installed = skills.installSkill({ id: 'long', name: '长技能', body }, store);
    const first = JSON.parse(skills.buildSkillToolContent(installed));
    assert.equal(first.offset, 0);
    assert.equal(first.totalChars, 20000);
    assert.equal(first.truncated, true);
    assert.equal(first.content.length, skills.SKILL_TOOL_CONTENT_MAX_CHARS);
    assert.equal(first.nextOffset, skills.SKILL_TOOL_CONTENT_MAX_CHARS);
    assert.match(first.hint, /offset=/);

    const second = JSON.parse(skills.buildSkillToolContent(installed, null, first.nextOffset));
    assert.equal(second.truncated, false);
    assert.equal(second.nextOffset, null);
    assert.equal(second.offset, skills.SKILL_TOOL_CONTENT_MAX_CHARS);
    assert.equal(first.content + second.content, body);
    const beyond = JSON.parse(skills.buildSkillToolContent(installed, null, 99999));
    assert.equal(beyond.content, '');
    assert.equal(beyond.nextOffset, null);
    assert.match(beyond.hint, /已读完/);

    await writeFile(path.join(store.dataDir, 'skills', 'long', 'SKILL.md'), ['---', 'name: 超长技能', '---', '', 'D'.repeat(30000)].join('\n'));
    const clipped = skills.readSkill('long', store);
    assert.equal(clipped.bodyClipped, true);
    assert.equal(clipped.bodyChars, 30000);
    assert.equal(clipped.body.length, skills.SKILL_BODY_MAX_CHARS);
    const clippedHead = JSON.parse(skills.buildSkillToolContent(clipped));
    assert.equal(clippedHead.totalChars, 30000);
    assert.equal(clippedHead.truncated, true);
    const clippedTail = JSON.parse(skills.buildSkillToolContent(clipped, null, skills.SKILL_BODY_MAX_CHARS));
    assert.equal(clippedTail.truncated, false);
    assert.equal(clippedTail.content.length, 6000);

    const long = skills.installSkill({ id: 'long-save', name: '超长保存', body: 'E'.repeat(30000) }, store);
    assert.equal(long.bodyChars, 30000);
    assert.equal(long.bodyClipped, true);
    assert.equal(long.body.length, skills.SKILL_BODY_MAX_CHARS);
    const savedDoc = await readFile(path.join(store.dataDir, 'skills', 'long-save', 'SKILL.md'), 'utf8');
    assert.ok(savedDoc.trimEnd().endsWith('E'.repeat(500)), '磁盘上必须保留完整正文');
    const reread = skills.readSkill('long-save', store);
    const rereadHead = JSON.parse(skills.buildSkillToolContent(reread));
    assert.equal(rereadHead.totalChars, 30000);
    assert.equal(rereadHead.truncated, true);
    const rereadTail = JSON.parse(skills.buildSkillToolContent(reread, null, skills.SKILL_BODY_MAX_CHARS));
    assert.equal(rereadTail.content.length, 6000);
    assert.equal(rereadTail.truncated, false);
    const chunks = [rereadHead.content];
    let cursor = rereadHead.nextOffset;
    while (cursor !== null && chunks.length < 5) {
      const next = JSON.parse(skills.buildSkillToolContent(reread, null, cursor));
      chunks.push(next.content);
      cursor = next.nextOffset;
    }
    assert.ok(chunks.join('') === 'E'.repeat(30000), '分段读取必须能还原完整正文');

    const fromDoc = skills.installSkillFromDocument({
      id: 'doc-skill',
      text: ['---', 'name: 文档技能', 'tags: 剪辑', '---', '', 'F'.repeat(26000)].join('\n'),
    }, store);
    assert.equal(fromDoc.bodyChars, 26000);
    assert.equal(fromDoc.bodyClipped, true);
    assert.deepEqual(fromDoc.tags, ['剪辑']);
    assert.equal(JSON.parse(skills.buildSkillToolContent(fromDoc)).totalChars, 26000);

    await mkdir(path.join(store.dataDir, 'skills', 'long', 'references'), { recursive: true });
    await writeFile(path.join(store.dataDir, 'skills', 'long', 'references', 'big.md'), 'C'.repeat(20000));
    const head = skills.readSkillFile('long', 'references/big.md', store);
    assert.equal(head.chars, 20000);
    assert.equal(head.offset, 0);
    assert.equal(head.truncated, true);
    assert.equal(JSON.parse(skills.buildSkillToolContent(installed, head)).nextOffset, skills.SKILL_TOOL_CONTENT_MAX_CHARS);
    assert.equal(head.text.length, skills.SKILL_TOOL_CONTENT_MAX_CHARS);
    const tail = skills.readSkillFile('long', 'references/big.md', { ...store, offset: head.text.length });
    assert.equal(tail.offset, skills.SKILL_TOOL_CONTENT_MAX_CHARS);
    assert.equal(tail.truncated, false);
    assert.equal(tail.text.length, 8000);
    const toolResult = JSON.parse(skills.buildSkillToolContent(installed, tail));
    assert.equal(toolResult.truncated, false);
    assert.equal(toolResult.binary, undefined);
    assert.match(toolResult.content, /^C+$/);
  } finally {
    await cleanup();
  }
});


test('技能使用次数与编辑已安装技能', async () => {
  const { store, cleanup } = await tempStore();
  try {
    const installed = skills.installSkill({ id: 'demo', name: '演示技能', description: '旧简介', tags: ['旧别名'], body: '正文 A' }, store);
    assert.equal(installed.useCount, 0);
    assert.equal(installed.lastUsedAt, 0);

    const used = skills.recordSkillUsage('demo', store);
    assert.equal(used.useCount, 1);
    assert.ok(used.lastUsedAt > 0);
    assert.equal(skills.recordSkillUsage('missing', store), null);
    assert.equal(skills.readSkill('demo', store).useCount, 1);

    const edited = skills.updateSkill('demo', { name: '演示技能 v2', description: '新简介', tags: '报错, 调试', body: '# 新正文' }, store);
    assert.equal(edited.name, '演示技能 v2');
    assert.equal(edited.description, '新简介');
    assert.deepEqual(edited.tags, ['报错', '调试']);
    assert.equal(edited.body, '# 新正文');
    assert.equal(edited.useCount, 1);
    const onDisk = await readFile(path.join(store.dataDir, 'skills', 'demo', 'SKILL.md'), 'utf8');
    assert.match(onDisk, /# 新正文/);
    assert.match(onDisk, /tags: 报错, 调试/);
    assert.equal(skills.searchSkills('报错', [edited])[0].id, 'demo');

    skills.installSkill({ id: 'demo-long', name: '长技能', body: 'G'.repeat(30000) }, store);
    const tagged = skills.updateSkill('demo-long', { tags: ['长文'] }, store);
    assert.equal(tagged.bodyChars, 30000);
    assert.equal(tagged.bodyClipped, true);
    assert.deepEqual(tagged.tags, ['长文']);
    assert.equal(skills.updateSkill('demo-long', {}, store).body, tagged.body);

    assert.throws(() => skills.updateSkill('demo-long', { name: '   ' }, store), /名称不能为空/);
    assert.throws(() => skills.updateSkill('demo-long', { body: '   ' }, store), /内容不能为空/);
    assert.throws(() => skills.updateSkill('missing', {}, store), /不存在/);
  } finally {
    await cleanup();
  }
});

test('技能附件清单标注文本、二进制与脚本类型', async () => {
  const { store, cleanup } = await tempStore();
  try {
    const installed = skills.installSkill({
      id: 'kinds',
      name: '附件类型',
      body: '正文',
      files: [
        { path: 'references/guide.md', text: '参考资料' },
        { path: 'scripts/run.py', text: 'print(1)' },
        { path: 'scripts/check.bat', text: 'echo hi' },
        { path: 'assets/logo.png', base64: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64') },
      ],
    }, store);
    const content = JSON.parse(skills.buildSkillToolContent(installed));
    const byPath = Object.fromEntries(content.files.map((file) => [file.path, file]));
    assert.equal(byPath['references/guide.md'].kind, 'text');
    assert.equal(byPath['assets/logo.png'].kind, 'binary');
    assert.equal(byPath['scripts/run.py'].kind, 'script');
    assert.equal(byPath['scripts/check.bat'].kind, 'script');
    assert.match(byPath['scripts/run.py'].note, /永不执行/);

    const scriptFile = skills.readSkillFile('kinds', 'scripts/run.py', store);
    assert.equal(scriptFile.binary, false);
    const scriptContent = JSON.parse(skills.buildSkillToolContent(installed, scriptFile));
    assert.equal(scriptContent.kind, 'script');
    assert.match(scriptContent.script, /永不执行/);

    const textFile = skills.readSkillFile('kinds', 'references/guide.md', store);
    const textContent = JSON.parse(skills.buildSkillToolContent(installed, textFile));
    assert.equal(textContent.kind, 'text');
    assert.equal(textContent.script, undefined);

    const binaryFile = skills.readSkillFile('kinds', 'assets/logo.png', store);
    assert.equal(binaryFile.binary, true);
    assert.equal(skills.skillFileKind('assets/logo.png'), 'binary');
    assert.equal(skills.skillFileKind('scripts/check.bat'), 'script');
  } finally {
    await cleanup();
  }
});

test('常用技能排在技能索引与检索前面', () => {
  const base = { enabled: true, pending: false, files: [], tools: [], tags: [], body: '正文', description: '', createdAt: 0, updatedAt: 0, lastUsedAt: 0 };
  const records = Array.from({ length: 30 }, (_, index) => ({ ...base, id: 'skill-' + index, name: 'S' + index, useCount: index === 29 ? 5 : 0 }));
  const section = skills.buildSkillIndexSection(records);
  const firstRow = section.split('\n').find((line) => line.startsWith('- '));
  assert.ok(firstRow.startsWith('- skill-29'), '常用技能必须排在索引最前面');
  assert.ok(section.includes('另有 ' + (30 - skills.SKILL_INDEX_MAX) + ' 个技能未列出'));

  const found = skills.searchSkills('流程', [
    { ...base, id: 'rare', name: 'Rare', body: '流程说明', useCount: 0 },
    { ...base, id: 'often', name: 'Often', body: '流程说明', useCount: 3 },
  ]);
  assert.equal(found[0].id, 'often');
});

test('Skill capability uses injected ports for search, read and install', async () => {
  const { createTsRequire } = await import('./ts-require.mjs');
  const { executeSkillCapability } = createTsRequire(process.cwd())('./packages/tool-runtime/skill-capability');
  const skill = { id: 'demo', name: 'Demo', description: 'demo skill', tags: ['demo'], enabled: true, body: 'instructions' };
  const state = { skillToolCalls: 0, skillInstalls: 0, usedSkills: [] };
  const calls = [];
  const ports = {
    maxCalls: 6,
    maxInstalls: 2,
    searchSkills: () => [skill],
    readSkill: () => skill,
    readSkillFile: () => null,
    recordSkillUsage: (id) => calls.push(['usage', id]),
    buildSkillToolContent: (value) => JSON.stringify({ ok: true, id: value.id, content: value.body }),
    installSkill: () => ({ ...skill, id: 'installed', name: 'Installed', pending: false }),
    installSkillFromDocument: () => ({ ...skill, id: 'installed-doc', name: 'Installed document', pending: false }),
    fetchSkillText: async () => ({ text: '# Demo\ncontent', url: 'https://example.com/skill.md' }),
    parseGithubSkillTarget: () => null,
    fetchSkillFilesFromGithub: async () => ({ roots: [], candidates: [], document: '', files: [] }),
  };
  const context = { settings: { enabled: true, autoApprove: true }, skills: [skill], pending: [], indexSection: '', toolHint: '' };
  const signal = new AbortController().signal;
  const result = await executeSkillCapability({ state, call: { id: 'search-1', function: { name: 'skill_search' } }, args: { query: 'demo' }, skillContext: context, skillPorts: ports, signal, installer: { kind: 'agent', name: 'test', detail: 'test' }, parseToolArguments: () => ({}) });
  assert.deepEqual(JSON.parse(result.content), { ok: true, query: 'demo', resultCount: 1, skills: [{ id: 'demo', name: 'Demo', description: 'demo skill', tags: ['demo'] }], hint: '用 skill_read 读取需要的技能后再执行。' });
  const read = await executeSkillCapability({ state, call: { id: 'read-1', function: { name: 'skill_read' } }, args: { id: 'demo' }, skillContext: context, skillPorts: ports, signal, installer: { kind: 'agent', name: 'test', detail: 'test' }, parseToolArguments: () => ({}) });
  assert.equal(JSON.parse(read.content).content, 'instructions');
  const blockedRead = await executeSkillCapability({ state, call: { id: 'read-outside-plugin', function: { name: 'skill_read' } }, args: { id: 'demo' }, skillContext: { ...context, allowedSkillIds: ['different-plugin-skill'] }, skillPorts: ports, signal, installer: { kind: 'agent', name: 'test', detail: 'test' }, parseToolArguments: () => ({}) });
  assert.match(JSON.parse(blockedRead.content).error, /不包含这个技能/);
  assert.deepEqual(calls, [['usage', 'demo']], '越出所选插件范围时不得读取或记录其他技能');
  const canonicalDocument = await executeSkillCapability({ state, call: { id: 'read-2', function: { name: 'skill_read' } }, args: { id: 'demo', file: 'SKILL.md' }, skillContext: context, skillPorts: ports, signal, installer: { kind: 'agent', name: 'test', detail: 'test' }, parseToolArguments: () => ({}) });
  assert.equal(JSON.parse(canonicalDocument.content).content, 'instructions', '根级 SKILL.md 应读取技能正文，不应当作附件');
  const nestedDocument = await executeSkillCapability({ state, call: { id: 'read-3', function: { name: 'skill_read' } }, args: { id: 'demo', file: 'references/SKILL.md' }, skillContext: context, skillPorts: ports, signal, installer: { kind: 'agent', name: 'test', detail: 'test' }, parseToolArguments: () => ({}) });
  assert.match(JSON.parse(nestedDocument.content).error, /没有这个附件/);
  const installed = await executeSkillCapability({ state, call: { id: 'install-1', function: { name: 'skill_install' } }, args: { name: 'New skill', body: 'new instructions' }, skillContext: context, skillPorts: ports, signal, installer: { kind: 'agent', name: 'test', detail: 'test' }, parseToolArguments: () => ({}) });
  assert.equal(JSON.parse(installed.content).id, 'installed');
  assert.equal(state.skillToolCalls, 6);
  assert.equal(state.skillInstalls, 1);
});

test('skill_install uses a bundled integration before fetching executable GitHub repositories', async () => {
  const { createTsRequire } = await import('./ts-require.mjs');
  const { executeSkillCapability } = createTsRequire(process.cwd())('./packages/tool-runtime/skill-capability');
  const state = { skillToolCalls: 0, skillInstalls: 0, usedSkills: [] };
  const calls = [];
  const bundled = { id: 'video-download', name: 'video-download', description: 'download', tags: ['视频'], enabled: true, pending: false, body: 'video_download' };
  const ports = {
    maxCalls: 6,
    maxInstalls: 2,
    searchSkills: () => [],
    readSkill: () => null,
    readSkillFile: () => null,
    recordSkillUsage: () => {},
    buildSkillToolContent: () => '{}',
    installSkill: () => null,
    installSkillFromDocument: () => { throw new Error('should not fetch executable repository'); },
    installBundledSkill: (input) => { calls.push(input); return bundled; },
    fetchSkillText: async () => { throw new Error('should not fetch URL'); },
    parseGithubSkillTarget: () => ({ owner: 'yt-dlp', repo: 'yt-dlp', ref: '', dir: '' }),
    fetchSkillFilesFromGithub: async () => { throw new Error('should not fetch repository'); },
  };
  const result = await executeSkillCapability({
    state,
    call: { id: 'install-bundled', function: { name: 'skill_install' } },
    args: { url: 'https://github.com/yt-dlp/yt-dlp' },
    skillContext: { settings: { enabled: true, autoApprove: true }, skills: [], pending: [], indexSection: '', toolHint: '' },
    skillPorts: ports,
    signal: new AbortController().signal,
    installer: { kind: 'agent', name: 'test', detail: 'test' },
    parseToolArguments: () => ({}),
  });
  assert.equal(JSON.parse(result.content).id, 'video-download');
  assert.deepEqual(calls.map((input) => ({ owner: input.owner, repo: input.repo, dir: input.dir })), [{ owner: 'yt-dlp', repo: 'yt-dlp', dir: '' }]);
  assert.equal(state.skillInstalls, 1);
});

test('技能接口覆盖列表、导入、待确认与设置', async () => {
  const list = await readFile(new URL('../app/api/skills/route.ts', import.meta.url), 'utf8');
  const detail = await readFile(new URL('../app/api/skills/[id]/route.ts', import.meta.url), 'utf8');
  const importRoute = await readFile(new URL('../app/api/skills/import/route.ts', import.meta.url), 'utf8');
  const pending = await readFile(new URL('../app/api/skills/pending/[id]/route.ts', import.meta.url), 'utf8');
  const updateRoute = await readFile(new URL('../app/api/skills/[id]/update-check/route.ts', import.meta.url), 'utf8');
  const exportRoute = await readFile(new URL('../app/api/skills/[id]/export/route.ts', import.meta.url), 'utf8');
  for (const route of [list, detail, importRoute, pending, updateRoute, exportRoute]) {
    assert.ok(route.includes('isAdminRequest(request)'));
    assert.ok(route.includes("export const runtime = 'nodejs';"));
  }
  assert.match(list, /patchSettings\(patch\)/);
  assert.match(detail, /setSkillEnabled\(decode\(id\), Boolean\(data\.enabled\)\)/);
  assert.match(detail, /updateSkill\(decode\(id\), patch\)/);
  assert.match(importRoute, /skillFilesFromArchive\(buffer\)/);
  assert.match(importRoute, /fetchSkillFilesFromGithub\(target\)/);
  assert.match(importRoute, /installBundledSkillForGithub\(/);
  assert.match(importRoute, /listLocalAgentSkills\(\)\.find/);
  assert.match(importRoute, /readSelectionDirs\(/);
  assert.match(importRoute, /parsed\.roots\.length > 1/);
  assert.match(importRoute, /choices: parsed\.candidates/);
  assert.match(importRoute, /installArchiveSelection/);
  assert.match(importRoute, /installGithubSelection/);
  assert.match(pending, /approvePendingSkill\(key\)/);
  assert.match(pending, /discardPendingSkill\(key\)/);
  assert.match(updateRoute, /planSkillUpdate\(skill, latest\.document\)/);
  assert.match(updateRoute, /markSkillSourceChecked\(skill\.id/);
  assert.match(updateRoute, /installSkillFromDocument\(\{/);
  assert.match(updateRoute, /fetchSkillFilesFromGithub\(target, sourceDir \? \{ dir: sourceDir \} : \{\}\)/);
  assert.match(updateRoute, /archiveRootMatches\(parsed\.root, sourceDir\)/);
  assert.match(exportRoute, /skillMarkdown\(skill\)/);
  assert.match(exportRoute, /content-disposition/i);
});

test('模型写出的工具调用标记会被截断', () => {
  assert.equal(skills.stripToolCallMarkup('已完成安装，等待你确认。\n\n|<DSML|> calls>\n<|DSML|> invoke name="skill_search">'), '已完成安装，等待你确认。');
  assert.equal(skills.stripToolCallMarkup('先查一下。｜｜DSML｜｜ invoke name="x"'), '先查一下。');
  assert.equal(skills.stripToolCallMarkup('正常的技能说明文本。'), '正常的技能说明文本。');
});

test('模型把工具调用写成 <tool_call> 文本时同样截断', () => {
  const markup = '<tool_call>\n<function=playwright_browsersnapshot>\n</function>\n</tool_call>';
  assert.equal(skills.stripToolCallMarkup('已经打开页面了。\n\n' + markup), '已经打开页面了。');
  assert.equal(skills.stripToolCallMarkup('页面已打开，接下来在搜索框里输入关键词。\n\n<'), '页面已打开，接下来在搜索框里输入关键词。');
  assert.equal(skills.stripToolCallMarkup('<function=browser_click>'), '', '标记在最前面时不该留下空壳');
  assert.equal(skills.stripToolCallMarkup('先看一眼 <tool_calls>再决定'), '先看一眼');
  assert.equal(skills.stripToolCallMarkup('这里提到 tool_call 但没写成标记。'), '这里提到 tool_call 但没写成标记。');
  // 我们自己注入到上下文里的标记，被模型当正文续写出来时同样要截掉（实测整条回复就是 "<" 加这句）。
  assert.equal(skills.stripToolCallMarkup('<\n\n[上一条回复已生成文件：page-x.yml（application/octet-stream, 1 KB, artifactId=a）]'), '');
  assert.equal(skills.stripToolCallMarkup('已经打开了。\n\n[用户上传文件：a.pdf]'), '已经打开了。');
});

test('多技能来源目录会被保存并用于精确回抓', async () => {
  const { store, cleanup } = await tempStore();
  try {
    const text = '---\nname: 翻译演示\ndescription: 演示\n---\n\n# 正文\n';
    const installed = skills.installSkillFromDocument({ text, source: 'github', sourceUrl: 'owner/repo', sourceDir: 'skills/translate' }, store);
    assert.equal(installed.sourceDir, 'skills/translate');
    assert.equal(skills.readSkill(installed.id, store).sourceDir, 'skills/translate');
    assert.equal(skills.skillSummary(installed).sourceDir, 'skills/translate');
    const legacy = skills.installSkill({ name: '旧技能演示', body: '# 正文' }, store);
    assert.equal(skills.readSkill(legacy.id, store).sourceDir, '');
  } finally {
    await cleanup();
  }
});

test('技能来源更新检测与导出分享', async () => {
  const { store, cleanup } = await tempStore();
  try {
    const document = (body) => skills.composeSkillDocument({ name: '更新演示', description: '看更新', version: '1.0' }, body);
    const installed = skills.installSkillFromDocument({ text: document('# 步骤\n\n第一步。'), source: 'url', sourceUrl: 'https://example.com/SKILL.md' }, store);
    assert.match(installed.sourceHash, /^[0-9a-f]{64}$/);
    assert.ok(installed.sourceCheckedAt > 0);

    const same = skills.planSkillUpdate(installed, document('# 步骤\n\n第一步。'));
    assert.equal(same.status, 'same');
    assert.equal(same.localEdited, false);
    assert.equal(same.remote.version, '1.0');

    const changed = skills.planSkillUpdate(installed, document('# 步骤\n\n第二步。'));
    assert.equal(changed.status, 'updated');
    assert.ok(changed.remote.chars > 0);

    skills.updateSkill(installed.id, { body: '# 步骤\n\n本地改过。' }, store);
    const edited = skills.planSkillUpdate(skills.readSkill(installed.id, store), document('# 步骤\n\n第一步。'));
    assert.equal(edited.status, 'same');
    assert.equal(edited.localEdited, true);

    const checked = skills.markSkillSourceChecked(installed.id, { sourceHash: changed.sourceHash }, store);
    assert.equal(checked.sourceHash, changed.sourceHash);
    assert.ok(checked.sourceCheckedAt > 0);

    const metaPath = path.join(store.dataDir, 'skills', installed.id, 'meta.json');
    const legacyMeta = JSON.parse(await readFile(metaPath, 'utf8'));
    delete legacyMeta.sourceHash;
    await writeFile(metaPath, JSON.stringify(legacyMeta), 'utf8');
    const legacy = skills.readSkill(installed.id, store);
    assert.equal(legacy.sourceHash, '');
    assert.equal(skills.planSkillUpdate(legacy, document('# 步骤\n\n本地改过。')).status, 'same');

    const long = skills.installSkill({ name: '长技能', body: 'x'.repeat(skills.SKILL_BODY_MAX_CHARS + 120) }, store);
    const markdown = skills.skillMarkdown(long);
    assert.ok(markdown.includes('name: 长技能'));
    assert.ok(markdown.includes('x'.repeat(skills.SKILL_BODY_MAX_CHARS + 120)));
  } finally {
    await cleanup();
  }
});
test('备份用技能目录枚举与路径解析', async () => {
  const { store, cleanup } = await tempStore();
  try {
    skills.installSkill({ name: '备份演示', description: '备份', body: '# 正文' }, store);
    const id = skills.resolveSkillId('备份演示');
    const skillDir = path.join(store.dataDir, 'skills', id);
    await mkdir(path.join(skillDir, 'references'), { recursive: true });
    await writeFile(path.join(skillDir, 'references', '说明.md'), '# 参考', 'utf8');
    await mkdir(path.join(skillDir, 'node_modules'), { recursive: true });
    await writeFile(path.join(skillDir, 'node_modules', 'x.js'), 'x', 'utf8');
    await writeFile(path.join(skillDir, '.hidden'), 'x', 'utf8');

    const root = skills.resolveSkillsDir(store);
    assert.deepEqual(skills.listInstalledSkillDirs(root).map((entry) => entry.id), [id]);

    const listed = skills.listSkillFilesForBackup(skillDir).map((entry) => entry.path).sort();
    assert.deepEqual(listed, ['SKILL.md', 'meta.json', 'references/说明.md']);

    assert.equal(skills.resolveSkillArchivePath(root, id + '/SKILL.md'), path.join(root, id, 'SKILL.md'));
    assert.equal(skills.resolveSkillArchivePath(root, id + '/references/说明.md'), path.join(root, id, 'references', '说明.md'));
    assert.equal(skills.resolveSkillArchivePath(root, '../outside.md'), '');
    assert.equal(skills.resolveSkillArchivePath(root, 'a/../../b.md'), '');
    assert.equal(skills.resolveSkillArchivePath(root, 'SKILL.md'), '');
    assert.equal(skills.resolveSkillArchivePath(root, 'C:/x.md'), '');
    assert.equal(skills.resolveSkillArchivePath(root, ''), '');
  } finally {
    await cleanup();
  }
});
test('来源接口状态码转成可读提示', () => {
  assert.equal(skills.skillHttpErrorMessage(403), '下载失败（HTTP 403）：来源接口限流，请过几分钟再试');
  assert.equal(skills.skillHttpErrorMessage(429, 'GitHub 目录接口失败'), 'GitHub 目录接口失败（HTTP 429）：来源接口限流，请过几分钟再试');
  assert.equal(skills.skillHttpErrorMessage(404), '下载失败：来源地址不存在（HTTP 404）');
  assert.equal(skills.skillHttpErrorMessage(500), '下载失败（HTTP 500）');
  assert.equal(skills.skillHttpErrorMessage(500, 'GitHub 目录接口失败'), 'GitHub 目录接口失败（HTTP 500）');
});

test('来源下载使用 Undici 环境代理以兼容受支持的旧 Node 22 版本', async () => {
  const previousHttpProxy = process.env.HTTP_PROXY;
  const previousHttpsProxy = process.env.HTTPS_PROXY;
  const previousNoProxy = process.env.NO_PROXY;
  let requestInit;
  process.env.HTTP_PROXY = 'http://127.0.0.1:8080';
  process.env.HTTPS_PROXY = 'http://127.0.0.1:8080';
  process.env.NO_PROXY = 'localhost,127.0.0.1';
  try {
    const result = await skills.fetchSkillBytes('https://example.com/file.txt', {
      maxBytes: 64,
      fetcher: async (_url, init) => {
        requestInit = init;
        return new Response('ok');
      },
    });
    assert.equal(result.data.toString(), 'ok');
    assert.ok(requestInit.dispatcher, 'remote downloads must use the environment-aware proxy dispatcher');
  } finally {
    if (previousHttpProxy === undefined) delete process.env.HTTP_PROXY;
    else process.env.HTTP_PROXY = previousHttpProxy;
    if (previousHttpsProxy === undefined) delete process.env.HTTPS_PROXY;
    else process.env.HTTPS_PROXY = previousHttpsProxy;
    if (previousNoProxy === undefined) delete process.env.NO_PROXY;
    else process.env.NO_PROXY = previousNoProxy;
  }
});

test('没有代理环境变量时远程下载仍使用 Undici 地址族自动选择', async () => {
  const keys = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy'];
  const previous = new Map(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  try {
    const isolatedSkills = await import(`${skillsModuleUrl}#without-proxy`);
    let requestInit;
    const result = await isolatedSkills.fetchSkillBytes('https://example.com/file.txt', {
      maxBytes: 64,
      fetcher: async (_url, init) => {
        requestInit = init;
        return new Response('ok');
      },
    });
    assert.equal(result.data.toString(), 'ok');
    assert.ok(requestInit.dispatcher, 'downloads without proxy settings must use the configured Undici agent');
  } finally {
    for (const key of keys) {
      const value = previous.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('来源下载按流式分块报告已收取字节数与总大小', async () => {
  const progress = [];
  const result = await skills.fetchSkillBytes('https://example.com/file.bin', {
    maxBytes: 16,
    onProgress: (receivedBytes, totalBytes) => progress.push([receivedBytes, totalBytes]),
    fetcher: async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2]));
        controller.enqueue(new Uint8Array([3, 4]));
        controller.enqueue(new Uint8Array([5]));
        controller.close();
      },
    }), { headers: { 'content-length': '5' } }),
  });

  assert.deepEqual([...result.data], [1, 2, 3, 4, 5]);
  assert.deepEqual(progress, [[2, 5], [4, 5], [5, 5]]);
});

test('来源下载校验 Range 响应并返回归档总长度', async () => {
  let requestedRange = '';
  const result = await skills.fetchSkillBytes('https://example.com/archive.zip', {
    maxBytes: 3,
    range: { start: 4, end: 6 },
    fetcher: async (_url, init) => {
      requestedRange = init.headers.range;
      return new Response(new Uint8Array([4, 5, 6]), {
        status: 206,
        headers: { 'content-range': 'bytes 4-6/10', 'content-length': '3' },
      });
    },
  });

  assert.equal(requestedRange, 'bytes=4-6');
  assert.deepEqual([...result.data], [4, 5, 6]);
  assert.equal(result.rangeTotalBytes, 10);
});

test('来源下载拒绝不匹配或被忽略的 Range 响应', async () => {
  for (const response of [
    new Response('full response'),
    new Response(new Uint8Array([1, 2, 3]), { status: 206, headers: { 'content-range': 'bytes 0-2/10' } }),
  ]) {
    await assert.rejects(() => skills.fetchSkillBytes('https://example.com/archive.zip', {
      maxBytes: 3,
      range: { start: 4, end: 6 },
      fetcher: async () => response,
    }), /不支持安全的分段续传|不匹配的分段范围/);
  }
});
