export type AgentModelKind = 'chat' | 'image';

const choices = [
  { value: 'chat', label: 'LLM', hint: '设置对话模型' },
  { value: 'image', label: '图像', hint: '设置生图或改图模型，不会覆盖 LLM 模型' },
] as const;

export default function AgentModelKindSwitch({ value, onChange, disabled, label = '选择要设置的模型类型' }: {
  value: AgentModelKind;
  onChange: (value: AgentModelKind) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <div className="agent-model-kind" role="group" aria-label={label}>
      {choices.map(({ value: kind, label: text, hint }) => (
        <button key={kind} type="button" aria-pressed={value === kind} title={hint} disabled={disabled} onClick={() => onChange(kind)}>
          {text}
        </button>
      ))}
    </div>
  );
}
