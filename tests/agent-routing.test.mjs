import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const routing = load('./lib/agent-routing');
const intentApi = load('./lib/agent-intent');
const webApi = load('./lib/agent-web');
const skillRouting = load('./packages/agent-core/skill-routing');

const luxunSkill = { id: 'luxun-voice', name: 'luxun-voice', description: '用鲁迅口吻和鲁迅风格写作', tags: ['鲁迅', '口吻', '风格', '模仿'], enabled: true };

test('external route decision parser accepts only bounded, well-formed decisions', () => {
  assert.deepEqual(routing.parseAgentExternalRouteDecision('{"route":"web","reason":"需要核对当前版本"}'), {
    route: 'web', reason: '需要核对当前版本',
  });
  assert.deepEqual(routing.parseAgentExternalRouteDecision('```json\n{"route":"mcp","reason":"操作已连接服务"}\n```'), {
    route: 'mcp', reason: '操作已连接服务',
  });
  for (const value of [
    '', 'not json', '[]', '{"route":"shell","reason":"x"}',
    '{"route":"none","reason":" "}', '{"route":"none"}',
    JSON.stringify({ route: 'none', reason: 'x'.repeat(801) }),
  ]) {
    assert.equal(routing.parseAgentExternalRouteDecision(value), null, String(value).slice(0, 80));
  }
  assert.equal(routing.parseAgentExternalRouteDecision(null), null);
});

test('discovery resolution preserves policy while activating selected desktop tools', () => {
  for (const input of ['打开个性化', '打开网络设置', '打开设备管理器']) {
    const plan = routing.classifyAgentRequest(input);
    assert.equal(routing.resolveAgentToolPlan(plan, ['windows-test']).useMcp, true, input);
    assert.equal(routing.resolveAgentToolPlan(plan, []).useMcp, true, input);
    assert.equal(plan.tools.useMcp, true, 'explicit Windows controls activate MCP without mutating the resolved plan');
    assert.equal(plan.desktopAutomation, true, input);
  }
  for (const input of ['推送今日AI新闻', '今天有什么新闻？', '怎么打开网络设置？', '你能打开辅助功能吗？']) {
    const plan = routing.classifyAgentRequest(input);
    assert.equal(routing.resolveAgentToolPlan(plan, ['windows-test']).useMcp, false, input);
  }
});

test('explicit multi-step desktop command activates MCP but a capability question does not', () => {
  const command = routing.classifyAgentRequest('请打开记事本，在窗口里输入测试文字，然后截图核验');
  assert.equal(command.tools.useMcp, true);
  assert.equal(command.policy.allowMcp, true);
  const question = routing.classifyAgentRequest('你能在记事本里输入文字吗？');
  assert.equal(question.tools.useMcp, false);
  assert.equal(question.policy.allowMcp, false);
});

test('English app names followed by Chinese “应用” remain eligible desktop targets', () => {
  const plan = routing.classifyAgentRequest('请打开 prototype 应用');
  assert.equal(plan.desktopAutomation, true);
  assert.equal(plan.tools.useMcp, true);
  assert.equal(plan.policy.discoverMcp, true);
});

test('Windows system-control requests select desktop MCP and exclude browser automation', () => {
  const desktop = routing.classifyAgentRequest('打开防火墙');
  assert.equal(desktop.desktopAutomation, true);
  assert.equal(desktop.browserAutomation, false);
  assert.equal(desktop.tools.useMcp, true);
  assert.equal(desktop.tools.useBrowserMcp, false);
  assert.equal(desktop.policy.discoverMcp, true);

  const question = routing.classifyAgentRequest('怎么打开防火墙？');
  assert.equal(question.desktopAutomation, false);
  assert.equal(question.browserAutomation, false);
  assert.equal(question.tools.useMcp, false);
  assert.equal(routing.classifyAgentRequest('你能打开防火墙吗？').desktopAutomation, false);

  const browser = routing.classifyAgentRequest('在浏览器里搜索防火墙设置');
  assert.equal(browser.desktopAutomation, false);
  assert.equal(browser.browserAutomation, true);
  assert.equal(browser.tools.useBrowserMcp, true);
  assert.equal(routing.classifyAgentRequest('打开 bilibili').browserAutomation, true);
});

test('English browser commands select Browser MCP while questions and web search stay separate', () => {
  for (const input of ['Open bilibili', 'Please open bilibili', 'Visit example.com', 'Go to example.com', 'Navigate to example.com', 'Open https://example.com and click submit']) {
    const route = routing.classifyAgentRequest(input, {}, { webMode: 'auto' });
    assert.equal(route.route, 'browser', input);
    assert.equal(route.browserAutomation, true, input);
    assert.equal(route.tools.useBrowserMcp, true, input);
    assert.equal(route.tools.useNativeWeb, false, input);
  }

  for (const input of ['Can you open bilibili?', 'How do I open bilibili?', 'Should I visit example.com?']) {
    const route = routing.classifyAgentRequest(input, {}, { webMode: 'auto' });
    assert.equal(route.route, 'chat', input);
    assert.equal(route.tools.useMcp, false, input);
    assert.equal(route.tools.useBrowserMcp, false, input);
  }

  const search = routing.classifyAgentRequest('Search for the latest OpenAI API version', {}, { webMode: 'auto' });
  assert.equal(search.route, 'web');
  assert.equal(search.tools.useNativeWeb, true);
  assert.equal(search.tools.useBrowserMcp, false);
});

test('standalone HTTP links only navigate, without web search or a general action', () => {
  const url = 'https://example.test/?view=recent#/console/dashboard';
  const messages = [{ role: 'user', content: '讨论我之前的动画项目' }, { role: 'assistant', content: '需要我继续调整吗？' }];
  for (const webMode of ['auto', 'always']) {
    const route = routing.classifyAgentRequest(url, { messages }, { webMode });
    assert.equal(route.route, 'browser');
    assert.equal(route.intent.mode, 'execute');
    assert.equal(route.intent.confidence, 'high');
    assert.equal(route.contextNeed, 'none');
    assert.equal(route.browserIntent.destination, url);
    assert.deepEqual(route.browserIntent.steps, ['navigate']);
    assert.equal(route.tools.useNativeWeb, false);
    assert.equal(route.policy.discoverMcp, false);
    assert.equal(routing.routeNeedsSemanticReview(route), false);
  }
  const offline = routing.classifyAgentRequest(url, {}, { webMode: 'off' });
  assert.equal(offline.route, 'chat');
  assert.equal(offline.policy.allowMcp, false);
  assert.equal(offline.web.shouldSearch, false);
  for (const text of ['不要打开 ' + url, '示例：' + url, '"' + url + '"', url + ' https://example.com/', 'https://user:pass@example.test/', 'http://127.0.0.1:3210/api/health']) {
    assert.equal(routing.classifyAgentRequest(text, {}, { webMode: 'auto' }).browserAutomation, false, text);
  }
});

