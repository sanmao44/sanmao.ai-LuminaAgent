import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequire } from './ts-require.mjs';

const AgentIntentPreview = createTsRequire(new URL('..', import.meta.url).pathname)('./components/AgentIntentPreview').default;

test('Agent intent preview exposes a readable summary and the final planning details', () => {
  const markup = renderToStaticMarkup(createElement(AgentIntentPreview, {
    preview: {
      deliverable: 'IMAGE',
      mode: 'execute',
      reason: '用户明确要求生成一张产品海报',
      confidence: 'high',
      route: 'image',
      contextNeed: 'recent',
      operation: 'generate',
      tool: 'image-generation',
      orderedTools: ['image-generation'],
    },
  }));

  assert.match(markup, /<details class="agent-intent-preview">/);
  assert.match(markup, /本轮理解/);
  assert.match(markup, /<strong>图片产物<\/strong>/);
  assert.match(markup, /执行指令/);
  assert.match(markup, /规划路径/);
  assert.match(markup, /主工具/);
  assert.match(markup, /生图工具/);
  assert.match(markup, /图片/);
  assert.match(markup, /参考近期对话/);
  assert.match(markup, /判断置信度/);
  assert.match(markup, /判断依据/);
  assert.match(markup, /<dl class="agent-intent-preview-details">/);
  assert.match(markup, /<div class="agent-intent-preview-field"><dt>规划路径<\/dt><dd>图片<\/dd><\/div>/);
  assert.match(markup, /<div class="agent-intent-preview-field is-reason"><dt>判断依据<\/dt><dd>用户明确要求生成一张产品海报<\/dd><\/div>/);
  assert.match(markup, /用户明确要求生成一张产品海报/);
});

test('Agent intent preview identifies software delivery separately from plain text', () => {
  const markup = renderToStaticMarkup(createElement(AgentIntentPreview, {
    preview: {
      deliverable: 'TEXT',
      workProduct: 'software',
      mode: 'execute',
      reason: '识别为软件/工具开发任务，将在已授权项目中实现并核验。',
      confidence: 'high',
      route: 'filesystem',
      contextNeed: 'recent',
      operation: 'execute',
      tool: 'project-command',
    },
  }));

  assert.match(markup, /<strong>软件\/工具成品<\/strong>/);
  assert.match(markup, /本地文件/);
  assert.match(markup, /项目命令/);
});

test('Agent intent preview renders classifier reasons as inert text', () => {
  const markup = renderToStaticMarkup(createElement(AgentIntentPreview, {
    preview: {
      deliverable: 'TEXT',
      mode: 'ask',
      reason: '<script>alert("x")</script>',
      confidence: 'low',
      route: 'chat',
      contextNeed: 'none',
    },
  }));

  assert.doesNotMatch(markup, /<script>/);
  assert.match(markup, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;/);
});
