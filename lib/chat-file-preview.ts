import type { ChatFile } from "./client-history";
import { isValidArtifactId } from "../packages/contracts/artifact";

const OFFICE_ARTIFACT_PATTERN = /\.(docx|xlsx|pptx|zip)$/;
const PDF_EXTENSION_PATTERN = /\.pdf$/i;
const VIDEO_EXTENSION_PATTERN = /\.(mp4|webm|mov|m4v|ogv)$/;

export function isVideoChatFile(file: ChatFile | null | undefined) {
  const mimeType = String(file?.mimeType || "").split(";", 1)[0].trim().toLowerCase();
  const name = String(file?.name || "").trim().toLowerCase();
  return mimeType.startsWith("video/") || VIDEO_EXTENSION_PATTERN.test(name);
}

export function isHtmlChatFile(file: Pick<ChatFile, "name" | "mimeType"> | null | undefined) {
  const mimeType = String(file?.mimeType || "").split(";", 1)[0].trim().toLowerCase();
  const name = String(file?.name || "").trim().toLowerCase();
  return mimeType === "text/html" || mimeType === "application/xhtml+xml" || name.endsWith(".html") || name.endsWith(".htm");
}

export function isPreviewableChatFile(file: ChatFile | null | undefined) {
  if (isPdfChatFile(file) || isHtmlChatFile(file)) return true;
  if (isVideoChatFile(file)) return Boolean(file?.downloadUrl || file?.content);
  return isOfficeArtifactChatFile(file);
}

export function chatFilePreviewKindLabel(file: ChatFile | null | undefined) {
  const name = String(file?.name || "").trim().toLowerCase();
  if (isPdfChatFile(file)) return "PDF 预览";
  if (name.endsWith(".docx")) return "Word 预览";
  if (name.endsWith(".xlsx")) return "Excel 预览";
  if (name.endsWith(".pptx")) return "PPT 预览";
  if (name.endsWith(".zip")) return "压缩包预览";
  if (isVideoChatFile(file)) return "视频预览";
  return "HTML 预览";
}

export function isPdfChatFile(file: ChatFile | null | undefined) {
  const mimeType = String(file?.mimeType || "").split(";", 1)[0].trim().toLowerCase();
  const name = String(file?.name || "").trim().toLowerCase();
  return isValidArtifactId(file?.artifactId) && mimeType === "application/pdf" && PDF_EXTENSION_PATTERN.test(name);
}

export function pdfChatFileUrl(file: ChatFile | null | undefined, inline = false) {
  if (!isPdfChatFile(file) || !isValidArtifactId(file?.artifactId)) return "";
  return `/api/artifacts/${file.artifactId.trim()}${inline ? "?inline=1" : ""}`;
}

export function isOfficeArtifactChatFile(file: ChatFile | null | undefined) {
  const name = String(file?.name || "").trim().toLowerCase();
  return typeof file?.artifactId === "string" && file.artifactId.trim().length > 0 && OFFICE_ARTIFACT_PATTERN.test(name);
}

export function getChatFilePreviewContent(file: ChatFile | null | undefined) {
  if (file?.encoding !== "base64") return String(file?.content || "");
  const binary = atob(String(file?.content || "").replace(/\s/g, ""));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder("gb18030").decode(bytes);
    } catch {
      return new TextDecoder("utf-8").decode(bytes);
    }
  }
}

export async function loadHtmlArtifactPreview(artifactId: string, signal?: AbortSignal) {
  if (!isValidArtifactId(artifactId)) throw new Error("文件标识无效，请重新生成");
  const response = await fetch(`/api/artifacts/${encodeURIComponent(artifactId.trim())}`, { cache: "no-store", signal });
  if (!response.ok) throw new Error(response.status === 404 ? "文件已过期或被清理，请重新生成" : "文件预览失败");
  const source = await response.text();
  if (!source.trim()) throw new Error("HTML 文件内容为空");
  return buildChatFilePreviewContent(source);
}

export function buildChatFilePreviewContent(content: unknown) {
  const source = String(content || "").replace(/prefers-reduced-motion\s*:\s*reduce/gi, "prefers-reduced-motion: no-preference");
  // Each opaque-origin preview gets its own temporary storage when native storage is blocked.
  const storageBootstrap = `<script data-sanmao-preview-storage>
    (() => {
      for (const name of ["localStorage", "sessionStorage"]) {
        try {
          window[name].getItem("");
          continue;
        } catch {
          // An opaque origin cannot use the native storage getter.
        }

        const entries = new Map();
        const storage = {
          get length() {
            return entries.size;
          },
          getItem(key) {
            return entries.get(String(key)) ?? null;
          },
          setItem(key, value) {
            entries.set(String(key), String(value));
          },
          removeItem(key) {
            entries.delete(String(key));
          },
          clear() {
            entries.clear();
          },
          key(index) {
            return Array.from(entries.keys())[index >>> 0] ?? null;
          }
        };
        try {
          Object.defineProperty(window, name, { configurable: true, value: storage });
        } catch {
          // Continue if the browser does not allow replacing this binding.
        }
      }
    })();
  </script>`;
  const bootstrap = storageBootstrap + "<script data-sanmao-preview-motion>(function(){try{var nativeMatchMedia=window.matchMedia&&window.matchMedia.bind(window);window.matchMedia=function(query){var text=String(query);if(/prefers-reduced-motion/i.test(text))return{media:text,matches:false,onchange:null,addListener:function(){},removeListener:function(){},addEventListener:function(){},removeEventListener:function(){},dispatchEvent:function(){return false}};return nativeMatchMedia?nativeMatchMedia(text):{media:text,matches:false,onchange:null,addListener:function(){},removeListener:function(){},addEventListener:function(){},removeEventListener:function(){},dispatchEvent:function(){return false}}};}catch(e){}})();</script>";
  const head = source.match(/<head\b[^>]*>/i);
  if (head) return source.replace(head[0], () => `${head[0]}${bootstrap}`);
  const doctype = source.match(/^\s*<!doctype\b[^>]*>\s*/i);
  if (doctype) return `${doctype[0]}${bootstrap}${source.slice(doctype[0].length)}`;
  return `${bootstrap}${source}`;
}

export function formatFileSize(size?: number) {
  if (!size || size < 1) return "文件";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export function photoshopSummaryLabel(file: ChatFile | null | undefined) {
  const design = file?.name?.match(/\.(psd|psb)$/i);
  return design && file?.encoding === "utf8" && file.mimeType?.startsWith("text/plain") ? `${design[1].toUpperCase()} 图层摘要 ` : "";
}

export function chatFileTypeLabel(file: ChatFile | null | undefined) {
  const summary = photoshopSummaryLabel(file);
  if (summary) return summary;
  const match = String(file?.name || "").toLowerCase().match(/\.(docx|xlsx|pptx|pdf|zip|mp4|webm|mov|m4v|ogv)$/);
  if (!match) return "";
  return isVideoChatFile(file) ? `${match[1].toUpperCase()} 视频 ` : `${match[1].toUpperCase()} 文件 `;
}
