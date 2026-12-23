import { createClientUuid } from '../client-id';
import type { CanvasRuntimeState } from "./types";
import type { AngleCameraState } from "../angle-control";
import type { AgentDeliverable } from "../agent-intent";
import type { CanvasAgentTarget } from "./run-context";
import type { CreativeReference } from "../creative-references";
import { MAX_IMAGE_REFERENCES, parseImageModelParameters, type CanvasImageIntentPreview, type CanvasImageIntentPreviewRequest, type CreativeProjectBrief, type CreativeRoute, type ImageEditMaskPayload, type ImageModelParameters, type ImageOutputFormat, type ImageRequestMode, type ImageRequestOperation } from "@/packages/contracts/creative";
import type { ImageLayerSet } from "@/packages/contracts/creative";
import { parseVideoModelParameterValues, type VideoModelParameterValues, type VideoTaskSnapshot } from "@/packages/contracts/video-generation";
import type { WorkspaceContext } from "../workspace-context";
import type { CanvasDocument, CanvasNode } from "./types";
import { canvasInlineImageUrls, replaceCanvasMediaUrls } from './inline-images';
export { canvasInlineImageUrls, replaceCanvasMediaUrls } from './inline-images';
import {
  requestAgent,
  type AgentClientFile,
  type AgentExecutionMode,
  type AgentResponse,
  type AgentStreamEvent,
} from "../agent-client";
import type { AgentReasoningOptions } from "@/packages/contracts/agent-reasoning";
import type { AgentParallelReviewOptions } from "@/packages/contracts/agent-parallel-review";
import type { AgentExecutionStep } from "@/packages/contracts/agent-execution-step";
import { videoTaskOutputUrl } from "../video-task-output";
import { getCangyuanVideoModelProfile } from "../cangyuan-video-capabilities";
import type { UpscaleRetryDisposition } from "../upscale-task-retry-policy";

export type CanvasAsset = {
  id: string;
  kind: "image" | "video" | "audio";
  name: string;
  url: string;
  storageKey?: string;
  sha256?: string;
  mime: string;
  size: number;
  optimized?: boolean;
  originalSize?: number;
  uploadedSize?: number;
};

export const CANVAS_IMAGE_MAX_BYTES = 25 * 1024 * 1024;
export const CANVAS_IMAGE_MAX_EDGE = 6144;
const CANVAS_IMAGE_UPLOAD_HARD_MAX_BYTES = 100 * 1024 * 1024;

export type CanvasUploadPreparation = {
  file: File;
  changed: boolean;
  originalSize: number;
  uploadedSize: number;
};

export type CanvasAgentTask =
  | "reverse_prompt"
  | "one_take_video_prompt"
  | "cinematic_shock_opening_director"
  | "smart_variant_planning"
  | "optimize_prompt";

export async function previewCanvasImageIntent(
  input: CanvasImageIntentPreviewRequest,
  signal?: AbortSignal,
): Promise<CanvasImageIntentPreview> {
  return request<CanvasImageIntentPreview>("/api/generate/intent", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify(input),
  });
}

export type CanvasImageWaitStoppedError = Error & {
  canvasWaitStopped: true;
  taskId: string;
  generationPending?: true;
};

export function isCanvasImageWaitStopped(error: unknown): error is CanvasImageWaitStoppedError {
  if (!(error instanceof Error)) return false;
  const value = error as Error & { canvasWaitStopped?: unknown; taskId?: unknown };
  return value.canvasWaitStopped === true && typeof value.taskId === "string";
}

export function inferCanvasAgentTask(
  prompt: string,
  hasImageReferences: boolean,
): CanvasAgentTask | undefined {
  if (!hasImageReferences) return undefined;
  const value = String(prompt || "").replace(/\s+/g, " ").trim();
  if (
    /(?:反推|提取|识别|分析).{0,24}(?:提示词|prompt)/i.test(value) ||
    /(?:提示词|prompt).{0,24}(?:反推|提取|识别)/i.test(value)
  )
    return "reverse_prompt";
  if (/(?:一镜到底|串联成一段|按顺序).{0,32}(?:视频|video|prompt|提示词)/i.test(value))
    return "one_take_video_prompt";
  if (/(?:优化|润色|改写|扩写).{0,24}(?:提示词|prompt)/i.test(value))
    return "optimize_prompt";
  return undefined;
}

function loadUploadImage(file: File) {
  const objectUrl = URL.createObjectURL(file);
  return new Promise<{ image: HTMLImageElement; objectUrl: string }>(
    (resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve({ image, objectUrl });
      image.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error("读取图片尺寸失败"));
      };
      image.src = objectUrl;
    },
  );
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number,
) {
  return new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob(resolve, type, quality);
    } catch {
      resolve(null);
    }
  });
}

function hasTransparentPixels(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  mime: string,
) {
  if (/jpe?g/i.test(mime)) return false;
  try {
    const pixels = context.getImageData(0, 0, width, height).data;
    for (let index = 3; index < pixels.length; index += 4) {
      if (pixels[index] < 255) return true;
    }
    return false;
  } catch {
    // If the browser cannot inspect alpha, use an alpha-capable format rather
    // than risking a transparent source being flattened into JPEG.
    return true;
  }
}

function extensionForImageMime(mime: string) {
  if (mime.includes("webp")) return "webp";
  if (mime.includes("jpeg")) return "jpg";
  return "png";
}

function fileNameForImageMime(name: string, mime: string) {
  const original = name.trim() || "画布图片";
  const dot = original.lastIndexOf(".");
  const base = dot > 0 ? original.slice(0, dot) : original;
  return `${base}.${extensionForImageMime(mime)}`;
}

