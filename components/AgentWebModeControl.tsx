export type AgentWebMode = 'auto' | 'always' | 'off';

type AgentWebModeControlProps = {
  mode: AgentWebMode;
  nativeSearchActive: boolean;
  externalSearchConfigured: boolean;
  onChange: (mode: AgentWebMode) => void;
};

const options: { value: AgentWebMode; label: string }[] = [
  { value: 'auto', label: '智能' },
  { value: 'always', label: '始终' },
  { value: 'off', label: '关闭' },
];

/** Compact, non-nested control for the Agent's web-search policy. */
export default function AgentWebModeControl({
  mode,
  nativeSearchActive,
  externalSearchConfigured,
  onChange,
}: AgentWebModeControlProps) {
  const searchHint = nativeSearchActive
    ? externalSearchConfigured ? '优先使用模型搜索，失败可回退外部搜索 API。' : '可使用模型自带搜索。'
    : externalSearchConfigured ? '可使用外部搜索 API。' : '可在设置中配置搜索，平台指南可离线查询。';

  return (
    <div className="agent-web-mode-options" role="group" aria-label="联网模式" title={searchHint}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="agent-web-mode-option"
          aria-pressed={mode === option.value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
