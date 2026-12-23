import { TEXT_FILE_MAX_PER_CALL, type ArtifactDescriptor } from '../contracts/artifact';
import type { AgentGeneratedFile } from '../contracts/agent';
import type { CanvasPatch } from '../contracts/canvas';
import type { ChatMessage } from '../contracts/chat';
import { isVideoDownloadBrowserSession, type VideoDownloadBrowserSession } from '../contracts/video-download';

export type NativeCapabilityResult = {
  message: ChatMessage;
  files?: Array<{ name: string; size: number; [key: string]: unknown }>;
  canvasPatch?: CanvasPatch;
};

export type FileDownloadCapabilityInput = NativeCapabilityInput & {
  fileDownload?: (input: { url: string; filename?: string; signal: AbortSignal; onProgress?: (message: string) => void }) => Promise<{
    artifact: ArtifactDescriptor;
    sourceUrl: string;
    sha256: string;
    contentType: string;
  }>;
  deliverDownloadedFile?: (file: AgentGeneratedFile) => Promise<AgentGeneratedFile>;
};

const VIDEO_DOWNLOAD_AUTO_BROWSER_SESSIONS: VideoDownloadBrowserSession[] = [
  'default',
  'chrome',
  'edge',
  'firefox',
];

function needsAutomaticBrowserRecovery(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || '');
  return /\b(?:HTTP(?: Error)?|status(?: code)?)\s*[:：]?\s*(?:401|403)\b/i.test(message);
}

type NativeCapabilityInput = {
  callId?: string;
  args: Record<string, unknown>;
  signal: AbortSignal;
  normalizeGeneratedFile?: (raw: unknown, index: number) => AgentGeneratedFile | null;
  canvasDocument?: unknown;
  parseToolArguments?: (raw?: string) => unknown;
  validateCanvasPatch?: (document: unknown, patch: CanvasPatch) => { ok: true } | { ok: false; error: string; operationIndex?: number };
  runId?: string;
  onProgress?: (line: string) => void;
  videoDownload?: (input: { url: string; outputDirectory: string; format?: 'best' | 'bestvideo+bestaudio/best'; cookiesFromBrowser?: VideoDownloadBrowserSession; signal: AbortSignal; onProgress?: (line: string) => void }) => Promise<{ filePath: string; bytes: number }>;
  deliverVideoToProject?: (input: { file: AgentGeneratedFile; sourcePath: string; sourceRoot: string }) => Promise<AgentGeneratedFile>;
  videoStoragePath?: string;
};

const toolMessage = (callId: string | undefined, payload: unknown): ChatMessage => ({
  role: 'tool',
  tool_call_id: callId,
  content: JSON.stringify(payload),
});

function videoFileName(filePath: string) {
  const normalized = filePath.replaceAll('\\', '/');
  return normalized.slice(normalized.lastIndexOf('/') + 1);
}

function videoMimeType(name: string) {
  const lower = name.toLowerCase();
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.ogv')) return 'video/ogg';
  return 'video/mp4';
}

export function executeFileCapability(input: NativeCapabilityInput): { message: ChatMessage; files?: AgentGeneratedFile[] } {
  const entries = Array.isArray(input.args.files) ? input.args.files : [input.args];
  const fail = (error: string) => ({ message: toolMessage(input.callId, { ok: false, error }) });
  if (!entries.length) return fail('没有收到有效的文件内容');
  if (entries.length > TEXT_FILE_MAX_PER_CALL) return fail(`一次最多交付 ${TEXT_FILE_MAX_PER_CALL} 个文本文件，请分批生成`);
  const files: AgentGeneratedFile[] = [];
  for (const [index, entry] of entries.entries()) {
    const file = input.normalizeGeneratedFile?.(entry, index);
    if (!file) return fail(`第 ${index + 1} 个文件的内容无效、不完整或超出上限，未交付部分文件`);
    files.push(file);
  }
  return { message: toolMessage(input.callId, { ok: true, count: files.length, files: files.map((file) => ({ name: file.name, size: file.size })) }), files };
}

/** Execute a bounded public file download and persist it as an artifact. */
export async function executeFileDownloadCapability(input: FileDownloadCapabilityInput): Promise<NativeCapabilityResult & { files?: AgentGeneratedFile[] }> {
  const url = String(input.args.url || '').trim();
  if (!url || !input.fileDownload) return { message: toolMessage(input.callId, { ok: false, error: '当前未配置可用的文件下载器' }) };
  try {
    const result = await input.fileDownload({
      url,
      ...(typeof input.args.filename === 'string' && input.args.filename.trim() ? { filename: input.args.filename.trim() } : {}),
      signal: input.signal,
      onProgress: (message) => input.onProgress?.(message),
    });
    const file: AgentGeneratedFile = {
      name: result.artifact.name,
      mimeType: result.artifact.mimeType,
      size: result.artifact.size,
      artifactId: result.artifact.id,
      downloadUrl: result.artifact.downloadUrl,
    };
    const delivered = input.deliverDownloadedFile ? await input.deliverDownloadedFile(file) : file;
    return {
      message: toolMessage(input.callId, {
        ok: true,
        file: delivered,
        sourceUrl: result.sourceUrl,
        sha256: result.sha256,
        contentType: result.contentType,
        ...(delivered.projectSaved && delivered.projectFileName ? { savedToProject: delivered.projectFileName } : {}),
        ...(delivered.projectSaveError ? { projectSaveError: delivered.projectSaveError } : {}),
      }),
      files: [delivered],
    };
  } catch (error) {
    if (input.signal.aborted) throw input.signal.reason || error;
    return { message: toolMessage(input.callId, { ok: false, error: error instanceof Error ? error.message : String(error) }) };
  }
}

