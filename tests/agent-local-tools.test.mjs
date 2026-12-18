import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { parseHyperframesRequest, selectHyperframesTurn } = load('./packages/agent-core/hyperframes-request');
const { selectSanmaoDocsRequest, matchSanmaoDocs } = load('./packages/agent-core/sanmao-docs-request');
const { runSanmaoDocs } = load('./apps/api/agent-sanmao-docs');
const { commandStepPreview, commandOutputPreview } = load('./lib/agent/command-step-preview');
const { readCommandSteps } = load('./lib/agent/command-step-history');
const { SANMAO_DOCS_SKILL_ID, SANMAO_DOCS_SKILL_NAME, SANMAO_DOCS_TOOL } = load('./packages/contracts/sanmao-docs');
const store = load('./lib/skills');

const recipe = 'hyperframes init test-demo --example blank\ncd test-demo\nhyperframes render --output test.mp4';
const question = '超级画布里怎么添加 MCP 服务？';

test('only the explicit bounded HyperFrames recipe resolves to a local operation', () => {
  const expected = { project: 'test-demo', output: 'test.mp4' };
  assert.deepEqual(parseHyperframesRequest(recipe), expected);
  assert.deepEqual(parseHyperframesRequest('用「hyperframes-cli」技能：' + recipe), expected);
  assert.deepEqual(parseHyperframesRequest('用「HyperFrames by HeyGen」插件：' + recipe), expected);
  assert.deepEqual(selectHyperframesTurn('用「HyperFrames by HeyGen」插件：' + recipe, [], 'plugin:' + 'a'.repeat(64)), { kind: 'recipe', request: expected });
  assert.equal(parseHyperframesRequest('请解释命令：\n' + recipe), null);
  assert.equal(parseHyperframesRequest(recipe.replace('cd test-demo', 'cd elsewhere')), null);
  assert.equal(parseHyperframesRequest(recipe.replace('test.mp4', '../test.mp4')), null);
  assert.equal(parseHyperframesRequest(recipe + '\nnode extra.js'), null);
});

test('a HyperFrames follow-up only carries the most recent concrete task into planning', () => {
  const previous = { role: 'user', content: '用「papercraft」技能：生成一段 12 秒竖屏视频，带配音。' };
  const followup = { role: 'user', content: '有工具！你自己调用！' };
  const turn = selectHyperframesTurn(followup.content, [previous, { role: 'assistant', content: '没有工具。' }, followup]);
  assert.equal(turn?.kind, 'composition');
  assert.equal(turn.seconds, 12);
  assert.equal(turn.aspect, '9:16');
  assert.equal(turn.speech, 'zh');
  assert.equal(selectHyperframesTurn(followup.content, [previous, { role: 'user', content: question }, followup]), null);
});

test('explicit video deliverables auto-route to the local renderer with requested output specs', () => {
  const instruction = '生成一段10秒倒计时动画，数字从10到0，赛博朋克风格，霓虹光效，1080p，30fps，H.264编码，输出MP4。';
  const turn = selectHyperframesTurn(instruction, []);
  assert.equal(turn?.kind, 'composition');
  assert.equal(turn.seconds, 10);
  assert.equal(turn.resolution, '1080p');
  assert.equal(turn.fps, 30);
  assert.equal(turn.output, 'sanmao-video.mp4');
  assert.equal(selectHyperframesTurn('怎么制作10秒倒计时视频？', []), null);
  assert.equal(selectHyperframesTurn('只给我写一个倒计时视频分镜方案', []), null);
  assert.equal(selectHyperframesTurn('帮我做一个支持音频、视频、文本及文件一键转码的小工具。', []), null);
  assert.equal(selectHyperframesTurn('帮我生成一个 8 秒的转码工具宣传视频。', [])?.kind, 'composition');
  assert.equal(selectHyperframesTurn('请把下面的剧本制作成可下载的 HTML 文件：\n\n# 短片分镜\n' + '【镜头】风吹过黄昏里的树。\n'.repeat(110), []), null);
  assert.equal(selectHyperframesTurn('# 短片剧本\n' + '【镜头1】红土和背光中的画面。\n【音效】风声，远雷。\n'.repeat(80) + '请帮我生成一张海报', []), null);
});

