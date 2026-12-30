import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { lanEntries, lanEntryAddresses, isAgentEntry } = load('./components/lan-share-entry');
const { LanAddresses } = load('./components/RuntimeNetworkModeControl');
const { agentWorkspaceFeedback, agentSendHold, AgentWorkspaceNotice } = load('./components/AgentWorkspaceNotice');
const { projectWorkspaceHistory } = load('./components/workspace-history-projection');
const { requestAdminSession } = load('./lib/admin-session');

const first = 'http://192.168.1.2:3210';
const second = 'http://10.1.0.8:3200';

test('share destinations use only advertised origins and put the connected interface first', () => {
  const urls = [first + '/canvas?detail=private#selection', 'broken', second + '/canvas', first + '/other', 'file:///tmp/a'];
  const canvas = lanEntryAddresses(urls, lanEntries[0], second);
  assert.deepEqual(canvas, [{ url: second + '/canvas', current: true }, { url: first + '/canvas', current: false }]);
  const agent = lanEntryAddresses(urls, lanEntries[1]);
  assert.deepEqual(agent.map(x => x.url), [first + '/?section=agent', second + '/?section=agent']);
  assert.equal(isAgentEntry(new URL(agent[0].url).search), true);
  assert.equal(isAgentEntry('?section=settings'), false);
  assert.equal(isAgentEntry(''), false);
  const markup = renderToStaticMarkup(createElement(LanAddresses, { urls }));
  assert.match(markup, /role="radiogroup"/);
  assert.match(markup, /超级画布/);
  assert.match(markup, /Agent 对话/);
  assert.doesNotMatch(markup, /private|selection|broken/);
});

const row = (id, updatedAt, text) => ({ id, title: id, updatedAt, createdAt: 1, messages: [{ id: 'm-' + id, role: 'user', content: text }] });
const localView = () => ({ sessions: [row('open', 1, '原文')], activeId: 'open', busyIds: new Set(), queues: new Map(), memories: new Map() });

test('a second device can update the visible thread without switching the local draft to the latest chat', () => {
  const other = row('new', 5, '新会话');
  const open = row('open', 4, '其他设备的新消息');
  const local = localView();
  const view = projectWorkspaceHistory([open, other], 'p', local);
  assert.deepEqual(view.sessions.map(session => session.id), ['new', 'open']);
  assert.equal(view.active.messages[0].content, '其他设备的新消息');
  assert.equal(view.active.projectId, 'p');
  assert.equal(view.removed, false);
  assert.equal(local.sessions[0].messages[0].content, '原文');
  assert.equal(projectWorkspaceHistory([other], 'p', local).removed, true);
  const draft = projectWorkspaceHistory([other], 'p', { ...local, activeId: null });
  assert.equal(draft.active, undefined);
  assert.equal(draft.removed, false);
});

test('a busy session retains its in-flight rows, memory and queue even when absent on the host', () => {
  const local = localView();
  local.busyIds.add('open');
  local.queues.set('open', [{ id: 'turn' }]);
  local.memories.set('open', { summary: '尚未保存' });
  for (const raw of [[], [row('open', 8, '不能覆盖本机回复')]]) {
    const view = projectWorkspaceHistory(raw, 'p', local);
    assert.equal(view.sessions[0], local.sessions[0]);
    assert.equal(view.active, undefined);
    assert.equal(view.removed, false);
    assert.equal(view.memories.get('open').summary, '尚未保存');
    assert.deepEqual(view.counts, { open: 1 });
  }
});

test('only known connection and sign-in interruptions hold Agent sends, including while reconnecting', () => {
  const ready = { status: 'synced', checking: false };
  const render = feedback => renderToStaticMarkup(createElement(AgentWorkspaceNotice, { feedback }));
  for (const status of ['offline', 'unauthorized']) {
    const issue = agentWorkspaceFeedback(ready, status);
    assert.match(agentSendHold(issue), /手动发送/);
    assert.match(render(issue), status === 'offline' ? /重新连接/ : /aria-haspopup="dialog"[^>]*>重新登录/);
    const checking = agentWorkspaceFeedback(issue, 'syncing');
    assert.match(agentSendHold(checking), /重新连接/);
    assert.equal(render(agentWorkspaceFeedback(checking, 'synced')), '');
  }
  for (const status of ['error', 'conflict', 'idle', 'syncing', 'synced']) {
    const state = agentWorkspaceFeedback(ready, status);
    assert.equal(agentSendHold(state), '');
    if (['error', 'conflict'].includes(status)) assert.match(render(state), /立即重试/);
    else assert.equal(render(state), '');
  }
});

test('an invalid or unreachable session check never grants entry and can be retried', async t => {
  const oldWindow = globalThis.window;
  globalThis.window = { setTimeout, clearTimeout };
  t.after(() => { if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow; });
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  await assert.rejects(requestAdminSession(), /登录状态/);
  fetch.mock.mockImplementation(async () => { throw new TypeError('failed'); });
  await assert.rejects(requestAdminSession(), /无法连接主机/);
  fetch.mock.mockImplementation(async () => Response.json({ required: true, authenticated: true }));
  assert.deepEqual(await requestAdminSession(), { required: true, authenticated: true });
});