function renderUploadCanvas(
  image: HTMLImageElement,
  maxEdge: number,
) {
  const sourceWidth = Math.max(1, image.naturalWidth || image.width);
  const sourceHeight = Math.max(1, image.naturalHeight || image.height);
  const sourceMaxEdge = Math.max(sourceWidth, sourceHeight);
  const scale = Math.min(1, maxEdge / sourceMaxEdge);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sourceWidth * scale));
  canvas.height = Math.max(1, Math.round(sourceHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("当前浏览器不支持本地图片处理");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return { canvas, context, sourceWidth, sourceHeight, sourceMaxEdge };
}

function optimizedUploadFile(blob: Blob, original: File) {
  const mime = blob.type || "image/png";
  const file = new File([blob], fileNameForImageMime(original.name, mime), {
    type: mime,
    lastModified: original.lastModified,
  });
  return {
    file,
    changed: true,
    originalSize: original.size,
    uploadedSize: file.size,
  } satisfies CanvasUploadPreparation;
}

/**
 * Keep ordinary references byte-for-byte; compact only large or unsupported
 * inputs because re-encoding can soften fine source details before generation.
 */
export async function compressReferenceDataUrl(dataUrl: string) {
  if (!dataUrl || !/^data:image\//i.test(dataUrl)) return dataUrl;

  const source = new Image();
  await new Promise<void>((resolve, reject) => {
    source.onload = () => resolve();
    source.onerror = () => reject(new Error("读取参考图片尺寸失败"));
    source.src = dataUrl;
  });

  const maxEdge = 1400;
  const sourceMime = dataUrl.slice(5, dataUrl.indexOf(";")).toLowerCase();
  if (
    /^(?:image\/png|image\/jpe?g|image\/webp)$/.test(sourceMime) &&
    source.naturalWidth <= maxEdge &&
    source.naturalHeight <= maxEdge &&
    dataUrl.length <= 900000
  ) return dataUrl;

  let scale = Math.min(
    1,
    maxEdge / Math.max(source.naturalWidth, source.naturalHeight),
  );
  let compressed = dataUrl;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(source.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(source.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) return dataUrl;
    context.drawImage(source, 0, 0, canvas.width, canvas.height);

    let preserveAlpha = !/jpe?g/i.test(
      dataUrl.slice(5, dataUrl.indexOf(";")),
    );
    if (preserveAlpha) {
      try {
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
        preserveAlpha = false;
        for (let index = 3; index < pixels.length; index += 4) {
          if (pixels[index] < 255) {
            preserveAlpha = true;
            break;
          }
        }
      } catch {
        preserveAlpha = true;
      }
    }

    compressed = canvas.toDataURL(
      preserveAlpha ? "image/webp" : "image/jpeg",
      Math.max(0.56, 0.78 - attempt * 0.05),
    );
    if (compressed.length <= 900000) break;
    scale *= 0.82;
  }
  return compressed;
}

/**
 * Prepare one image for a canvas upload. Videos and images within both limits
 * are returned unchanged; an image that needs processing is never replaced by
 * its original file when local optimization fails.
 */
export async function optimizeCanvasUploadFile(
  file: File,
): Promise<CanvasUploadPreparation> {
  const unchanged = {
    file,
    changed: false,
    originalSize: file.size,
    uploadedSize: file.size,
  } satisfies CanvasUploadPreparation;
  if (!file.type.startsWith("image/")) return unchanged;

  let loaded: { image: HTMLImageElement; objectUrl: string } | null = null;
  try {
    loaded = await loadUploadImage(file);
  } catch {
    if (file.size <= CANVAS_IMAGE_MAX_BYTES)
      return unchanged;
    throw new Error(
      "图片过大且浏览器无法处理，请改用 JPG/WebP 或更小的图片。",
    );
  }

  try {
    const sourceWidth = Math.max(
      1,
      loaded.image.naturalWidth || loaded.image.width,
    );
    const sourceHeight = Math.max(
      1,
      loaded.image.naturalHeight || loaded.image.height,
    );
    const sourceMaxEdge = Math.max(sourceWidth, sourceHeight);
    if (
      file.size <= CANVAS_IMAGE_MAX_BYTES &&
      sourceMaxEdge <= CANVAS_IMAGE_MAX_EDGE
    ) {
      return unchanged;
    }

    let maxEdge = Math.min(CANVAS_IMAGE_MAX_EDGE, sourceMaxEdge);
    let quality = 0.86;
    let encodedImage = false;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const rendered = renderUploadCanvas(loaded.image, maxEdge);
      const preserveAlpha = hasTransparentPixels(
        rendered.context,
        rendered.canvas.width,
        rendered.canvas.height,
        file.type,
      );
      const outputTypes = preserveAlpha
        ? ["image/webp", "image/png"]
        : ["image/jpeg"];
      for (const outputType of outputTypes) {
        const blob = await canvasToBlob(
          rendered.canvas,
          outputType,
          outputType === "image/png" ? undefined : quality,
        );
        if (!blob) continue;
        encodedImage = true;
        if (blob.size <= CANVAS_IMAGE_MAX_BYTES) {
          return optimizedUploadFile(blob, file);
        }
      }
      maxEdge = Math.max(1024, Math.floor(maxEdge * 0.84));
      quality = Math.max(0.52, quality - 0.05);
    }

    if (!encodedImage)
      throw new Error(
        "图片压缩失败，请改用 JPG/WebP 或更小的图片后重试。",
      );
    throw new Error(
      "图片过大，自动优化后仍超过 25MB，请改用更小的图片。",
    );
  } finally {
    URL.revokeObjectURL(loaded.objectUrl);
  }
}

export class CanvasApiError extends Error {
  constructor(message: string, readonly status: number, readonly responseBody?: unknown) {
    super(message);
    this.name = "CanvasApiError";
  }
}

/** An HTTP status alone cannot prove that the provider did not take the job. */
export function canvasUpscaleCanResubmitAfterError(error: unknown) {
  const receipt = error instanceof CanvasApiError ? error.responseBody : error;
  if (!receipt || typeof receipt !== "object") return false;
  if ("providerPossiblyAccepted" in receipt && receipt.providerPossiblyAccepted === true) return false;
  return ("upscaleRequestNotSubmitted" in receipt && receipt.upscaleRequestNotSubmitted === true)
    || ("upscaleTaskTerminal" in receipt && receipt.upscaleTaskTerminal === true);
}

type CanvasVideoGenerateResponse = { task: VideoTaskSnapshot };

export function isMissingCanvasVideoTaskError(error: unknown) {
  return error instanceof CanvasApiError
    && error.status === 404
    && error.message === "视频任务不存在";
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { cache: "no-store", ...options });
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok && response.status !== 202) {
    const message =
      body && typeof body === "object" && ("error" in body || "message" in body)
        ? String(
            (body as { error?: unknown; message?: unknown }).error ||
              (body as { message?: unknown }).message,
          )
        : `请求失败：${response.status}`;
    throw new CanvasApiError(message, response.status, body);
  }
  return body as T;
}

export async function loadCanvasRuntime() {
  return request<CanvasRuntimeState>("/api/state");
}

function normalizeCanvasReferenceUrl(url: string) {
  if (!/^https?:\/\//i.test(url)) return url;
  try {
    const parsed = new URL(url);
    const hostname = parsed.hostname.toLowerCase();
    const loopback = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
    const sameOrigin = typeof window !== "undefined" && parsed.origin === window.location.origin;
    // Older canvas nodes can retain an absolute localhost URL. The image can
    // still render in <img>, while fetching that URL from another loopback
    // hostname is rejected by the storage route's cross-site guard.
    if ((loopback || sameOrigin) && parsed.pathname === "/api/storage/file")
      return `${parsed.pathname}${parsed.search}`;
  } catch {
    // Keep the original URL; the caller reports the normal read failure.
  }
  return url;
}

function isLocalCanvasStorageUrl(url: string) {
  return url.startsWith("/api/storage/file?");
}

/**
 * An image already rendered on the canvas can still be available in the
 * browser's image cache after its backing file has disappeared from local
 * storage.  `fetch(..., { cache: "no-store" })` deliberately bypasses that
 * cache, so use an ordinary Image load as a last browser-side recovery path.
 */
function readCachedCanvasImage(url: string) {
  if (typeof Image === "undefined" || typeof document === "undefined")
    return Promise.reject(new Error("browser image cache unavailable"));

  const render = (image: HTMLImageElement) => {
    const width = Math.max(1, image.naturalWidth || image.width);
    const height = Math.max(1, image.naturalHeight || image.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("canvas context unavailable");
    context.drawImage(image, 0, 0, width, height);
    const dataUrl = canvas.toDataURL("image/png");
    if (!/^data:image\//i.test(dataUrl))
      throw new Error("cached image conversion failed");
    return dataUrl;
  };

  const existing = Array.from(document.images || []).find((image) => {
    if (!image.complete || !(image.naturalWidth || image.width)) return false;
    const current = image.currentSrc || image.src;
    return current === url || normalizeCanvasReferenceUrl(current) === url;
  });
  if (existing) {
    try {
      return Promise.resolve(render(existing));
    } catch {
      // Fall through to a fresh Image load if the existing element is not drawable.
    }
  }

  return new Promise<string>((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      try {
        resolve(render(image));
      } catch (error) {
        reject(error instanceof Error ? error : new Error("cached image conversion failed"));
      }
    };
    image.onerror = () => reject(new Error("browser image cache miss"));
    image.src = url;
  });
}

export async function asDataUrl(url: string) {
  if (!url || url.startsWith("data:")) return url;
  const normalizedUrl = normalizeCanvasReferenceUrl(url);
  let response: Response;
  try {
    response = await fetch(normalizedUrl, { cache: "no-store" });
  } catch (error) {
    if (isLocalCanvasStorageUrl(normalizedUrl)) {
      try {
        return await readCachedCanvasImage(normalizedUrl);
      } catch {
        // Keep the normal, actionable read error below when the cache is gone.
      }
    }
    throw error;
  }
  if (!response.ok) {
    if (isLocalCanvasStorageUrl(normalizedUrl)) {
      try {
        return await readCachedCanvasImage(normalizedUrl);
      } catch {
        // The backing file and the browser cache are both unavailable.
      }
    }
    throw new Error(isLocalCanvasStorageUrl(normalizedUrl)
      ? "本地图片文件已丢失，请重新导入。"
      : "无法读取画布参考素材，请重新导入。");
  }
  const blob = await response.blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("参考素材读取失败。"));
    reader.readAsDataURL(blob);
  });
}

