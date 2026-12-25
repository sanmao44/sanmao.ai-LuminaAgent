import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const web = createTsRequire(process.cwd())('./lib/agent-web');

test('only offers the MCP manager when the turn is about MCP services', () => {
  for (const input of ['帮我接入 GitHub 的 MCP 服务', '看看我现在接了哪些 MCP', '添加一个远程服务', '把 stub-notes 服务删掉', '给这个服务自检一下', '停用这个 server', '列出已接入的 MCP 工具', '帮我安装 https://github.com/owner/repo-mcp']) {
    assert.equal(web.likelyMcpManagementRequest(input), true, input);
  }
  for (const input of ['', '服务器为什么连不上', '帮我写个服务端接口', '今天天气怎么样', '使用 MCP 查一下库存', '用已接入的 MCP 服务查询库存', '在 MCP 服务里查库存', '解释一下 MCP 是什么', '如何添加 MCP 服务？', '请用浏览器工具打开 https://example.test', '帮我安装 https://github.com/owner/repo', 'https://github.com/CursorTouch/Windows-MCP']) {
    assert.equal(web.likelyMcpManagementRequest(input), false, input);
  }
});

test('GitHub 安装按仓库类型和本轮明确意图分流', () => {
  const url = 'https://github.com/owner/repo-mcp';
  const handoff = '安装失败：请把 GitHub 仓库地址直接发给我，我只会安装你这次消息里提供的仓库。';
  assert.equal(web.extractGithubMcpInstallRequest(url + '\n\n帮我安装'), url);
  assert.equal(web.extractGithubMcpInstallRequest('怎么安装 ' + url), null);
  assert.equal(web.extractGithubMcpInstallRequest(url), null);
  assert.equal(web.extractGithubMcpInstallRequest(url, handoff), null);
  assert.equal(web.extractGithubMcpInstallRequest(url, handoff, '帮我安装 MCP'), url);
  assert.equal(web.extractGithubMcpInstallRequest(url, handoff, '如何安装 MCP？'), null);
  assert.equal(web.extractGithubMcpInstallRequest(url, '这是仓库的介绍', '帮我安装 MCP'), null);
  assert.equal(web.isGithubMcpInstallHandoff(url, handoff), true);
  assert.equal(web.isGithubMcpInstallHandoff(url, '这是一个 GitHub 仓库的介绍，地址在这里。'), false);
  assert.deepEqual(web.extractGithubInstallRequest('帮我安装 https://github.com/owner/skill-repo'), { kind: 'skill', url: 'https://github.com/owner/skill-repo' });
});

test('安装确认只承接紧邻的独立仓库链接，不复用更早话题中的链接', () => {
  const url = 'https://github.com/owner/repo-mcp';
  assert.equal(web.extractGithubMcpInstallRequest('安装', '这是一个 GitHub 项目的介绍。', url), url);
  assert.equal(web.extractGithubMcpInstallRequest('安装', '这是一个 GitHub 项目的介绍。', '我也喜欢这个项目：' + url), null);
  assert.equal(web.extractGithubMcpInstallRequest('安装', '这是一个 GitHub 项目的介绍。', '我想先聊聊 Node 版本管理。'), null);
});

test('公开文件下载只接受明确动词和用户刚提供的 HTTPS 地址', () => {
  const url = 'https://downloads.example.org/releases/tool.zip';
  assert.equal(web.likelyPublicFileDownloadRequest('请下载这个文件：' + url), true);
  assert.equal(web.publicFileDownloadUrl('请下载这个文件：' + url), url);
  assert.equal(web.likelyPublicFileDownloadRequest('这个文件怎么下载：' + url), false);
  assert.equal(web.likelyPublicFileDownloadRequest('不要下载这个文件：' + url), false);
  assert.equal(web.likelyPublicFileDownloadRequest('下载', url), true);
  assert.equal(web.publicFileDownloadUrl('下载', url), url);
  assert.equal(web.likelyPublicFileDownloadRequest('下载', '这是昨天聊到的链接：' + url), false);
  const contextualUrl = '这里是工具的官方发布页：' + url;
  assert.equal(web.likelyPublicFileDownloadRequest('下载', contextualUrl), false, 'a context URL without an explicit reference stays ambiguous');
  assert.equal(web.likelyPublicFileDownloadRequest('请把刚才发的链接下载到项目里', contextualUrl), true);
  assert.equal(web.publicFileDownloadUrl('请把刚才发的链接下载到项目里', contextualUrl), url);
  assert.equal(web.likelyPublicFileDownloadRequest('download the file from that link', contextualUrl), true);
  assert.equal(web.likelyPublicFileDownloadRequest('请下载视频：' + url), false);
  assert.equal(web.likelyPublicFileDownloadRequest('请下载：http://downloads.example.org/a.zip'), false);
});