test('the local guide has explicit entry points and only auto-routes platform help', () => {
  for (const text of [
    '你好', 'Codex App Server 如何报告命令退出码？', '帮我修一下我的平台，参考 Codex 的终端执行',
    '不要查，SANMAO.AI 的终端执行怎么用？', '翻译：SANMAO.AI 的技能怎么用？',
    '请在 SANMAO.AI 画布里生成图片', '超级画布里怎么添加 MCP 服务？另外，帮我添加这个服务',
    '本平台的命令怎么执行？再运行一下测试', '如何使用 SANMAO.AI 的命令？顺便帮我渲染视频',
    '超级画布里面怎么导出 HTML？然后导出选中的节点', recipe,
  ]) assert.equal(selectSanmaoDocsRequest(text), null, text);
  assert.equal(selectSanmaoDocsRequest(question, 'another-skill'), null);
  assert.deepEqual(selectSanmaoDocsRequest(question), { question, explicit: false });
  assert.equal(matchSanmaoDocs(question).id, 'skills');
  assert.deepEqual(selectSanmaoDocsRequest('打开 SANMAO.AI 平台指南'), { question: '打开 SANMAO.AI 平台指南', explicit: false });
  assert.deepEqual(selectSanmaoDocsRequest('/sanmao-docs'), { question: '', explicit: true });
  assert.deepEqual(selectSanmaoDocsRequest('/sanmao-docs 终端执行'), { question: '终端执行', explicit: true });
  assert.deepEqual(selectSanmaoDocsRequest(question, SANMAO_DOCS_SKILL_ID), { question, explicit: true });
  assert.deepEqual(selectSanmaoDocsRequest(`用「${SANMAO_DOCS_SKILL_NAME}」技能：终端执行`), { question: '终端执行', explicit: true });
});

test('the guide reads its bundled reference through the skill port and observes a real lookup', async () => {
  const events = [];
  const usage = [];
  const sources = [];
  const options = {
    request: selectSanmaoDocsRequest(question),
    skillsEnabled: true,
    runId: 'fixture-run',
    skills: {
      readSkill: (id) => store.readSkill(id),
      readSkillFile: (id, file) => { sources.push(file); return store.readSkillFile(id, file); },
      recordSkillUsage: (id) => usage.push(id),
    },
    observer: { emit: (event) => events.push(event) },
    signal: new AbortController().signal,
    onLookup() {},
  };
  const answer = (await runSanmaoDocs(options)).body;
  assert.equal(answer.ok, true);
  assert.equal(answer.skills[0].id, SANMAO_DOCS_SKILL_ID);
  assert.match(answer.message, /我的连接.+手动连接其他服务/);
  assert.ok(answer.message.includes('/builtin-skills/sanmao-docs/references/skills.md'));
  assert.deepEqual(sources, ['references/skills.md']);
  assert.deepEqual(usage, [SANMAO_DOCS_SKILL_ID]);
  assert.deepEqual(events.map(({ phase, identity }) => [phase, identity]), [['started', SANMAO_DOCS_TOOL], ['completed', SANMAO_DOCS_TOOL]]);
  assert.equal(events[1].operationId, `fixture-run:${SANMAO_DOCS_TOOL}`);

  const directory = (await runSanmaoDocs({ ...options, request: selectSanmaoDocsRequest('/sanmao-docs') })).body;
  assert.match(directory.message, /可以查询这些 SANMAO.AI 用法/);
  assert.equal(directory.message.match(/\/references\/[a-z]+\.md/g).length, 7);
  assert.match((await runSanmaoDocs({ ...options, request: selectSanmaoDocsRequest('/sanmao-docs 月球车') })).body.message, /没有找到匹配主题/);
  assert.deepEqual(sources, ['references/skills.md']);
});

test('a disabled guide cannot look up content and a missing article does not fabricate an answer', async () => {
  const options = {
    request: selectSanmaoDocsRequest(question), skillsEnabled: true, signal: new AbortController().signal,
    skills: { readSkill: () => ({ enabled: false }), readSkillFile: () => assert.fail('disabled guide read a file'), recordSkillUsage: () => assert.fail('recorded usage') },
    observer: { emit() {} }, onLookup() {},
  };
  assert.equal(await runSanmaoDocs(options), null);
  const explicit = { ...options, request: selectSanmaoDocsRequest(question, SANMAO_DOCS_SKILL_ID) };
  assert.match((await runSanmaoDocs(explicit)).body.message, /技能管理.*启用/);
  assert.match((await runSanmaoDocs({ ...explicit, skillsEnabled: false, skills: { ...options.skills, readSkill: () => assert.fail('global switch was ignored') } })).body.message, /启用技能系统/);
  const failure = await runSanmaoDocs({ ...explicit, skills: { ...options.skills, readSkill: () => ({ enabled: true }), readSkillFile: () => null } });
  assert.equal(failure.body.ok, false);
  assert.match(failure.publicError, /未能读取/);
  assert.equal(failure.body.skills, undefined);
});

