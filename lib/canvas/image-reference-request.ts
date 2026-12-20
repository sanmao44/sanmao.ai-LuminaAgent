import {
  appendTextReferenceContext,
  replaceNaturalReferenceLabels,
  resolveCreativeReferenceRoles,
  type CreativeReferenceRoleResolution,
} from "../creative-references";
import type { ImageCreationSettings } from "../creation/settings";
import {
  MAX_IMAGE_REFERENCES,
  type ImageRequestMode,
  type ImageRequestOperation,
} from "@/packages/contracts/creative";
import type { ModelCapability, RegistryModel } from "@/lib/types";
import { modelSupportsCapabilityRequirements } from "@/lib/model-picker";
import type { CanvasReferenceDraft } from "./reuse";

export function canvasImageRequestCapabilities(
  imageOperation: ImageRequestMode,
  imageReferenceCount: number,
): ModelCapability[] {
  if (imageOperation === "edit") return ["edit"];
  return ["generate", ...(imageReferenceCount > 0 ? ["reference" as const] : [])];
}

export type CanvasImageIntentSubmission = {
  operation: ImageRequestOperation;
};

function requestsPreservingStyleConversion(prompt: string) {
  const text = prompt.trim();
  if (!text) return false;
  const asksForNewComposition = /(?:重新(?:设计|构图|创作)|新(?:的)?(?:人物|角色|场景|构图|画面)|换成(?:另一个|不同的)|生成(?:一张|一个)?新的)/iu.test(text);
  if (asksForNewComposition) return false;
  const requestsConversion = /(?:变成|变为|改成|改为|转成|转为|转换(?:成|为)?|转化(?:成|为)?|画成|重绘(?:成|为)|渲染成|turn\s+(?:it|this)\s+into|convert\s+(?:it|this)\s+to)/iu.test(text);
  const namesStyle = /(?:插画|动画|动漫|漫画|卡通|水彩|油画|素描|线稿|水墨|版画|像素(?:画|风)?|手绘|厚涂|黏土|粘土|三维|二次元|赛博朋克|胶片|illustration|anime|comic|watercolor|oil\s+painting|sketch|3d\s+render|photorealistic)(?:风格|画风|风)?/iu.test(text);
  return requestsConversion && namesStyle;
}

export async function resolveCanvasImageIntentForSubmit(input: {
  requestMode: ImageRequestMode;
  prompt: string;
  imageReferenceCount: number;
  hasMask: boolean;
  modelId: string;
  models?: readonly RegistryModel[];
}): Promise<CanvasImageIntentSubmission> {
  let operation: ImageRequestOperation;

  if (input.requestMode !== "auto") {
    operation = input.requestMode;
  } else if (input.hasMask) {
    operation = "edit";
  } else if (input.imageReferenceCount === 1 && requestsPreservingStyleConversion(input.prompt)) {
    operation = "edit";
  } else {
    operation = input.imageReferenceCount ? "reference-generate" : "generate";
  }

  const selectedModelId = input.modelId.trim();
  if (selectedModelId && selectedModelId !== "auto" && input.models) {
    const selectedModel = input.models.find((model) => model.id === selectedModelId);
    if (!selectedModel) {
      throw new Error("当前选择的图片模型已不可用，请切换到自动或重新选择模型。");
    }
    const requiredCapabilities = canvasImageRequestCapabilities(operation, input.imageReferenceCount);
    if (!modelSupportsCapabilityRequirements(selectedModel, requiredCapabilities)) {
      const operationLabel = operation === "edit"
        ? "改图"
        : operation === "reference-generate"
          ? "参考图生成"
          : "生图";
      const capabilityLabels = requiredCapabilities.map((capability) =>
        capability === "generate" ? "生图" : capability === "edit" ? "改图" : "参考图",
      );
      throw new Error(
        `当前节点操作为${operationLabel}，但所选模型「${selectedModel.displayName}」缺少${capabilityLabels.join("、")}能力。请切换到自动或支持该操作的模型。`,
      );
    }
  }

  return { operation };
}

export type CanvasImageReferenceRequest =
  | { ok: false; message: string }
  | {
      ok: true;
      imageOperation: ImageRequestMode;
      prompt: string;
      params: ImageCreationSettings;
      references: CanvasReferenceDraft[];
      imageReferences: { url: string; name: string }[];
      resolution: CreativeReferenceRoleResolution<CanvasReferenceDraft>;
    };

function parseAspectRatio(value: string) {
  const [width, height] = value.split(":").map(Number);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return undefined;
  return width / height;
}

function customAspect(value: string) {
  const [rawWidth, rawHeight] = value.split(":").map(Number);
  if (!Number.isFinite(rawWidth) || !Number.isFinite(rawHeight) || rawWidth <= 0 || rawHeight <= 0) return undefined;
  const ratio = rawWidth / rawHeight;
  let best: { width: number; height: number; error: number } | undefined;
  for (let height = 1; height <= 999; height += 1) {
    const width = Math.round(ratio * height);
    if (width < 1 || width > 999) continue;
    const error = Math.abs(width / height - ratio) / ratio;
    if (!best || error < best.error) best = { width, height, error };
  }
  if (best) return { width: best.width, height: best.height };
  return ratio >= 1 ? { width: 999, height: 1 } : { width: 1, height: 999 };
}

