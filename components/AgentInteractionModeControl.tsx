import type { AgentInteractionMode } from '@/packages/contracts/planning';

type Props = {
  mode: AgentInteractionMode;
  onChange: (mode: AgentInteractionMode) => void;
  compact?: boolean;
};

const options: Array<{ value: AgentInteractionMode; label: string; title: string }> = [
  { value: 'auto', label: '自动', title: '按当前请求智能选择回答、联网、创作或执行路径。' },
  { value: 'conversation', label: '对话', title: '回答与联网查询；不操作本地文件、命令、桌面窗口或外部连接器。明确要求的图片和文件创作仍可使用。' },
  { value: 'work', label: '工作', title: '在已有授权的项目中处理、运行和验证任务；不会扩大已授权目录或操作范围。' },
];

/** A per-turn preference. The server still enforces the active project grants. */
export default function AgentInteractionModeControl({ mode, onChange, compact = false }: Props) {
  const visibleOptions = compact ? options.filter((option) => option.value !== 'auto') : options;
  const active = options.find((option) => option.value === mode)
    || (mode === 'plan'
      ? { title: '计划模式从输入框的 + 菜单开启。' }
      : options[0]);
  return (
    <div className="agent-interaction-mode-control" role="group" aria-label="Agent 工作模式" title={active.title}>
      {visibleOptions.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={mode === option.value}
          title={option.title}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
