import type { CanvasDocument, CanvasImageOperationMeta, CanvasNode } from "./types";
import { CANVAS_IMAGE_OPERATION_MAX_EDGE, loadCanvasOperationImage } from "./image-operations";

export type CanvasOutpaintSourceRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

const OUTPAINT_FEATHER_RATIO = 0.02;
const OUTPAINT_FEATHER_MAX_PIXELS = 32;
const OUTPAINT_MASK_BLEND_RATIO = 0.18;
const OUTPAINT_MASK_BLEND_MAX_PIXELS = 320;

/** Keep the image interior pixel-exact while softening only a narrow boundary band. */
export function canvasOutpaintFeatherWidth(sourceRect: CanvasOutpaintSourceRect) {
  const shortestSide = Math.min(sourceRect.width, sourceRect.height);
  return Math.min(
    OUTPAINT_FEATHER_MAX_PIXELS,
    Math.floor(shortestSide / 8),
    Math.max(2, Math.round(shortestSide * OUTPAINT_FEATHER_RATIO)),
  );
}

export function canvasOutpaintMaskBlendWidth(sourceRect: CanvasOutpaintSourceRect) {
  const shortestSide = Math.min(sourceRect.width, sourceRect.height);
  const maximumWithoutErasingSourceCore = Math.floor((shortestSide - 1) / 2);
  if (maximumWithoutErasingSourceCore <= 0) return 0;
  return Math.min(
    OUTPAINT_MASK_BLEND_MAX_PIXELS,
    maximumWithoutErasingSourceCore,
    Math.max(1, Math.round(shortestSide * OUTPAINT_MASK_BLEND_RATIO)),
  );
}

export function canvasOutpaintAspect(widthValue: number, heightValue: number) {
  const width = positiveInteger(widthValue);
  const height = positiveInteger(heightValue);
  if (!width || !height) throw new Error("扩图目标尺寸无效。");
  let left = width;
  let right = height;
  while (right) [left, right] = [right, left % right];
  const reducedWidth = width / left;
  const reducedHeight = height / left;
  if (reducedWidth <= 999 && reducedHeight <= 999) {
    return { width: reducedWidth, height: reducedHeight };
  }
  const ratio = width / height;
  return ratio >= 1
    ? { width: 999, height: Math.max(1, Math.round(999 / ratio)) }
    : { width: Math.max(1, Math.round(999 * ratio)), height: 999 };
}

function positiveInteger(value: unknown) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : 0;
}

function nonNegativeInteger(value: unknown) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : -1;
}

/** Resolve and validate the original-image rectangle in a locally padded outpaint canvas. */
export function canvasOutpaintSourceRect(
  operation: CanvasImageOperationMeta | null | undefined,
): CanvasOutpaintSourceRect | null {
  if (!operation || operation.operation !== "outpaint") return null;
  const canvasWidth = positiveInteger(operation.outputWidth);
  const canvasHeight = positiveInteger(operation.outputHeight);
  const width = positiveInteger(operation.inputWidth);
  const height = positiveInteger(operation.inputHeight);
  const params = operation.params || {};
  const rect = operation.sourceRect || {
    x: params.left,
    y: params.top,
    width,
    height,
  };
  const x = nonNegativeInteger(rect.x);
  const y = nonNegativeInteger(rect.y);
  const rectWidth = positiveInteger(rect.width);
  const rectHeight = positiveInteger(rect.height);
  if (
    !canvasWidth || !canvasHeight || !width || !height ||
    canvasWidth > CANVAS_IMAGE_OPERATION_MAX_EDGE || canvasHeight > CANVAS_IMAGE_OPERATION_MAX_EDGE ||
    x < 0 || y < 0 || rectWidth !== width || rectHeight !== height ||
    x + rectWidth > canvasWidth || y + rectHeight > canvasHeight
  ) {
    throw new Error("扩图底图的原图区域信息无效，已停止生成以避免改动原图。");
  }
  return { x, y, width: rectWidth, height: rectHeight };
}

function createOutpaintMaskCanvas(operation: CanvasImageOperationMeta) {
  const sourceRect = canvasOutpaintSourceRect(operation);
  if (!sourceRect) throw new Error("当前节点不是有效的扩图底图。");
  const canvas = document.createElement("canvas");
  canvas.width = operation.outputWidth;
  canvas.height = operation.outputHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("当前浏览器不支持创建扩图蒙版。");
  return { canvas, context, sourceRect };
}

function addOutpaintPreservationFadeStops(gradient: CanvasGradient, size: number, blend: number) {
  const edgeFraction = blend / size;
  const ramp = [
    { position: 0, opacity: 0 },
    { position: 0.25, opacity: 0.15625 },
    { position: 0.5, opacity: 0.5 },
    { position: 0.75, opacity: 0.84375 },
    { position: 1, opacity: 1 },
  ];
  for (const stop of ramp) {
    gradient.addColorStop(stop.position * edgeFraction, `rgba(255,255,255,${stop.opacity})`);
  }
  gradient.addColorStop(1 - edgeFraction, "rgba(255,255,255,1)");
  for (const stop of ramp.slice(1, -1).reverse()) {
    gradient.addColorStop(1 - stop.position * edgeFraction, `rgba(255,255,255,${stop.opacity})`);
  }
  gradient.addColorStop(1, "rgba(255,255,255,0)");
}

