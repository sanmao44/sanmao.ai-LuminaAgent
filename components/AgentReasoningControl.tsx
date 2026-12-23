"use client";

import SelectMenu, { type SelectMenuOption } from "@/components/SelectMenu";
import { isInternalIntentModel } from "@/lib/intent-classifier";
import { modelPickerModelIsAvailable } from "@/lib/model-picker";
import type { RegistryModel } from "@/lib/types";
import { AGENT_REASONING_EFFORTS, reasoningEffortForModel, type AgentReasoningEffort, type AgentReasoningModelCapability } from "@/packages/contracts/agent-reasoning";

const labels: Record<AgentReasoningEffort, string> = { auto: "自动", none: "关闭", minimal: "最少", low: "低", medium: "中", high: "高", xhigh: "极高", max: "最高", enabled: "开启思考", ultra: "Ultra" };
const descriptions: Record<AgentReasoningEffort, string> = {
  auto: "使用当前模型的默认设置", none: "不额外启用推理", minimal: "使用最低推理档位", low: "较快，适合简单任务", medium: "平衡速度与推理深度", high: "适合需要多步推理的任务", xhigh: "使用更高推理强度，可能显著增加耗时和用量", max: "适合复杂任务，可能增加耗时和用量", enabled: "启用模型的思考模式，可能增加耗时和用量",
  ultra: "需要分工时可委派子智能体，可能增加用量。工具仍按当前权限执行。",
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
  const current = models.find((model) => model.id === modelId && modelPickerModelIsAvailable(model, ["chat"], isInternalIntentModel));
  const efforts: AgentReasoningEffort[] = ["auto", ...(modelId === "auto"
    ? AGENT_REASONING_EFFORTS.filter((effort) => effort !== "auto" && effort !== "ultra" && supported.some((model) => model.agentReasoningEfforts?.includes(effort)))
    : current?.agentReasoningEfforts ?? [])];
  if (current || (modelId === "auto" && models.some((model) => modelPickerModelIsAvailable(model, ["chat"], isInternalIntentModel)))) efforts.push("ultra");
  const currentName = models.find((model) => model.id === modelId)?.displayName;
  const reason = `${currentName || "当前模型"}的接入不提供可调档位。`;
  const suggestion = supported.length
    ? modelSelectionDisabled ? "当前任务结束后可切换模型。" : "从下方切换到支持的模型后即可调节。"
    : "没有已启用的可调档位模型，请先在模型配置中启用。";
  const options: SelectMenuOption<string>[] = modelId === "auto"
    ? efforts.map((effort) => ({
      value: effort,
      label: `推理 · ${labels[effort]}`,
      description: effort === "auto" || effort === "ultra" ? descriptions[effort] : `${descriptions[effort]}；自动选择时仅使用支持此档位的模型。`,
    }))
    : current
    ? efforts.map((effort) => ({ value: effort, label: `推理 · ${labels[effort]}`, description: descriptions[effort] }))
    : [
      { value: unavailable, label: "推理 · 不可调", description: `${reason}${suggestion}`, disabled: true },
      ...supported.map((model) => ({ value: `model:${model.id}`, label: `改用 ${model.displayName}`, description: model.providerName, disabled: modelSelectionDisabled })),
    ];
  return (
    <SelectMenu
      ariaLabel="推理强度"
      className={`canvas-agent-dock-reasoning${className ? ` ${className}` : ""}`}
      menuClassName="agent-reasoning-menu"
      menuWidth={310}
      portalZIndex={portalZIndex}
      value={modelId === "auto" || current ? reasoningEffortForModel(modelId, models, value) : unavailable}
      options={options}
      onChange={(selection) => {
        if (modelId === "auto" || current) {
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