test('a trimmed GitHub installation turn retains the immediately preceding request', () => {
  const url = 'https://github.com/owner/repo-mcp';
  const earlier = { id: 'old', role: 'user', content: 'https://github.com/other/old-mcp' };
  const previous = { id: 'prev', role: 'user', content: url };
  const latest = { id: 'latest', role: 'user', content: '安装' };
  const transcript = [earlier, previous, latest];
  const context = web.retainGithubInstallContext(latest.content, transcript, [latest]);
  assert.deepEqual(context, [previous, latest]);
  assert.equal(web.extractGithubMcpInstallRequest(latest.content, '', context[0].content), url);
  assert.deepEqual(web.retainGithubInstallContext('解释 MCP 的用法', transcript, [latest]), [latest]);
});

test('a trimmed GitHub install handoff retains its request and one assistant reply in order', () => {
  const user = { id: 'request', role: 'user', content: '帮我安装 MCP' };
  const assistant = { id: 'handoff', role: 'assistant', content: '安装失败：请把 GitHub 仓库地址直接发给我，我只会安装你这次消息里提供的仓库。' };
  const latest = { id: 'url', role: 'user', content: 'https://github.com/owner/repo-mcp' };
  const transcript = [user, assistant, latest];
  const context = web.retainGithubInstallContext(latest.content, transcript, [assistant, latest]);
  assert.deepEqual(context, transcript);
  assert.equal(web.extractGithubMcpInstallRequest(latest.content, context[1].content, context[0].content), latest.content);
});

test('本地运行时的问法也会放出 MCP 管理工具，但普通提问不会', () => {
  // 助手要能查状态、能在用户明确要求时启停浏览器运行时，所以这几句必须命中。
  for (const input of ['浏览器控制组件装了吗', '启动浏览器运行时', '帮我把浏览器工具关掉', '为什么浏览器控制没反应']) {
    assert.equal(web.likelyMcpManagementRequest(input), true, input);
  }
  for (const input of ['帮我写一首关于秋天的诗', '浏览器里这个页面怎么改', '解释一下 playwright 是什么']) {
    assert.equal(web.likelyMcpManagementRequest(input), false, input);
  }
});

test('migrates legacy web preference and accepts explicit modes', () => {
  assert.equal(typeof web.likelyArtifactGenerationRequest, 'function');
  assert.equal(web.resolveAgentWebMode('always'), 'always');
  assert.equal(web.resolveAgentWebMode('off'), 'off');
  assert.equal(web.resolveAgentWebMode('auto'), 'auto');
  assert.equal(web.resolveAgentWebMode(undefined, false), 'off');
  assert.equal(web.resolveAgentWebMode(undefined, true), 'auto');
});

test('smart mode searches changing facts and explicit source checks only', () => {
  for (const input of ['今天 AI 行业有什么新闻？', '推送今日娱乐讯息', '推送今日科技资讯', '推送今日AI界新闻。', '推送昨天娱乐圈新闻', '推送娱乐圈新闻', 'OpenAI 最新 API 版本是多少？', '帮我核验这个消息是否属实', '请搜索这个问题的来源', '推荐北京周末适合去的咖啡店', '帮我比较 ChatGPT 和 Claude 的当前版本']) {
    assert.equal(web.shouldUseAgentWebSearch('auto', input).shouldSearch, true, input);
  }
  for (const input of ['写一段国风海报提示词', '解释这段 TypeScript', '给我总结这段内容', '你好']) {
    assert.equal(web.shouldUseAgentWebSearch('auto', input).shouldSearch, false, input);
  }
  for (const input of ['你可以干啥？', '你能干什么', '你会什么？']) {
    assert.equal(web.shouldUseAgentWebSearch('auto', input).shouldSearch, false, input);
  }
  assert.equal(web.shouldUseAgentWebSearch('always', '你好').shouldSearch, true);
  assert.equal(web.shouldUseAgentWebSearch('off', '今天有什么新闻').shouldSearch, false);
});

