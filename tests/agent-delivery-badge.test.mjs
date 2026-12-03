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
