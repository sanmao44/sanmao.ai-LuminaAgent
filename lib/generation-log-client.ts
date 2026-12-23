import type { GenerationLog } from "@/lib/generation-log";

export type GenerationLogListResult = {
  logs: GenerationLog[];
  total?: number;
  offset?: number;
  limit?: number;
  hasMore?: boolean;
};
export type GenerationLogResult = { log: GenerationLog | null };
export type GenerationLogCleanupResult = { removedLogs?: number; deletedImages?: number; preservedImages?: number; dryRun?: boolean };

async function readJson<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((data as { error?: string }).error || "\u751f\u6210\u65e5\u5fd7\u8bf7\u6c42\u5931\u8d25");
  return data as T;
}

export async function listGenerationLogs(limit = 200): Promise<GenerationLog[]> {
  return (await listGenerationLogsPage(limit)).logs;
}

export async function listGenerationLogsPage(limit = 200, offset = 0): Promise<GenerationLogListResult> {
  const offsetQuery = offset > 0 ? `&offset=${encodeURIComponent(String(offset))}` : "";
  const response = await fetch(`/api/generation-logs?limit=${encodeURIComponent(String(limit))}${offsetQuery}`, { cache: "no-store" });
  const data = await readJson<GenerationLogListResult>(response);
  return { ...data, logs: Array.isArray(data.logs) ? data.logs : [] };
}

export async function getGenerationLog(taskId: string, signal?: AbortSignal): Promise<GenerationLog | null> {
  const response = await fetch(`/api/generation-logs?taskId=${encodeURIComponent(taskId)}`, {
    cache: "no-store",
    ...(signal ? { signal } : {}),
  });
  const data = await readJson<GenerationLogResult>(response);
  return data.log || null;
}

export async function cleanupGenerationLogs(days?: number, deleteImages = false): Promise<GenerationLogCleanupResult> {
  const response = await fetch("/api/generation-logs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ days, deleteImages }),
  });
  return readJson<GenerationLogCleanupResult>(response);
}

export async function previewGenerationLogCleanup(days?: number, deleteImages = false): Promise<GenerationLogCleanupResult> {
  const response = await fetch("/api/generation-logs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ days, deleteImages, dryRun: true }),
  });
  return readJson<GenerationLogCleanupResult>(response);
}
