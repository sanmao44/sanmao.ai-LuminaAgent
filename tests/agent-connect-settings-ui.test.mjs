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

const { AgentConnectPermissionForm } = load('./components/settings/AgentConnectPermissions');
const services = [
  { id: 'docs', name: '文档', allowWrite: true, revision: '1'.repeat(64) },
  { id: 'other', name: '其他', allowWrite: true, revision: '2'.repeat(64) },
];
const pending = { requestId: 'fixture', state: 'pending', client: 'Client', revision: 0, code: 'ABCDE123',
  expiresAt: 123456, needs: ['chat', 'history', 'mediaModels', 'mcpWrite'] };
const form = connection => renderToStaticMarkup(createElement(AgentConnectPermissionForm, {
  connection, services, busy: false, decide: () => assert.fail('rendering must never apply a grant'),
}));

test('first pairing cannot preselect any capability or write access based on client hints', () => {
  const markup = form(pending);
  assert.doesNotMatch(markup, /checked=""|type="radio"/);
  assert.match(markup, /aria-label="授权有效期"/);
  assert.match(markup, /disabled="">授权所选能力/);
});

test('editing preselects only granted scopes and cannot extend an active grant', () => {
  const markup = form({ ...pending, state: 'active', revision: 1, chat: false, history: true, mediaModels: false,
    mode: 'read', services: [services[0]] });
  assert.equal(markup.match(/checked=""/g)?.length, 3);
  assert.match(markup, /checked=""\/>查看媒体生成记录/);
  assert.match(markup, /checked=""\/><span>文档/);
  assert.match(markup, /checked=""\/>只读/);
  assert.doesNotMatch(markup, /授权有效期|允许完整操作/);
  assert.match(markup, /disabled="">保存调整/);
});
