import assert from 'node:assert/strict';
import { createTsRequire } from './ts-require.mjs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const load = createTsRequire(new URL('../components', import.meta.url).pathname);
const SidebarChatHistory = load('./SidebarChatHistory').default;
const { filterChatHistoryByMode, latestChatInteractionMode } = load('./sidebar-chat-history-model');

const Icon = ({ name, size }) => createElement('i', { 'data-icon': name, 'data-size': size });
const sessions = [
  { id: 'active', title: '当前对话', updatedAt: 200, messages: [{ content: '你好' }], persona: '编辑' },
  { id: 'old', title: '旧对话', updatedAt: 100, messages: [{ content: '历史' }] },
];
const baseProps = {
  visible: true,
  sessions: [],
  filteredSessions: [],
  personaChatCount: 0,
  personaOnly: false,
  search: '',
  selectionMode: false,
  selectedIds: new Set(),
  allSelected: false,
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
  allSelected: false,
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
  const markup = renderToStaticMarkup(createElement(SidebarChatHistory, props));
  assert.match(markup, /助手历史/);
  assert.match(markup, /角色 1/);
  assert.match(markup, /当前对话/);
  assert.match(markup, /今天/);
  assert.match(markup, /更早/);
  assert.match(markup, /chat-history-selection-bar/);
  assert.match(markup, /已选 1 段/);
  assert.match(markup, /正在回答…/);
  assert.match(markup, /disabled/);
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
    allSelected: false,
    activeChatId: null,
    busyChatIds: [],
    renamingChatId: null,
    renamingChatTitle: '',
  };
  const markup = renderToStaticMarkup(createElement(SidebarChatHistory, props));
  assert.match(markup, /助手历史/u);
  assert.match(markup, /按最近一轮模式筛选助手历史/u);
  assert.match(markup, /data-mode="work"/u);
  assert.match(markup, /最近一轮：工作模式/u);
});