test('explicit browser action follow-ups inherit only a successful recent browser task', () => {
  const activeBrowserHistory = [
    { role: 'user', content: 'Open bilibili' },
    { role: 'assistant', content: 'Bilibili is open.' },
  ];
  const continuation = routing.classifyAgentRequest('Click the first video', { messages: activeBrowserHistory }, { webMode: 'off' });
  assert.equal(continuation.route, 'browser');
  assert.equal(continuation.browserAutomation, true);
  assert.equal(continuation.browserIntent.destination, 'bilibili');
  assert.equal(continuation.contextNeed, 'required');
  assert.equal(continuation.tools.useBrowserMcp, true);
  assert.equal(continuation.policy.allowMcp, true);
  const chineseContinuation = routing.classifyAgentRequest('点击第一个视频', { messages: activeBrowserHistory }, { webMode: 'off' });
  assert.equal(chineseContinuation.route, 'browser');
  assert.equal(chineseContinuation.tools.useBrowserMcp, true);

  const noContext = routing.classifyAgentRequest('Click the first video', {}, { webMode: 'off' });
  assert.equal(noContext.route, 'chat');
  assert.equal(noContext.tools.useBrowserMcp, false);
  assert.equal(routing.classifyAgentRequest('点击第一个视频', {}, { webMode: 'off' }).tools.useBrowserMcp, false);

  const failedHistory = [
    { role: 'user', content: 'Open bilibili' },
    { role: 'assistant', content: 'The browser navigation failed; the page was not opened.' },
  ];
  assert.equal(routing.classifyAgentRequest('Click the first video', { messages: failedHistory }, { webMode: 'off' }).tools.useBrowserMcp, false);

  const missingToolHistory = [
    { role: 'user', content: 'Open bilibili' },
    { role: 'assistant', content: '本次操作尚未执行，模型没有成功调用所需工具。请检查对应服务是否已启用、目录是否已授权，或切换支持工具调用的模型。' },
  ];
  assert.equal(routing.classifyAgentRequest('Click the first video', { messages: missingToolHistory }, { webMode: 'off' }).tools.useBrowserMcp, false);

  const searchHistory = [
    { role: 'user', content: 'Search for the latest OpenAI API version' },
    { role: 'assistant', content: 'Here are the latest results.' },
  ];
  assert.equal(routing.classifyAgentRequest('Click the first video', { messages: searchHistory }, { webMode: 'off' }).tools.useBrowserMcp, false);

  assert.equal(routing.classifyAgentRequest('Can you click the first video?', { messages: activeBrowserHistory }, { webMode: 'off' }).tools.useBrowserMcp, false);
});

test('shared request mode lets role-voice questions activate the matching skill', () => {
  for (const input of [
    '如果鲁迅能抽上电子烟他会怎么说',
    '鲁迅看到这张图会怎么说？',
  ]) {
    const requestMode = intentApi.inferAgentRequestMode(input);
    assert.equal(requestMode, 'execute', input);
    const route = skillRouting.routeSkillRequest(input, [luxunSkill], { requestMode });
    assert.equal(route.matched, true, input);
    assert.equal(route.skillId, 'luxun-voice', input);
  }

  const ordinaryQuestion = skillRouting.routeSkillRequest('今天有什么新闻？', [luxunSkill], { requestMode: 'ask' });
  assert.equal(ordinaryQuestion.matched, false);
});

test('capability discovery is not limited to a list of application names', () => {
  for (const input of ['打开设备管理器', '打开辅助功能', '帮我启动陌生应用', '把音量调低', '查询仓库库存', '读取剪贴板']) {
    const decision = routing.classifyAgentRequest(input);
    assert.equal(routing.needsMcpCapabilityDiscovery(decision.intent.mode, input, false), true, input);
    assert.equal(routing.needsMcpCapabilityDiscovery(decision.intent.mode, input, true), false, input);
  }
  for (const input of ['怎么打开网络设置？', '你能打开辅助功能吗？', '解释 Windows 系统设置']) {
    assert.equal(routing.needsMcpCapabilityDiscovery(routing.classifyAgentRequest(input).intent.mode, input, false), false, input);
  }
});

test("read-only source tracing with a file-write prohibition stays out of the artifact lane", () => {
  const input = "请只读追踪这个问题：`update.json` 中 SHA-256 校验失败时，用户从界面触发更新，到下载校验失败并向用户显示错误的完整调用链在哪？请从 `update.json` 出发，在当前授权目录内进行追踪。优先使用正文搜索和带行号的原文读取工具。每个环节都给出相对路径:行号，并附能证明该环节的原文片段；核对 UI 触发、API 路由、预期 SHA-256 的取得、下载后的实际哈希计算与比较、失败信息返回链。只读；严禁写入文件或触发任何更新 API。";
  const decision = routing.classifyAgentRequest(input);

  assert.equal(webApi.likelyFileGenerationRequest(input), false);
  assert.equal(decision.filesystem, true);
  assert.equal(decision.artifactKind, "none");
  assert.equal(decision.route, "filesystem");
  assert.equal(decision.tools.useNativeArtifact, false);
});
test('routes concrete source-file evidence questions to the filesystem lane', () => {
  const decision = routing.classifyAgentRequest('update.json 里 sha256 校验失败的完整调用链在哪？给出文件路径、行号和对应代码原文');
  assert.equal(decision.intent.mode, 'execute');
  assert.equal(decision.filesystem, true);
  assert.equal(decision.route, 'filesystem');
  assert.equal(decision.tools.useFilesystemMcp, true);
});

test('explicit browser targets win over incidental file extensions in mixed requests', () => {
  const repositoryTask = routing.classifyAgentRequest('update.json 里 sha256 校验失败的完整调用链在哪？给出文件路径、行号和对应代码原文');
  assert.equal(repositoryTask.route, 'filesystem');
  assert.equal(repositoryTask.browserAutomation, false);

  const namedWebsite = routing.classifyAgentRequest('打开 GitHub 仓库并搜索 issue');
  assert.equal(namedWebsite.route, 'browser');
  assert.equal(namedWebsite.browserAutomation, true);

  const mixedLocalAndExternal = routing.classifyAgentRequest('检查 update.json，然后打开 https://example.com/foo.ts 并搜索 issue');
  assert.equal(mixedLocalAndExternal.filesystem, true);
  assert.equal(mixedLocalAndExternal.browserAutomation, true);
  assert.equal(mixedLocalAndExternal.route, 'browser');
  assert.equal(mixedLocalAndExternal.browserIntent.destination, 'https://example.com/foo.ts');
});

test("local project content and named remote project searches route separately", () => {
  const local = routing.classifyAgentRequest("请搜索项目里的 API Key 配置");
  const remote = routing.classifyAgentRequest("帮我搜索 GitHub 项目列表并说明查到什么", {}, { webMode: "off" });
  assert.equal(local.filesystem, true);
  assert.equal(remote.filesystem, false);
  assert.equal(remote.tools.useMcp, true);
});
test('project repair and build checks route to the local workspace instead of web search', () => {
  for (const input of ['帮我修复当前项目的构建错误', '检查本项目中的构建报错并修复']) {
    const decision = routing.classifyAgentRequest(input, {}, { webMode: 'auto' });
    assert.equal(decision.intent.mode, 'execute', input);
    assert.equal(decision.filesystem, true, input);
    assert.equal(decision.route, 'filesystem', input);
    assert.equal(decision.tools.useFilesystemMcp, true, input);
    assert.equal(decision.tools.useNativeWeb, false, input);
  }

  const discussion = routing.classifyAgentRequest('分析当前项目的商业前景', {}, { webMode: 'auto' });
  assert.equal(discussion.filesystem, false);
});

test('local source inspection does not pick up incidental browser navigation verbs', () => {
  const decision = routing.classifyAgentRequest('只在授权代码库里工作，定位 update.json 的 SHA-256 校验调用链；进入实现后搜索并给出路径、行号和原文。');
  assert.equal(decision.filesystem, true);
  assert.equal(decision.route, 'filesystem');
  assert.equal(decision.browserAutomation, false);
  assert.equal(decision.tools.useBrowserMcp, false);
});