export const CANVAS_AGENT_REFERENCE_CACHE_LIMIT = 16;
const canvasAgentReferenceCache = new Map<string, Promise<string>>();

async function cachedCanvasAgentReference(url: string) {
  const cached = canvasAgentReferenceCache.get(url);
  if (cached) {
    canvasAgentReferenceCache.delete(url);
    canvasAgentReferenceCache.set(url, cached);
    return cached;
  }
  const prepared = asDataUrl(url).then(compressReferenceDataUrl);
  canvasAgentReferenceCache.set(url, prepared);
  while (canvasAgentReferenceCache.size > CANVAS_AGENT_REFERENCE_CACHE_LIMIT) {
    const oldest = canvasAgentReferenceCache.keys().next().value as string | undefined;
    if (!oldest) break;
    canvasAgentReferenceCache.delete(oldest);
  }
  try {
    return await prepared;
  } catch (error) {
    if (canvasAgentReferenceCache.get(url) === prepared)
      canvasAgentReferenceCache.delete(url);
    throw error;
  }
}

/**
 * 画布文档里需要补归档的图片地址：本地地址跳过，同一地址只留一次。
 * 临时远端地址会过期，内嵌图片数据会撑大 localStorage；两者都归档为本地文件。
 */
export function canvasMediaUrlsToArchive(nodes: readonly CanvasNode[]) {
  const remoteUrls = nodes
    .filter((node) => node.data.kind !== "video" && node.data.kind !== "audio")
    .flatMap((node) => [
      String(node.data.url || "").trim(),
      ...(node.data.layerSet?.layers.map((layer) => String(layer.url || "").trim()) || []),
    ])
    .filter((url) => /^https?:\/\//i.test(url) && !/\/api\/(?:storage|media)\//i.test(url));
  return Array.from(new Set([...remoteUrls, ...canvasInlineImageUrls(nodes)]));
}

/**
 * 把画布节点上的图片补归档成本地存储地址。
 * 服务商临时地址只活一小段时间，节点一直用它的话，图片会挂、参考素材也会读不到；
 * 本地存储地址不会过期，画布和参考素材都能直接读。归档不到的地址不会出现在结果里。
 */
export async function archiveCanvasImages(urls: readonly string[]) {
  const archived = new Map<string, string>();
  for (const url of Array.from(new Set(urls))) {
    if (!/^https?:\/\//i.test(url) && !/^data:image\/(?:png|jpeg|webp|gif|bmp|svg\+xml);base64,/i.test(url)) continue;
    try {
      const response = await fetch("/api/storage/images", {
        cache: "no-store",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ images: [{ url }] }),
      });
      if (!response.ok) continue;
      const data = (await response.json().catch(() => null)) as { images?: Array<{ url?: string }> } | null;
      const local = String(data?.images?.[0]?.url || "");
      if (local.startsWith("/api/storage/file?")) archived.set(url, local);
    } catch { /* 归档失败就保持原地址，由调用方决定怎么呈现 */ }
  }
  return archived;
}

/** Archive all temporary or inline image references on canvas nodes. */
export async function archiveCanvasNodeMedia(nodes: readonly CanvasNode[]) {
  const urls = canvasMediaUrlsToArchive(nodes);
  const archived = await archiveCanvasImages(urls);
  return { archived, remaining: urls.filter((url) => !archived.has(url)) };
}

export async function archiveCanvasInlineImages(nodes: readonly CanvasNode[]) {
  const urls = canvasInlineImageUrls(nodes);
  const archived = await archiveCanvasImages(urls);
  return { archived, remaining: urls.filter((url) => !archived.has(url)) };
}

/* 参考素材在浏览器里读不到时的兜底：先让服务端归档一份本地副本，再按本地地址读。 */
async function archiveRemoteCanvasReference(url: string) {
  const archived = await archiveCanvasImages([url]);
  const local = archived.get(url);
  return local ? cachedCanvasAgentReference(local).catch(() => "") : "";
}

/* 说清失败原因，并顺手给出下一步；调用方只负责补上「是哪一张」。 */
function referenceFailureReason(error: unknown, url: string) {
  const text = error instanceof Error ? error.message.trim() : "";
  if (/Failed to fetch|NetworkError|Load failed|network/i.test(text) && /^https?:\/\//i.test(url))
    return "原始图片地址已失效，或不允许浏览器直接读取，请重新上传或重新生成这张图，或改用其它参考素材。";
  if (/timeout|超时/i.test(text)) return "读取原始图片超时，请重试或改用其它参考素材。";
  return text ? (/[。！？]$/.test(text) ? text : `${text}。`) : "图片内容无法读取，请重新导入这张图。";
}

async function canvasAgentReference(reference: { url: string; name?: string }, index: number) {
  const url = String(reference.url || "");
  try {
    return await cachedCanvasAgentReference(url);
  } catch (error) {
    const archived = await archiveRemoteCanvasReference(url);
    if (archived) return archived;
    const name = reference.name || `参考图 ${index + 1}`;
    throw new Error(`参考素材「${name}」读取失败：${referenceFailureReason(error, url)}`);
  }
}

export async function prepareCanvasAgentReferences(
  references: Array<{ url: string; name?: string }> = [],
) {
  return Promise.all(references.slice(0, 16).map(async (reference, index) => ({
    ...reference,
    url: await canvasAgentReference(reference, index),
  })));
}

export async function uploadCanvasAsset(file: File, options: { preservePixels?: boolean } = {}) {
  const prepared = options.preservePixels
    ? {
        file,
        changed: false,
        originalSize: file.size,
        uploadedSize: file.size,
      } satisfies CanvasUploadPreparation
    : await optimizeCanvasUploadFile(file);
  if (options.preservePixels && prepared.file.size > CANVAS_IMAGE_UPLOAD_HARD_MAX_BYTES) {
    throw new Error("扩图原像素保护结果超过 100MB，无法无损保存；请减少扩展画布尺寸后重试。");
  }
  const asset = await request<CanvasAsset>("/api/canvas/assets", {
    method: "POST",
    headers: {
      "Content-Type": prepared.file.type || "application/octet-stream",
      "X-File-Name": encodeURIComponent(prepared.file.name),
    },
    body: prepared.file,
  });
  return {
    ...asset,
    optimized: prepared.changed,
    originalSize: prepared.originalSize,
    uploadedSize: prepared.uploadedSize,
  };
}

/** Store a portable project image on this machine without re-encoding its original bytes. */
export async function uploadCanvasProjectPackageImages(
  images: ReadonlyArray<{ id: string; dataUrl: string }>,
) {
  const prepared: Array<{ id: string; blob: Blob; extension: string }> = [];
  for (const image of images) {
    const response = await fetch(image.dataUrl, { cache: "no-store" });
    if (!response.ok) throw new Error(`项目包图片 ${image.id} 无法解码。`);
    const blob = await response.blob();
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const mime = blob.type.toLowerCase();
    const hasSignature = (offset: number, ...signature: number[]) => signature.every((value, index) => bytes[offset + index] === value);
    const matchesMime = mime === "image/png" ? hasSignature(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
      : mime === "image/jpeg" ? hasSignature(0, 0xff, 0xd8, 0xff)
        : mime === "image/webp" ? hasSignature(0, 0x52, 0x49, 0x46, 0x46) && hasSignature(8, 0x57, 0x45, 0x42, 0x50) && bytes.length >= 12
          : mime === "image/gif" ? hasSignature(0, 0x47, 0x49, 0x46, 0x38) && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61
            : mime === "image/bmp" ? hasSignature(0, 0x42, 0x4d)
              : mime === "image/svg+xml" ? /<svg(?:\s|>)/i.test(new TextDecoder().decode(bytes.subarray(0, 64 * 1024)))
                : false;
    if (!matchesMime || blob.size <= 0)
      throw new Error(`项目包图片 ${image.id} 的 MIME 类型与文件内容不匹配。`);
    if (blob.size > 100 * 1024 * 1024)
      throw new Error(`项目包图片 ${image.id} 超过 100MB，无法导入。`);
    const extension = mime === "image/jpeg" ? "jpg"
      : mime === "image/webp" ? "webp"
        : mime === "image/gif" ? "gif"
          : mime === "image/bmp" ? "bmp"
            : mime === "image/svg+xml" ? "svg" : "png";
    prepared.push({ id: image.id, blob, extension });
  }

  const uploaded = new Map<string, { url: string; storageKey?: string }>();
  for (const image of prepared) {
    const asset = await request<CanvasAsset>("/api/canvas/assets", {
      method: "POST",
      headers: {
        "Content-Type": image.blob.type,
        "X-File-Name": encodeURIComponent(`project-image-${image.id}.${image.extension}`),
      },
      body: image.blob,
    });
    if (!asset.url) throw new Error(`项目包图片 ${image.id} 上传后没有返回本机地址。`);
    uploaded.set(image.id, { url: asset.url, ...(asset.storageKey ? { storageKey: asset.storageKey } : {}) });
  }
  return uploaded;
}

export async function preciselyTrimCanvasVideo(
  file: File,
  clip: { startTime: number; endTime: number; playbackRate: number; muted: boolean },
) {
  const form = new FormData();
  form.set("file", file);
  form.set("startTime", String(clip.startTime));
  form.set("endTime", String(clip.endTime));
  form.set("playbackRate", String(clip.playbackRate));
  form.set("muted", String(clip.muted));
  const response = await fetch("/api/canvas/video-trim", { method: "POST", body: form, cache: "no-store" });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: unknown } | null;
    throw new Error(String(body?.error || `视频精确裁剪失败：${response.status}`));
  }
  return response.blob();
}

