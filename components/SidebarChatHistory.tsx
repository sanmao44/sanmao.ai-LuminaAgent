import { useMemo, useState, type ChangeEvent, type ComponentType, type KeyboardEvent } from 'react';
import type { AgentInteractionMode } from '@/packages/contracts/planning';
import { filterChatHistoryByMode, formatChatExecutionSummary, latestChatExecutionSummary, latestChatInteractionMode, type ChatHistoryModeMessage, type SidebarChatHistoryModeFilter } from './sidebar-chat-history-model';

type IconProps = { name: string; size?: number };

export type ChatHistorySession = {
  id: string;
  title: string;
  updatedAt: number;
  messages: Array<{ content: string } & ChatHistoryModeMessage>;
  persona?: string;
};

type SidebarChatHistoryProps = {
  visible: boolean;
  sessions: ChatHistorySession[];
  filteredSessions: ChatHistorySession[];
  personaChatCount: number;
  personaOnly: boolean;
  search: string;
  selectionMode: boolean;
  selectedIds: Set<string>;
  activeChatId: string | null;
  busyChatIds: string[];
  renamingChatId: string | null;
  renamingChatTitle: string;
  Icon: ComponentType<IconProps>;
  formatTime: (timestamp: number) => string;
  historyGroupLabel: (timestamp: number) => string;
  personaBadgeLabel: (persona?: string) => string;
  onTogglePersonaFilter: () => void;
  onSearchChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onClearSearch: () => void;
  onToggleSelectionMode: () => void;
  onOpenSession: (session: ChatHistorySession, mode: AgentInteractionMode) => void;
  onBeginRename: (session: ChatHistorySession) => void;
  onRenameTitleChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onCommitRename: (session: ChatHistorySession) => void;
  onCancelRename: () => void;
  onToggleSessionSelection: (id: string) => void;
  onDeleteSession: (session: ChatHistorySession) => void;
  onToggleAll: (visibleIds: string[]) => void;
  onDeleteSelected: (visibleIds: string[]) => void;
};

