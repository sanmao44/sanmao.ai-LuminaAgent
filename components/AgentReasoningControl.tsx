"use client";

import { AGENT_REASONING_EFFORTS, isAgentReasoningEffort, type AgentReasoningEffort } from "@/packages/contracts/agent-reasoning";

const labels: Record<AgentReasoningEffort, string> = { auto: "自动", low: "低", high: "高", max: "最高" };

type Props = {
  value: AgentReasoningEffort;
  available: boolean;
  onChange: (effort: AgentReasoningEffort) => void;
  className?: string;
};

export default function AgentReasoningControl({ value, available, onChange, className }: Props) {
  const hint = available
    ? "调节对话模型的推理强度。较高档位可能增加耗时和 token 用量。"
    : "手动选择支持推理强度的对话模型后可调节。";
  return (
    <span className={`canvas-agent-dock-reasoning${className ? ` ${className}` : ''}`} title={hint}>
      <select
        aria-label="推理强度"
        aria-description={hint}
        value={available ? value : "auto"}
        disabled={!available}
        onChange={(event) => {
          const effort = event.currentTarget.value;
          if (available && isAgentReasoningEffort(effort)) onChange(effort);
        }}
      >
        {AGENT_REASONING_EFFORTS.map((effort) => <option key={effort} value={effort}>推理 · {labels[effort]}</option>)}
      </select>
    </span>
  );
}

export function AgentParallelReviewControl({ visible, enabled, onChange }: {
  visible: boolean;
  enabled: boolean;
  onChange: (enabled: boolean) => void;
}) {
  if (!visible) return null;
  return (
    <button
      type="button"
      className="canvas-agent-dock-parallel-review"
      aria-pressed={enabled}
      title="复杂文字创作可启动两位只读复核员，只发送本轮原话，可能增加 token 用量和耗时。"
      onClick={() => onChange(!enabled)}
    >并行复核</button>
  );
}