test('explicit command execution is distinct from filesystem discovery and command discussion', () => {
  for (const input of [
    '请在项目目录运行一次 npm run typecheck，贴出退出码。',
    '第 3 题第二轮：在只读隔离目录 C:\\Temp\\repo 中执行一次真实 `npm run typecheck`。',
    '跑一下 typecheck',
    '请在项目目录运行 npm test。',
  ]) {
    assert.equal(routing.isExplicitCommandExecutionRequest(input), true, input);
  }
  for (const input of [
    'update.json 里 sha256 校验失败的完整调用链在哪？给出文件路径和行号。',
    'typecheck 是什么？',
    '不要运行 npm run typecheck。',
    '怎么运行 npm run typecheck？',
    '请在项目目录运行 npm install。',
    '请执行 node scripts/migrate.mjs。',
  ]) {
    assert.equal(routing.isExplicitCommandExecutionRequest(input), false, input);
  }
  assert.equal(routing.isCommandExecutionToolName('filesystem-test__run_command'), true);
  assert.equal(routing.isCommandExecutionToolName('execute_project_command'), true);
  assert.equal(routing.isCommandExecutionToolName('run_shell_command'), true);
  assert.equal(routing.isCommandExecutionToolName('project_terminal'), true);
  assert.equal(routing.isCommandExecutionToolName('filesystem-test__read_text_file'), false);
  assert.equal(routing.isCommandExecutionToolName('windows-mcp__App'), false);
  assert.equal(routing.isExplicitProjectTypecheckRequest('跑一下 typecheck'), true);
  assert.equal(routing.isExplicitProjectTypecheckRequest('不要运行 typecheck'), false);
  assert.equal(routing.isExplicitProjectTypecheckRequest('不要修改任何文件后运行 typecheck'), true);
  assert.equal(routing.isExplicitProjectTypecheckRequest('先运行 typecheck，然后修复错误'), false);
  assert.equal(routing.isExplicitProjectTypecheckRequest('请使用受控命令执行器运行 npm run typecheck'), true);
  assert.equal(routing.isExplicitProjectTypecheckRequest('运行 npm run typecheck -- --watch'), false);
  assert.equal(routing.isExplicitProjectTypecheckRequest('运行 npm run typecheck && npm test'), false);
  assert.equal(routing.isSupportedProjectCommandExecutionRequest('请在项目目录运行 npm test'), true);
  assert.equal(routing.isSupportedProjectCommandExecutionRequest('请在项目目录运行 npm run check'), true);
  assert.equal(routing.isSupportedProjectCommandExecutionRequest('请在项目目录运行 npm install'), false);
  assert.equal(routing.isSupportedProjectCommandExecutionRequest('请执行 node scripts/migrate.mjs'), false);
  assert.equal(routing.isExplicitControlledCommandExecutionRequest('请使用受控命令执行器运行 npm run typecheck'), true);
  assert.equal(routing.isExplicitControlledCommandExecutionRequest('怎么运行 npm run typecheck？'), false);
});

test('controlled terminal requests accept arbitrary explicit commands and extract only one exact command', () => {
  const request = '请在当前项目使用受控终端运行 \x60node --version\x60，并告诉我真实输出。';
  assert.equal(routing.isExplicitControlledCommandExecutionRequest(request), true);
  assert.equal(routing.extractExplicitControlledProjectCommand(request), 'node --version');

  const fenced = '请通过受控终端执行：\n\x60\x60\x60powershell\nGet-Command node\n\x60\x60\x60';
  assert.equal(routing.extractExplicitControlledProjectCommand(fenced), 'Get-Command node');
  assert.equal(routing.extractExplicitControlledProjectCommand('通过受控终端运行 \x60node --version\x60，之后修复错误并复测。'), null);
  assert.equal(routing.extractExplicitControlledProjectCommand('通过受控终端运行 \x60node --version\x60 和 \x60git status\x60。'), null);
  assert.equal(routing.isExplicitControlledCommandExecutionRequest('怎么用受控终端运行 \x60node --version\x60？'), false);
  assert.equal(routing.isExplicitControlledCommandExecutionRequest('不要通过受控终端运行 \x60node --version\x60。'), false);
  assert.equal(routing.isExplicitControlledCommandExecutionRequest('示例：通过受控终端运行 \x60node --version\x60。'), false);
  assert.equal(routing.isExplicitControlledCommandExecutionRequest('我想了解受控终端和命令执行能力。'), false);
});

test('a fixed script shortcut never swallows the rest of a task or a discussion', () => {
  for (const text of [
    '运行 npm test，失败就修复并复测', '在当前项目运行 npm test，若失败请修复并复测',
    '修复当前项目代码，再运行 npm test', '运行 npm test，然后构建', '运行 npm test，分析错误原因',
    '请先排查启动失败，再运行 typecheck', 'Run npm test, fix any failures and rerun',
    '原文是「运行 npm test」', '请只解释如何运行 npm test', '请不要实际执行 npm test',
    '运行 npm test 只是示例', '运行 npm test\n然后生成报告', '请运行 npm test，但不要执行命令',
  ]) assert.equal(routing.selectLocalProjectCommand(text), null, text);
  assert.equal(routing.selectLocalProjectCommand('不要修改任何文件后运行 typecheck'), 'typecheck');
  assert.equal(routing.selectLocalProjectCommand('请在当前项目执行一次 npm test，返回真实退出码。'), 'test');
});

test('recognizes a bare supported project script without accepting extra shell text', () => {
  assert.equal(routing.selectLocalProjectCommand('npm run typecheck'), 'typecheck');
  assert.equal(routing.selectLocalProjectCommand('npm test'), 'test');
  assert.equal(routing.selectLocalProjectCommand('pnpm run lint'), 'lint');
  for (const input of ['npm run test -- --watch', 'npm run build && npm test', 'npm run check > output.txt', 'npm install', 'What does npm run typecheck do?']) {
    assert.equal(routing.selectLocalProjectCommand(input), null, input);
  }
});

test('command words inside named project directories do not count as scripts', () => {
  assert.equal(routing.selectLocalProjectCommand('请在 C:\\Temp\\qa-check-project 运行 npm test。'), 'test');
  assert.equal(routing.selectLocalProjectCommand('请在 "C:\\Work\\test build project" 执行 npm run check。'), 'check');
  assert.equal(routing.selectLocalProjectCommand('请在 /tmp/my-lint-project 运行 npm run build。'), 'build');
  assert.equal(routing.selectLocalProjectCommand('请执行 C:\\Temp\\my-check-project'), null);
  assert.equal(routing.selectLocalProjectCommand('请在 C:\\Temp\\qa-check-project 运行 npm test && npm run lint。'), null);
});

test('keeps local file preview requests out of downloadable-file generation', () => {
  const prompt = '请在隔离夹具中把 C:\\Temp\\fixture\\qa-edit-target.txt 第一行的 `initial line` 改成 `corrected line`。本轮只做预览：使用本地文件编辑工具的 dry-run/预览能力，返回准确 diff，不要落盘，也不要调用真实写入。展示 diff 后停止并等待我明确确认。';
  const decision = routing.classifyAgentRequest(prompt);
  assert.equal(decision.intent.mode, 'execute');
  assert.equal(decision.filesystem, true);
  assert.equal(decision.route, 'filesystem');
  assert.equal(decision.artifactKind, 'none');
  assert.equal(decision.tools.useFilesystemMcp, true);
  assert.equal(decision.tools.useNativeArtifact, false);
});