test('prioritizes factual questions and status verification in smart mode', () => {
  const death = web.shouldUseAgentWebSearch('auto', '朱镕基去世了吗？');
  assert.equal(death.shouldSearch, true);
  assert.equal(death.reason, 'fact-verification');
  assert.match(death.query, /朱镕基去世了吗/);

  const rumor = web.shouldUseAgentWebSearch('auto', '这个消息是真的吗？', [
    { role: 'user', content: '有人说朱镕基已经去世了。' },
  ]);
  assert.equal(rumor.shouldSearch, true);
  assert.equal(rumor.reason, 'fact-verification');
});

test('builds a minimal query for context follow-ups without sending the full transcript', () => {
  const decision = web.shouldUseAgentWebSearch('auto', '他现在怎么样？', [
    { role: 'user', content: '朱镕基最近怎么样？' },
    { role: 'assistant', content: '这里是上一轮很长的回答，包含了很多不应被直接发送给搜索服务的无关细节。' },
  ]);
  assert.equal(decision.shouldSearch, true);
  assert.equal(decision.reason, 'context-follow-up');
  assert.match(decision.query, /朱镕基/);
  assert.match(decision.query, /他现在怎么样/);
  assert.ok(decision.query.length <= 320);
});

test('routes named current updates and short latest-update follow-ups to web search', () => {
  for (const input of ['特朗普最近有哪些消息？', 'OpenAI 最新动态', '特斯拉近期有什么进展？']) {
    const decision = web.shouldUseAgentWebSearch('auto', input);
    assert.equal(decision.shouldSearch, true, input);
    assert.equal(decision.reason, 'time-sensitive', input);
  }

  const topic = '特朗普最近有哪些消息？';
  const followUp = web.shouldUseAgentWebSearch('auto', '那最新动态呢？', [
    { role: 'user', content: topic },
    { role: 'assistant', content: '上一轮回答。' },
  ]);
  assert.equal(followUp.shouldSearch, true);
  assert.equal(followUp.reason, 'context-follow-up');
  assert.match(followUp.query, /特朗普/);
  assert.match(followUp.query, /最新动态/);

  for (const context of [
    [{ role: 'user', content: '什么是 Transformer？' }],
    [{ role: 'user', content: '请检查当前项目代码并修复测试' }],
  ]) {
    assert.equal(web.shouldUseAgentWebSearch('auto', '那最新动态呢？', context).shouldSearch, false);
  }
});

test('keeps stable explanations, creative work and code out of smart search', () => {
  for (const input of ['什么是光合作用？', '月亮为什么会有阴晴圆缺？', 'Why is the sky blue?', '解释这段 Python 代码', '帮我写一段产品文案']) {
    const decision = web.shouldUseAgentWebSearch('auto', input);
    assert.equal(decision.shouldSearch, false, input);
    assert.equal(decision.reason, 'ordinary-chat', input);
  }
  for (const input of ['最近的月亮为什么偏红？', '为什么这家公司今天发布新模型？', '请搜索月相的原理和出处']) {
    assert.equal(web.shouldUseAgentWebSearch('auto', input).shouldSearch, true, input);
  }
});

test('respects an explicit request to stay offline', () => {
  for (const input of [
    '不要联网，直接回答什么是 MCP',
    '先不要搜索，帮我解释这段代码',
    '不用上网，给我写一段产品文案',
    '关闭联网查询，告诉我你的判断',
  ]) {
    const decision = web.shouldUseAgentWebSearch('auto', input);
    assert.equal(decision.shouldSearch, false, input);
  }
  assert.equal(web.shouldUseAgentWebSearch('always', '不要联网，直接回答').shouldSearch, false);
});