/** Provider mask leaves a wide source overlap editable so the model can bridge the join. */
export function canvasOutpaintProviderMaskDataUrl(operation: CanvasImageOperationMeta) {
  const { canvas, context, sourceRect } = createOutpaintMaskCanvas(operation);
  const blend = canvasOutpaintMaskBlendWidth(sourceRect);
  context.fillStyle = "#000000";
  context.fillRect(
    sourceRect.x + blend,
    sourceRect.y + blend,
    sourceRect.width - blend * 2,
    sourceRect.height - blend * 2,
  );
  return canvas.toDataURL("image/png");
}

/** Local protection mask smoothly blends the wide regenerated overlap into the source core. */
export function canvasOutpaintPreservationMaskDataUrl(operation: CanvasImageOperationMeta) {
  const { canvas, context, sourceRect } = createOutpaintMaskCanvas(operation);
  const blend = canvasOutpaintMaskBlendWidth(sourceRect);
  context.fillStyle = "#000000";
  context.fillRect(sourceRect.x, sourceRect.y, sourceRect.width, sourceRect.height);
  if (blend > 0) {
    context.globalCompositeOperation = "destination-in";
    const horizontal = context.createLinearGradient(sourceRect.x, 0, sourceRect.x + sourceRect.width, 0);
    addOutpaintPreservationFadeStops(horizontal, sourceRect.width, blend);
    context.fillStyle = horizontal;
    context.fillRect(sourceRect.x, sourceRect.y, sourceRect.width, sourceRect.height);

    const vertical = context.createLinearGradient(0, sourceRect.y, 0, sourceRect.y + sourceRect.height);
    addOutpaintPreservationFadeStops(vertical, sourceRect.height, blend);
    context.fillStyle = vertical;
    context.fillRect(sourceRect.x, sourceRect.y, sourceRect.width, sourceRect.height);
    context.globalCompositeOperation = "source-over";
  }
  return canvas.toDataURL("image/png");
}

type OutpaintFeather = { axis: "x" | "y"; reverse?: boolean };