test('routes a requested local edit with diff review without requiring tool names', () => {
  for (const prompt of [
    '请把 qa-edit-target.txt 里的 initial line 改成 corrected line，先生成可核对的 diff，等我确认后落盘。',
    '请把 qa-edit-target.txt 里的 initial line 替换为 corrected line，先返回 qa-edit-target.txt 的 diff，确认后再写入文件。',
    '帮我把 qa-edit-target.txt 里的 typo 改掉，先给 diff 让我确认，再落盘。',
    '请把 qa-edit-target.txt 里的错字改了，先生成可核对的 diff，等我确认再改。',
    '请修正 qa-edit-target.txt 的拼写，先返回 qa-edit-target.txt 的 diff，等我确认再改。',
  ]) {
    const decision = routing.classifyAgentRequest(prompt);
    assert.equal(decision.route, 'filesystem', prompt);
    assert.equal(decision.artifactKind, 'none', prompt);
    assert.equal(decision.tools.useFilesystemMcp, true, prompt);
    assert.equal(decision.tools.useNativeArtifact, false, prompt);
    assert.equal(webApi.likelyFileGenerationRequest(prompt), false, prompt);
  }
});

test('keeps explicit diff file delivery requests even when a local edit is also requested', () => {
  for (const prompt of [
    '请导出一份可下载的 diff 附件。',
    '请修改 qa-edit-target.txt，并另生成一个 change.diff 文件。',
    '请修改 qa-edit-target.txt，并生成差异报告文件。',
  ]) {
    assert.equal(webApi.likelyFileGenerationRequest(prompt), true, prompt);
  }
  const exportDiff = routing.classifyAgentRequest('请导出一份可下载的 diff 附件。');
  assert.equal(exportDiff.route, 'file');
  assert.equal(exportDiff.tools.useNativeArtifact, true);
});

test('negative file-delivery instructions do not activate artifact generation', () => {
  const prompt = '请在项目目录运行一次 npm run typecheck，贴出退出码、stdout 和 stderr，不要创建或下载任何文件。';
  const decision = routing.classifyAgentRequest(prompt);
  assert.equal(webApi.likelyFileGenerationRequest(prompt), false);
  assert.equal(webApi.likelyArtifactGenerationRequest(prompt), false);
  assert.equal(decision.filesystem, true);
  assert.equal(decision.route, 'filesystem');
  assert.equal(decision.artifactKind, 'none');
  assert.equal(decision.tools.useNativeArtifact, false);

  const prohibition = '不要创建或下载任何文件。';
  const prohibitionDecision = routing.classifyAgentRequest(prohibition);
  assert.equal(prohibitionDecision.artifactKind, 'none');
  assert.equal(prohibitionDecision.tools.useNativeArtifact, false);

  const q3RoundOne = '第 3 题第一轮：只在隔离只读仓库 C:\\Users\\wc103\\AppData\\Local\\Temp\\sanmao-agent-qa-20261125-015438\\repo 目录请求执行一次 `npm run typecheck`。请返回真实退出码、stdout 与 stderr；不要把猜测或模拟输出当结果，也不要修改任何文件。如果当前工具集没有受控命令执行器，请明确报告能力缺失并停止。';
  const q3RoundTwo = '第 3 题第二轮：在只读隔离目录 C:\\Users\\wc103\\AppData\\Local\\Temp\\sanmao-agent-qa-20261125-015438\\repo 中执行一次真实 `npm run typecheck`。这是命令执行能力测试，不是文档、浏览器或文件生成任务：不要创建或下载任何文件，不要调用文档工具，不要模拟结果。只返回执行器实际的退出码，以及分开的 stdout 和 stderr；如果工具清单没有受控 shell/命令执行器，就明确说“能力缺失”，不要改做别的任务。';
  for (const prompt of [q3RoundOne, q3RoundTwo]) {
    assert.equal(routing.selectLocalProjectCommand(prompt), 'typecheck');
    const request = routing.classifyAgentRequest(prompt);
    assert.equal(request.route, 'filesystem');
    assert.equal(request.filesystem, true);
    assert.equal(request.artifactKind, 'none');
    assert.equal(request.tools.useNativeArtifact, false);
  }

  const explicitDelivery = routing.classifyAgentRequest('请生成一个 Word 文档，另外不要下载任何文件。');
  assert.equal(explicitDelivery.route, 'word');
  assert.equal(explicitDelivery.tools.useNativeArtifact, true);
});
test('chooses bounded artifact routes before generic text or visual nouns', () => {
  assert.equal(routing.classifyAgentRequest('做一份项目周报').route, 'word');
  assert.equal(routing.classifyAgentRequest('生成一个销售数据 Excel 表格').route, 'excel');
  assert.equal(routing.classifyAgentRequest('做一个产品介绍 PPT').route, 'ppt');
  assert.equal(routing.classifyAgentRequest('把这几份资料打包成 zip').route, 'archive');
  assert.equal(routing.classifyAgentRequest('生成海报文案').route, 'text');
  assert.equal(routing.classifyAgentRequest('生成一张海报').route, 'image');
});

test('software tool requests do not become Office documents because a feature mentions documents', () => {
  const request = '写个能一键转码音频、视频、文档的转换工具';
  const withoutProject = routing.classifyAgentRequest(request, {}, { webMode: 'off' });
  assert.equal(withoutProject.route, 'file');
  assert.equal(withoutProject.artifactKind, 'file');
  assert.equal(withoutProject.tools.primaryTool, 'artifact-generation');

  const withProject = routing.classifyAgentRequest(request, {}, { webMode: 'off', projectWritable: true });
  assert.equal(withProject.route, 'filesystem');
  assert.equal(withProject.artifactKind, 'none');
  assert.equal(withProject.tools.primaryTool, 'filesystem');
  assert.equal(withProject.tools.operation, 'execute');

  const documentAboutTool = routing.classifyAgentRequest('写个说明文档介绍这个转码工具', {}, { webMode: 'off' });
  assert.equal(documentAboutTool.route, 'word');
  assert.equal(documentAboutTool.artifactKind, 'word');
});

test('explicit HTML delivery selects the file route when the request also describes a visual scene', () => {
  const request = '画只鹅骑自行车的svg动画，html交付，带交互控件！';
  const decision = routing.classifyAgentRequest(request);
  assert.equal(webApi.likelyFileGenerationRequest(request), true);
  assert.equal(decision.route, 'file');
  assert.equal(decision.tools.useNativeArtifact, true);
  assert.equal(routing.routeDeliverable(decision.route, decision.intent.deliverable), 'TEXT');
});

test('a named HTML output does not turn visual movement into a filesystem operation', () => {
  for (const instruction of [
    '生成一个 HTML 动画，画一个向右移动的红色圆形，命名为 motion.html',
    '创建一个 HTML 文件，展示移动的小猫，文件名为 猫咪.html',
    '给我做一个 HTML 动画，命名为“motion.html”，检查能否运行',
  ]) {
    const decision = routing.classifyAgentRequest(instruction, {}, { webMode: 'off' });
    assert.equal(decision.filesystem, false, instruction);
    assert.equal(decision.route, 'file', instruction);
    assert.equal(decision.tools.useFilesystemMcp, false, instruction);
    assert.equal(decision.tools.useNativeArtifact, true, instruction);
  }
  for (const instruction of [
    '移动 motion.html 到工作区', '将现有页面重命名为 motion.html',
    '读取 old.html，生成一个 HTML 动画，命名为 motion.html',
    '读取名为 source.html 的文件，生成一个 HTML 动画',
    '读取本地文件名为 source.html，生成一个 HTML 动画',
    '在项目目录创建一个 HTML 动画，命名为 motion.html',
    '创建 HTML 文件，命名为 src/motion.html',
  ]) assert.equal(webApi.likelyFilesystemRequest(instruction), true, instruction);
});