test('treats local device resources as ordinary chat instead of a location lookup', () => {
  for (const input of ['帮我列出本地笔记', '本机的资料放在哪', '我的笔记都存在本地']) {
    const decision = web.shouldUseAgentWebSearch('auto', input);
    assert.equal(decision.shouldSearch, false, input);
    assert.equal(decision.reason, 'ordinary-chat', input);
  }
  assert.notEqual(web.shouldUseAgentWebSearch('auto', '本地部署的模型怎么选').reason, 'location-sensitive');
  for (const input of ['附近有什么好吃的', '上海今天天气怎么样', '北京周边适合周末去的民宿', '本地的咖啡店推荐']) {
    assert.equal(web.shouldUseAgentWebSearch('auto', input).shouldSearch, true, input);
  }
});

test('tool requests stay on planner path while ordinary text can stream directly', () => {
  assert.equal(web.likelyAgentToolRequest('生成一张赛博朋克海报', false), true);
  assert.equal(web.likelyAgentToolRequest('生成一只狗', false), true);
  assert.equal(web.likelyImageGenerationRequest('画个猫'), true);
  assert.equal(web.likelyImageGenerationRequest('画只猫'), true);
  assert.equal(web.likelyImageGenerationRequest('帮我画一个猫'), true);
  assert.equal(web.likelyImageGenerationRequest('画宇宙飞船'), true);
  assert.equal(web.likelyImageGenerationRequest('我想画一个不存在的生物'), true);
  assert.equal(web.likelyImageGenerationRequest('枯藤老树昏鸦，夕阳西下。生成一幅画!'), true);
  assert.equal(web.likelyImageGenerationRequest('做成海报图'), true);
  assert.equal(web.likelyImageGenerationRequest('帮我把这段内容做成一张宣传海报'), true);
  assert.equal(web.likelyImageGenerationRequest('变成一张电影海报'), true);
  assert.equal(web.likelyImageGenerationRequest('帮我生成一个 JSON 文件'), false);
  assert.equal(web.likelyImageGenerationRequest('帮我生成一段生图提示词'), false);
  assert.equal(web.likelyImageGenerationRequest('写一个画猫的提示词'), false);
  assert.equal(web.likelyImageGenerationRequest('画一张图的提示词'), false);
  assert.equal(web.likelyImageGenerationRequest('做成海报图的提示词'), false);
  assert.equal(web.isImageContinuationRequest('做成海报图'), true);
  assert.equal(web.isImageContinuationRequest('把这张图做成海报图'), true);
  assert.equal(web.likelyAgentToolRequest('请换背景并保留人物', true), true);
  assert.equal(web.likelyAgentToolRequest('解释这段代码', false), false);
});

