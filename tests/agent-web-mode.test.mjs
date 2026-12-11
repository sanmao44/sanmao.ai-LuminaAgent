import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { default: AgentWebModeControl } = load('@/components/AgentWebModeControl');
const { calculateAgentComposerSettingsPosition } = load('@/components/AgentComposerMoreMenu');

test('web mode uses one compact segmented control and emits each selected preference', () => {
  const changes = [];
  const props = {
    mode: 'auto',
    nativeSearchActive: false,
    externalSearchConfigured: true,
    onChange: (mode) => changes.push(mode),
  };

  const markup = renderToStaticMarkup(createElement(AgentWebModeControl, props));
  assert.match(markup, /aria-label="联网模式"/);
  assert.match(markup, /title="可使用外部搜索 API。"/);
  assert.match(markup, /aria-pressed="true">智能/);
  assert.match(markup, /aria-pressed="false">始终/);
  assert.match(markup, /aria-pressed="false">关闭/);
  assert.doesNotMatch(markup, /agent-web-mode-menu|role="menuitemradio"/);

  const element = AgentWebModeControl(props);
  for (const option of element.props.children) option.props.onClick();
  assert.deepEqual(changes, ['auto', 'always', 'off']);
});

test('composer settings panel stays within the viewport and above the composer', () => {
  const narrow = calculateAgentComposerSettingsPosition({
    anchorLeft: 600,
    composerTop: 300,
    viewportWidth: 700,
    viewportHeight: 800,
  });
  assert.deepEqual(narrow, { left: 348, bottom: 510, maxHeight: 278 });

  const compact = calculateAgentComposerSettingsPosition({
    anchorLeft: 4,
    composerTop: 110,
    viewportWidth: 390,
    viewportHeight: 844,
  });
  assert.deepEqual(compact, { left: 12, bottom: 744, maxHeight: 88 });

  const addMenu = calculateAgentComposerSettingsPosition({
    anchorLeft: 600,
    composerTop: 300,
    viewportWidth: 700,
    viewportHeight: 800,
    panelWidth: 224,
  });
  assert.deepEqual(addMenu, { left: 464, bottom: 510, maxHeight: 278 });
});
