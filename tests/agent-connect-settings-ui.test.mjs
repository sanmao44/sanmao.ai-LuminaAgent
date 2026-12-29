import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd(), {
  './AgentConnectSettings.module.css': { __esModule: true, default: {} },
});
const { AgentConnectModelGrid } = load('./components/settings/AgentConnectSettings');
const selection = { chat: 'b', image: 'auto', video: 'removed', audio: 'off' };
const options = [
  { id: 'a', kind: 'chat', displayName: '同名模型', providerName: '甲' },
  { id: 'b', kind: 'chat', displayName: '同名模型', providerName: '乙' },
  { id: 'c', kind: 'image', displayName: '生图', providerName: '甲' },
];

test('agent model settings expose four named listbox triggers with explicit current values', () => {
  const markup = renderToStaticMarkup(createElement(AgentConnectModelGrid, { selection, options, disabled: true }));
  assert.equal(markup.match(/aria-haspopup="listbox"/g)?.length, 4);
  assert.equal(markup.match(/disabled=""/g)?.length, 4);
  for (const kind of ['对话', '图片', '视频', '配音']) assert.ok(markup.includes('aria-label="' + kind + '模型"'));
  assert.match(markup, /同名模型 · 乙/);
  assert.match(markup, /自动选择/);
  assert.match(markup, /原模型已不可用，请重新选择/);
  assert.match(markup, /关闭此类调用/);
});

test('agent selectors distinguish providers, isolate kinds and preserve unavailable pins until replaced', () => {
  let draft;
  const grid = AgentConnectModelGrid({ selection, options, disabled: false, onChange: next => { draft = next; } });
  const [chat, image, video, audio] = grid.props.children.map(field => field.props.children[1].props);
  assert.deepEqual(chat.options.map(item => [item.value, item.description]), [
    ['auto', undefined], ['off', undefined], ['a', '甲'], ['b', '乙'],
  ]);
  assert.deepEqual(image.options.map(item => item.value), ['auto', 'off', 'c']);
  assert.deepEqual(audio.options.map(item => item.value), ['auto', 'off']);
  assert.equal(video.options.find(item => item.value === 'removed').disabled, true);
  chat.onChange('a');
  assert.deepEqual(draft, { ...selection, chat: 'a' });
  video.onChange('auto');
  assert.deepEqual(draft, { ...selection, video: 'auto' });
});