test('识别浏览器连续操作请求，并排除普通联网搜索', () => {
  const input = '打开bilibili，搜索AE实用技巧，给第一个视频点赞，并回复“不错！不错！”';
  assert.equal(web.likelyBrowserAutomationRequest(input), true);
  assert.equal(web.shouldUseAgentWebSearch('auto', input).shouldSearch, false);
  assert.equal(web.likelyBrowserAutomationRequest('打开 bilibili'), true);
  assert.equal(web.shouldUseAgentWebSearch('always', '打开 bilibili').shouldSearch, false);
  assert.equal(web.likelyBrowserAutomationRequest('搜索 OpenAI 最新 API 版本'), false);
  assert.equal(web.likelyBrowserAutomationRequest('搜索 GitHub 最新资料'), false);
  assert.equal(web.likelyBrowserAutomationRequest('在 GitHub 页面搜索 issue 并点击第一个结果'), true);
  assert.equal(web.likelyBrowserAutomationRequest('搜索浏览器自动化的最新资料'), false);
  assert.equal(web.likelyBrowserAutomationRequest('在浏览器里搜索 OpenAI 最新 API 版本'), true);
  assert.equal(web.likelyBrowserAutomationRequest('打开网页看看这个页面'), true);

  const namedSearchDestination = web.classifyBrowserAutomation('打开百度搜索');
  assert.equal(namedSearchDestination.shouldAutomate, true);
  assert.equal(namedSearchDestination.destination, '百度搜索');
  assert.deepEqual(namedSearchDestination.steps, ['navigate']);
  const inlineSearch = web.classifyBrowserAutomation('打开百度搜索天气');
  assert.equal(inlineSearch.destination, '百度');
  assert.ok(inlineSearch.steps.includes('navigate'));
  assert.ok(inlineSearch.steps.includes('search'));
  const chainedSearch = web.classifyBrowserAutomation('打开百度，然后搜索天气');
  assert.equal(chainedSearch.destination, '百度');
  assert.ok(chainedSearch.steps.includes('search'));

  const englishNavigation = web.classifyBrowserAutomation('Open bilibili');
  assert.equal(englishNavigation.shouldAutomate, true);
  assert.equal(englishNavigation.destination, 'bilibili');
  assert.equal(web.classifyBrowserAutomation('Please open the website').shouldAutomate, true);

  const chainedNavigation = web.classifyBrowserAutomation('Open https://example.com and click submit');
  assert.equal(chainedNavigation.shouldAutomate, true);
  assert.equal(chainedNavigation.destination, 'https://example.com');
  assert.ok(chainedNavigation.steps.includes('navigate'));
  assert.ok(chainedNavigation.steps.includes('interact'));

  const chineseChainNavigation = web.classifyBrowserAutomation('打开 https://example.com/foo.ts 并搜索 issue');
  assert.equal(chineseChainNavigation.shouldAutomate, true);
  assert.equal(chineseChainNavigation.destination, 'https://example.com/foo.ts');

  for (const input of ['Can you open bilibili?', 'How do I open bilibili?', 'Search for the latest OpenAI API version']) {
    assert.equal(web.likelyBrowserAutomationRequest(input), false, input);
  }
  assert.equal(web.shouldUseAgentWebSearch('auto', 'Search for the latest OpenAI API version').shouldSearch, true);
});

test('Windows 系统控制目标优先于未限定的浏览器导航', () => {
  for (const input of ['打开防火墙', '启动 Windows 安全中心', '关闭任务管理器']) {
    assert.equal(web.classifyDesktopAutomation(input).shouldAutomate, true, input);
    assert.equal(web.classifyBrowserAutomation(input).shouldAutomate, false, input);
  }
  assert.equal(web.classifyDesktopAutomation('在浏览器里搜索防火墙设置').shouldAutomate, false);
  assert.equal(web.classifyBrowserAutomation('在浏览器里搜索防火墙设置').shouldAutomate, true);
  assert.equal(web.classifyBrowserAutomation('打开 bilibili').shouldAutomate, true);
});

test('does not treat positive file reminders as delivery prohibitions', () => {
  for (const input of ['不要忘了生成一个 JSON 文件', '别忘了创建附件']) {
    assert.equal(web.prohibitsFileDelivery(input), false, input);
    assert.equal(web.likelyFileGenerationRequest(input), true, input);
  }
});

test('识别本地文件和项目操作请求', () => {
  for (const input of [
    '请读取我授权的项目文件夹，列出目录结构',
    '分析这个本地代码库为什么启动失败',
    '搜索项目里的 API Key 配置',
    '修改项目首页标题',
    '查看工作区里的 package.json',
    'update.json 里 sha256 校验失败的完整调用链在哪？给出文件路径、行号和对应代码原文',
  ]) {
    assert.equal(web.likelyFilesystemRequest(input), true, input);
  }
  for (const input of ['今天天气怎么样', '帮我写一首诗', '打开 bilibili 看视频']) {
    assert.equal(web.likelyFilesystemRequest(input), false, input);
  }
});

test('covers common Chinese and English drawing expressions', () => {
  for (const input of [
    '请画一只戴墨镜的猫',
    '帮我绘制一幅山水画',
    '请直接出图：未来城市',
    '来一张海边日落',
    '我要一张猫咪头像',
    '我想要一个游戏角色立绘',
    '帮我制作一张宣传海报',
    '设计一个品牌 logo',
    '做一张公众号封面',
    '给这篇文章配图',
    '给故事配一张插画',
    '把这段内容转成信息图',
    '将文字排成海报',
    '生成一个机器人',
    '创建一个不存在的生物',
    '做个猫',
    '来个宇宙飞船',
    'draw a cat',
    'create an image of a fox',
    'make a poster',
  ]) {
    assert.equal(web.likelyImageGenerationRequest(input), true, input);
  }
});

