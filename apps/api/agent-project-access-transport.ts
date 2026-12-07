import { createHash } from 'node:crypto';
import { isAdminRequest, isLoopbackRequest, networkMode } from '@/lib/auth';
import { isLocalLifecycleEnabled } from '@/lib/local-lifecycle';
import { eligibleLocalProjects, grantLocalProjectAccess, readLocalProjectGrant, revokeLocalProjectAccess } from '@/lib/agent/project-access';
import { AGENT_PROJECT_GRANT_HEADER, AGENT_PROJECT_GRANT_TTL_MS, isAgentProjectGrantRevision, type AgentProjectAccessState } from '@/packages/contracts/project-command';

const cookieName = 'sanmao_project_access';
const noStore = { 'Cache-Control': 'no-store' };
const cookiesFor = (request: Request) => (request.headers.get('cookie') || '').split(';');
const isGrantCookie = (cookie: string) => cookie.trimStart().startsWith(`${cookieName}=`);

export function assistantRunOwner(request: Request) {
  // Rotating the project authorization must not orphan existing runs or bypass their idempotency.
  const cookies = cookiesFor(request).filter((cookie) => !isGrantCookie(cookie)).join(';').trim();
  return createHash('sha256').update(cookies || 'local-loopback-session').digest('hex');
}

function browserBinding(request: Request) {
  try {
    // The local launchers opt in and bind to loopback. A default HTTP/LAN
    // deployment must not grant execution merely because Host says localhost.
    if (networkMode() !== 'local' || !isLocalLifecycleEnabled() || !isLoopbackRequest(request) || !isAdminRequest(request)
      || request.headers.get('sec-fetch-site') !== 'same-origin') return null;
    const url = new URL(request.url);
    const host = request.headers.get('host') || url.host;
    const forwardedHost = request.headers.get('x-forwarded-host');
    const forwardedAddress = request.headers.get('x-forwarded-for');
    if ((forwardedHost && forwardedHost.toLowerCase() !== host.toLowerCase())
      || (forwardedAddress && !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(forwardedAddress.toLowerCase()))) return null;
    const browserOrigin = new URL(`${url.protocol}//${host}`);
    if (browserOrigin.host !== host.toLowerCase() || browserOrigin.port !== url.port
      || !['localhost', '127.0.0.1', '[::1]'].includes(browserOrigin.hostname)) return null;
    if (request.method !== 'GET' && request.headers.get('origin') !== browserOrigin.origin) return null;
    return { origin: browserOrigin.origin, owner: assistantRunOwner(request) };
  } catch { return null; }
}

function grantToken(request: Request) {
  return cookiesFor(request).find(isGrantCookie)?.trim().slice(cookieName.length + 1) || '';
}

function grantCookie(request: Request, token: string) {
  const secure = new URL(request.url).protocol === 'https:';
  return `${cookieName}=${token}; Path=/api/agent; HttpOnly; SameSite=Strict; Max-Age=${token ? AGENT_PROJECT_GRANT_TTL_MS / 1000 : 0}${secure ? '; Secure' : ''}`;
}

export function projectGrantForTurn(request: Request) {
  const revision = request.headers.get(AGENT_PROJECT_GRANT_HEADER);
  if (!isAgentProjectGrantRevision(revision)) return undefined;
  const binding = browserBinding(request);
  const token = grantToken(request);
  if (!binding || !token) return undefined;
  // Do not put either the grant or its revision into the request body or a recovery snapshot.
  return () => readLocalProjectGrant(binding, token, revision).catch(() => null);
}

export async function handleAgentProjectAccessRequest(request: Request) {
  const binding = browserBinding(request);
  if (!binding) return request.method === 'GET'
    ? Response.json({ available: false, projects: [], grant: null } satisfies AgentProjectAccessState, { headers: noStore })
    : Response.json({ error: '只允许在本机同源页面更改项目授权。' }, { status: 403, headers: noStore });
  const token = grantToken(request);
  if (request.method === 'GET') {
    const grant = await readLocalProjectGrant(binding, token);
    return Response.json({ available: true, projects: eligibleLocalProjects(), grant } satisfies AgentProjectAccessState, { headers: noStore });
  }
  if (request.method === 'DELETE') {
    await revokeLocalProjectAccess(binding, token);
    return Response.json({ available: true, projects: eligibleLocalProjects(), grant: null } satisfies AgentProjectAccessState,
      { headers: { ...noStore, 'Set-Cookie': grantCookie(request, '') } });
  }
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return Response.json({ error: '项目授权请求必须使用 JSON。' }, { status: 400, headers: noStore });
  }
  const input = await request.json().catch(() => null) as { directory?: unknown } | null;
  const granted = typeof input?.directory === 'string' && input.directory.length <= 640
    ? await grantLocalProjectAccess(binding, input.directory) : null;
  if (!granted) return Response.json({ error: '所选目录不是当前已授权的可信项目。' }, { status: 400, headers: noStore });
  return Response.json({ available: true, projects: eligibleLocalProjects(), grant: granted.grant } satisfies AgentProjectAccessState,
    { headers: { ...noStore, 'Set-Cookie': grantCookie(request, granted.token) } });
}