test('a restored command receipt keeps exit evidence and does not claim a running command was completed', () => {
  const input = { id: '1', label: '项目检查', executable: 'npm', args: ['run', 'test'], directory: '/project',
    state: 'running', exitCode: null, durationMs: 80, stdout: 'not ok 2 fixture message\n# fail 1',
    stderr: 'fixture-private-body\nindex.ts(1,1): error TS2322: fixture source', outputTruncated: false };
  const live = commandStepPreview(input, true);
  assert.equal(live.state, 'running');
  assert.match(live.stdout, /not ok 2\n# fail 1/);
  assert.match(live.stderr, /error TS2322/);
  assert.doesNotMatch(JSON.stringify(live), /fixture-private-body|fixture message|fixture source/);
  assert.equal(readCommandSteps([live])[0].state, 'unknown');
  assert.equal(readCommandSteps([{ ...live, state: 'failed', exitCode: 7 }])[0].exitCode, 7);
});


test('restored terminal receipts keep a complete bounded command and mark output clipped by history', () => {
  const command = 'Get-Content -Raw src/index.ts; ' + 'x'.repeat(700);
  const step = readCommandSteps([{
    id: 'long-command', label: '项目检查', directory: '/project', executable: 'PowerShell', args: [command],
    state: 'succeeded', exitCode: 0, durationMs: 2, stdout: 'o'.repeat(16_001), stderr: '', outputTruncated: false,
  }], true)[0];
  assert.equal(step.args[0], command, 'the 2,048-character terminal contract is not cut at 320 characters');
  assert.equal(step.stdout.length, 16_000);
  assert.equal(step.outputTruncated, true, 'history-level clipping is visible instead of silent');
  assert.equal(commandStepPreview({ ...step, kind: 'file' }).kind, 'file');
});

test('agent command output redaction hides generic token assignments before provider analysis', () => {
  const result = commandOutputPreview({ stdout: 'TS2304: Cannot find name\nTOKEN=fixture-private-token\n', stderr: 'Build failed', outputTruncated: false }, false);
  assert.match(result.stdout, /TS2304/);
  assert.match(result.stdout, /敏感输出已隐藏/);
  assert.doesNotMatch(JSON.stringify(result), /fixture-private-token/);
});

test('terminal preview exposes numeric test counts, structured project facts and known failure classes only', () => {
  const receipt = { id: '1', label: '沙箱终端', executable: 'PowerShell（MXC 操作系统沙箱）', args: ['node --test'],
    state: 'running', directory: '/fixture', exitCode: null, durationMs: 200, outputTruncated: false,
    stdout: 'ℹ tests 12\nℹ pass 10\nℹ fail 2\nCreating an optimized production build ... private data\nfixture-private',
    stderr: 'TypeError: fixture-private\nTOKEN=hidden\nMODULE_NOT_FOUND: fixture-private' };
  const live = commandStepPreview(receipt, true);
  assert.match(live.stdout, /ℹ tests 12\nℹ pass 10\nℹ fail 2\nCreating an optimized production build/);
  assert.match(live.stderr, /TypeError[\s\S]*MODULE_NOT_FOUND/);
  assert.doesNotMatch(JSON.stringify(live), /private|TOKEN|hidden/);
  const done = { ...receipt, state: 'succeeded', exitCode: 0, stderr: '' };
  const manifest = commandStepPreview({ ...done, args: ['cat package.json'], stdout: JSON.stringify({ scripts: { build: 'private body', custom: 'other' } }) }, true);
  assert.equal(manifest.stdout, '常用脚本：build');
  assert.equal(commandStepPreview({ ...done, args: ['node --version'], stdout: 'v24.2.1' }, true).stdout, '版本：24.2.1');
});
