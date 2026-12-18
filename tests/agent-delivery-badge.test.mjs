import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequire } from './ts-require.mjs';

const { default: AgentDeliveryBadge } = createTsRequire(process.cwd())('@/components/AgentDeliveryBadge');
const render = (props) => renderToStaticMarkup(createElement(AgentDeliveryBadge, props));

test('a video receipt reports the actual file instead of the original text classification', () => {
  const props = { deliverable: 'TEXT', hasApproval: true, files: [{ id: 'video', name: 'test.mp4', mimeType: 'video/mp4' }] };
  const markup = render(props);
  assert.match(markup, /交付：视频文件/);
  assert.doesNotMatch(markup, /文字产物/);
});

test('an approval with no delivered file shows only the approval status', () => {
  assert.equal(render({ deliverable: 'TEXT', hasApproval: true }), '');
  assert.match(render({ deliverable: 'TEXT' }), /交付：文字产物/);
});

test('a candidate or incomplete task never gets a successful delivery label', () => {
  const candidate = render({ deliverable: 'IMAGE', verificationGap: 'visual_review' });
  assert.match(candidate, /候选稿 · 尚未通过验收/u);
  assert.doesNotMatch(candidate, /交付：/u);
  assert.match(render({ verificationGap: 'browser_incomplete' }), /验收未通过/u);
  assert.equal(render({ verificationGap: 'retest', hasApproval: true }), '');
});

test('a remote receipt distinguishes the link from the file and its quality even after an approval', () => {
  const result = { deliverable: 'TEXT', remoteDelivery: 'link_only', hasApproval: true };
  assert.match(render(result), /已核对远端链接 · 内容待验收/);
  assert.doesNotMatch(render(result), /交付：|文字产物|视频文件/);
  assert.equal(render({ deliverable: 'TEXT', remoteDelivery: 'unverified' }), '');
  assert.match(render({ ...result, hasApproval: false, verificationGap: 'tool_incomplete' }), /验收未通过/);
});
