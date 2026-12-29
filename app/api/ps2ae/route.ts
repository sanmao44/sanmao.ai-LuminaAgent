import { ps2AeApplication } from '@/apps/api/ps2ae-composition';
import { browserBinding } from '@/apps/api/agent-project-access-transport';
import { isLoopbackRequest, isTrustedAppRequest } from '@/lib/auth';
import { PS2AE_ASSETS, PS2AE_DISPATCHED_HEADER, parsePs2AeImport, parsePs2AeManifest, type Ps2AeBatch, type Ps2AeReply } from '@/packages/contracts/ps2ae';
import { PS2AE_PLAN_HEADER, parsePs2AePlan } from '@/packages/contracts/ps2ae-motion';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const error = (status: number, message: string) => Response.json({ message }, { status, headers });
// An authenticated LAN user can get the scripts, never open Photoshop on the host.
const localBrowser = (request: Request) => isLoopbackRequest(request) && !!browserBinding(request);

export async function GET(request: Request) {
  if (!isTrustedAppRequest(request)) return error(401, '请先登录 SANMAO.AI。');
  const query = new URL(request.url).searchParams;
  if (!query.size) return Response.json(await ps2AeApplication.status(localBrowser(request)), { headers });
  const asset = query.get('asset');
  if (query.size !== 1 || (asset !== 'photoshop' && asset !== 'navigator' && asset !== 'importer')) return error(400, '不支持的脚本。');
  try {
    return new Response(await ps2AeApplication.script(asset), { headers: {
      ...headers, 'Content-Type': 'application/octet-stream',
      'Content-Disposition': 'attachment; filename="' + PS2AE_ASSETS[asset] + '"',
    } });
  } catch { return error(503, '缺少内置脚本，请检查 SANMAO.AI 安装文件。'); }
}

// Next can pass an empty IncomingMessage stream even for a bodyless POST.
// Reject the first data chunk rather than buffering any client-supplied file.
async function hasPayload(request: Request) {
  if (request.headers.has('content-length') && request.headers.get('content-length') !== '0') return true;
  if (!request.body) return false;
  const reader = request.body.getReader();
  try {
    const { done } = await reader.read();
    if (!done) void reader.cancel().catch(() => undefined);
    return !done;
  } finally { reader.releaseLock(); }
}

export async function POST(request: Request) {
  if (!isTrustedAppRequest(request) || !localBrowser(request)) return error(403, '请通过本机启动器打开，或使用下载脚本。');
  if (new URL(request.url).search) return error(400, '不接受路径或参数。');
  const action = request.headers.get('X-Sanmao-PS2AE');
  const ticket = request.headers.get('X-Sanmao-PS2AE-Result');
  const header = request.headers.get(PS2AE_PLAN_HEADER);
  if (header !== null && action !== 'local-files' && action !== 'launch') return error(400, '此操作不接受分层设置。');
  const prefs = request.headers.get('X-Sanmao-PS2AE-Import');
  if (action === 'send') {
    const settings = parsePs2AeImport(prefs);
    if (!ticket || ticket.length > 8192 || !settings || request.headers.has('X-Sanmao-PS2AE-Files') || await hasPayload(request)) {
      return error(400, '仅支持导入已生成的 PSD。');
    }
    // Flush the launch acknowledgement without closing the JSON response or starting a second job.
    let onDispatched: (() => void) | undefined;
    const launched = new Promise<null>(resolve => { onDispatched = () => resolve(null); });
    const result = ps2AeApplication.send(true, request.signal, ticket, settings, onDispatched);
    const reply = await Promise.race([result, launched]);
    if (!reply) return waitingForDesktop(result, 'ae');
    return Response.json(reply, { status: reply.status === 'blocked' ? 403 : reply.status === 'missing' ? 404 : 200, headers });
  }
  if (prefs !== null) return error(400, '此操作不接受 AE 导入设置。');
  if (action === 'configure') {
    if (ticket !== null || request.headers.has('X-Sanmao-PS2AE-Files') || await hasPayload(request)) {
      return error(400, '路径选择不接受文件或参数。');
    }
    try { return Response.json(await ps2AeApplication.chooseExecutable(true), { headers }); }
    catch { return error(503, '无法打开 Photoshop 路径选择框，请在本机桌面会话中重试。'); }
  }
  if (action === 'reveal') {
    if (!ticket || ticket.length > 8192 || request.headers.has('X-Sanmao-PS2AE-Files') || await hasPayload(request)) {
      return error(400, '仅支持定位已生成的 PSD。');
    }
    const reply = await ps2AeApplication.reveal(true, request.signal, ticket);
    return Response.json(reply, { status: reply.status === 'revealed' ? 200 : reply.status === 'blocked' ? 403 : 404, headers });
  }
  if (ticket !== null) return error(400, '无效的选稿参数。');
  let batch: Ps2AeBatch | undefined;
  if (action === 'local-files') {
    const files = parsePs2AeManifest(request.headers.get('X-Sanmao-PS2AE-Files'));
    if (!files || !request.body || request.headers.get('content-type') !== 'application/octet-stream'
      || request.headers.has('content-encoding') || request.headers.get('content-length') !== String(files.reduce((n, file) => n + file.size, 0))) {
      return error(400, '仅接受本机选择的 PSD 或 PSB 文件。');
    }
    batch = { files, body: request.body };
  } else if (action !== 'launch' || request.headers.has('X-Sanmao-PS2AE-Files') || await hasPayload(request)) {
    return error(400, '选稿窗口不接受文件或参数。');
  }
  const plan = parsePs2AePlan(header, batch?.files.length ?? 0);
  if (plan === null) return error(400, '分层设置或选稿范围无效。');
  const result = ps2AeApplication.launch(true, request.signal, batch, plan);
  // Fast failures retain HTTP status codes. Long Photoshop saves keep the JSON response
  // alive with legal whitespace, without background jobs or a server-side results cache.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const early = await Promise.race([result, new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 12_000); })])
    .finally(() => clearTimeout(timer));
  if (early) {
    const codes: Partial<Record<Ps2AeReply['status'], number>> = { busy: 409, invalid: 400, unavailable: 503, blocked: 403, failed: 503 };
    return Response.json(early, { status: codes[early.status] ?? 200, headers });
  }
  return waitingForDesktop(result, 'ps');
}

function waitingForDesktop(result: Promise<Ps2AeReply>, host: 'ps' | 'ae') {
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const keepAlive = () => controller.enqueue(encoder.encode(' '));
      keepAlive();
      timer = setInterval(keepAlive, 15_000);
      void result.then(reply => {
        if (timer) { controller.enqueue(encoder.encode(JSON.stringify(reply))); controller.close(); }
      }, () => { if (timer) controller.error(new Error(host === 'ae' ? '未收到 AE 回执' : 'Photoshop 未返回处理结果')); }).finally(() => clearInterval(timer));
    },
    cancel() { clearInterval(timer); timer = undefined; },
  });
  return new Response(stream, { headers: {
    ...headers, 'Content-Type': 'application/json; charset=utf-8',
    ...(host === 'ae' && { [PS2AE_DISPATCHED_HEADER]: '1', 'Cache-Control': 'private, no-store, no-transform' }),
  } });
}
