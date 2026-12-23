import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { defaultWritableProjectForAgentWork, isSoftwareProjectBuildRequest, priorAgentProjectWorkRequest, priorSoftwareProjectBuildRequest } = load('./packages/agent-core/software-project-request');
const { isAgentExplicitProjectCodeWorkRequest, isAgentSelectedProjectCodeWorkRequest } = load('./packages/agent-core/interaction-mode');
const projectExecution = load('./lib/agent/project-terminal-fallback');
const { htmlFileRequirementIssues, isTextFileFallbackRequested, isHtmlFileGenerationRequested, makeTextFileFallbackCall } = load('./lib/agent/text-file-fallback');

test('software creation is distinct from video creation when media words describe file capabilities', () => {
  const request = '帮我做一个支持音频、视频、文本及文件一键转码的小工具。';
  assert.equal(isSoftwareProjectBuildRequest(request), true);
  assert.equal(isSoftwareProjectBuildRequest('写个能一键转码音频、视频、文档的转换工具'), true);
  assert.equal(isSoftwareProjectBuildRequest('写个能一键转码音频、视频、文档的转换工具，我要让 Windows 电脑一键启动。'), true);
  assert.equal(isSoftwareProjectBuildRequest('写一个能批量转换图片和视频格式的软件'), true);
  assert.equal(isSoftwareProjectBuildRequest('写一篇文档介绍这个转码工具'), false);
  assert.equal(isSoftwareProjectBuildRequest('帮我开发一个视频转码软件。'), true);
  assert.equal(isSoftwareProjectBuildRequest('给我做一个视频转码小工具。'), true);
  assert.equal(isSoftwareProjectBuildRequest('我要做一个视频格式转换程序。'), true);
  assert.equal(isSoftwareProjectBuildRequest('请在当前项目开发一个桌面端工具，能够处理图片、音视频，并保留任务记录。'), true);
  assert.equal(isSoftwareProjectBuildRequest('帮我实现一个可批量转换音视频的软件，带有任务队列和历史记录。'), true);
  assert.equal(isSoftwareProjectBuildRequest('我想在这个项目里做一个文件转换器，支持拖拽上传和批量处理。'), true);
  assert.equal(isSoftwareProjectBuildRequest('请帮我开发一个本地图片处理平台，包含裁切、压缩和格式转换。'), true);
  assert.equal(isSoftwareProjectBuildRequest('帮我生成一个 8 秒的转码工具宣传视频。'), false);
  assert.equal(isSoftwareProjectBuildRequest('帮我做一个介绍视频，讲解这个转码工具如何使用。'), false);
  assert.equal(isSoftwareProjectBuildRequest('帮我做一个关于音视频转码软件的 PPT。'), false);
  assert.equal(isSoftwareProjectBuildRequest('帮我做一个软件介绍文档。'), false);
  assert.equal(isSoftwareProjectBuildRequest('如何开发一个视频转码工具？'), false);
  assert.equal(isSoftwareProjectBuildRequest('这个工具支持哪些视频格式？'), false);
});

test('software build corrections retain the original project task and do not ask about installed tools', () => {
  const build = '写个能一键转码音频、视频、文档的转换工具，我要让 Windows 电脑一键启动。';
  const correction = '你给我文档干嘛？';
  const clarification = '都要，我装没装FFmpeg？你不知道吗？还要问我？';
  const firstFollowUp = [
    { role: 'user', content: build },
    { role: 'assistant', content: '已生成文档。' },
    { role: 'user', content: correction },
  ];
  assert.equal(priorSoftwareProjectBuildRequest({ requestText: correction, messages: firstFollowUp }), build);
  const secondFollowUp = [
    ...firstFollowUp,
    { role: 'assistant', content: '请问你是否安装 FFmpeg？' },
    { role: 'user', content: clarification },
  ];
  assert.equal(priorSoftwareProjectBuildRequest({ requestText: clarification, messages: secondFollowUp }), build);
  assert.equal(priorSoftwareProjectBuildRequest({ requestText: '都要，继续做。', messages: [
    { role: 'user', content: build },
    { role: 'assistant', content: '已生成文档。' },
    { role: 'user', content: '换个话题，介绍一下 TypeScript。' },
    { role: 'assistant', content: 'TypeScript 是……' },
    { role: 'user', content: '都要，继续做。' },
  ] }), null, 'an unrelated intervening request must not revive stale project work');
});

