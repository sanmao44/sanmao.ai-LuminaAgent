import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { defaultWritableProjectForAgentWork, isSoftwareProjectBuildRequest } = load('./packages/agent-core/software-project-request');
const { isTextFileFallbackRequested, isHtmlFileGenerationRequested, makeTextFileFallbackCall } = load('./lib/agent/text-file-fallback');

test('software creation is distinct from video creation when media words describe file capabilities', () => {
  const request = '帮我做一个支持音频、视频、文本及文件一键转码的小工具。';
  assert.equal(isSoftwareProjectBuildRequest(request), true);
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

test('software creation without a workspace enters the actual HTML artifact and verification lane', () => {
  const request = '帮我做一个支持音频、视频、文本及文件一键转码的小工具。';
  assert.equal(isTextFileFallbackRequested(request), true);
  assert.equal(isHtmlFileGenerationRequested(request), true);
  const generated = makeTextFileFallbackCall({
    response: '```html\n<!doctype html><html><head><meta charset="utf-8"><title>转码工具</title></head><body><button onclick="convert()">开始转换</button><input type="file"><script>function convert() { return true; }</script></body></html>\n```',
    instruction: request,
    callId: 'test-software-artifact',
  });
  assert.equal(generated.ok, true);
  if (generated.ok) {
    const args = JSON.parse(generated.call.function.arguments);
    assert.match(args.files[0].filename, /\.html$/u);
    assert.match(args.files[0].content, /<button/u);
  }
});

test('work requests auto-select only one previously writable project root', () => {
  const requestText = '帮我做一个支持音频、视频一键转码的小工具。';
  assert.equal(defaultWritableProjectForAgentWork({ requestText, interactionMode: 'auto', writableProjects: ['/work'] }), '/work');
  assert.equal(defaultWritableProjectForAgentWork({ requestText, interactionMode: 'auto', writableProjects: ['/one', '/two'] }), null);
  assert.equal(defaultWritableProjectForAgentWork({ requestText, interactionMode: 'auto', writableProjects: [] }), null);
  assert.equal(defaultWritableProjectForAgentWork({ requestText: '如何创建一个转码工具？', interactionMode: 'work', writableProjects: ['/work'] }), null);
  assert.equal(defaultWritableProjectForAgentWork({ requestText, interactionMode: 'conversation', selectedProject: '/selected', writableProjects: ['/work'] }), null);
  assert.equal(defaultWritableProjectForAgentWork({ requestText: '当前项目构建失败', interactionMode: 'work', writableProjects: ['/work'] }), '/work');
  assert.equal(defaultWritableProjectForAgentWork({ requestText: '这个软件打不开了', interactionMode: 'work', writableProjects: ['/work'] }), '/work');
  assert.equal(defaultWritableProjectForAgentWork({ requestText: '当前项目构建失败', interactionMode: 'auto', writableProjects: ['/work'] }), null);
  assert.equal(defaultWritableProjectForAgentWork({ requestText: '当前项目构建失败', interactionMode: 'work', writableProjects: ['/one', '/two'] }), null);
  assert.equal(defaultWritableProjectForAgentWork({ requestText, interactionMode: 'auto', selectedProject: '/selected', writableProjects: ['/work'] }), '/selected');
});