async function depthVideoResponse(path: string, form: FormData, fallback: string) {
  const response = await fetch(path, { method: "POST", body: form, cache: "no-store" });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: unknown } | null;
    throw new Error(String(body?.error || `${fallback}：${response.status}`));
  }
  return response;
}

export async function probeCanvasVideoFrameRate(file: File) {
  const form = new FormData();
  form.set("file", file);
  const response = await depthVideoResponse("/api/canvas/video-depth/probe", form, "读取原视频帧率失败");
  const body = await response.json() as { frameRate?: unknown };
  const frameRate = Number(body.frameRate);
  if (!Number.isFinite(frameRate) || frameRate < 1 || frameRate > 60) {
    throw new Error("无法识别原视频帧率；请使用帧率不超过 60 FPS 的 MP4 或 WebM 视频。");
  }
  return frameRate;
}

export async function encodeCanvasDepthVideoFrameSequence(
  archive: File,
  frameRate: number,
  frameCount: number,
) {
  const form = new FormData();
  form.set("archive", archive);
  form.set("frameRate", String(frameRate));
  form.set("frameCount", String(frameCount));
  const response = await depthVideoResponse("/api/canvas/video-depth/encode", form, "深度视频 MP4 编码失败");
  return response.blob();
}

function waitForCanvasImagePoll(delayMs: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason || new DOMException("Image task wait stopped", "AbortError"));
      return;
    }

    let timer: number | undefined;
    const removeAbortListener = () => signal?.removeEventListener("abort", onAbort);
    const onAbort = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      removeAbortListener();
      reject(signal?.reason || new DOMException("Image task wait stopped", "AbortError"));
    };

    timer = window.setTimeout(() => {
      removeAbortListener();
      resolve();
    }, delayMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}

function appendCreativeProjectBrief(
  prompt: string,
  brief: CreativeProjectBrief | null | undefined,
  mediaKind: "图片" | "视频",
) {
  if (!brief) return prompt;
  const context = [
    brief.intent?.trim() ? `创作意图：${brief.intent.trim()}` : "",
    brief.style.trim() ? `风格：${brief.style.trim()}` : "",
    brief.audience.trim() ? `受众：${brief.audience.trim()}` : "",
    brief.constraints.trim() ? `约束：${brief.constraints.trim()}` : "",
  ].filter(Boolean).join("\n");
  if (!context) return prompt;
  return `${prompt}\n\n【项目创作简报】\n${context}\n请将以上信息作为本项目${mediaKind}创作的一致性参考；若与本次提示词冲突，以本次提示词为准。`;
}