test('work-mode failure follow-up resumes the previous authorized project-code task', () => {
  const projectTask = '请读取当前项目代码，找出明显 Bug 并修复，然后运行相关测试。';
  const followUp = '可是我已经切换到工作模式了，但它还是不行。';
  const messages = [
    { role: 'user', content: projectTask },
    { role: 'assistant', content: '我已切换到工作模式，接下来会直接执行项目任务。' },
    { role: 'user', content: followUp },
  ];
  assert.equal(priorAgentProjectWorkRequest({ requestText: followUp, messages }), projectTask);
  assert.equal(priorSoftwareProjectBuildRequest({ requestText: followUp, messages }), null);
  assert.equal(defaultWritableProjectForAgentWork({
    requestText: followUp, interactionMode: 'work', messages: messages.slice(0, -1), writableProjects: ['/work'],
  }), '/work');
  assert.equal(defaultWritableProjectForAgentWork({
    requestText: followUp, interactionMode: 'work', messages: messages.slice(0, -1), writableProjects: ['/one', '/two'],
  }), null, 'continuation must not broaden an ambiguous filesystem grant');
  assert.equal(priorAgentProjectWorkRequest({ requestText: followUp, messages: [
    ...messages.slice(0, 1),
    { role: 'assistant', content: '我会处理这个项目。' },
    { role: 'user', content: '换个话题，介绍一下 TypeScript。' },
    { role: 'assistant', content: 'TypeScript 是……' },
    { role: 'user', content: followUp },
  ] }), null, 'an unrelated user task must not revive older project work');
});

