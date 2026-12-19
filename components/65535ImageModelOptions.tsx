"use client";

import SelectMenu from "@/components/SelectMenu";
import type { ImageCreationSettings } from "@/lib/creation/settings";
import type { ImageTask } from "@/packages/contracts/creative";
import { BANANA3_SVG_MAX_DIMENSION } from "@/lib/65535-image-capabilities";
import { update65535ImageTaskPrompt } from "@/lib/65535-image-task-prompt";

type Props = {
  banana3: boolean;
  image2n: boolean;
  complexity: boolean;
  referenceCount: number;
  portalZIndex: number;
  settings: ImageCreationSettings;
  prompt?: string;
  onPromptChange?: (prompt: string) => void;
  onChange: (settings: ImageCreationSettings) => void;
  visibility?: 'all' | 'mode' | 'advanced';
};

const layeringTasks: Array<{ value: ImageTask | "ordinary"; label: string }> = [
  { value: "ordinary", label: "普通生图" },
  { value: "RASTER_LAYERING", label: "光栅分层" },
  { value: "SVG_LAYERING", label: "分层 SVG" },
];

export default function ImageModel65535Options({
  banana3,
  image2n,
  complexity,
  referenceCount,
  portalZIndex,
  settings,
  prompt = "",
  onPromptChange,
  onChange,
  visibility = 'all',
}: Props) {
  const canLayer = referenceCount <= 1;

  return (
    <>
      {visibility !== 'mode' && image2n && (
        <div className="creation-field">
          <small>GPT Image 2-n</small>
          <em>支持在提示词中要求多张统一风格的图片；此模型不支持质量、数量参数或原生 4K，单次生成可能需要约 400–500 秒。请在提示词中说明每张图的内容与比例。</em>
        </div>
      )}
      {visibility !== 'advanced' && banana3 && (
        <div className="creation-field creation-65535-image-layering">
          <small>图片生成模式</small>
          <div className="canvas-parameter-options" role="group" aria-label="图片生成模式">
            {layeringTasks.map((task) => {
              const selected = (settings.imageTask || "ordinary") === task.value;
              const disabled = task.value !== "ordinary" && !canLayer;
              return (
                <button
                  type="button"
                  key={task.value}
                  className={selected ? "active" : ""}
                  aria-pressed={selected}
                  disabled={disabled}
                  title={disabled ? "分层模式最多接受一张参考图" : undefined}
                  onClick={() => {
                    const imageTask = task.value === "ordinary" ? undefined : task.value;
                    onChange({
                      ...settings,
                      imageTask,
                      outputFormat: task.value === "SVG_LAYERING" ? "svg" : "png",
                      ...(task.value === "SVG_LAYERING" ? { sizeMode: "system", resolution: "2K" } : {}),
                      ...(task.value !== "ordinary" ? { count: 1 } : {}),
                    });
                    onPromptChange?.(update65535ImageTaskPrompt(prompt, settings.imageTask, imageTask));
                  }}
                >
                  {task.label}
                </button>
              );
            })}
          </div>
          <em>
            {settings.imageTask === "SVG_LAYERING"
              ? `返回可编辑的分层 SVG 和 PNG 预览；支持文字或一张 PNG、JPEG、WebP 参考图，最高 ${BANANA3_SVG_MAX_DIMENSION / 1024}K。`
              : settings.imageTask === "RASTER_LAYERING"
                ? "返回对齐的 PNG 图层；支持文字或一张参考图，最高 8K。"
                : "分层模式支持文字生成，也可上传一张原图进行拆分。"}
          </em>
        </div>
      )}

      {visibility !== 'mode' && banana3 && (
        <label className="creation-field">
          <small>思考档位</small>
          <SelectMenu
            portalZIndex={portalZIndex}
            value={settings.thinkingLevel || "default"}
            onChange={(value) => onChange({
              ...settings,
              thinkingLevel: value === "default" ? undefined : value as "minimal" | "medium" | "high",
            })}
            options={[
              { value: "default", label: "模型默认" },
              { value: "minimal", label: "低" },
              { value: "medium", label: "中" },
              { value: "high", label: "高" },
            ]}
            ariaLabel="思考档位"
          />
          <em>控制 Gemini 图片生成时投入的推理量；档位越高通常等待越久。</em>
        </label>
      )}

      {visibility !== 'mode' && complexity && (
        <label className="creation-field">
          <small>规划复杂度</small>
          <SelectMenu
            portalZIndex={portalZIndex}
            value={settings.complexity || "default"}
            onChange={(value) => onChange({
              ...settings,
              complexity: value === "default" ? undefined : value as "low" | "medium" | "high",
            })}
            options={[
              { value: "default", label: "模型默认" },
              { value: "low", label: "低" },
              { value: "medium", label: "中" },
              { value: "high", label: "高" },
            ]}
            ariaLabel="规划复杂度"
          />
          <em>控制模型在生成前对构图和元素关系的规划投入；复杂构图可试高档，通常会更慢。它不会替 Agent 规划后续任务。</em>
        </label>
      )}
    </>
  );
}
