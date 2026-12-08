"use client";

import SelectMenu, { type SelectMenuOption } from "@/components/SelectMenu";
import { isInternalIntentModel } from "@/lib/intent-classifier";
import { modelPickerModelIsAvailable } from "@/lib/model-picker";
import type { RegistryModel } from "@/lib/types";
import { reasoningEffortForModel, type AgentReasoningEffort, type AgentReasoningModelCapability } from "@/packages/contracts/agent-reasoning";

const labels: Record<AgentReasoningEffort, string> = { auto: "自动", low: "低", high: "高", max: "最高", enabled: "开启思考" };
const descriptions: Record<AgentReasoningEffort, string> = {
  auto: "使用当前模型的默认设置", low: "较快，适合简单任务", high: "适合需要多步推理的任务", max: "适合复杂任务，可能增加耗时和用量", enabled: "启用模型的思考模式，可能增加耗时和用量",
};
const unavailable = "unavailable";

type Props = {
  value: AgentReasoningEffort;
  modelId: string;
  models: readonly (RegistryModel & AgentReasoningModelCapability)[];
  onChange: (effort: AgentReasoningEffort) => void;
  onModelChange: (id: string) => void;
  modelSelectionDisabled?: boolean;
  portalZIndex?: number;
  className?: string;
};

export default function AgentReasoningControl({ value, modelId, models, onChange, onModelChange, modelSelectionDisabled, portalZIndex, className }: Props) {
  const supported = models.filter((model) => model.agentReasoningEfforts?.length && modelPickerModelIsAvailable(model, ["chat"], isInternalIntentModel));
  const current = supported.find((model) => model.id === modelId);
  const efforts: AgentReasoningEffort[] = ["auto", ...(current?.agentReasoningEfforts ?? [])];
  const currentName = models.find((model) => model.id === modelId)?.displayName;
  const reason = modelId === "auto" ? "自动选模型时使用模型默认档位。" : `${currentName || "当前模型"}的接入不提供可调档位。`;
  const suggestion = supported.length
    ? modelSelectionDisabled ? "当前任务结束后可切换模型。" : "从下方切换到支持的模型后即可调节。"
    : "没有已启用的可调档位模型，请先在模型配置中启用。";
  const options: SelectMenuOption<string>[] = current
    ? efforts.map((effort) => ({ value: effort, label: `推理 · ${labels[effort]}`, description: descriptions[effort] }))
    : [
      { value: unavailable, label: modelId === "auto" ? "推理 · 随模型" : "推理 · 不可调", description: `${reason}${suggestion}`, disabled: true },
      ...supported.map((model) => ({ value: `model:${model.id}`, label: `改用 ${model.displayName}`, description: model.providerName, disabled: modelSelectionDisabled })),
    ];
  return (
    <SelectMenu
      ariaLabel="推理强度"
      className={`canvas-agent-dock-reasoning${className ? ` ${className}` : ""}`}
      menuClassName="agent-reasoning-menu"
      menuWidth={310}
      portalZIndex={portalZIndex}
      value={current ? reasoningEffortForModel(modelId, supported, value) : unavailable}
      options={options}
      onChange={(selection) => {
        if (current) {
          const effort = efforts.find((option) => option === selection);
          if (effort) onChange(effort);
          return;
        }
        if (!modelSelectionDisabled) {
          const model = supported.find(({ id }) => `model:${id}` === selection);
          if (model) onModelChange(model.id);
        }
      }}
    />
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