export async function generateCanvasImage(input: {
  taskId?: string;
  imageOperation: ImageRequestMode;
  prompt: string;
  projectBrief?: CreativeProjectBrief | null;
  presetId?: string;
  presetName?: string;
  model?: string;
  count?: number;
  aspect?: string;
  resolution?: string;
  tier?: string;
  series?: string;
  seed?: string;
  enablePromptExpansion?: boolean;
  quality?: string;
  width?: number;
  height?: number;
  sizeMode?: "system" | "custom";
  outputFormat?: ImageOutputFormat;
  background?: "transparent" | "opaque";
  /** Optional dedicated angle-console payload; ordinary canvas image calls omit it. */
  camera?: AngleCameraState;
  cameraStart?: AngleCameraState | null;
  angleNote?: string;
  angleGuide?: boolean;
  signal?: AbortSignal;
  intentPreview?: CanvasImageIntentPreview;
  maskUrl?: string;
  /** Local-only source protection mask; providers receive only `maskUrl`. */
  preservationMaskUrl?: string;
  moveGuideUrl?: string;
  moveSourceMaskUrl?: string;
  references?: Array<{ url: string; name?: string }>;
  /** Allow a single-source continuation to fall back to ordinary generation
   * when the provider has no image-edit endpoint. */
  fallbackToGenerationOnEdit404?: boolean;
} & ImageModelParameters) {
  const parsedImageParameters = parseImageModelParameters(input);
  if (!parsedImageParameters.ok) throw new Error(parsedImageParameters.error);
  const sourceReferences = input.references || [];
  if (sourceReferences.length > MAX_IMAGE_REFERENCES) {
    throw new Error(`图片参考最多 ${MAX_IMAGE_REFERENCES} 张，请移除多余参考后再提交。`);
  }
  if (sourceReferences.some((item) => !item.url?.trim())) {
    throw new Error("有图片参考无法读取，请重新导入该图片后再提交。");
  }
  const mask = input.maskUrl ? await asDataUrl(input.maskUrl) : undefined;
  const preservationMask = input.preservationMaskUrl ? await asDataUrl(input.preservationMaskUrl) : undefined;
  const editMasks: ImageEditMaskPayload = {
    ...(mask ? { mask } : {}),
    ...(preservationMask ? { preservationMask } : {}),
  };
  const moveGuide = input.moveGuideUrl ? await asDataUrl(input.moveGuideUrl) : undefined;
  const moveSourceMask = input.moveSourceMaskUrl ? await asDataUrl(input.moveSourceMaskUrl) : undefined;
  const references = await Promise.all(
    sourceReferences.map(async (item, index) => {
      const dataUrl = await asDataUrl(item.url);
      // The first reference is the source image for local editing. Keep it
      // at the same dimensions as the mask; compressing only the source
      // makes otherwise valid edit requests look like the mask was ignored.
      return mask && index === 0 ? dataUrl : compressReferenceDataUrl(dataUrl);
    }),
  );
  type CanvasImageResult = {
    images: Array<{ url: string; revisedPrompt?: string; layerSet?: ImageLayerSet }>;
    pending?: boolean;
    taskId?: string;
    message?: string;
    mode?: "reference" | "generate" | "generate-fallback";
    operation?: ImageRequestOperation;
    warning?: string;
    model?: { id?: string; name?: string; provider?: string };
  };
  const recoverAcceptedImageTask = async (error: unknown): Promise<CanvasImageResult | null> => {
    const taskId = String(input.taskId || "").trim();
    if (!taskId) return null;
    const log = await getCanvasAgentGeneration(taskId).catch(() => null);
    const images = canvasImageTaskOutputImages(log);
    if (images.length) {
      return {
        images,
        pending: false,
        taskId,
        ...(log?.operation ? { operation: log.operation } : {}),
      };
    }
    if (log?.status === "pending") {
      const pendingError = new Error("服务商已接收任务，正在生成，请勿重复提交。") as Error & { generationPending?: boolean; taskId?: string };
      pendingError.generationPending = true;
      pendingError.taskId = taskId;
      throw pendingError;
    }
    if (log?.status === "error") throw new Error(log.error || (error instanceof Error ? error.message : "图片生成失败"));
    return null;
  };
  let result: CanvasImageResult;
  try {
    result = await request<CanvasImageResult>("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: input.signal,
      body: JSON.stringify({
      source: "canvas",
      ...(input.taskId ? { taskId: input.taskId } : {}),
      imageOperation: input.imageOperation,
      ...(input.intentPreview ? { imageIntentPreview: input.intentPreview } : {}),
      prompt: appendCreativeProjectBrief(input.prompt, input.projectBrief, "图片"),
      ...(input.presetId ? { presetId: input.presetId } : {}),
      ...(input.presetName ? { presetName: input.presetName } : {}),
      model: input.model || "auto",
      ...parsedImageParameters.value,
      count: Math.max(1, Math.min(10, Number(input.count || 1))),
      aspectRatio: input.aspect || "自动",
      quality: input.quality || "自动",
      ...(input.width && input.height
        ? { width: input.width, height: input.height }
        : {}),
      ...(input.sizeMode ? { sizeMode: input.sizeMode } : {}),
      ...(input.outputFormat ? { outputFormat: input.outputFormat } : {}),
      ...(input.background ? { background: input.background } : {}),
      ...(input.camera ? { camera: input.camera } : {}),
      ...(input.cameraStart !== undefined ? { cameraStart: input.cameraStart } : {}),
      ...(input.angleNote !== undefined ? { angleNote: input.angleNote } : {}),
      ...(input.angleGuide !== undefined ? { angleGuide: input.angleGuide } : {}),
      ...editMasks,
      ...(moveGuide ? { moveGuide } : {}),
      ...(moveSourceMask ? { moveSourceMask } : {}),
      ...(input.fallbackToGenerationOnEdit404 ? { fallbackToGenerationOnEdit404: true } : {}),
      references,
      referenceImages: sourceReferences.map((item, index) => ({
        name: item.name || `参考图 ${index + 1}`,
        url: item.url,
      })),
      }),
    });
  } catch (error) {
    if (input.signal?.aborted) throw input.signal.reason || error;
    const recovered = await recoverAcceptedImageTask(error);
    if (!recovered) throw error;
    result = recovered;
  }
  if (!result.pending) return result;
  const taskId = String(result.taskId || input.taskId || '').trim();
  if (!taskId) throw new Error(result.message || '服务商已接收任务，正在生成，请勿重复提交。');
  const deadline = Date.now() + 30 * 60 * 1000;
  let lastAcceptedTaskRecoveryAt = 0;
  let acceptedTaskRecoveryFailures = 0;
  while (Date.now() < deadline) {
    if (input.signal?.aborted) throw input.signal.reason || new Error('GENERATION_CANCELLED');
    await waitForCanvasImagePoll(2000, input.signal);
    let status: { log?: { status?: string; imageUrls?: string[]; imageLayerSets?: Array<ImageLayerSet | null>; error?: string; operation?: ImageRequestOperation; providerTaskId?: string; providerPlatform?: string; providerName?: string } | null };
    try {
      status = await request<{ log?: { status?: string; imageUrls?: string[]; imageLayerSets?: Array<ImageLayerSet | null>; error?: string; operation?: ImageRequestOperation; providerTaskId?: string; providerPlatform?: string; providerName?: string } | null }>(`/api/generation-logs?taskId=${encodeURIComponent(taskId)}`, { signal: input.signal });
    } catch (error) {
      if (input.signal?.aborted) throw input.signal.reason || error;
      const recovered = await recoverAcceptedImageTask(error);
      if (recovered?.images?.length) return { ...result, ...recovered, pending: false };
      throw error;
    }
    const log = status.log;
    const images = canvasImageTaskOutputImages(log);
    if (images.length) return { ...result, pending: false, images, ...(log?.operation ? { operation: log.operation } : {}) };
    if (log?.status === 'pending') {
      const providerTaskId = String(log.providerTaskId || '').trim();
      const is65535Task = Boolean(providerTaskId && (log.providerPlatform === '65535' || log.providerName?.trim() === '65535'));
      if (is65535Task && Date.now() - lastAcceptedTaskRecoveryAt >= 10_000) {
        lastAcceptedTaskRecoveryAt = Date.now();
        let recoveryError = '';
        try {
          const response = await fetch('/api/generation-logs/recover', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ logId: taskId }),
            signal: input.signal,
            cache: 'no-store',
          });
          const recovery = await response.json().catch(() => null) as { status?: string; message?: string; error?: string } | null;
          if (recovery?.status === 'error') {
            recoveryError = recovery.message || recovery.error || '查询已接受的 65535 图片任务失败。';
          } else if (response.status >= 400 && response.status < 500) {
            recoveryError = recovery?.message || recovery?.error || `自动查询 65535 图片任务失败（HTTP ${response.status}）。`;
          } else if (!response.ok || !recovery || !['pending', 'success'].includes(String(recovery.status || ''))) {
            throw new Error(recovery?.message || recovery?.error || `自动查询 65535 图片任务失败（HTTP ${response.status}）。`);
          } else {
            acceptedTaskRecoveryFailures = 0;
          }
        } catch (error) {
          if (input.signal?.aborted) throw input.signal.reason || error;
          acceptedTaskRecoveryFailures += 1;
          if (acceptedTaskRecoveryFailures >= 3) {
            throw new Error('自动查询 65535 图片任务连续失败 3 次；任务仍保留在生成记录中，可稍后从记录面板继续查询。');
          }
        }
        if (recoveryError) throw new Error(recoveryError);

        const recoveredLog = await getCanvasAgentGeneration(taskId, input.signal).catch(() => null);
        const recoveredImages = canvasImageTaskOutputImages(recoveredLog);
        if (recoveredImages.length) {
          return { ...result, pending: false, images: recoveredImages, ...(recoveredLog?.operation ? { operation: recoveredLog.operation } : {}) };
        }
        if (recoveredLog?.status === 'error') throw new Error(recoveredLog.error || '生图失败');
      }
      continue;
    }
    if (log?.status === 'error') throw new Error(log.error || '生图失败');
  }
  const pendingError = new Error(result.message || '服务商仍在生成，任务已保留，请勿重复提交。') as Error & { generationPending?: boolean; taskId?: string };
  pendingError.generationPending = true;
  pendingError.taskId = taskId;
  throw pendingError;
}

