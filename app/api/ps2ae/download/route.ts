import { ps2AeApplication } from '@/apps/api/ps2ae-composition';
import { browserBinding } from '@/apps/api/agent-project-access-transport';
import { isLoopbackRequest, isTrustedAppRequest } from '@/lib/auth';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const localBrowser = (request: Request) => isLoopbackRequest(request) && !!browserBinding(request);
const error = (status: number, message: string) => Response.json({ message }, { status, headers });

function contentDisposition(filename: string) {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\;]/g, '_').trim() || 'Photoshop-output.psd';
  const encoded = encodeURIComponent(filename).replace(/[!'()*]/g, character =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export async function GET(request: Request) {
  if (!isTrustedAppRequest(request)) return error(401, '请先登录 SANMAO.AI。');
  if (!localBrowser(request)) return error(403, 'PSD 成品只能从本机下载。');
  const query = new URL(request.url).searchParams;
  const tickets = query.getAll('ticket');
  if (query.size !== 1 || tickets.length !== 1 || !tickets[0] || tickets[0].length > 8192) {
    return error(400, '无效的 PSD 下载凭证。');
  }
  const output = await ps2AeApplication.download(true, tickets[0]);
  if (!output) return error(404, 'PSD 已移动、删除或下载凭证已失效。');
  return new Response(output.body, {
    headers: {
      ...headers,
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(output.size),
      'Content-Disposition': contentDisposition(output.name),
    },
  });
}