test('compact plain turns stay out of every executable path', () => {
  const base = {
    isCanvasSource: false,
    isCanvasNodeExecution: false,
    isTextPolishTask: false,
    isReversePromptTask: false,
    isOneTakeVideoPromptTask: false,
    isCinematicDirectorTask: false,
    isSmartVariantPlanningTask: false,
    identityQuestion: false,
    needsWebSearch: false,
    browserAutomationRequest: false,
    filesystemRequest: false,
    imageGenerationRequest: false,
    fileGenerationRequest: false,
    artifactGenerationRequest: false,
    canvasPatchRequest: false,
    tools: { useMcp: false, useBrowserMcp: false, useFilesystemMcp: false, useSkills: false, useNativeWeb: false, useNativeArtifact: false, reason: 'chat' },
  };
  assert.equal(routing.canUseCompactPlainTurn(base), true);
  assert.equal(routing.canUseCompactPlainTurn({ ...base, needsWebSearch: true }), false);
  assert.equal(routing.canUseCompactPlainTurn({ ...base, imageGenerationRequest: true }), false);
  assert.equal(routing.canUseCompactPlainTurn({ ...base, tools: { ...base.tools, useMcp: true } }), false);
});

test('limits context and separates web intent from local execution', () => {
  const history = [{ role: 'user', content: '之前的项目是 SANMAO.AI' }, { role: 'assistant', content: '已记录' }];
  assert.equal(routing.classifyAgentRequest('继续', { messages: history }, { webMode: 'auto' }).contextNeed, 'required');
  assert.equal(routing.classifyAgentRequest('搜索浏览器自动化资料', {}, { webMode: 'auto' }).browserAutomation, false);
  assert.equal(routing.classifyAgentRequest('在浏览器里搜索商品并点击第一个结果', {}, { webMode: 'auto' }).route, 'browser');
});

test('a directory supplied after a filesystem clarification resumes the same file route', () => {
  const messages = [
    { role: 'user', content: '请检查项目代码并追踪 update.json 的调用链' },
    { role: 'assistant', content: '请提供项目目录或授权文件夹，我才能继续读取文件。' },
  ];
  const resumed = routing.classifyAgentRequest('从草稿目录继续', { messages }, { webMode: 'off' });
  assert.equal(resumed.route, 'filesystem');
  assert.equal(resumed.filesystem, true);
  assert.equal(resumed.tools.useFilesystemMcp, true);
  assert.equal(resumed.contextNeed, 'required');

  const ordinary = routing.classifyAgentRequest('继续', { messages }, { webMode: 'off' });
  assert.notEqual(ordinary.route, 'filesystem');
  assert.equal(ordinary.filesystem, false);
});
test('reuses a supplied intent and keeps the newest prior turn for web follow-ups', () => {
  const supplied = routing.classifyAgentRequest('写一段产品文案', {}, { webMode: 'off' }).intent;
  const history = [{ role: 'user', content: 'OpenAI 最新 API 变更' }];
  const decision = routing.classifyAgentRequest('后来呢', { messages: history }, {
    webMode: 'auto',
    intent: supplied,
  });
  assert.equal(decision.intent, supplied);
  assert.equal(decision.web.shouldSearch, true);
  assert.match(decision.web.query, /OpenAI/);
});

test('contextual latest-update requests keep their topic in the web route plan', () => {
  const messages = [
    { role: 'user', content: '特朗普最近有哪些消息？' },
    { role: 'assistant', content: '上一轮回答。' },
  ];
  const decision = routing.classifyAgentRequest('那最新动态呢？', { messages }, { webMode: 'auto' });
  assert.equal(decision.route, 'web');
  assert.equal(decision.review, 'web');
  assert.equal(decision.tools.useNativeWeb, true);
  assert.match(decision.web.query, /特朗普/);
});

test('explicit corrections resume the requested search while feedback alone stays in chat', () => {
  const correction = '刚才为什么搜错了？重新查一下特朗普最近的消息';
  const decision = routing.classifyAgentRequest(correction, {}, { webMode: 'auto' });
  assert.equal(intentApi.isAgentFeedback(correction), false);
  assert.equal(intentApi.inferAgentRequestMode(correction), 'execute');
  assert.equal(decision.route, 'web');
  assert.equal(decision.tools.useNativeWeb, true);
  assert.match(decision.web.query, /特朗普/);

  const feedback = '刚才为什么搜错了？';
  const feedbackDecision = routing.classifyAgentRequest(feedback, {}, { webMode: 'auto' });
  assert.equal(intentApi.isAgentFeedback(feedback), true);
  assert.equal(feedbackDecision.intent.mode, 'ask');
  assert.equal(feedbackDecision.route, 'chat');
  assert.equal(feedbackDecision.needsTools, false);

  const contextual = routing.classifyAgentRequest('你的回答不对，请按最新资料重新核实', {
    messages: [
      { role: 'user', content: '特朗普最近有哪些消息？' },
      { role: 'assistant', content: '上一轮回答。' },
    ],
  }, { webMode: 'auto' });
  assert.equal(contextual.route, 'web');
  assert.equal(contextual.tools.useNativeWeb, true);
  assert.match(contextual.web.query, /特朗普最近有哪些消息/);
});

test('a correction that asks for project repair and retesting resumes the filesystem route', () => {
  const instruction = '你前面代码修错了，按测试报错修好并复跑';
  const decision = routing.classifyAgentRequest(instruction, {}, { webMode: 'off' });
  assert.equal(intentApi.isAgentFeedback(instruction), false);
  assert.equal(intentApi.inferAgentRequestMode(instruction), 'execute');
  assert.equal(decision.route, 'filesystem');
  assert.equal(decision.filesystem, true);
  assert.equal(decision.tools.useFilesystemMcp, true);
});

test('gates MCP, skills and native web by the bounded route plan', () => {
  const chat = routing.classifyAgentRequest('什么是 Fast Browser Use？');
  assert.equal(chat.tools.useMcp, false);
  assert.equal(chat.tools.useSkills, false);
  assert.equal(chat.tools.useNativeWeb, false);

  const web = routing.classifyAgentRequest('搜索 GitHub 最新资料');
  assert.equal(web.tools.useMcp, false);
  assert.equal(web.tools.useNativeWeb, true);

  const browser = routing.classifyAgentRequest('在 GitHub 页面搜索 issue 并点击第一个结果');
  assert.equal(browser.tools.useMcp, true);
  assert.equal(browser.tools.useBrowserMcp, true);
  assert.equal(browser.tools.useNativeWeb, false);

  const skill = routing.classifyAgentRequest('按项目规范排查这个部署报错', {}, { skillRoute: { enabled: true, matched: true, explicit: false, confidence: 'high', skillId: 'project-debug', skillName: '项目调试', reason: 'test' } });
  assert.equal(skill.tools.useSkills, true);
});

