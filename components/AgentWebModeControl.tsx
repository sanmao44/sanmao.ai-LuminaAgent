import type { ComponentType } from 'react';

export type AgentWebMode = 'auto' | 'always' | 'off';

type AgentWebModeControlProps = {
  mode: AgentWebMode;
  menuOpen: boolean;
  nativeSearchActive: boolean;
  externalSearchConfigured: boolean;
  Icon: ComponentType<{ name: string; size?: number }>;
  onToggleMenu: () => void;
  onChange: (mode: AgentWebMode) => void;
};

/** Agent web-search preference control; persistence and request behavior remain page-owned. */
export default function AgentWebModeControl({
  mode,
  menuOpen,
  nativeSearchActive,
  externalSearchConfigured,
  Icon,
  onToggleMenu,
  onChange,
}: AgentWebModeControlProps) {
  const modeLabel = mode === 'auto' ? '智能' : mode === 'always' ? '始终' : '关闭';
  const searchLabel = nativeSearchActive ? '模型自带搜索 · 优先使用' : externalSearchConfigured ? '外部搜索 API' : '通用搜索未配置';
  const searchHint = nativeSearchActive
    ? externalSearchConfigured ? '优先使用模型搜索，失败可回退外部搜索 API。' : '可使用模型自带搜索。'
    : externalSearchConfigured ? '可使用外部搜索 API。' : '可在设置中配置搜索，平台指南可离线查询。';
  const autoHint = `需要外部资料时才查询。${searchHint}`;
  const alwaysHint = nativeSearchActive || externalSearchConfigured ? '每轮优先查询，回复可能较慢。' : '需要外部搜索 API 或支持联网的模型。';
  const offHint = '不查询在线资料。';
  const tooltip = mode === 'auto' ? autoHint : mode === 'always' ? alwaysHint : offHint;
  const options: Array<[AgentWebMode, string, string]> = [
    ['auto', '智能联网', autoHint],
    ['always', '始终联网', alwaysHint],
    ['off', '关闭联网', offHint],
  ];

  return (
    <div className="agent-web-toggle-wrap">
      <button
        type="button"
        className={`agent-web-mode-trigger ${mode}`}
        onClick={onToggleMenu}
        aria-describedby="agent-web-toggle-tip"
        aria-label="联网模式"
        aria-expanded={menuOpen}
      >
        <Icon name="globe" size={14} />
        <span>联网：{modeLabel}</span>
        <Icon name="down" size={13} />
      </button>
      {menuOpen && (
        <div className="agent-web-mode-menu" role="menu">
          {options.map(([value, label, description]) => (
            <button
              type="button"
              role="menuitemradio"
              aria-checked={mode === value}
              className={mode === value ? 'active' : ''}
              onClick={() => onChange(value)}
              key={value}
            >
              <strong>{label}</strong>
              <small>{description}</small>
            </button>
          ))}
        </div>
      )}
      {!menuOpen && (
        <span id="agent-web-toggle-tip" className="agent-web-tooltip" role="tooltip">
          {tooltip}
        </span>
      )}
      <span className={`agent-native-search-hint ${nativeSearchActive ? 'active' : ''}`} title={searchHint}>
        {searchLabel}
      </span>
    </div>
  );
}
