import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequire } from './ts-require.mjs';

const page = await readFile(new URL('../app/page.tsx', import.meta.url), 'utf8');
const clarify = await readFile(new URL('../components/AgentIntentClarifyCard.tsx', import.meta.url), 'utf8');
const load = createTsRequire(process.cwd());
const AssistantMarkdown = load('./components/AssistantMarkdown').default;
const { classifyAgentDeliverable, resolveCreativeRoute } = load('./lib/agent-intent');
const Icon = ({ name }) => createElement('i', { 'data-icon': name });

test('hides ordinary Agent deliverable notices from the composer', () => {
  assert.ok(page.includes("activeAgentIntent.deliverable === 'CLARIFY' && agentDraftValue.trim()"));
  assert.ok(clarify.includes('className="agent-intent-card clarify-only"'));
  assert.equal(page.includes('Agent 判断 ·'), false);
});

test('keeps the compact clarification choices available', () => {
  assert.match(clarify, /\['IMAGE', '直接出图'\]/);
  assert.ok(clarify.includes('onChoose(value)'));
  assert.ok(clarify.includes('请确认交付形式'));
});

test('the shared intent keeps the pasted storyboard on the text lane and honors an outer image request', () => {
  const script = '# 分镜剧本\n' + '【镜头】红土、乌云与远雷。\n'.repeat(100) + '\n如果你需要，我可以生成一张封面。';
  const plain = classifyAgentDeliverable(script);
  assert.equal(plain.deliverable, 'TEXT');
  assert.equal(resolveCreativeRoute(script, {}, plain).lane, 'chat');

  const explicit = '请根据下面的剧本生成一张电影海报。\n\n' + script;
  const image = classifyAgentDeliverable(explicit);
  assert.equal(image.deliverable, 'IMAGE');
  assert.equal(resolveCreativeRoute(explicit, {}, image).lane, 'image');
});

test('automatically persists a Qianfan key after a successful connection test', () => {
  assert.match(page, /if \(!webSearchAnySearchSelected && key\) \{\s*await saveWebSearchApi\(false, \{/s);
  assert.ok(page.includes('测试成功，已自动保存'));
  assert.ok(page.includes('搜索测试成功，但自动保存失败'));
});

test('renders follow-up directions only when the reply provided them', () => {
  const markup = renderToStaticMarkup(createElement(AssistantMarkdown, {
    content: '### 后续方向\n\n1. 优化光线',
    Icon,
    onNotify: () => {},
    directionPicker: { kind: 'image', directions: ['优化光线'], disabled: false, onSelect: () => {} },
  }));
  assert.match(markup, /agent-direction-section/);
  assert.match(markup, /agent-direction-option/);
  assert.match(markup, /aria-label="[^"]+"/);
});