/** Assistant history boundary; persistence and session actions stay in Page. */
export default function SidebarChatHistory({
  visible,
  sessions,
  filteredSessions,
  personaChatCount,
  personaOnly,
  search,
  selectionMode,
  selectedIds,
  activeChatId,
  busyChatIds,
  renamingChatId,
  renamingChatTitle,
  Icon,
  formatTime,
  historyGroupLabel,
  personaBadgeLabel,
  onTogglePersonaFilter,
  onSearchChange,
  onClearSearch,
  onToggleSelectionMode,
  onOpenSession,
  onBeginRename,
  onRenameTitleChange,
  onCommitRename,
  onCancelRename,
  onToggleSessionSelection,
  onDeleteSession,
  onToggleAll,
  onDeleteSelected,
}: SidebarChatHistoryProps) {
  const [modeFilter, setModeFilter] = useState<SidebarChatHistoryModeFilter>('all');
  const modeFilteredSessions = useMemo(() => filterChatHistoryByMode(filteredSessions, modeFilter), [filteredSessions, modeFilter]);
  const busySessionIds = new Set(busyChatIds);
  const activeSessions = filteredSessions.filter((session) => busySessionIds.has(session.id));
  const historySessions = modeFilteredSessions.filter((session) => !busySessionIds.has(session.id));

  if (!visible) return null;

  const modeLabels: Record<AgentInteractionMode, string> = {
    auto: '自动',
    conversation: '对话',
    plan: '计划',
    work: '工作',
  };
  const modeOptions: Array<{ value: SidebarChatHistoryModeFilter; label: string }> = [
    { value: 'all', label: `全部 ${filteredSessions.length}` },
    { value: 'auto', label: `自动 ${filterChatHistoryByMode(filteredSessions, 'auto').length}` },
    { value: 'conversation', label: `对话 ${filterChatHistoryByMode(filteredSessions, 'conversation').length}` },
    { value: 'plan', label: `计划 ${filterChatHistoryByMode(filteredSessions, 'plan').length}` },
    { value: 'work', label: `工作 ${filterChatHistoryByMode(filteredSessions, 'work').length}` },
  ];
  const historyTitle = modeFilter === 'work'
    ? '工作任务'
    : modeFilter === 'conversation'
      ? '对话'
      : modeFilter === 'plan'
        ? '计划'
      : modeFilter === 'auto' ? '自动会话' : '最近会话';
  const searchPlaceholder = modeFilter === 'work'
    ? '搜索工作任务'
    : modeFilter === 'conversation'
      ? '搜索对话'
      : modeFilter === 'plan'
        ? '搜索计划会话'
      : modeFilter === 'auto' ? '搜索自动会话' : '搜索所有会话';
  const selectableVisibleIds = modeFilteredSessions.filter((session) => !busyChatIds.includes(session.id)).map((session) => session.id);
  const selectedVisibleIds = selectableVisibleIds.filter((id) => selectedIds.has(id));
  const allVisibleSelected = selectableVisibleIds.length > 0 && selectedVisibleIds.length === selectableVisibleIds.length;

  return (
    <>
      <div className="chat-history-head">
        <span>{historyTitle}</span>
        <div>
          {(personaChatCount > 0 || personaOnly) && (
            <button
              type="button"
              className={`chat-history-persona-filter ${personaOnly ? 'active' : ''}`}
              onClick={onTogglePersonaFilter}
              title={personaOnly ? '显示全部会话' : `只看带角色设定的会话（${personaChatCount} 段）`}
              aria-pressed={personaOnly ? 'true' : 'false'}
            >
              角色 {personaChatCount}
            </button>
          )}
          {modeFilteredSessions.length > 0 && (
            <button
              type="button"
              className={`chat-history-batch ${selectionMode ? 'active' : ''}`}
              onClick={onToggleSelectionMode}
              title={selectionMode ? '退出批量管理' : '管理会话'}
              aria-label={selectionMode ? '退出批量管理' : '管理会话'}
            >
              {selectionMode ? '完成' : '···'}
            </button>
          )}
        </div>
      </div>
      <div className="chat-history-search">
        <Icon name="search" size={14} />
        <input aria-label="搜索会话" value={search} onChange={onSearchChange} placeholder={searchPlaceholder} />
        {search && <button type="button" onClick={onClearSearch}>清空</button>}
      </div>
      {activeSessions.length > 0 && (
        <section className="chat-history-active-runs" aria-label="正在处理的会话">
          <div className="chat-history-active-head">
            <span><i aria-hidden="true" />正在处理</span>
            <b>{activeSessions.length}</b>
          </div>
          <div className="chat-history-active-list">
            {activeSessions.map((session) => {
              const sessionMode = latestChatInteractionMode(session.messages);
              const executionSummary = latestChatExecutionSummary(session.messages);
              return (
                <button key={session.id} type="button" className={`chat-history-active-item ${activeChatId === session.id ? 'active' : ''}`} title="打开正在处理的会话" onClick={() => onOpenSession(session, sessionMode)}>
                  <span>{session.title}</span>
                  <small>
                    <em className={`chat-history-mode-badge mode-${sessionMode}`}>{modeLabels[sessionMode]}</em>
                    {executionSummary ? formatChatExecutionSummary(executionSummary, true)
                      : sessionMode === 'work' ? '工作进行中…' : sessionMode === 'auto' ? '自动处理中…' : '正在回答…'}
                  </small>
                </button>
              );
            })}
          </div>
        </section>
      )}
      <div className="chat-history-mode-filter" role="group" aria-label="按会话模式筛选">
        {modeOptions.map((option) => (
          <button
            key={option.value}
            type="button"
            data-mode={option.value}
            aria-pressed={modeFilter === option.value}
            onClick={() => setModeFilter(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
      <div className="chat-history-list">
        {historySessions.length ? historySessions.map((session, index) => {
          const busy = busyChatIds.includes(session.id);
          const renaming = renamingChatId === session.id;
          const historyGroup = historyGroupLabel(session.updatedAt);
          const previousHistoryGroup = index > 0 ? historyGroupLabel(historySessions[index - 1].updatedAt) : '';
          const personaLabel = personaBadgeLabel(session.persona);
          const sessionMode = latestChatInteractionMode(session.messages);
          const executionSummary = latestChatExecutionSummary(session.messages);
          return (
            <div key={session.id}>
              {historyGroup !== previousHistoryGroup && <div className="chat-history-group">{historyGroup}</div>}
              <div className={`chat-history-item ${activeChatId === session.id ? 'active' : ''} ${selectionMode ? 'selecting' : ''} ${renaming ? 'renaming' : ''}`}>
                {renaming ? (
                  <input
                    className="chat-history-rename"
                    value={renamingChatTitle}
                    maxLength={48}
                    autoFocus
                    onFocus={(event) => event.currentTarget.select()}
                    onChange={onRenameTitleChange}
                    onBlur={() => void onCommitRename(session)}
                    onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        event.stopPropagation();
                        void onCommitRename(session);
                      } else if (event.key === 'Escape') {
                        event.preventDefault();
                        event.stopPropagation();
                        onCancelRename();
                      }
                    }}
                  />
                ) : (
                  <button
                    className="chat-history-open"
                    title={executionSummary ? '打开会话查看执行步骤、实际输出和文件差异' : personaLabel ? `角色设定：${personaLabel}（单击打开会话，双击重命名）` : '单击打开会话，双击重命名'}
                    onClick={() => selectionMode ? onToggleSessionSelection(session.id) : onOpenSession(session, sessionMode)}
                    onDoubleClick={(event) => {
                      event.preventDefault();
                      onBeginRename(session);
                    }}
                  >
                    <span>{session.title}</span>
                    <small className={busy ? 'busy' : ''}>
                      {personaLabel && <em className="chat-history-persona-tag">角色</em>}
                      <em className={`chat-history-mode-badge mode-${sessionMode}`} title={`最近一轮：${modeLabels[sessionMode]}模式`}>{modeLabels[sessionMode]}</em>
                      {busy ? sessionMode === 'work' ? '工作进行中…' : sessionMode === 'auto' ? '自动处理中…' : '正在回答…' : formatTime(session.updatedAt)}
                    </small>
                    {executionSummary ? <span className="chat-history-execution-summary" data-status={executionSummary.status}>
                      {formatChatExecutionSummary(executionSummary, busy)}
                    </span> : null}
                  </button>
                )}
                {selectionMode && (
                  <label className="chat-history-check" title={busy ? '正在处理，暂不能删除' : '选择此会话'}>
                    <input type="checkbox" checked={selectedIds.has(session.id)} disabled={busy} onChange={() => onToggleSessionSelection(session.id)} />
                    <span />
                  </label>
                )}
                {!selectionMode && !renaming && (
                  <button className="chat-history-delete" title={busy ? '正在处理，暂不能删除' : '删除此会话'} disabled={busy} onClick={() => onDeleteSession(session)}>
                    <Icon name="trash" size={13} />
                  </button>
                )}
              </div>
            </div>
          );
        }) : (
          <div className="chat-history-empty">
            {modeFilter !== 'all' ? `没有找到${modeLabels[modeFilter]}会话` : sessions.length ? personaOnly ? '没有找到带角色设定的对话或工作会话' : '没有找到匹配的会话' : '对话和工作会话会保存在这里'}
          </div>
        )}
      </div>
      {selectionMode && (
        <div className="chat-history-selection-bar">
          <button type="button" className="chat-history-select-all" onClick={() => onToggleAll(selectableVisibleIds)}>{allVisibleSelected ? '取消全选' : '全选当前'}</button>
          <span>已选 {selectedVisibleIds.length} 个会话</span>
          <button type="button" className="chat-history-selection-delete" disabled={!selectedVisibleIds.length} onClick={() => void onDeleteSelected(selectedVisibleIds)}>
            <Icon name="trash" size={13} />
            删除所选
          </button>
        </div>
      )}
    </>
  );
}
