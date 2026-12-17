import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { defaultWritableProjectForSoftwareBuild, isSoftwareProjectBuildRequest } = load('./packages/agent-core/software-project-request');
const { isTextFileFallbackRequested, isHtmlFileGenerationRequested, makeTextFileFallbackCall } = load('./lib/agent/text-file-fallback');

test('software creation is distinct from video creation when media words describe file capabilities', () => {
  const request = '帮我做一个支持音频、视频、文本及文件一键转码的小工具。';
  assert.equal(isSoftwareProjectBuildRequest(request), true);
  assert.equal(isSoftwareProjectBuildRequest('帮我开发一个视频转码软件。'), true);
  assert.equal(isSoftwareProjectBuildRequest('给我做一个视频转码小工具。'), true);
  assert.equal(isSoftwareProjectBuildRequest('我要做一个视频格式转换程序。'), true);
  assert.equal(isSoftwareProjectBuildRequest('帮我生成一个 8 秒的转码工具宣传视频。'), false);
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

test('software creation auto-selects only one explicitly writable project root', () => {
  const requestText = '帮我做一个支持音频、视频一键转码的小工具。';
  assert.equal(defaultWritableProjectForSoftwareBuild({ requestText, writableProjects: ['/work'] }), '/work');
  assert.equal(defaultWritableProjectForSoftwareBuild({ requestText, writableProjects: ['/one', '/two'] }), null);
  assert.equal(defaultWritableProjectForSoftwareBuild({ requestText, writableProjects: [] }), null);
  assert.equal(defaultWritableProjectForSoftwareBuild({ requestText: '如何创建一个转码工具？', writableProjects: ['/work'] }), null);
  assert.equal(defaultWritableProjectForSoftwareBuild({ requestText, selectedProject: '/selected', writableProjects: ['/work'] }), '/selected');
});