export async function generateCanvasVideo(input: {
  prompt: string;
  projectId?: string;
  canvasId?: string;
  nodeId?: string;
  projectBrief?: CreativeProjectBrief | null;
  idempotencyKey?: string;
  model?: string;
  modelRawId?: string;
  videoTransport?: string;
  operation?: "generate" | "edit" | "extend";
  inputMode?: "text" | "first-frame" | "frames" | "reference";
  duration?: number;
  aspect?: string;
  resolution?: string;
  references?: Array<{ url: string; name?: string }>;
  referenceVideos?: Array<{ url: string; name?: string }>;
  /** Explicit frame slots supplied by the canvas resolver. */
  firstFrame?: string;
  lastFrame?: string;
  referenceVideo?: string;
  audio?: boolean;
  agnesWidth?: number;
  agnesHeight?: number;
  agnesNumFrames?: number;
  agnesFrameRate?: number;
  modelParameters?: VideoModelParameterValues;
  /** Reference audio files supplied by the canvas connection resolver. */
  audios?: Array<{ url: string; name?: string }>;
}) {
  const usesCangyuan = input.videoTransport === "cangyuan-videos";
  const modelParameters = usesCangyuan && input.modelParameters
    ? parseVideoModelParameterValues(input.modelParameters)
    : undefined;
  const cangyuanProfile = usesCangyuan && input.modelRawId
    ? getCangyuanVideoModelProfile(input.modelRawId)
    : null;
  const cangyuanParameters: VideoModelParameterValues | undefined = usesCangyuan
    ? {
        ...(modelParameters || {}),
        ...(input.operation && input.operation !== "generate" ? { mode: input.operation } : {}),
      }
    : undefined;
  const seedValue = cangyuanParameters?.seed;
  const seed = seedValue !== undefined && String(seedValue).trim() ? Number(seedValue) : undefined;
  if (seed !== undefined && !Number.isSafeInteger(seed)) {
    throw new Error("随机种子必须是安全整数，留空则随机生成。");
  }
  if (cangyuanParameters) {
    // The canvas keeps the seed with its model settings, but the shared video
    // contract owns primary fields separately from model-specific options.
    delete cangyuanParameters.seed;
  }
  // Keep every selected reference. Reject excess inputs before uploading rather
  // than silently dropping media that the user expects the model to receive.
  const imageLimit = cangyuanProfile?.maxReferenceImages ?? 16;
  const videoLimit = cangyuanProfile?.maxReferenceVideos ?? 10;
  const audioLimit = cangyuanProfile?.maxReferenceAudios ?? 10;
  if ((!input.inputMode || input.inputMode === "reference") && (input.references?.length || 0) > imageLimit) {
    throw new Error(`当前模型最多支持 ${imageLimit} 张参考图，请减少图片后再生成。`);
  }
  if ((input.referenceVideos?.length || 0) > videoLimit) {
    throw new Error(`当前模型最多支持 ${videoLimit} 个参考视频，请减少视频后再生成。`);
  }
  if ((input.audios?.length || 0) > audioLimit) {
    throw new Error(`当前模型最多支持 ${audioLimit} 段参考音频，请减少音频后再生成。`);
  }
  const referenceData = await Promise.all(
    (input.references || [])
      .map(async (item) => compressReferenceDataUrl(await asDataUrl(item.url))),
  );
  const firstFrame =
      (input.inputMode === "first-frame" || input.inputMode === "frames")
      ? input.firstFrame
        ? await compressReferenceDataUrl(await asDataUrl(input.firstFrame))
        : referenceData[0]
      : undefined;
  const lastFrame =
      input.inputMode === "frames"
      ? input.lastFrame
        ? await compressReferenceDataUrl(await asDataUrl(input.lastFrame))
        : referenceData[1]
      : undefined;
  const audioData = await Promise.all(
    (input.audios || []).map(async (item) => ({
      ...item,
      url: await asDataUrl(item.url),
    })),
  );
  if (input.inputMode === "first-frame" && !firstFrame) {
    throw new Error("首帧模式请先添加首帧图片。");
  }
  if (input.inputMode === "frames" && (!firstFrame || !lastFrame)) {
    throw new Error("首尾帧模式请先添加首帧和尾帧图片。");
  }
  const videoMode = usesCangyuan ? undefined : input.inputMode === "reference"
    ? "reference"
    : input.inputMode === "frames"
      ? "keyframe"
        : input.inputMode === "text"
          ? "text"
          : undefined;
  const usesAgnesV20 = /agnes(?:-video| video)?[- ]?(?:v2\.0|v20)/i.test(
    `${input.modelRawId || ""} ${input.model || ""}`,
  );
  const referenceVideo = (input.inputMode === "reference" || input.operation === "edit" || input.operation === "extend")
    ? input.referenceVideo
    : undefined;
  const idempotencyKey = input.idempotencyKey || createClientUuid();
  const prompt = appendCreativeProjectBrief(input.prompt, input.projectBrief, "视频");
  const submit = async () => {
    try {
      return await request<CanvasVideoGenerateResponse>("/api/video/generate", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({
      source: "canvas",
      ...(input.projectId ? { projectId: input.projectId } : {}),
      ...(input.canvasId ? { canvasId: input.canvasId } : {}),
      ...(input.nodeId ? { nodeId: input.nodeId } : {}),
      model: input.model || "auto",
      operation: input.operation || "generate",
      input: {
        prompt,
        ...(input.operation ? { operation: input.operation } : {}),
        ...(videoMode ? { videoMode } : {}),
        ...(!usesAgnesV20 && !usesCangyuan
          ? {
              seconds: Number(input.duration || 5),
              aspectRatio: input.aspect || "16:9",
              resolution: input.resolution || "720p",
            }
          : {}),
        ...(usesCangyuan ? {
          ...((!cangyuanProfile || cangyuanProfile.supportsDuration) && input.duration !== undefined ? { seconds: input.duration } : {}),
          ...((!cangyuanProfile || cangyuanProfile.supportsAspectRatio) && input.aspect ? { aspectRatio: input.aspect } : {}),
          ...((!cangyuanProfile || cangyuanProfile.supportsResolution) && input.resolution ? { resolution: input.resolution } : {}),
          ...(seed !== undefined ? { seed } : {}),
          ...(cangyuanProfile?.supportsGenerateAudio ? { generateAudio: input.audio ?? cangyuanProfile.generateAudioDefault ?? true } : {}),
        } : {}),
        ...(usesAgnesV20
          ? {
              width: input.agnesWidth ?? 1152,
              height: input.agnesHeight ?? 768,
              numFrames: input.agnesNumFrames ?? 81,
              frameRate: input.agnesFrameRate ?? 24,
            }
          : {}),
        ...(firstFrame ? { firstFrame } : {}),
        ...(lastFrame ? { lastFrame } : {}),
        referenceImages:
          input.inputMode === "reference"
            ? referenceData
            : input.inputMode
              ? []
              : referenceData,
        ...(referenceVideo
          ? { referenceVideo }
          : {}),
        ...(input.referenceVideos?.length
          ? {
              referenceVideos: input.referenceVideos.map((item) => item.url),
              referenceVideo: referenceVideo || input.referenceVideos[0]?.url,
            }
          : {}),
        ...(audioData.length
          ? { audios: audioData.map((item) => item.url), audio: audioData[0].url }
          : {}),
        ...(cangyuanParameters && Object.keys(cangyuanParameters).length ? { modelParameters: cangyuanParameters } : {}),
      },
    }),
      });
    } catch (error) {
      const responseBody = error instanceof CanvasApiError ? error.responseBody : null;
      if (responseBody && typeof responseBody === "object" && "task" in responseBody) {
        const task = (responseBody as { task?: Partial<VideoTaskSnapshot> }).task;
        if (task && typeof task.id === "string" && typeof task.status === "string" && task.status === "failed") {
          return { task: task as VideoTaskSnapshot };
        }
      }
      throw error;
    }
  };
  try {
    return (await submit()).task;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error || "");
    if (!/fetch failed|network|timeout|timed out|connection|ECONNRESET|ETIMEDOUT/i.test(message)) throw error;
    // The provider request may have reached the server even when the browser
    // lost the response. Reusing the key makes this retry idempotent.
    return (await submit()).task;
  }
}

