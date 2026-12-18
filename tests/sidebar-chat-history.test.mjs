import assert from 'node:assert/strict';
import { createTsRequire } from './ts-require.mjs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const load = createTsRequire(new URL('../components', import.meta.url).pathname);
const SidebarChatHistory = load('./SidebarChatHistory').default;
const { filterChatHistoryByMode, latestChatInteractionMode, toggleChatHistorySelectionScope } = load('./sidebar-chat-history-model');

const Icon = ({ name, size }) => createElement('i', { 'data-icon': name, 'data-size': size });
const sessions = [
  { id: 'active', title: '当前对话', updatedAt: 200, messages: [{ content: '你好' }], persona: '编辑' },
  { id: 'old', title: '旧对话', updatedAt: 100, messages: [{ content: '历史' }] },
];
const baseProps = {
  visible: true,
  interactionMode: 'auto',
  sessions: [],
  filteredSessions: [],
  personaChatCount: 0,
  personaOnly: false,
  search: '',
  selectionMode: false,
  selectedIds: new Set(),
  activeChatId: null,
  busyChatIds: [],
  renamingChatId: null,
  renamingChatTitle: '',
  Icon,
  formatTime: () => '时间',
  historyGroupLabel: (timestamp) => timestamp === 200 ? '今天' : '更早',
  personaBadgeLabel: (persona) => persona || '',
  onTogglePersonaFilter: () => {},
  onSearchChange: () => {},
  onClearSearch: () => {},
  onToggleSelectionMode: () => {},
  onOpenSession: () => {},
  onBeginRename: () => {},
  onRenameTitleChange: () => {},
  onCommitRename: () => {},
  onCancelRename: () => {},
  onToggleSessionSelection: () => {},
  onDeleteSession: () => {},
  onToggleAll: () => {},
  onDeleteSelected: () => {},
};

const props = {
  visible: true,
  sessions,
  filteredSessions: sessions,
  personaChatCount: 1,
  personaOnly: false,
  search: '对话',
  selectionMode: true,
  selectedIds: new Set(['active']),
  activeChatId: 'active',
  busyChatIds: ['old'],
  renamingChatId: null,
  renamingChatTitle: '',
  Icon,
  formatTime: () => '时间',
  historyGroupLabel: (timestamp) => timestamp === 200 ? '今天' : '更早',
  personaBadgeLabel: (persona) => persona || '',
  onTogglePersonaFilter: () => {},
  onSearchChange: () => {},
  onClearSearch: () => {},
  onToggleSelectionMode: () => {},
  onOpenSession: () => {},
  onBeginRename: () => {},
  onRenameTitleChange: () => {},
  onCommitRename: () => {},
  onCancelRename: () => {},
  onToggleSessionSelection: () => {},
  onDeleteSession: () => {},
  onToggleAll: () => {},
  onDeleteSelected: () => {},
};

test('SidebarChatHistory preserves filtering, grouping and selection affordances', () => {
  const markup = renderToStaticMarkup(createElement(SidebarChatHistory, { ...props, busyChatIds: [] }));
  assert.match(markup, /最近会话/);
  assert.match(markup, /角色 1/);
  assert.match(markup, /当前对话/);
  assert.match(markup, /今天/);
  assert.match(markup, /更早/);
  assert.match(markup, /chat-history-selection-bar/);
  assert.match(markup, /已选 1 个会话/);
  assert.match(markup, /data-mode="auto"/u);
});

test('SidebarChatHistory is absent when the sidebar is closed', () => {
  assert.equal(renderToStaticMarkup(createElement(SidebarChatHistory, { ...props, visible: false })), '');
});