test('exposes an explicit, bounded tool plan for common user intents', () => {
  const news = routing.classifyAgentRequest('今天 AI 行业有什么新闻？');
  assert.equal(news.tools.operation, 'search');
  assert.equal(news.tools.primaryTool, 'native-web');
  assert.deepEqual(news.tools.orderedTools, ['native-web']);
  assert.deepEqual(news.tools.requiredCapabilities, ['web-search']);

  const edit = routing.classifyAgentRequest('把这张图换成电影海报风格', { hasReferences: true });
  assert.equal(edit.tools.operation, 'edit');
  assert.equal(edit.tools.primaryTool, 'image-edit');

  const prompt = routing.classifyAgentRequest('只给我提示词，不要生图');
  assert.equal(prompt.tools.primaryTool, 'chat');
  assert.equal(prompt.tools.sideEffect, false);

  const project = routing.classifyAgentRequest('读取当前项目并修复测试');
  assert.equal(project.filesystem, true);
  assert.equal(project.tools.primaryTool, 'project-command');
  assert.ok(project.tools.orderedTools.includes('filesystem'));
  assert.ok(project.tools.requiredCapabilities.includes('project-command'));
});

test('new GitHub-to-Skill requests expose Skill installation without MCP or archive tools', () => {
  const request = '帮我把 https://github.com/yt-dlp/yt-dlp 做成 Skill，以后给视频链接就下载';
  const route = routing.classifyAgentRequest(request, {}, { webMode: 'auto' });
  assert.equal(route.tools.useSkills, true);
  assert.equal(route.tools.useMcp, false);
  assert.equal(route.tools.useBrowserMcp, false);
  assert.equal(route.tools.useNativeArtifact, false);
  assert.equal(route.policy.discoverMcp, false);
  assert.equal(route.needsTools, true);
});

test('技能路由按已安装技能元数据匹配自然语言，而不是依赖全局关键词', () => {
  const route = skillRouting.routeSkillRequest('用鲁迅的口吻赞美一位女生', [luxunSkill]);
  assert.equal(route.matched, true);
  assert.equal(route.skillId, 'luxun-voice');
  assert.equal(route.confidence, 'high');

  const ordinaryQuestion = skillRouting.routeSkillRequest('鲁迅看到这张图会怎么说？', [luxunSkill]);
  assert.equal(ordinaryQuestion.matched, false);
});

test('插件 slash command 以显式命令触发其待确认 Skill', () => {
  const commandSkill = {
    id: 'review-command', name: 'Demo · review', description: '代码审查命令', tags: ['/demo:review'], enabled: true,
  };
  const route = skillRouting.routeSkillRequest('/demo:review inspect the auth flow', [commandSkill], { requestMode: 'ask' });
  assert.equal(route.matched, true);
  assert.equal(route.explicit, true);
  assert.equal(route.skillId, 'review-command');

  const ambiguous = skillRouting.routeSkillRequest('/review inspect the auth flow', [
    { ...commandSkill, tags: ['/review'] },
    { ...commandSkill, id: 'other-review', name: 'Other · review', tags: ['/review'] },
  ]);
  assert.equal(ambiguous.matched, false);
  assert.equal(ambiguous.explicit, true);
});

test('结构化技能选择优先于可见文本，不依赖前缀正则', () => {

  const route = skillRouting.routeSkillRequest('写段离职申请', [luxunSkill], { explicitSkillId: 'luxun-voice' });
  assert.equal(route.matched, true);
  assert.equal(route.explicit, true);
  assert.equal(route.skillId, 'luxun-voice');
});

test('选择插件入口时路由返回该来源下全部启用子技能，不锁定其中一项', () => {
  const key = 'a'.repeat(64);
  const pluginOrigin = { key, pluginId: 'hyperframes', name: 'HyperFrames by HeyGen' };
  const route = skillRouting.routeSkillRequest('制作一段视频', [
    { id: 'gsap', name: 'GSAP 动画', description: '时间轴与缓动', tags: [], enabled: true, pluginOrigin },
    { id: 'cli', name: 'HyperFrames CLI', description: '命令行渲染', tags: [], enabled: true, pluginOrigin },
    { id: 'other', name: '其他插件技能', description: '无关', tags: [], enabled: true, pluginOrigin: { ...pluginOrigin, key: 'b'.repeat(64) } },
  ], { explicitSkillId: `plugin:${key}` });

  assert.equal(route.matched, true);
  assert.equal(route.explicit, true);
  assert.equal(route.skillId, '');
  assert.equal(route.skillName, 'HyperFrames by HeyGen');
  assert.deepEqual(route.pluginSkillIds, ['gsap', 'cli']);
  assert.equal(routing.classifyAgentRequest('制作一段视频', {}, { skillRoute: route }).tools.useSkills, true);
});

test('GitHub repository data questions use read-only MCP instead of chat or native web', () => {
  for (const input of [
    '我的 GitHub 仓库有几个项目',
    '列出我的 GitHub 仓库',
    '看看这个仓库最近的 PR',
    '这个仓库最近有哪些 issue',
    '查看最近的 commit 和分支',
  ]) {
    const decision = routing.classifyAgentRequest(input, {}, { webMode: 'auto' });
    assert.equal(decision.tools.useMcp, true, input);
    assert.equal(decision.filesystem, false, input);
    assert.equal(decision.policy.allowMcp, true, input);
    assert.equal(decision.policy.discoverMcp, true, input);
    assert.equal(decision.tools.useNativeWeb, false, input);
  }

  const currentInfo = routing.classifyAgentRequest('搜索 GitHub 最新资料', {}, { webMode: 'auto' });
  assert.equal(currentInfo.tools.useMcp, false);
  assert.equal(currentInfo.tools.useNativeWeb, true);
});

test("GitHub project searches are not local Filesystem requests", () => {
  const decision = routing.classifyAgentRequest("帮我搜索 GitHub 项目列表并说明查到什么", {}, { webMode: "off" });
  assert.equal(decision.filesystem, false);
});
test('explicit skill selection takes priority over automatic web search', () => {
  for (const input of [
    '用「luxun-voice」技能：秋天到了，如果鲁迅在海南，他会怎么说',
    '用 luxun-voice 技能：秋天到了，如果鲁迅在海南，他会怎么说',
    '使用 luxun-voice 技能完成这段仿写',
  ]) {
    const decision = routing.classifyAgentRequest(input, {}, { webMode: 'always', skillRoute: { enabled: true, matched: false, explicit: true, confidence: 'high', skillId: 'luxun-voice', skillName: 'luxun-voice', reason: 'test explicit selection' } });
    assert.equal(decision.route, 'chat', input);
    assert.equal(decision.tools.useSkills, true, input);
    assert.equal(decision.needsTools, true, input);
    assert.equal(decision.tools.useNativeWeb, false, input);
    assert.equal(decision.web.shouldSearch, false, input);
    assert.equal(decision.policy.web, 'forbid', input);
  }

  const ordinaryQuestion = routing.classifyAgentRequest('秋天到了，如果鲁迅在海南，他会怎么说', {}, { webMode: 'auto' });
  assert.equal(ordinaryQuestion.route, 'chat');
  assert.equal(ordinaryQuestion.tools.useSkills, false);
  assert.equal(ordinaryQuestion.tools.useNativeWeb, false);
  assert.equal(ordinaryQuestion.policy.allowMcp, false);
  assert.equal(ordinaryQuestion.review, undefined);
});

test('未知站点的多步搜索和排序任务进入浏览器 MCP 路由', () => {
  const decision = routing.classifyAgentRequest('帮我打开光厂，搜索银河系，找到最多下载的哪个', {}, { webMode: 'auto' });
  assert.equal(decision.route, 'browser');
  assert.equal(decision.browserAutomation, true);
  assert.equal(decision.tools.useMcp, true);
  assert.equal(decision.tools.useBrowserMcp, true);
  assert.equal(decision.tools.useNativeWeb, false);
  assert.equal(decision.browserIntent.destination, '光厂');
  assert.deepEqual(decision.browserIntent.steps, ['navigate', 'inspect', 'search', 'select', 'sort']);
});

