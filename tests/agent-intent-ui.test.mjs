import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequire } from './ts-require.mjs';

const page = await readFile(new URL('../app/page.tsx', import.meta.url), 'utf8');
const clarify = await readFile(new URL('../components/AgentIntentClarifyCard.tsx', import.meta.url), 'utf8');
const load = createTsRequire(new URL('..', import.meta.url).pathname);
const AssistantMarkdown = load('./components/AssistantMarkdown').default;
const { isImageDeliverable } = load('./packages/tool-runtime/image-turn-policy');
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

test('uses the shared deliverable as the only main Agent image-loading route', () => {
  for (const deliverable of ['IMAGE', 'BOTH']) assert.equal(isImageDeliverable(deliverable), true);
  for (const deliverable of ['TEXT', 'CLARIFY', 'OTHER']) assert.equal(isImageDeliverable(deliverable), false);
  assert.equal(page.includes('likelyImageGenerationRequest(requestContent)'), false);
});

test('automatically persists either search provider key after a successful connection test', () => {
  assert.match(page, /if \(key\) \{\s*await saveWebSearchApi\(false, \{/s);
  assert.ok(page.includes('测试成功，已自动保存'));
  assert.ok(page.includes('搜索测试成功，但自动保存失败'));
  assert.ok(page.includes('const [webSearchApiResultOk, setWebSearchApiResultOk] = useState(false)'));
  assert.ok(page.includes("className: `settings-api-status ${webSearchApiResultOk ? 'ok' : ''}`"));
  assert.ok(page.includes("https://www.anysearch.com/console/api-keys"));
  assert.ok(page.includes('获取 AnySearch API Key'));
  assert.ok(page.includes('获取百度千帆 API Key'));
  assert.ok(page.includes('注册或登录后，在 API Keys 页面创建'));
  assert.equal(page.includes('匿名免费额度'), false);
  assert.equal(page.includes('AnySearch 可使用匿名额度'), false);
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
  assert.doesNotMatch(markup, /title="[^"]+"/);
});

test('cleans Markdown decoration from follow-up button labels', () => {
  const markup = renderToStaticMarkup(createElement(AssistantMarkdown, {
    content: '### 你还可以继续\n\n1. **方法论与工具流**：深入比较两种方案',
    Icon,
    onNotify: () => {},
    directionPicker: {
      kind: 'chat',
      directions: [{ label: '**方法论与工具流**：深入比较两种方案', prompt: '深入比较两种方案' }],
      disabled: false,
      onSelect: () => {},
    },
  }));
  assert.match(markup, /class="agent-direction-option-copy">方法论与工具流：深入比较两种方案<\/span>/);
  assert.doesNotMatch(markup, /\*\*方法论/);
});
