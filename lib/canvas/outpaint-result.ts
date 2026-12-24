import type { CanvasDocument, CanvasImageOperationMeta, CanvasNode } from "./types";
import { CANVAS_IMAGE_OPERATION_MAX_EDGE, loadCanvasOperationImage } from "./image-operations";

export type CanvasOutpaintSourceRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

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

/** Composite reference generation with a feathered source perimeter to hide outpaint seams. */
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
  // Build a feathered alpha mask so each edge (including its corners) fades
  // smoothly into the generated continuation while the inner source stays exact.
  const mask = document.createElement("canvas");
  mask.width = sourceRect.width;
  mask.height = sourceRect.height;
  const maskContext = mask.getContext("2d");
  if (!maskContext) throw new Error("当前浏览器不支持扩图接缝融合。");
  const feather = Math.min(96, Math.max(24, Math.round(Math.min(sourceRect.width, sourceRect.height) * 0.04)));
  const horizontalFeather = Math.min(feather, Math.floor(sourceRect.width / 2));
  const verticalFeather = Math.min(feather, Math.floor(sourceRect.height / 2));
  const edgeGradient = maskContext.createLinearGradient(0, 0, 0, sourceRect.height);
  edgeGradient.addColorStop(0, "rgba(255, 255, 255, 0)");
  edgeGradient.addColorStop(verticalFeather / sourceRect.height, "rgba(255, 255, 255, 1)");
  edgeGradient.addColorStop(1 - verticalFeather / sourceRect.height, "rgba(255, 255, 255, 1)");
  edgeGradient.addColorStop(1, "rgba(255, 255, 255, 0)");
  maskContext.fillStyle = edgeGradient;
  maskContext.fillRect(0, 0, sourceRect.width, sourceRect.height);
  const horizontalGradient = maskContext.createLinearGradient(0, 0, sourceRect.width, 0);
  horizontalGradient.addColorStop(0, "rgba(255, 255, 255, 0)");
  horizontalGradient.addColorStop(horizontalFeather / sourceRect.width, "rgba(255, 255, 255, 1)");
  horizontalGradient.addColorStop(1 - horizontalFeather / sourceRect.width, "rgba(255, 255, 255, 1)");
  horizontalGradient.addColorStop(1, "rgba(255, 255, 255, 0)");
  maskContext.globalCompositeOperation = "destination-in";
  maskContext.fillStyle = horizontalGradient;
  maskContext.fillRect(0, 0, sourceRect.width, sourceRect.height);
  maskContext.globalCompositeOperation = "source-over";
  const originalOverlay = document.createElement("canvas");
  originalOverlay.width = sourceRect.width;
  originalOverlay.height = sourceRect.height;
  const overlayContext = originalOverlay.getContext("2d");
  if (!overlayContext) throw new Error("当前浏览器不支持扩图接缝融合。");
  overlayContext.imageSmoothingEnabled = false;
  overlayContext.drawImage(
    source,
    sourceRect.x,
    sourceRect.y,
    sourceRect.width,
    sourceRect.height,
    0,
    0,
    sourceRect.width,
    sourceRect.height,
  );
  overlayContext.globalCompositeOperation = "destination-in";
  overlayContext.drawImage(mask, 0, 0);
  context.imageSmoothingEnabled = false;
  context.drawImage(originalOverlay, sourceRect.x, sourceRect.y);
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