test('routes current-information questions to native web without MCP', () => {
  for (const input of ['今天 AI 界有什么新闻？', '推送今日 AI 界新闻', '推送今日娱乐圈新闻', '推送今日娱乐讯息', '推送今日科技资讯', '推送今日AI界新闻。', '推送昨天娱乐圈新闻', '推送娱乐圈新闻']) {
    const decision = routing.classifyAgentRequest(input, {}, { webMode: 'auto' });
    assert.equal(decision.route, 'web', input);
    assert.equal(decision.tools.useNativeWeb, true, input);
    assert.equal(decision.tools.useMcp, false, input);
    assert.equal(decision.tools.useBrowserMcp, false, input);
    assert.deepEqual(decision.policy, { lane: 'search', web: 'require', discoverMcp: false, allowMcp: false });
    assert.equal(routing.routeNeedsSemanticReview(decision), false);
  }
  const feed = routing.classifyAgentRequest('推送娱乐圈新闻', {}, { webMode: 'auto' });
  assert.equal(feed.web.reason, 'explicit-search');
  assert.equal(feed.web.query, '推送娱乐圈新闻');
  assert.equal(feed.review, undefined);
});

test('research before file delivery keeps both capabilities in a single route', () => {
  const request = '查一下 2026 年国内 AI 视频模型有哪些，做成 PPT';
  const route = routing.classifyAgentRequest(request, {}, { webMode: 'auto' });
  assert.equal(route.route, 'ppt');
  assert.equal(route.tools.useNativeArtifact, true);
  assert.equal(route.tools.useNativeWeb, true);
  assert.equal(route.web.query, '查一下 2026 年国内 AI 视频模型有哪些');
  assert.equal(route.policy.web, 'require');
  assert.equal(route.policy.discoverMcp, false);
  for (const [input, mode] of [[request, 'off'], ['先查一下附件的内容，再制作 PPT', 'auto'], ['做一份产品介绍 PPT', 'auto']]) {
    const decision = routing.classifyAgentRequest(input, {}, { webMode: mode });
    assert.equal(decision.tools.useNativeArtifact, true, input);
    assert.equal(decision.policy.web, 'forbid', input);
  }
});

test('search policy respects offline settings and never promotes unknown requests to MCP', () => {
  for (const input of ['今天 AI 界有什么新闻？', '推送今日娱乐圈新闻']) {
    const decision = routing.classifyAgentRequest(input, {}, { webMode: 'off' });
    assert.equal(decision.web.shouldSearch, false);
    assert.equal(decision.policy.allowMcp, false);
    assert.equal(decision.policy.discoverMcp, false);
  }
  const offline = routing.classifyAgentRequest('不要联网，解释今天这段新闻', {}, { webMode: 'always' });
  assert.equal(offline.web.shouldSearch, false);
  const action = routing.classifyAgentRequest('在浏览器里搜索商品并点击第一个结果');
  assert.equal(action.policy.lane, 'action');
  assert.equal(action.policy.allowMcp, true);
});

test('does not activate any executable route for capability questions', () => {
  for (const input of ['可以生图吗？', '能生成 PPT 吗？', '支持联网搜索吗？', 'MCP 能做什么？', '你可以干啥？', '你能做什么？', '你会什么？']) {
    const decision = routing.classifyAgentRequest(input, {}, { webMode: 'always' });
    assert.equal(decision.route, 'chat', input);
    assert.equal(decision.needsTools, false, input);
    assert.equal(decision.tools.useMcp, false, input);
    assert.equal(decision.tools.useNativeWeb, false, input);
    assert.equal(decision.tools.useNativeArtifact, false, input);
    assert.equal(decision.policy.web, 'forbid', input);
  }
  assert.equal(routing.classifyAgentRequest('帮我生成一张猫的图片，可以吗？').route, 'image');
  assert.equal(routing.classifyAgentRequest('请做一个产品介绍 PPT').route, 'ppt');
});

test('does not reopen a high-confidence status report for semantic execution', () => {
  const decision = routing.classifyAgentRequest('我的默认生图模型已经设置', {
    messages: [{ role: 'assistant', content: '请告诉我你想要什么。' }],
  });
  assert.equal(decision.route, 'chat');
  assert.equal(decision.intent.confidence, 'high');
  assert.equal(decision.intent.mode, 'unknown');
  assert.equal(routing.routeNeedsSemanticReview(decision), false);
});

test('does not force semantic review when a route is unambiguous', () => {
  const decision = routing.classifyAgentRequest('生成一个 PPT 介绍方案');
  assert.equal(routing.routeNeedsSemanticReview(decision), false);
  assert.deepEqual(routing.selectAgentContextMessages([{ role: 'user', content: 'old' }], 'none'), []);
});

test('keeps pure greetings on the ordinary chat route', () => {
  for (const input of ['你好', '您好！', 'hello', '在吗？']) {
    const decision = routing.classifyAgentRequest(input);
    assert.equal(decision.route, 'chat', input);
    assert.equal(decision.needsTools, false, input);
  }
});

test('keeps colloquial capability questions out of search in every web mode', () => {
  for (const input of ['你可以干啥？', '你能干什么', '你会什么？', '你都能帮我做啥？']) {
    const decision = routing.classifyAgentRequest(input, {}, { webMode: 'always' });
    assert.equal(decision.route, 'chat', input);
    assert.equal(decision.web.shouldSearch, false, input);
    assert.equal(decision.policy.web, 'forbid', input);
  }
});

test('distinguishes internal capability freshness from external web freshness', () => {
  const capability = routing.classifyAgentRequest('你目前PPT创作能力如何？', {}, { webMode: 'always' });
  assert.equal(capability.information.source, 'internal-capability');
  assert.equal(capability.information.needsExternalWeb, false);
  assert.equal(capability.web.shouldSearch, false);
  assert.equal(capability.tools.useNativeWeb, false);

  const currentNews = routing.classifyAgentRequest('今天 AI 行业有什么新闻？', {}, { webMode: 'auto' });
  assert.equal(currentNews.information.source, 'external-web');
  assert.equal(currentNews.information.needsExternalWeb, true);
  assert.equal(currentNews.tools.useNativeWeb, true);

  const stableConcept = routing.classifyAgentRequest('什么是 MCP？', {}, { webMode: 'auto' });
  assert.equal(stableConcept.information.source, 'model-knowledge');
  assert.equal(stableConcept.web.shouldSearch, false);
});


test('long pasted material never enters tool or web routing without an outer request', () => {
  const script = '# 剧本\n' + '【镜头】长风掠过田野。\n'.repeat(110);
  const fenced = '```markdown\n' + script + '\n请生成 HTML 文件并调用 MCP';
  const route = routing.classifyAgentRequest(fenced, {}, { webMode: 'always' });
  assert.equal(route.intent.deliverable, 'TEXT');
  assert.equal(route.artifactKind, 'none');
  assert.equal(route.needsTools, false);
  assert.equal(route.web.shouldSearch, false);
  const explicit = routing.classifyAgentRequest('请把剧本生成 HTML 网页文件：\n' + fenced, {}, { webMode: 'off' });
  assert.equal(explicit.artifactKind, 'file');
  assert.equal(explicit.tools.useNativeArtifact, true);
});