function drawMaskedOutpaintSourceTile(
  destination: CanvasRenderingContext2D,
  source: CanvasImageSource,
  tile: CanvasOutpaintSourceRect,
  feathers: readonly OutpaintFeather[],
) {
  const overlay = document.createElement("canvas");
  overlay.width = tile.width;
  overlay.height = tile.height;
  const context = overlay.getContext("2d");
  if (!context) throw new Error("当前浏览器不支持扩图接缝融合。");
  context.drawImage(source, tile.x, tile.y, tile.width, tile.height, 0, 0, tile.width, tile.height);
  context.globalCompositeOperation = "destination-in";
  for (const feather of feathers) {
    const horizontal = feather.axis === "x";
    const reverse = Boolean(feather.reverse);
    const gradient = horizontal
      ? context.createLinearGradient(reverse ? tile.width : 0, 0, reverse ? 0 : tile.width, 0)
      : context.createLinearGradient(0, reverse ? tile.height : 0, 0, reverse ? 0 : tile.height);
    gradient.addColorStop(0, "rgba(255,255,255,0)");
    gradient.addColorStop(1, "rgba(255,255,255,1)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, tile.width, tile.height);
  }
  context.globalCompositeOperation = "source-over";
  destination.drawImage(overlay, tile.x, tile.y);
}

function drawFeatheredOutpaintSource(
  context: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sourceRect: CanvasOutpaintSourceRect,
) {
  const feather = canvasOutpaintFeatherWidth(sourceRect);
  if (!feather) {
    context.drawImage(
      source,
      sourceRect.x,
      sourceRect.y,
      sourceRect.width,
      sourceRect.height,
      sourceRect.x,
      sourceRect.y,
      sourceRect.width,
      sourceRect.height,
    );
    return;
  }

  const core = {
    x: sourceRect.x + feather,
    y: sourceRect.y + feather,
    width: sourceRect.width - feather * 2,
    height: sourceRect.height - feather * 2,
  };
  context.drawImage(source, core.x, core.y, core.width, core.height, core.x, core.y, core.width, core.height);

  const horizontalSpan = sourceRect.width - feather * 2;
  const verticalSpan = sourceRect.height - feather * 2;
  drawMaskedOutpaintSourceTile(context, source, {
    x: sourceRect.x + feather, y: sourceRect.y, width: horizontalSpan, height: feather,
  }, [{ axis: "y" }]);
  drawMaskedOutpaintSourceTile(context, source, {
    x: sourceRect.x + feather, y: sourceRect.y + sourceRect.height - feather, width: horizontalSpan, height: feather,
  }, [{ axis: "y", reverse: true }]);
  drawMaskedOutpaintSourceTile(context, source, {
    x: sourceRect.x, y: sourceRect.y + feather, width: feather, height: verticalSpan,
  }, [{ axis: "x" }]);
  drawMaskedOutpaintSourceTile(context, source, {
    x: sourceRect.x + sourceRect.width - feather, y: sourceRect.y + feather, width: feather, height: verticalSpan,
  }, [{ axis: "x", reverse: true }]);

  const corners: Array<{ x: number; y: number; horizontal: OutpaintFeather; vertical: OutpaintFeather }> = [
    { x: sourceRect.x, y: sourceRect.y, horizontal: { axis: "x" }, vertical: { axis: "y" } },
    { x: sourceRect.x + sourceRect.width - feather, y: sourceRect.y, horizontal: { axis: "x", reverse: true }, vertical: { axis: "y" } },
    { x: sourceRect.x, y: sourceRect.y + sourceRect.height - feather, horizontal: { axis: "x" }, vertical: { axis: "y", reverse: true } },
    { x: sourceRect.x + sourceRect.width - feather, y: sourceRect.y + sourceRect.height - feather, horizontal: { axis: "x", reverse: true }, vertical: { axis: "y", reverse: true } },
  ];
  for (const corner of corners) {
    drawMaskedOutpaintSourceTile(context, source, {
      x: corner.x, y: corner.y, width: feather, height: feather,
    }, [corner.horizontal, corner.vertical]);
  }
}

/** Keep provider pixels outside the source and blend only a narrow source-edge band for a seamless join. */
export async function compositeCanvasOutpaintResult(
  sourceUrl: string,
  generatedUrl: string,
  operation: CanvasImageOperationMeta,
) {
  const sourceRect = canvasOutpaintSourceRect(operation);
  if (!sourceRect) throw new Error("当前节点不是有效的扩图底图。");
  const canvasWidth = operation.outputWidth;
  const canvasHeight = operation.outputHeight;
  const [source, generated] = await Promise.all([
    loadCanvasOperationImage(sourceUrl),
    loadCanvasOperationImage(generatedUrl),
  ]);
  const generatedWidth = generated.naturalWidth || generated.width;
  const generatedHeight = generated.naturalHeight || generated.height;
  if (
    (source.naturalWidth || source.width) !== canvasWidth ||
    (source.naturalHeight || source.height) !== canvasHeight
  ) {
    throw new Error("扩图底图尺寸已变化，无法准确保护原图区域。");
  }
  if (
    !generatedWidth || !generatedHeight ||
    Math.abs(generatedWidth / generatedHeight - canvasWidth / canvasHeight) /
      Math.max(generatedWidth / generatedHeight, canvasWidth / canvasHeight) > 0.02
  ) {
    throw new Error("扩图模型返回了不匹配的画幅，已拒绝合成以避免拉伸原图。");
  }
  const canvas = document.createElement("canvas");
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("当前浏览器不支持扩图结果合成。");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvasWidth, canvasHeight);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(generated, 0, 0, canvasWidth, canvasHeight);
  context.imageSmoothingEnabled = false;
  drawFeatheredOutpaintSource(context, source, sourceRect);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((value) => value ? resolve(value) : reject(new Error("扩图结果导出失败。")), "image/png");
  });
  return { blob, size: { width: canvasWidth, height: canvasHeight }, sourceRect };
}

/** Share final PNGs across HTTP completion and task recovery in this workspace instance. */
export function createCanvasOutpaintFinalizer(saveImage: (blob: Blob) => Promise<string>) {
  const results = new Map<string, Promise<string>>();
  return async (document: CanvasDocument, node: CanvasNode, urls: readonly string[]) => {
    const operation = node.data.imageOperation;
    if (operation?.operation !== "outpaint" || !urls.length) return [...urls];
    if (operation.params?.maskedOutpaint === true) return [...urls];
    const rect = canvasOutpaintSourceRect(operation);
    const sourceId = node.data.generation?.reuseSourceNodeId || node.data.generation?.parentNodeId;
    const sourceUrl = operation.sourceCanvasUrl || document.nodes.find((source) => source.id === sourceId)?.data.url;
    if (!sourceUrl) throw new Error("扩图底图已不可用，无法恢复原图区域；未采用模型原始结果。");
    return Promise.all(urls.map((url) => {
      const key = JSON.stringify([sourceUrl, url, operation.outputWidth, operation.outputHeight, rect]);
      let result = results.get(key);
      if (!result) {
        result = compositeCanvasOutpaintResult(sourceUrl, url, operation).then(({ blob }) => saveImage(blob));
        results.set(key, result);
        void result.catch(() => { results.delete(key); });
      }
      return result;
    }));
  };
}
