import assert from 'node:assert/strict';
import { createTsRequire } from './ts-require.mjs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const load = createTsRequire(new URL('../components', import.meta.url).pathname);
const SidebarNewSessionButton = load('./SidebarNewSessionButton').default;
const Icon = ({ name, size }) => createElement('i', { 'data-icon': name, 'data-size': size });

for (const [mode, label] of [
  ['auto', '新会话'],
  ['conversation', '新对话'],
  ['work', '新工作会话'],
]) {
  test(`new-session action identifies the ${mode} mode`, () => {
    const markup = renderToStaticMarkup(createElement(SidebarNewSessionButton, {
      mode,
      Icon,
      onClick: () => {},
    }));
    assert.match(markup, new RegExp(`aria-label="${label}"`));
    assert.match(markup, new RegExp(`data-tooltip="${label}"`));
    assert.match(markup, new RegExp(`<span>${label}</span>`));
  });
}