export async function generateCanvasUpscale(input: {
  taskId?: string;
  sourceImageId?: string;
  prompt?: string;
  model?: string;
  referenceUrl: string;
  scale: number;
  size?: string;
  seed?: number;
  colorCorrection?: string;
  resizeMethod?: string;
  cloud?: boolean;
  outputFormat?: "png" | "jpg" | "bmp";
  outputQuality?: number;
}) {
  let reference: string;
  try {
    reference = await asDataUrl(input.referenceUrl);
  } catch (error) {
    const failure = error instanceof Error ? error : new Error(String(error || "无法读取超分原图"));
    Object.assign(failure, { upscaleRequestNotSubmitted: true as const });
    throw failure;
  }
  return request<{
    images: Array<{ url: string; revisedPrompt?: string }>;
    model?: { id?: string; name?: string; provider?: string };
    taskId?: string;
    status?: "queued" | "processing" | "succeeded" | "failed";
    sourceImageId?: string;
  }>("/api/upscale", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      source: "canvas",
      ...(input.taskId ? { taskId: input.taskId } : {}),
      prompt: input.prompt || "Upscale this image",
      model: input.model || "auto",
      reference,
      referenceImages: [{ name: "超分原图", url: input.referenceUrl }],
      ...(input.sourceImageId ? { sourceImageId: input.sourceImageId } : {}),
      scale: Math.max(1, Math.min(4, Number(input.scale || 2))),
      ...(input.cloud ? {
        ...(input.outputFormat ? { outputFormat: input.outputFormat } : {}),
        ...(input.outputFormat === "jpg" ? { outputQuality: Math.max(30, Math.min(100, Math.round(Number(input.outputQuality) || 95))) } : {}),
      } : {
        size: input.size || "1024x1024",
        seed: Math.max(0, Number(input.seed || 0)),
        colorCorrection: input.colorCorrection || "wavelet",
        resizeMethod: input.resizeMethod || "lanczos",
      }),
    }),
  });
}

export async function getCanvasUpscaleTask(taskId: string, signal?: AbortSignal) {
  return request<{
    task: { id: string; status: "queued" | "processing" | "succeeded" | "failed" | "cancelled"; error?: string; errorCode?: string; sourceImageId?: string; localImageUrl?: string; remoteImageUrl?: string; providerTaskId?: string; retryDisposition?: UpscaleRetryDisposition };
    images: Array<{ url: string; revisedPrompt?: string }>;
    model?: { id?: string; name?: string; provider?: string };
  }>(`/api/upscale/tasks/${encodeURIComponent(taskId)}?refresh=false`, { cache: "no-store", signal });
}

export type CanvasAgentResponse = AgentResponse;
export type CanvasAgentStreamEvent = AgentStreamEvent;

export const CANVAS_AGENT_MAX_WAIT_MS = 5 * 60 * 1000;

export async function getCanvasAgentGeneration(taskId: string, signal?: AbortSignal) {
  const response = await fetch(`/api/generation-logs?taskId=${encodeURIComponent(taskId)}`, { cache: "no-store", signal });
  if (!response.ok) return null;
  const body = await response.json().catch(() => null) as { log?: { status?: string; mode?: string; taskKind?: string; createdAt?: string; imageUrls?: string[]; imageLayerSets?: Array<ImageLayerSet | null>; error?: string; errorCode?: string; providerTaskId?: string; retryDisposition?: UpscaleRetryDisposition; modelId?: string; modelName?: string; providerName?: string; operation?: ImageRequestOperation } | null } | null;
  return body?.log || null;
}

export function canvasImageTaskOutputImages(log: {
  imageUrls?: readonly unknown[];
  imageLayerSets?: readonly (ImageLayerSet | null | undefined)[];
} | null | undefined) {
  const output: Array<{ url: string; layerSet?: ImageLayerSet }> = [];
  const seen = new Set<string>();
  for (const [index, rawUrl] of (log?.imageUrls || []).entries()) {
    const url = String(rawUrl || '').trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const layerSet = log?.imageLayerSets?.[index];
    output.push({ url, ...(layerSet ? { layerSet } : {}) });
  }
  return output;
}

export function canvasImageTaskOutputUrls(log: { imageUrls?: readonly unknown[] } | null | undefined) {
  return canvasImageTaskOutputImages(log).map((image) => image.url);
}

export async function waitForCanvasAgentGeneration(taskId: string, maxWaitMs = 30_000, signal?: AbortSignal) {
  const deadline = Date.now() + Math.max(0, maxWaitMs);
  while (Date.now() < deadline) {
    if (signal?.aborted) throw signal.reason || new DOMException("等待任务已停止", "AbortError");
    const log = await getCanvasAgentGeneration(taskId).catch(() => null);
    if (log?.status === "success" || log?.status === "error") return log;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", abort);
        resolve();
      }, 1_000);
      const abort = () => {
        clearTimeout(timer);
        reject(signal?.reason || new DOMException("等待任务已停止", "AbortError"));
      };
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
    });
  }
  if (signal?.aborted) throw signal.reason || new DOMException("等待任务已停止", "AbortError");
  return getCanvasAgentGeneration(taskId).catch(() => null);
}