test('keeps text, file, tutorial and prompt-only requests out of image generation', () => {
  for (const input of [
    '请生成一段生图提示词',
    '写一个画猫的提示词',
    '帮我优化海报提示词',
    '帮我写海报文案',
    '制作一个海报方案',
    '生成一个报告',
    '生成一个视频',
    '生成一张表格',
    '我要一张表格',
    '帮我生成一个 JSON 文件',
    '怎么画一只猫',
    '怎么画只猫',
    '教我画海报',
    '画图软件怎么用',
    '给我解释这张图',
    '分析这张海报',
    '做海报的步骤',
    '海报制作方法',
    '生成一张海报的文案',
    '导出一张图片文件',
    '生成一段用于 seedance2.0 生成视频的提示词，不要背景音乐，只保留音效，不要出图片，只要提示词',
    '不要出图，只输出提示词',
    '帮我根据这张图反推提示词，不要生成新图片',
  ]) {
    assert.equal(web.likelyImageGenerationRequest(input), false, input);
  }
});

test('keeps prompt-only requests out of the agent tool planner', () => {
  assert.equal(web.likelyAgentToolRequest('帮我根据这张图反推提示词', true), false);
  assert.equal(web.likelyAgentToolRequest('先写提示词，再生成一张海报', false), true);
});


test('routes colloquial HTML animation requests to file delivery without converting tutorials or prohibitions', () => {
  assert.equal(web.likelyFileGenerationRequest('帮我做个 HTML 动画'), true);
  assert.equal(web.likelyFileGenerationRequest('如何制作 HTML 动画'), false);
  assert.equal(web.likelyFileGenerationRequest('不要生成 HTML 文件'), false);
});

test('recognizes Office and ZIP delivery requests without firing on ordinary chat', () => {
  for (const input of [
    '帮我生成一份 5 页的 SANMAO.AI 产品介绍 PPT',
    '把这份项目方案做成 Word 文档',
    '把下面这组销售数据整理成 Excel',
    '生成一份季度总结报告',
    '导出成 .docx 发我',
    '把刚才生成的文件打包成 zip',
    '帮我做一份报价单',
    '整理一份项目排期表',
    '写一份演讲稿',
    '做一个项目周报模板',
    '帮我写一个会议纪要',
    '把这些文件压缩一下',
  ]) {
    assert.equal(web.likelyArtifactGenerationRequest(input), true, input);
  }
  for (const input of [
    '总结一下这篇文章讲了什么',
    '这个表格怎么看',
    '帮我压缩一下这张图片',
    '做一个自我介绍',
    '今天天气怎么样',
    '',
  ]) {
    assert.equal(web.likelyArtifactGenerationRequest(input), false, input);
  }
});

test('does not route GitHub Skill repositories to video download', () => {
  const request = '帮我把这个开源工具 https://github.com/yt-dlp/yt-dlp 打包成一个 Skill，后续给出视频链接就下载视频';
  assert.equal(web.likelyVideoDownloadRequest(request), false);
  assert.equal(web.videoDownloadUrl(request), 'https://github.com/yt-dlp/yt-dlp');
  assert.equal(web.extractGithubMcpInstallRequest('安装 https://github.com/yt-dlp/yt-dlp 作为 Skill'), null);
  assert.equal(web.extractGithubMcpInstallRequest('把 https://github.com/yt-dlp/yt-dlp 做成技能'), null);
  assert.equal(web.extractGithubMcpInstallRequest('安装', '请把这个 GitHub 仓库做成 Skill', 'https://github.com/yt-dlp/yt-dlp'), null);
});