test('software creation without a workspace enters the actual HTML artifact and verification lane', () => {
  const request = '写个能一键转码音频、视频、文档的转换工具';
  assert.equal(isTextFileFallbackRequested(request), true);
  assert.equal(isHtmlFileGenerationRequested(request), true);
  const placeholder = '<!doctype html><html><head><meta charset="utf-8"><title>转码工具</title></head><body><input type="file"><button>开始转换</button><script>document.querySelector("button").addEventListener("click", () => {});</script></body></html>';
  assert.ok(htmlFileRequirementIssues(request, placeholder).includes('file-conversion-flow'), 'a visible but inert converter must fail review');
  assert.equal(makeTextFileFallbackCall({ response: `\x60\x60\x60html\n${placeholder}\n\x60\x60\x60`, instruction: request, callId: 'placeholder' }).ok, false);

  const workingFileFlow = '<!doctype html><html><head><meta charset="utf-8"><title>文件转换工具</title></head><body><input id="file" type="file"><button id="convert">转换</button><a id="download"></a><script>document.getElementById("convert").addEventListener("click", async () => { const file = document.getElementById("file").files[0]; if (!file) return; const source = await file.text(); const output = new Blob([JSON.stringify(source.split(/\\r?\\n/))], { type: "application/json" }); const link = document.getElementById("download"); link.href = URL.createObjectURL(output); link.download = file.name + ".json"; link.click(); });</script></body></html>';
  const generated = makeTextFileFallbackCall({
    response: `\x60\x60\x60html\n${workingFileFlow}\n\x60\x60\x60`,
    instruction: request,
    callId: 'test-software-artifact',
  });
  assert.equal(generated.ok, true);
  if (generated.ok) {
    const args = JSON.parse(generated.call.function.arguments);
    assert.match(args.files[0].filename, /\.html$/u);
    assert.match(args.files[0].content, /\.text\s*\(/u);
    assert.match(args.files[0].content, /URL\.createObjectURL/u);
  }

  const reportedRequest = '写个能一键转码音频、视频、文档的转换工具';
  assert.equal(isTextFileFallbackRequested(reportedRequest), true);
  assert.equal(isHtmlFileGenerationRequested(reportedRequest), true);
  assert.equal(projectExecution.isExecutableProjectCodeRequest({
    executionAllowed: true,
    projectSelected: true,
    projectWritable: true,
    interactionMode: 'auto',
    requestText: reportedRequest,
  }), true);
  assert.equal(projectExecution.shouldPreferProjectTerminalForCodeWork({
    actionRequested: true,
    executionAllowed: true,
    projectSelected: true,
    terminalAvailable: true,
    requestText: reportedRequest,
  }), true);
});

test('explicit project code work selects the sole writable project in work mode', () => {
  const request = '请读取当前项目代码，找出明显 Bug 并修复，然后运行相关测试。';
  assert.equal(isAgentExplicitProjectCodeWorkRequest(request), true);
  assert.equal(isAgentExplicitProjectCodeWorkRequest('请修复当前项目的 Bug。'), true);
  assert.equal(isAgentExplicitProjectCodeWorkRequest('如何修复当前项目的 Bug？'), false);
  assert.equal(isAgentExplicitProjectCodeWorkRequest('请解释如何修复当前项目的 Bug。'), false);
  assert.equal(isAgentExplicitProjectCodeWorkRequest('当前项目构建失败'), false, 'a status report is not an execution command');
  assert.equal(isAgentExplicitProjectCodeWorkRequest('不要修改当前项目代码'), false);
  assert.equal(isAgentExplicitProjectCodeWorkRequest('请你不要修改当前项目代码'), false);
  assert.equal(isAgentExplicitProjectCodeWorkRequest('请安装一个软件'), false, 'host software installation is not a project code task');
  assert.equal(defaultWritableProjectForAgentWork({ requestText: request, interactionMode: 'work', writableProjects: ['/work'] }), '/work');
  assert.equal(defaultWritableProjectForAgentWork({ requestText: request, interactionMode: 'work', writableProjects: ['/one', '/two'] }), null);
  assert.equal(defaultWritableProjectForAgentWork({ requestText: request, interactionMode: 'auto', writableProjects: ['/work'] }), null);
  assert.equal(defaultWritableProjectForAgentWork({ requestText: request, interactionMode: 'conversation', writableProjects: ['/work'] }), null);
  const implicitRepair = '请修复这个 Bug，然后运行相关测试。';
  assert.equal(defaultWritableProjectForAgentWork({ requestText: implicitRepair, interactionMode: 'work', writableProjects: ['/work'] }), '/work');
  assert.equal(defaultWritableProjectForAgentWork({ requestText: implicitRepair, interactionMode: 'work', writableProjects: ['/one', '/two'] }), null);
  assert.equal(defaultWritableProjectForAgentWork({ requestText: implicitRepair, interactionMode: 'conversation', writableProjects: ['/work'] }), null);
});
test('implicit code repair is executable only in work mode with confirmed write access', () => {
  const decide = (instruction, interactionMode, projectWritable) => isAgentSelectedProjectCodeWorkRequest({
    instruction, interactionMode, projectWritable,
  });
  assert.equal(decide('Please fix this Bug and run related tests', 'work', true), true);
  assert.equal(decide('Please fix this Bug and run related tests', 'work', false), false);
  assert.equal(decide('Please fix this Bug and run related tests', 'auto', true), false);
  assert.equal(decide('Please fix this Bug and run related tests', 'conversation', true), false);
  assert.equal(decide('Please fix this Bug and run related tests', 'plan', true), false);
  assert.equal(decide('Please fix this Bug and run related tests', 'work', false), false);
  assert.equal(decide('How do I fix this Bug?', 'work', true), false);
  assert.equal(decide('Can you fix this Bug?', 'work', true), false);
  assert.equal(decide('Do not fix this Bug', 'work', true), false);
  assert.equal(decide('"Please fix this Bug"', 'work', true), false);
});
test('work requests auto-select only one previously writable project root', () => {
  const requestText = '帮我做一个支持音频、视频一键转码的小工具。';
  assert.equal(defaultWritableProjectForAgentWork({ requestText, interactionMode: 'auto', writableProjects: ['/work'] }), '/work');
  assert.equal(defaultWritableProjectForAgentWork({ requestText, interactionMode: 'auto', writableProjects: ['/one', '/two'] }), null);
  assert.equal(defaultWritableProjectForAgentWork({ requestText, interactionMode: 'auto', grantedProject: '/two', writableProjects: ['/one', '/two'] }), '/two');
  assert.equal(defaultWritableProjectForAgentWork({ requestText, interactionMode: 'auto', grantedProject: '/readonly', writableProjects: ['/one', '/two'] }), null);
  assert.equal(defaultWritableProjectForAgentWork({ requestText, interactionMode: 'auto', writableProjects: [] }), null);
  assert.equal(defaultWritableProjectForAgentWork({ requestText: '如何创建一个转码工具？', interactionMode: 'work', writableProjects: ['/work'] }), null);
  assert.equal(defaultWritableProjectForAgentWork({ requestText, interactionMode: 'conversation', selectedProject: '/selected', writableProjects: ['/work'] }), null);
  assert.equal(defaultWritableProjectForAgentWork({ requestText: '当前项目构建失败', interactionMode: 'work', writableProjects: ['/work'] }), '/work');
  assert.equal(defaultWritableProjectForAgentWork({ requestText: '这个软件打不开了', interactionMode: 'work', writableProjects: ['/work'] }), '/work');
  assert.equal(defaultWritableProjectForAgentWork({ requestText: '当前项目构建失败', interactionMode: 'auto', writableProjects: ['/work'] }), null);
  assert.equal(defaultWritableProjectForAgentWork({ requestText: '当前项目构建失败', interactionMode: 'work', writableProjects: ['/one', '/two'] }), null);
  assert.equal(defaultWritableProjectForAgentWork({ requestText, interactionMode: 'auto', selectedProject: '/selected', writableProjects: ['/work'] }), '/selected');
});