function configuredAspectRatio(params: ImageCreationSettings) {
  if (params.sizeMode === "custom") return params.width / params.height;
  if (params.aspect === "自动") return undefined;
  if (params.aspect === "自定义") return params.customAspectWidth / params.customAspectHeight;
  return parseAspectRatio(params.aspect);
}

function applyLayoutAspect(params: ImageCreationSettings, ratio: string) {
  const expected = parseAspectRatio(ratio);
  if (!expected) return { error: "画幅参考尺寸无效，请重新选择参考图。" } as const;
  const configured = configuredAspectRatio(params);
  if (configured && Math.abs(configured - expected) / Math.max(configured, expected) > 0.005) {
    return { error: "提示词中的画幅参考与当前输出比例或自定义尺寸冲突，请先统一画幅设置。" } as const;
  }
  if (configured) return { params } as const;
  const bounded = customAspect(ratio);
  if (!bounded) return { error: "画幅参考尺寸无效，请重新选择参考图。" } as const;
  if (Math.abs(bounded.width / bounded.height - expected) / expected > 0.005) {
    return { error: "画幅参考比例超出可设置范围，请手动设置输出比例。" } as const;
  }
  return {
    params: {
      ...params,
      aspect: "自定义",
      customAspectWidth: bounded.width,
      customAspectHeight: bounded.height,
    },
  } as const;
}

export function prepareCanvasImageReferenceRequest(input: {
  prompt: string;
  references: readonly CanvasReferenceDraft[];
  defaultReferences?: readonly CanvasReferenceDraft[];
  params: ImageCreationSettings;
  imageOperation: ImageRequestMode;
  /** Variant prompts already contain their complete instruction and must not receive source-text context. */
  appendTextReferenceContext?: boolean;
}): CanvasImageReferenceRequest {
  const naturalPrompt = replaceNaturalReferenceLabels(input.prompt, input.references);
  const resolution = resolveCreativeReferenceRoles(naturalPrompt.value, input.references);
  if (resolution.invalidNumbers.length) {
    return { ok: false, message: `引用编号无效：${resolution.invalidNumbers.map((number) => `@${number}`).join("、")}` };
  }
  if (resolution.layoutAspectRatioConflict) {
    return { ok: false, message: "画幅参考比例不一致，请只保留一个仅用于画幅的参考图。" };
  }
  if (resolution.layoutDimensionsMissingReferences.length) {
    return { ok: false, message: "无法读取仅用于画幅的参考图尺寸；为避免把它当成视觉参考，已阻止提交。请重新上传图片或手动设置输出比例。" };
  }
  const references = resolution.hasMentions
    ? resolution.references
    : [...(input.defaultReferences || resolution.references)];
  if (references.some((reference) => reference.pending || reference.error)) {
    return { ok: false, message: "请等待参考素材准备完成，或移除失败的参考素材。" };
  }
  if (references.some((reference) => reference.kind === "video" || reference.kind === "audio")) {
    return { ok: false, message: "图片生成只能使用图片或文本引用，请移除视频和音频素材。" };
  }
  if (references.some((reference) => reference.kind === "image" && !reference.url?.trim())) {
    return { ok: false, message: "有图片参考无法读取，请重新导入该图片后再提交。" };
  }
  const resolvedParams = resolution.layoutAspectRatio
    ? applyLayoutAspect(input.params, resolution.layoutAspectRatio)
    : { params: input.params } as const;
  if ("error" in resolvedParams && resolvedParams.error) return { ok: false, message: resolvedParams.error };
  const imageReferences = references
    .filter((reference) => reference.kind === "image" && Boolean(reference.url?.trim()))
    .map((reference) => ({ url: String(reference.url), name: reference.name || "参考图片" }));
  if (imageReferences.length > MAX_IMAGE_REFERENCES) {
    return { ok: false, message: `图片参考最多 ${MAX_IMAGE_REFERENCES} 张，请移除多余参考后再提交。` };
  }
  const imageOperation = input.imageOperation === "auto" && imageReferences.length === 0
    ? "generate"
    : input.imageOperation;
  return {
    ok: true,
    imageOperation,
    prompt: input.appendTextReferenceContext === false
      ? resolution.prompt
      : appendTextReferenceContext(resolution.prompt, references),
    params: resolvedParams.params,
    references: [...references],
    imageReferences,
    resolution,
  };
}

export function canvasImageRequestOperation(
  params: Pick<ImageCreationSettings, "mask">,
  options: { useCurrentImageAsReference?: boolean } = {},
): ImageRequestMode {
  return params.mask && options.useCurrentImageAsReference !== false ? "edit" : "auto";
}

export function canvasCurrentImageReferenceDefault(
  preference: boolean | undefined,
  hasLocalEditMask: boolean,
) {
  return preference ?? hasLocalEditMask;
}