export function executeCanvasCapability(input: NativeCapabilityInput): NativeCapabilityResult {
  if (!input.canvasDocument || !input.parseToolArguments || !input.validateCanvasPatch) {
    return { message: toolMessage(input.callId, { ok: false, error: '当前请求没有可用的画布上下文' }) };
  }
  const patch = input.parseToolArguments() as CanvasPatch;
  const validation = input.validateCanvasPatch(input.canvasDocument, patch);
  if (!validation.ok) {
    return { message: toolMessage(input.callId, { ok: false, error: validation.error, operationIndex: validation.operationIndex }) };
  }
  const accepted = { ...patch, runId: input.runId || patch.runId } satisfies CanvasPatch;
  return {
    message: toolMessage(input.callId, { ok: true, patch: accepted, summary: `已生成${accepted.operations.length} 个画布操作，等待客户端应用` }),
    canvasPatch: accepted,
  };
}

/** Execute the local video downloader and return a stable storage URL. */
export async function executeVideoDownloadCapability(input: NativeCapabilityInput): Promise<NativeCapabilityResult> {
  const url = String(input.args.url || '').trim();
  if (!url || !input.videoDownload || !input.videoStoragePath) {
    return { message: toolMessage(input.callId, { ok: false, error: '当前未配置可用的视频下载器或视频存储目录' }) };
  }
  try {
    const format = input.args.format === 'best' || input.args.format === 'bestvideo+bestaudio/best' ? input.args.format : undefined;
    const browserValue = input.args.cookiesFromBrowser;
    if (browserValue !== undefined && !isVideoDownloadBrowserSession(browserValue)) {
      return { message: toolMessage(input.callId, { ok: false, error: 'Unsupported browser session for video download.' }) };
    }
    const download = (cookiesFromBrowser?: VideoDownloadBrowserSession) => input.videoDownload?.({
      url,
      outputDirectory: input.videoStoragePath as string,
      ...(format ? { format } : {}),
      ...(cookiesFromBrowser ? { cookiesFromBrowser } : {}),
      signal: input.signal,
      onProgress: (line) => input.onProgress?.(line),
    });
    let result: { filePath: string; bytes: number } | undefined;
    try {
      result = await download(browserValue);
    } catch (error) {
      if (browserValue !== undefined || !needsAutomaticBrowserRecovery(error)) throw error;
      let lastError = error;
      const attempted = new Set<VideoDownloadBrowserSession>();
      for (const browser of VIDEO_DOWNLOAD_AUTO_BROWSER_SESSIONS) {
        if (attempted.has(browser)) continue;
        attempted.add(browser);
        input.onProgress?.(`HTTP 403/401，正在自动尝试 ${browser} 浏览器登录态…`);
        try {
          result = await download(browser);
          lastError = undefined;
          break;
        } catch (retryError) {
          if (input.signal.aborted) throw input.signal.reason || retryError;
          lastError = retryError;
        }
      }
      if (!result) {
        const detail = lastError instanceof Error ? lastError.message : String(lastError || error);
        throw new Error(`视频站点拒绝访问；已自动尝试本机浏览器登录态，仍未完成下载。${detail}`);
      }
    }
    if (!result) throw new Error('视频下载未返回文件结果。');
    const completedResult = result;
    const name = videoFileName(completedResult.filePath);
    const downloadUrl = `/api/storage/video?name=${encodeURIComponent(name)}`;
    const file: AgentGeneratedFile = {
      name, size: completedResult.bytes, downloadUrl, mimeType: videoMimeType(name),
    };
    const delivered: AgentGeneratedFile = input.deliverVideoToProject
      ? await input.deliverVideoToProject({ file, sourcePath: result.filePath, sourceRoot: input.videoStoragePath })
      : file;
    return {
      message: toolMessage(input.callId, {
        ok: true,
        url: downloadUrl,
        name,
        bytes: completedResult.bytes,
        sourceUrl: url,
        ...(delivered.projectSaved && delivered.projectFileName ? { savedToProject: delivered.projectFileName } : {}),
        ...(delivered.projectSaveError ? { projectSaveError: delivered.projectSaveError } : {}),
      }),
      files: [{ ...delivered, url: downloadUrl, sourceUrl: url }],
    };
  } catch (error) {
    if (input.signal.aborted) throw input.signal.reason || error;
    return { message: toolMessage(input.callId, { ok: false, error: error instanceof Error ? error.message : String(error) }) };
  }
}