test('bare video URL continues an explicit earlier download-on-link instruction', () => {
  const url = 'https://www.youtube.com/watch?v=plN7JMbadRg';
  const instruction = '把 https://github.com/yt-dlp/yt-dlp 做成 Skill，以后给视频链接就下载';
  assert.equal(web.likelyVideoDownloadRequest(url, [{ role: 'user', content: instruction }, { role: 'assistant', content: '请发视频链接。' }]), true);
  assert.equal(web.likelyVideoDownloadRequest(url), false);
  assert.equal(web.likelyVideoDownloadRequest(url, [{ role: 'assistant', content: '以后给视频链接就下载' }]), false);
  assert.equal(web.likelyVideoDownloadRequest(url, [{ role: 'user', content: instruction }, { role: 'user', content: '今天天气怎么样？' }]), false);
  assert.equal(web.likelyVideoDownloadRequest('https://github.com/yt-dlp/yt-dlp', [{ role: 'user', content: instruction }]), false);
});

test('explicit browser-session consent continues only a recent video download', () => {
  const url = 'https://www.xinpianchang.com/a13727498';
  const context = [
    { role: 'user', content: `下载这个视频 ${url}` },
    { role: 'assistant', content: '站点返回 403。是否授权使用浏览器登录态重试？' },
  ];

  assert.equal(web.likelyVideoDownloadRequest('使用 Chrome 登录态重试', context), true);
  assert.equal(web.likelyVideoDownloadRequest('不要使用 Chrome 登录态重试', context), false);
  assert.equal(web.likelyVideoDownloadRequest('使用 Chrome 登录态重试', [{ role: 'assistant', content: `下载视频 ${url}` }]), false);
  assert.equal(web.likelyVideoDownloadRequest('使用 Chrome 登录态重试', [
    { role: 'user', content: `下载这个视频 ${url}` },
    { role: 'assistant', content: '视频最高支持 1080p。' },
  ]), false);
  assert.equal(web.likelyVideoDownloadRequest('使用 Chrome 登录态重试', [
    { role: 'user', content: `下载这个视频 ${url}` },
    { role: 'assistant', content: '站点返回 403。是否授权使用浏览器登录态重试？' },
    { role: 'user', content: '今天天气怎么样？' },
  ]), false);
});

test('browser-session authorization ignores URL query syntax and requires user words outside the URL', () => {
  const url = 'https://www.xinpianchang.com/a13727498?from=share&video=1';
  const request = `下载这个视频 ${url} 使用 Chrome 登录态重试`;
  assert.deepEqual(web.videoDownloadBrowserSessionAuthorization(request), { browser: 'chrome', url });
  assert.equal(web.likelyVideoDownloadRequest(request), true);
  assert.equal(web.videoDownloadBrowserSessionAuthorization(`下载这个视频 https://www.xinpianchang.com/a13727498?use=chrome&cookie=1`), undefined);
  assert.equal(web.videoDownloadBrowserSessionAuthorization(`下载这个视频 ${url} 能不能使用 Chrome 登录态重试？`), undefined);
  assert.deepEqual(web.videoDownloadBrowserSessionAuthorization(`下载这个视频 ${url} 使用默认浏览器登录态重试`), { browser: 'default', url });
  assert.equal(web.videoDownloadBrowserSessionAuthorization('使用 Chrome 登录态重试', [
    { role: 'user', content: `下载这个视频 ${url}` },
    { role: 'assistant', content: `HTTP 403 ${url} 浏览器登录态可能缺失。` },
  ]), undefined);
});

test('browser-session consent retains only the original user URL across a separate download turn', () => {
  const url = 'https://www.xinpianchang.com/a13727498?from=share';
  const context = [
    { role: 'user', content: url },
    { role: 'assistant', content: '收到链接。' },
    { role: 'user', content: '下载' },
    { role: 'assistant', content: `下载 ${url}\n时站点返回 HTTP 403。是否授权本次读取 Chrome 浏览器登录态 Cookie 重试？` },
  ];
  assert.equal(web.videoDownloadUrl('使用 Chrome 登录态重试', context), url);
  assert.deepEqual(web.videoDownloadBrowserSessionAuthorization('使用 Chrome 登录态重试', context), { browser: 'chrome', url });
  assert.equal(web.likelyVideoDownloadRequest('使用 Chrome 登录态重试', context), true);
  assert.equal(web.videoDownloadBrowserSessionAuthorization('不要使用 Chrome 登录态重试', context), undefined);
  assert.equal(web.videoDownloadBrowserSessionAuthorization('使用 Chrome 登录态重试', [
    { role: 'user', content: url },
    { role: 'assistant', content: '下载 https://www.xinpianchang.com/a999\n时站点返回 HTTP 403。是否授权读取浏览器登录态 Cookie 重试？' },
  ]), undefined);
});