test('sidebar history mode filtering follows the latest user turn and defaults legacy sessions to auto', () => {
  const sessions = [
    { id: 'legacy', messages: [{ role: 'user', content: 'hello' }] },
    { id: 'work', messages: [
      { role: 'user', content: 'inspect project', interactionMode: 'work' },
      { role: 'assistant', content: 'working' },
    ] },
    { id: 'conversation', messages: [
      { role: 'user', content: 'fix this', interactionMode: 'work' },
      { role: 'assistant', content: 'need context' },
      { role: 'user', content: 'just explain the approach', interactionMode: 'conversation' },
    ] },
  ];

  assert.equal(latestChatInteractionMode(sessions[2].messages), 'conversation');
  assert.deepEqual(filterChatHistoryByMode(sessions, 'auto').map((session) => session.id), ['legacy']);
  assert.deepEqual(filterChatHistoryByMode(sessions, 'work').map((session) => session.id), ['work']);
  assert.deepEqual(filterChatHistoryByMode(sessions, 'conversation').map((session) => session.id), ['conversation']);
  assert.deepEqual(filterChatHistoryByMode(sessions, 'all').map((session) => session.id), ['legacy', 'work', 'conversation']);
  assert.deepEqual([...toggleChatHistorySelectionScope(new Set(['hidden']), ['a', 'b'])], ['hidden', 'a', 'b']);
  assert.deepEqual([...toggleChatHistorySelectionScope(new Set(['hidden', 'a', 'b']), ['a', 'b'])], ['hidden']);
});

test('sidebar history presents active filters and the saved work mode label', () => {
  const props = {
    ...baseProps,
    sessions: [],
    filteredSessions: [{ id: 'work', title: '修复项目', updatedAt: 1, messages: [{ role: 'user', content: '修复项目', interactionMode: 'work' }] }],
    personaChatCount: 0,
    personaOnly: false,
    search: '',
    selectionMode: false,
    selectedIds: new Set(),
    activeChatId: null,
    busyChatIds: [],
    renamingChatId: null,
    renamingChatTitle: '',
  };
  const markup = renderToStaticMarkup(createElement(SidebarChatHistory, props));
  assert.match(markup, /最近会话/u);
  assert.match(markup, /按会话模式筛选/u);
  assert.match(markup, /data-mode="work"/u);
  assert.match(markup, /最近一轮：工作模式/u);
});

test('composer work mode does not silently filter the session history', () => {
  const markup = renderToStaticMarkup(createElement(SidebarChatHistory, {
    ...baseProps,
    interactionMode: 'work',
    sessions: [],
    filteredSessions: [],
  }));

  assert.match(markup, /最近会话/u);
  assert.match(markup, /placeholder="搜索所有会话"/u);
  assert.match(markup, /data-mode="all" aria-pressed="true">全部 0/u);
  assert.match(markup, /data-mode="work" aria-pressed="false"/u);
});

test('automatic conversations have a direct mode filter and count', () => {
  const markup = renderToStaticMarkup(createElement(SidebarChatHistory, { ...props, interactionMode: 'auto' }));

  assert.match(markup, /data-mode="auto" aria-pressed="false">自动 2/u);
  assert.match(markup, /自动 2/u);
});

test('running sessions stay visible above history filters and are not duplicated', () => {
  const runningConversation = {
    id: 'running-conversation',
    title: '正在处理的对话',
    updatedAt: 300,
    messages: [{ role: 'user', content: '解释一下', interactionMode: 'conversation' }],
  };
  const finishedWork = {
    id: 'finished-work',
    title: '已完成的项目修复',
    updatedAt: 200,
    messages: [{ role: 'user', content: '修复项目', interactionMode: 'work' }],
  };
  const sessions = [runningConversation, finishedWork];
  const markup = renderToStaticMarkup(createElement(SidebarChatHistory, {
    ...baseProps,
    interactionMode: 'work',
    sessions,
    filteredSessions: sessions,
    busyChatIds: [runningConversation.id],
  }));

  assert.match(markup, /aria-label="正在处理的会话"/u);
  assert.match(markup, /正在回答…/u);
  assert.match(markup, /已完成的项目修复/u);
  assert.equal(markup.match(/正在处理的对话/gu)?.length, 1);
});

test('busy work sessions are described as work in progress', () => {
  const workSession = { id: 'work', title: '修复项目', updatedAt: 1, messages: [{ role: 'user', content: '修复项目', interactionMode: 'work' }] };
  const markup = renderToStaticMarkup(createElement(SidebarChatHistory, {
    ...baseProps,
    interactionMode: 'work',
    sessions: [workSession],
    filteredSessions: [workSession],
    busyChatIds: ['work'],
  }));

  assert.match(markup, /工作进行中…/u);
  assert.doesNotMatch(markup, /正在回答…/u);
});
