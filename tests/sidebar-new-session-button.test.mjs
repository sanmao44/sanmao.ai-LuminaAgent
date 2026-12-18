import assert from 'node:assert/strict';
import { createTsRequire } from './ts-require.mjs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const load = createTsRequire(new URL('../components', import.meta.url).pathname);
const SidebarNewSessionButton = load('./SidebarNewSessionButton').default;
const Icon = ({ name, size }) => createElement('i', { 'data-icon': name, 'data-size': size });

for (const mode of ['auto', 'conversation', 'plan', 'work']) {
  test(`collapsed new-session action identifies the ${mode} mode`, () => {
    const markup = renderToStaticMarkup(createElement(SidebarNewSessionButton, {
      sidebarOpen: false,
      mode,
      Icon,
      onStartAuto: () => {},
      onStartConversation: () => {},
      onStartWork: () => {},
    }));
    const label = mode === 'auto' ? '新会话' : mode === 'work' ? '新工作任务' : '新对话';
    assert.match(markup, new RegExp(`aria-label="${label}"`));
    assert.match(markup, new RegExp(`data-tooltip="${label}"`));
    assert.match(markup, new RegExp(`<span>${label}</span>`));
  });
}

test('expanded sidebar exposes separate conversation and work entry points', () => {
  const markup = renderToStaticMarkup(createElement(SidebarNewSessionButton, {
    sidebarOpen: true,
    mode: 'work',
    Icon,
    onStartAuto: () => {},
    onStartConversation: () => {},
    onStartWork: () => {},
  }));
  assert.match(markup, /role="group" aria-label="新建会话"/);
  assert.match(markup, /aria-label="新对话"/);
  assert.match(markup, /aria-label="新工作任务"/);
  assert.doesNotMatch(markup, /新计划/);
  assert.match(markup, /new-chat-work active/);
});