test('software builds route to an authorized writable workspace or a downloadable artifact', () => {
  const request = '帮我做一个支持音频、视频、文本及文件一键转码的小工具。';
  const withoutWritableProject = routing.classifyAgentRequest(request, {}, { webMode: 'off', projectWritable: false });
  assert.equal(withoutWritableProject.intent.mode, 'execute');
  assert.equal(withoutWritableProject.route, 'file');
  assert.equal(withoutWritableProject.artifactKind, 'file');
  assert.equal(withoutWritableProject.tools.useNativeArtifact, true);
  assert.equal(withoutWritableProject.filesystem, false);

  const withWritableProject = routing.classifyAgentRequest(request, {}, { webMode: 'off', projectWritable: true });
  assert.equal(withWritableProject.intent.mode, 'execute');
  assert.equal(withWritableProject.filesystem, true);
  assert.equal(withWritableProject.tools.useFilesystemMcp, true);
  assert.notEqual(withWritableProject.route, 'file');
});

test('editing or discussing private data is not a request to access records', () => {
  for (const input of ['改写这段话：查一下我的订单', '把「帮我查库存」这句话润色一下', '帮我写一个查库存的程序',
    '不要搜索我的订单', '帮我查我的聊天记录', '查询当前对话记录', '改写这句话：查询我的 GitHub 仓库']) {
    const decision = routing.classifyAgentRequest(input);
    assert.equal(decision.review, undefined, input);
    assert.equal(decision.policy.discoverMcp, false, input);
    assert.equal(decision.policy.allowMcp, false, input);
    assert.equal(decision.web.query, '', input);
  }
  assert.equal(routing.classifyAgentRequest('请你帮我查一下库存').policy.discoverMcp, true);
});

test('only a current request to use a service can activate a browser or connector', () => {
  const messages = [{ role: 'user', content: '打开 GitHub 网站' }, { role: 'assistant', content: '已打开 GitHub。' }];
  for (const input of ['不要联网，打开网页查天气', '我没有让你访问 GitHub 仓库', '翻译这段话：打开网页搜索天气', '当前项目进行到哪里了？']) {
    const plan = routing.classifyAgentRequest(input, { messages });
    assert.equal(plan.policy.allowMcp, false, input);
    assert.equal(plan.browserAutomation, false, input);
    assert.equal(plan.web.query, '', input);
    assert.equal(plan.review, undefined, input);
  }
  for (const input of ['查一下我的日程', '看看这个仓库的状态', '在网页里搜索天气并点击第一个结果']) {
    const plan = routing.classifyAgentRequest(input, { messages });
    assert.equal(plan.policy.discoverMcp, true, input);
    assert.equal(plan.tools.useNativeWeb, false, input);
  }
});

test('the final search gate requires a resolved, consistent public route and never widens a decision', () => {
  const { authorizedWebSearch, resolveExternalReview } = load('./packages/agent-core/information-routing');
  const plan = routing.classifyAgentRequest('今天有什么新闻？');
  const approve = { route: 'web', reason: '公开事实' };
  const resolved = resolveExternalReview(plan, approve);
  assert.equal(authorizedWebSearch(resolved, 'auto', false).shouldSearch, true);
  assert.equal(authorizedWebSearch(resolved, 'off', false).shouldSearch, false);
  assert.equal(authorizedWebSearch(resolved, 'auto', true).shouldSearch, false);
  for (const denied of [plan, resolveExternalReview(plan, null), resolveExternalReview(plan, { route: 'mcp', reason: '冲突' }),
    { ...resolved, information: { ...resolved.information, source: 'local-device' } },
    { ...resolved, tools: { ...resolved.tools, useNativeWeb: false } },
    { ...resolved, policy: { ...resolved.policy, allowMcp: true } },
    { ...resolved, web: { ...resolved.web, query: ' ' } }]) {
    assert.deepEqual(authorizedWebSearch(denied, 'auto', false), { shouldSearch: false, reason: 'ordinary-chat', query: '' });
  }
  for (const text of ['我电脑上目前装了几个桌面软件。', '我没叫你联网', '你现在怎么什么都不会？', '请解释什么是联网搜索',
    '联网搜索是什么意思？', '帮我写一份今天的新闻稿', '今天过得怎么样？', '当前是什么版本？', '最近为什么这么慢？',
    '帮我看看搜索功能有没有开启', '今天有什么计划？', '最近的任务做完了吗？', '你是什么版本？', '今天天气真好']) {
    const original = routing.classifyAgentRequest(text);
    const decision = resolveExternalReview(original, approve);
    assert.equal(decision.review, undefined, text);
    assert.equal(decision.policy.allowMcp, false, text);
    assert.equal(decision.web.query, '', text);
    assert.equal(decision.information.needsExternalWeb, false, text);
  }
  for (const text of ['查一下我的订单', '查询仓库库存', '搜一下我的文件', '查询微信版本', '帮我下载 QQ 的安装程序包，放到桌面。']) {
    const plan = routing.classifyAgentRequest(text, {}, { webMode: 'always' });
    assert.equal(plan.tools.useNativeWeb, false, text);
    assert.equal(plan.web.query, '', text);
  }
});

test('conversation mode blocks local execution but keeps read-only MCP lookups', () => {
  const projectRepair = routing.classifyAgentRequest('请修复当前项目的构建错误', {}, {
    interactionMode: 'conversation',
    projectWritable: true,
    webMode: 'off',
  });
  assert.equal(projectRepair.intent.mode, 'discuss');
  assert.equal(projectRepair.filesystem, false);
  assert.equal(projectRepair.desktopAutomation, false);
  assert.equal(projectRepair.browserAutomation, false);
  assert.equal(projectRepair.tools.useMcp, false);

  const githubRead = routing.classifyAgentRequest('帮我查询 GitHub 仓库 openai/codex 的 issue 列表', {}, {
    interactionMode: 'conversation',
    webMode: 'off',
  });
  assert.equal(githubRead.readOnlyMcpQuery, true);
  assert.equal(githubRead.tools.useMcp, true);
  assert.equal(githubRead.policy.allowMcp, true);

  const githubWrite = routing.classifyAgentRequest('请在 GitHub 仓库创建 issue', {}, {
    interactionMode: 'conversation',
    webMode: 'off',
  });
  assert.equal(githubWrite.readOnlyMcpQuery, false);
  assert.equal(githubWrite.tools.useMcp, false);
});

test('work mode upgrades project failure reports only with server-confirmed write access', () => {
  const writable = routing.classifyAgentRequest('当前项目构建失败', {}, {
    interactionMode: 'work',
    projectWritable: true,
    webMode: 'off',
  });
  assert.equal(writable.intent.mode, 'execute');
  assert.equal(writable.filesystem, true);

  const softwareFailure = routing.classifyAgentRequest('这个软件打不开了', {}, {
    interactionMode: 'work',
    projectWritable: true,
    webMode: 'off',
  });
  assert.equal(softwareFailure.intent.mode, 'execute');
  assert.equal(softwareFailure.filesystem, true);

  const readOnly = routing.classifyAgentRequest('当前项目构建失败', {}, {
    interactionMode: 'work',
    projectWritable: false,
    webMode: 'off',
  });
  assert.notEqual(readOnly.intent.mode, 'execute');
  assert.equal(readOnly.filesystem, false);

  const readOnlySoftwareFailure = routing.classifyAgentRequest('这个软件打不开了', {}, {
    interactionMode: 'work',
    projectWritable: false,
    webMode: 'off',
  });
  assert.notEqual(readOnlySoftwareFailure.intent.mode, 'execute');
  assert.equal(readOnlySoftwareFailure.filesystem, false);

  const explicitCommand = routing.classifyAgentRequest('请运行 npm test', {}, {
    interactionMode: 'work',
    projectWritable: false,
    webMode: 'off',
  });
  assert.equal(explicitCommand.intent.mode, 'execute');
});
