import type { AgentGeneratedFile } from '@/packages/contracts/agent';

/** Restore bounded file metadata so Canvas deliverables remain available after refresh. */
export function readCanvasAgentDockFiles(value: unknown): AgentGeneratedFile[] {
  if (!Array.isArray(value)) return [];
  return (value as AgentGeneratedFile[])
    .filter((file) => Boolean(file) && typeof file === 'object' && String(file.name || '').trim())
    .map((file) => ({
      name: String(file.name || '').trim(),
      mimeType: String(file.mimeType || 'application/octet-stream'),
      size: Number.isFinite(Number(file.size)) && Number(file.size) > 0 ? Math.round(Number(file.size)) : 0,
      ...(typeof file.content === 'string' ? { content: file.content } : {}),
      ...(file.encoding === 'base64' ? { encoding: 'base64' as const } : {}),
      ...(String(file.artifactId || '').trim() ? { artifactId: String(file.artifactId).trim() } : {}),
      ...(String(file.downloadUrl || '').trim() ? { downloadUrl: String(file.downloadUrl).trim() } : {}),
      ...(file.streamDownload === true ? { streamDownload: true } : {}),
    }))
    .slice(0, 8);
}

/** Direct delivery links are limited to authenticated same-origin API routes. */
export function canvasAgentDockDeliveryUrl(file: AgentGeneratedFile): string | undefined {
  const value = String(file.downloadUrl || (file.artifactId ? `/api/artifacts/${encodeURIComponent(file.artifactId)}` : '')).trim();
  if (!value.startsWith('/') || value.startsWith('//')) return undefined;
  try {
    const url = new URL(value, 'https://sanmao.invalid');
    if (url.origin !== 'https://sanmao.invalid' || !url.pathname.startsWith('/api/')) return undefined;
    return `${url.pathname}${url.search}`;
  } catch {
    return undefined;
  }
}
