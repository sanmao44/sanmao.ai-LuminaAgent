import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(new URL('../components', import.meta.url).pathname);
const ModeControl = load('./AgentInteractionModeControl').default;
const PlanModeMenuItem = load('./AgentPlanModeMenuItem').default;
const Icon = ({ name }) => createElement('i', { 'data-icon': name });

test('compact welcome mode control contains only conversation and work choices', () => {
  const html = renderToStaticMarkup(createElement(ModeControl, { mode: 'conversation', compact: true, onChange() {} }));
  assert.match(html, /aria-label="Agent 工作模式"/);
  assert.match(html, /aria-pressed="true"[^>]*>对话/);
  assert.match(html, /aria-pressed="false"[^>]*>工作/);
  assert.doesNotMatch(html, />自动<|>计划</u);
});

test('plus menu toggles plan mode without creating a separate workspace action', () => {
  const changes = [];
  const item = PlanModeMenuItem({ Icon, mode: 'auto', onChange: mode => changes.push(mode) });
  item.props.onClick();
  assert.deepEqual(changes, ['plan']);
  const active = PlanModeMenuItem({ Icon, mode: 'plan', onChange: mode => changes.push(mode) });
  active.props.onClick();
  assert.deepEqual(changes, ['plan', 'auto']);
});

test('plan mode is available from the composer plus menu and displays its active state', () => {
  const html = renderToStaticMarkup(createElement(PlanModeMenuItem, { Icon, mode: 'plan', onChange() {} }));
  assert.match(html, /aria-pressed="true"/);
  assert.match(html, /计划模式/);
  assert.match(html, /已开启/);
  assert.match(html, /退出计划模式并恢复自动判断/);
});
