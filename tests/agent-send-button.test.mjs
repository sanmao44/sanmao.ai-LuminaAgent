import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequire } from './ts-require.mjs';

const page = await readFile(new URL('../app/page.tsx', import.meta.url), 'utf8');
const AgentSendButton = createTsRequire(process.cwd())('./components/AgentSendButton').default;
const Icon = ({ name }) => createElement('i', { 'data-icon': name });

test('Agent send button keeps validation and dispatch at the page boundary', () => {
  assert.match(page, /disabled: !agentDraftValue\.trim\(\)/);
  assert.match(page, /onSend: \(\)=>void sendAgent\(\)/);
  assert.match(page, /onStop: \(\)=>void stopAgent\(\)/);
  const busyMarkup = renderToStaticMarkup(createElement(AgentSendButton, { busy: true, disabled: false, title: '发送', Icon, onSend() {}, onStop() {} }));
  const idleMarkup = renderToStaticMarkup(createElement(AgentSendButton, { busy: false, disabled: false, title: '发送', Icon, onSend() {}, onStop() {} }));
  assert.match(busyMarkup, /aria-label="排队发送"/);
  assert.match(busyMarkup, /aria-label="停止当前回答"/);
  assert.match(idleMarkup, /aria-label="发送"/);
  assert.doesNotMatch(idleMarkup, /排队发送|停止当前回答/);
});