test('a Xinpianchang link followed by a short download command stays actionable', () => {
  const url = 'https://www.xinpianchang.com/a13727498?from=share';
  assert.equal(web.likelyVideoDownloadRequest('下载', [
    { role: 'user', content: url },
    { role: 'assistant', content: '收到链接。' },
  ]), true);
  assert.equal(web.videoDownloadUrl('下载', [{ role: 'user', content: url }]), url);
});

test('上一轮提出可交付文件、本轮只回“1/好/可以”时仍然下发 Office 工具', () => {
  assert.equal(typeof web.isArtifactFollowUpRequest, 'function');
  const offer = '1. 通用求职简历模板 2. 应届生简历模板 3. 有经验社招简历模板\n如果暂时没有偏好，我也可以先按“通用求职简历模板”生成。';
  for (const input of ['1', '1.', '2、', '第三个', '选1', '可以', '好的', '来一份']) {
    assert.equal(web.isArtifactFollowUpRequest(offer, input), true, input);
  }
  for (const input of ['今天天气怎么样', '帮我压缩一下这张图片', '把简历写得更简洁一些，顺便补充项目经历', '']) {
    assert.equal(web.isArtifactFollowUpRequest(offer, input), false, input);
  }
  assert.equal(web.isArtifactFollowUpRequest('今天天气不错，讲个笑话', '1'), false);
  assert.equal(web.isArtifactFollowUpRequest('这份文档主要讲了三点结论', '2'), false);
});

test('device state, objections and tool discussion cannot authorize web access', () => {
  for (const text of ['我电脑上目前装了几个桌面软件。', '我没让你联网', '这跟联网有什么关系？', '你现在怎么什么都不会？',
    '你为什么又去搜索？', '这跟搜索有什么关系？', '我都没让他连网，他连什么网？', '你能联网吗？', '刚才为什么要联网？',
    '帮我下载 QQ 的安装程序包，放到桌面。', '我电脑上当前的版本是什么？', '查询微信版本', 'How many desktop apps are installed on my PC?',
    'Why did you search the web?', '如果鲁迅在海南，他会怎么说？', '联网为什么这么慢？', '搜索怎么用？',
    '联网会不会收费？', '连网有什么意义？', '我之前说了查天气吗？', '查一下我的数据']) {
    for (const mode of ['auto', 'always']) {
      const decision = web.shouldUseAgentWebSearch(mode, text);
      assert.equal(decision.shouldSearch, false, text);
      assert.equal(decision.query, '', text);
    }
  }
});

test('smart mode requires a request for information, not a subject mentioned in conversation', () => {
  for (const input of ['我今天看了新闻', '我不想看新闻', '看新闻真累', '演出很精彩', '这和天气有什么关系？', '谁让你去搜新闻的？', '为什么你去搜新闻？']) {
    assert.equal(web.shouldUseAgentWebSearch('auto', input).query, '', input);
  }
  for (const input of ['上海天气', '本周英超赛程', '告诉我今天上海的天气', '查一下为什么会下雨', '搜索什么是光合作用', '联网搜索上海今天天气怎么样？']) {
    assert.equal(web.shouldUseAgentWebSearch('auto', input).shouldSearch, true, input);
  }
});

test('short follow-ups inherit a public subject from the immediately preceding user turn only', () => {
  const publicTurn = { role: 'user', content: '今天 AI 有什么新闻？' };
  const error = { role: 'assistant', content: 'private-error-text: 搜索失败' };
  for (const content of ['我电脑上装了哪些软件？', '下载 QQ 安装程序包到桌面', '我没让你搜', '你好']) {
    for (const text of ['结果呢', '现在呢？', '真的吗？']) {
      assert.equal(web.shouldUseAgentWebSearch('auto', text, [publicTurn, { role: 'user', content }, error]).query, '');
    }
  }
  assert.equal(web.shouldUseAgentWebSearch('auto', '现在呢？', [publicTurn, error]).query, publicTurn.content + ' 现在呢？');
});
