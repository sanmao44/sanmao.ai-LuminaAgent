import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const continuation = createTsRequire(process.cwd())('./lib/agent-web');

test('extracts numbered continuation directions and caps them at three', () => {
  const directions = continuation.extractAgentDirections([
    '## 创作说明',
    '保持当前主体和构图。',
    '',
    '### 下一版可尝试方向',
    '',
    '1. 强化标题层级',
    '2、优化光线色彩',
    '3) 调整细节风格',
    '4. 不应显示这一项',
  ].join('\n'));

  assert.deepEqual(directions, ['强化标题层级', '优化光线色彩', '调整细节风格']);
});

test('keeps compatibility with legacy bullet directions and stays empty when absent', () => {
  const legacy = continuation.extractAgentDirections('## 下一版可尝试方向\n- 强化信息层级\n- 优化版式节奏');
  assert.deepEqual(legacy, ['强化信息层级', '优化版式节奏']);

  const fallback = continuation.extractAgentDirections('本版已完成。');
  assert.deepEqual(fallback, []);
});

test('extracts clickable follow-ups from ordinary assistant replies', () => {
  const directions = continuation.extractChatDirections([
    '## 结论',
    '这是对当前问题的回答。',
    '',
    '### 你还可以继续',
    '1. 请举一个具体例子',
    '2. 请比较两种常见方案',
    '3. 请整理成执行清单',
  ].join('\n'));

  assert.deepEqual(directions, ['请举一个具体例子', '请比较两种常见方案', '请整理成执行清单']);
  assert.equal(continuation.isChatDirectionHeading('### 你还可以继续'), true);
  assert.deepEqual(continuation.extractChatDirections('只有普通回答'), []);
});

test('recognizes natural next-step headings used by ordinary answers', () => {
  const directions = continuation.extractChatDirections([
    '个人知识管理系统是一套帮助收集、整理和复用信息的方法。',
    '',
    '### 三个下一步可以深入的方向：',
    '1. 工具选型与架构设计',
    '2. 方法论选择',
    '3. 自动化与集成',
  ].join('\n'));

  assert.deepEqual(directions, ['工具选型与架构设计', '方法论选择', '自动化与集成']);
  assert.equal(continuation.isChatDirectionHeading('### 三个下一步可以深入的方向：'), true);
});

test('recognizes the concise follow-up heading used by the answer contract', () => {
  assert.deepEqual(continuation.extractChatDirections([
    '### 后续方向',
    '1. 围绕本次回答中的核心结论补充一个反例',
    '2. 把其中的限制条件展开成判断标准',
    '3. 根据当前场景给出下一步验证方法',
  ].join('\n')), [
    '围绕本次回答中的核心结论补充一个反例',
    '把其中的限制条件展开成判断标准',
    '根据当前场景给出下一步验证方法',
  ]);
});

test('falls back to prose directions when structured metadata is empty', () => {
  const message = {
    role: 'assistant',
    content: '说明。\n\n3 个可以继续深入的方向：\n1. 工具选型\n2. 方法论\n3. 自动化',
  };
  assert.deepEqual(continuation.fallbackAgentFollowUps(message, 'chat').map((item) => item.prompt), ['工具选型', '方法论', '自动化']);
});

test('offers safe image defaults when a completed image has no direction text', () => {
  const result = continuation.fallbackAgentFollowUps({ role: 'assistant', content: '已生成图片。', images: [{ url: '/image.png' }] }, 'image');
  assert.equal(result.length, 3);
  assert.ok(result.every((item) => item.kind === 'image-edit' && item.risk === 'confirm'));
});

test('offers safe image defaults when the provider returns an empty message', () => {
  const result = continuation.fallbackAgentFollowUps({ role: 'assistant', content: '', images: [{ url: '/image.png' }] }, 'image');
  assert.equal(result.length, 3);
  assert.deepEqual(result.map((item) => item.label), ['优化光线和色彩', '强化细节质感', '尝试另一种风格']);
});

test('does not inject identical text defaults when an answer has no direction text', () => {
  const first = continuation.fallbackAgentFollowUps({ role: 'assistant', content: '这是一个完整的回答。' }, 'chat');
  const second = continuation.fallbackAgentFollowUps({ role: 'assistant', content: '这是另一个完全不同的回答。' }, 'chat');
  assert.deepEqual(first, []);
  assert.deepEqual(second, []);
});

test('suggestions never send assistant instructions as if the user said them', () => {
  assert.deepEqual(continuation.extractChatDirections('### 你还可以继续\n1. 把图片拖入对话框，我帮你分析或描述画面内容\n2. 分析这张图片'), ['分析这张图片']);
  assert.equal(continuation.likelyFilesystemRequest('到项目文件夹找到 INTJ.png 这张图发我'), true);
  assert.equal(continuation.likelyFilesystemRequest('INTJ_极简风.png', '可以重命名，请告诉我新名字'), true);
  assert.equal(continuation.likelyFilesystemRequest('INTJ_极简风.png'), false);
});

test('removes the rendered direction section without removing the caption', () => {
  const caption = [
    '本次精修保持主体和构图不变。',
    '',
    '### 下一版可尝试方向',
    '',
    '1. 强化构图层级',
    '2. 优化光线色彩',
    '3. 调整细节风格',
    '',
    '补充说明。',
  ].join('\n');

  assert.equal(continuation.stripAgentDirectionSection(caption), '本次精修保持主体和构图不变。\n\n补充说明。');
  assert.equal(continuation.stripAgentDirectionSection('没有方向列表的说明。'), '没有方向列表的说明。');
});

test('detects visual continuation requests without treating ordinary questions as edits', () => {
  assert.equal(continuation.isImageContinuationRequest('调整视觉风格，加入更简洁的线性图标'), true);
  assert.equal(continuation.isImageContinuationRequest('优化构图并强化信息层级'), true);
  assert.equal(continuation.isImageContinuationRequest('这张图的提示词是什么？'), false);
  assert.equal(continuation.isImageContinuationRequest('帮我解释这段代码'), false);
});

test('uses the last image from the latest assistant image message', () => {
  const image = continuation.latestAssistantImage([
    { role: 'assistant', images: [{ id: 'old' }] },
    { role: 'user', content: '继续' },
    { role: 'assistant', images: [{ id: 'new-1' }, { id: 'new-2' }] },
  ]);

  assert.equal(image.id, 'new-2');
  assert.equal(continuation.latestAssistantImage([{ role: 'assistant', content: '没有图片' }]), null);
  assert.equal(continuation.buildContinuationPrompt('优化光线'), '请基于这张参考图继续修改：优化光线');
});