export async function generateCanvasAgent(
  input: AgentReasoningOptions & AgentParallelReviewOptions & {
    messages: Array<{ role: "user" | "assistant"; content: string; references?: Array<Pick<CreativeReference, "id" | "kind" | "name" | "url" | "text" | "mimeType" | "nodeId">>; files?: AgentClientFile[] }>;
    memory?: string;
    model?: string;
    imageModelId?: string;
    webMode?: "off" | "auto" | "always";
    executionMode?: AgentExecutionMode;
    references?: Array<Pick<CreativeReference, "id" | "kind" | "name" | "url" | "text" | "mimeType" | "nodeId">>;
    task?: CanvasAgentTask;
    durationSeconds?: number;
    deliverable?: AgentDeliverable;
    intentReason?: string;
    creativeRoute?: CreativeRoute;
    intentText?: string;
    skillId?: string;
    runId?: string;
    context?: WorkspaceContext;
    projectBrief?: CreativeProjectBrief;
    canvasDocument?: CanvasDocument;
    canvasTarget?: CanvasAgentTarget;
    signal?: AbortSignal;
    managedRun?: boolean;
    onManagedRunDispatch?: () => void;
    onRunStatus?: (status: import('@/packages/contracts/agent').AgentAssistantRunStatus) => void;
    onCommandSteps?: (steps: AgentExecutionStep[]) => void;
    onRunConnectionIssue?: (message: string) => void;
  },
  onEvent?: (event: CanvasAgentStreamEvent) => void,
): Promise<AgentResponse> {
  const controller = new AbortController();
  let timedOut = false;
  const abortFromCaller = () => controller.abort(input.signal?.reason);
  if (input.signal?.aborted) abortFromCaller();
  else input.signal?.addEventListener("abort", abortFromCaller, { once: true });
  const timeout = input.managedRun ? null : setTimeout(() => {
    timedOut = true;
    controller.abort(new Error("Agent 请求超时，请重试。"));
  }, CANVAS_AGENT_MAX_WAIT_MS);
  try {
    const preparedReferences = await Promise.all((input.references || []).slice(0, 16).map(async (reference, index) => {
      if (reference.kind === "text") {
        return { id: reference.id || `canvas-ref-${index + 1}`, kind: "text" as const, name: reference.name || `文本 ${index + 1}`, text: reference.text || "", ...(reference.mimeType ? { mimeType: reference.mimeType } : {}), ...(reference.nodeId ? { nodeId: reference.nodeId } : {}) };
      }
      const url = reference.url ? await canvasAgentReference({ url: reference.url, ...(reference.name ? { name: reference.name } : {}) }, index) : "";
      return { id: reference.id || `canvas-ref-${index + 1}`, kind: reference.kind || "image", name: reference.name || `参考图 ${index + 1}`, url, ...(reference.mimeType ? { mimeType: reference.mimeType } : {}), ...(reference.nodeId ? { nodeId: reference.nodeId } : {}) };
    }));
    const messages = input.messages.map((message, index, all) => ({
      ...message,
      references: index === all.length - 1
        ? preparedReferences
        : (message.references || []).map((reference) => ({ ...reference })),
      files: index === all.length - 1 ? (message.files || []).map((file) => ({
        name: file.name,
        ...(file.mimeType ? { mimeType: file.mimeType } : {}),
        ...(file.content !== undefined ? { content: file.content } : {}),
        ...(file.encoding ? { encoding: file.encoding } : {}),
        ...(file.size !== undefined ? { size: file.size } : {}),
        ...(file.artifactId ? { artifactId: file.artifactId } : {}),
        ...(file.downloadUrl ? { downloadUrl: file.downloadUrl } : {}),
      })) : [],
    }));
    try {
      controller.signal.throwIfAborted();
      if (input.managedRun) input.onManagedRunDispatch?.();
      return await requestAgent(
        {
          source: "canvas",
          ...(input.executionMode ? { executionMode: input.executionMode } : {}),
          messages,
          ...(input.memory ? { memory: input.memory } : {}),
          model: input.model || "auto",
          ...(input.reasoningEffort && input.reasoningEffort !== "auto" ? { reasoningEffort: input.reasoningEffort } : {}),
          ...(input.reasoningEffort === "max" && input.parallelReview === true ? { parallelReview: true } : {}),
          ...(input.imageModelId ? { imageModelId: input.imageModelId } : {}),
          ...(input.task ? { task: input.task } : {}),
          ...(input.durationSeconds !== undefined ? { durationSeconds: input.durationSeconds } : {}),
          webMode: input.webMode || "off",
          webSearch: input.webMode !== "off",
          references: preparedReferences,
          ...(input.deliverable ? { deliverable: input.deliverable } : {}),
          ...(input.intentReason ? { intentReason: input.intentReason } : {}),
          ...(input.creativeRoute ? { creativeRoute: input.creativeRoute } : {}),
          ...(input.intentText ? { intentText: input.intentText } : {}),
          ...(input.skillId ? { skillId: input.skillId } : {}),
          ...(input.runId ? { runId: input.runId } : {}),
          ...(input.managedRun ? { managedRun: true } : {}),
          ...(input.context ? { context: input.context } : {}),
          ...(input.projectBrief ? { projectBrief: input.projectBrief } : {}),
          ...(input.canvasDocument ? { canvasDocument: input.canvasDocument } : {}),
          ...(input.canvasTarget ? { canvasTarget: input.canvasTarget } : {}),
        },
        { signal: controller.signal, onEvent, onCommandSteps: input.onCommandSteps, onRunStatus: input.onRunStatus, onRunConnectionIssue: input.onRunConnectionIssue },
      );
    } catch (error) {
      if (input.signal?.aborted) throw input.signal.reason || error;
      if (input.managedRun) throw error;
      const pendingTaskId = String((error as { agentPending?: boolean; taskId?: unknown } | null)?.agentPending ? (error as { taskId?: unknown }).taskId || input.runId || "" : "").trim();
      const transportPending = timedOut || /Agent 流式响应不完整|连接中断|fetch failed/i.test(String((error as Error)?.message || error));
      let recoverTaskId = pendingTaskId || (transportPending ? String(input.runId || "").trim() : "");
      // A non-streaming 502 can arrive after the image tool has already
      // persisted its result. Check the media log before marking the canvas
      // node failed; text-only Agent errors keep their original behavior.
      if (!recoverTaskId && input.runId) {
        const currentLog = await getCanvasAgentGeneration(input.runId).catch(() => null);
        const isMediaLog = currentLog && currentLog.mode !== "llm" && currentLog.taskKind !== "llm";
        if (isMediaLog) {
          const images = canvasImageTaskOutputUrls(currentLog);
          if (images.length) {
            return {
              ok: true,
              message: "图片已生成。",
              images: images.map((url) => ({ url })),
              taskId: input.runId,
              pending: false,
            };
          }
          if (currentLog.status === "error") throw new Error(currentLog.error || "生图失败");
          recoverTaskId = input.runId;
        }
      }
      if (!recoverTaskId) throw error;
      const log = await waitForCanvasAgentGeneration(recoverTaskId, 30 * 60 * 1000, input.signal);
      const images = canvasImageTaskOutputUrls(log);
      if (images.length) {
        return {
          ok: true,
          message: "图片已生成。",
          images: images.map((url) => ({ url })),
          taskId: recoverTaskId,
          pending: false,
        };
      }
      if (log?.status === "error") throw new Error(log.error || "生图失败");
      const pending = new Error("任务仍在后台处理中，请勿重复提交") as Error & { generationPending?: boolean; taskId?: string };
      pending.generationPending = true;
      pending.taskId = recoverTaskId;
      throw pending;
    }
  } catch (error) {
    if (input.managedRun) throw error;
    if (timedOut || /Agent 流式响应不完整|连接中断|fetch failed/i.test(String((error as Error)?.message || error))) {
      const pending = new Error("任务仍在后台处理中，请勿重复提交") as Error & { agentPending?: boolean; taskId?: string };
      pending.agentPending = true;
      pending.taskId = input.runId;
      throw pending;
    }
    throw error;
  } finally {
    if (timeout) clearTimeout(timeout);
    input.signal?.removeEventListener("abort", abortFromCaller);
  }
}

export async function getCanvasVideoTask(id: string) {
  return request<CanvasVideoGenerateResponse>(`/api/video/tasks/${encodeURIComponent(id)}?refresh=false`);
}

export async function stopCanvasVideoTaskTracking(id: string) {
  return request<{
    task: {
      id: string;
      status: string;
      error?: string;
    };
  }>(`/api/video/tasks/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "cancel" }),
  });
}

/** Retry a failed video task through the Worker-owned lifecycle endpoint. */
export async function retryCanvasVideoTask(id: string) {
  return request<{
    task: {
      id: string;
      status: string;
      progress?: number;
      providerProgress?: number;
      providerStatus?: string;
      providerTaskId?: string;
      videoUrls?: string[];
      remoteVideoUrls?: string[];
      error?: string;
      modelId?: string;
      retryOf?: string;
    };
  }>(`/api/video/tasks/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "retry" }),
  });
}

/** Batch retries use a Worker action that validates and claims the current failed task. */
export async function retryFailedCanvasVideoTask(id: string) {
  return request<{
    task: {
      id: string;
      status: string;
      retryOf?: string;
    };
  }>(`/api/video/tasks/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "retry-failed" }),
  });
}

/** Batch upscale retries require an explicit provider rejection and a current Worker claim. */
export async function retryFailedCanvasUpscaleTask(id: string) {
  return request<{
    task: {
      id: string;
      status: string;
      retryOf?: string;
    };
  }>(`/api/upscale/tasks/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "retry-failed" }),
  });
}

/** Prefer a local archive, but never discard a provider result when archiving failed. */
export function canvasVideoTaskOutputUrl(task: {
  videoUrls?: readonly string[];
  remoteVideoUrls?: readonly string[];
}) {
  return videoTaskOutputUrl(task);
}
