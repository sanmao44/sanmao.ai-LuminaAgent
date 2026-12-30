import { createHash } from 'node:crypto';
import { isAuthorizedHostRequest, isLoopbackRequest, networkMode } from '@/lib/auth';
import { isLocalLifecycleEnabled } from '@/lib/local-lifecycle';
import { addPickedLocalProject, eligibleLocalProjects, grantLocalProjectAccess, listLocalProjectDirectories, listLocalProjectWriteDirectories, readLocalProjectGrant, removeLocalProjectDirectory, revokeLocalProjectAccess, setLocalProjectWriteAccess } from '@/lib/agent/project-access';
import { pickFolder } from '@/lib/mcp/pick-folder';
import { closeStdioServer } from '@/lib/mcp/stdio';
import { clearMcpToolCache } from '@/lib/mcp/tools';
import { samePath } from '@/lib/mcp/filesystem-roots';
import { AGENT_PROJECT_GRANT_HEADER, AGENT_PROJECT_GRANT_TTL_MS, isAgentProjectDirectory, isAgentProjectGrantRevision, type AgentProjectAccessRequest, type AgentProjectAccessState, type AgentProjectGrant, type AgentProjectPickResult } from '@/packages/contracts/project-command';

const cookieName = 'sanmao_project_access';
const noStore = { 'Cache-Control': 'no-store' };
const cookiesFor = (request: Request) => (request.headers.get('cookie') || '').split(';');
const isGrantCookie = (cookie: string) => cookie.trimStart().startsWith(`${cookieName}=`);

export function assistantRunOwner(request: Request) {
  // Rotating the project authorization must not orphan existing runs or bypass their idempotency.
  const cookies = cookiesFor(request).filter((cookie) => !isGrantCookie(cookie)).join(';').trim();
  return createHash('sha256').update(cookies || 'local-loopback-session').digest('hex');
}

export function browserBinding(request: Request) {
  try {
    const mode = networkMode();
    const loopback = isLoopbackRequest(request);
    // Local mode is enabled by the host launcher. In LAN mode, every authenticated
    // same-origin admin browser may bind local project and device access.
    const hostExecutionEnabled = mode === 'local'
      ? isLocalLifecycleEnabled()
      : mode === 'lan';
    if (!hostExecutionEnabled || !isAuthorizedHostRequest(request) || (mode === 'local' && !loopback)
      || request.headers.get('sec-fetch-site') !== 'same-origin') return null;
    const url = new URL(request.url);
    const host = request.headers.get('host') || url.host;
    const forwardedHost = request.headers.get('x-forwarded-host');
    const forwardedAddress = request.headers.get('x-forwarded-for');
    if ((forwardedHost && forwardedHost.toLowerCase() !== host.toLowerCase())
      || (forwardedAddress && (mode === 'local' || loopback)
        && !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(forwardedAddress.toLowerCase()))) return null;
    const browserOrigin = new URL(`${url.protocol}//${host}`);
    if (browserOrigin.host !== host.toLowerCase() || browserOrigin.port !== url.port
      || ['0.0.0.0', '::', '[::]'].includes(browserOrigin.hostname)
      || (mode === 'local' && !['localhost', '127.0.0.1', '[::1]'].includes(browserOrigin.hostname))) return null;
    const origin = request.headers.get('origin');
    if ((origin && origin !== browserOrigin.origin) || (request.method !== 'GET' && !origin)) return null;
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

function projectAccessState(grant: AgentProjectGrant | null): AgentProjectAccessState {
  const projects = listLocalProjectDirectories();
  return { available: true, projects, commandProjects: eligibleLocalProjects(projects), writeProjects: listLocalProjectWriteDirectories(projects), grant };
}

export async function handleAgentProjectAccessRequest(request: Request, chooseFolder = pickFolder) {
  const binding = browserBinding(request);
  if (!binding) return request.method === 'GET'
    ? Response.json({ available: false, projects: [], commandProjects: [], writeProjects: [], grant: null } satisfies AgentProjectAccessState, { headers: noStore })
    : Response.json({ error: '请在主机本机或已登录的局域网页面更改项目授权。' }, { status: 403, headers: noStore });
  const token = grantToken(request);
  if (request.method === 'GET') {
    const grant = await readLocalProjectGrant(binding, token);
    return Response.json(projectAccessState(grant), { headers: noStore });
  }
  if (request.method === 'DELETE') {
    await revokeLocalProjectAccess(binding, token);
    return Response.json(projectAccessState(null),
      { headers: { ...noStore, 'Set-Cookie': grantCookie(request, '') } });
  }
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return Response.json({ error: '项目授权请求必须使用 JSON。' }, { status: 400, headers: noStore });
  }
  const input = await request.json().catch(() => null) as (AgentProjectAccessRequest & { action?: unknown; directory?: unknown; write?: unknown }) | null;
  if (input?.action === 'write') {
    if (!isAgentProjectDirectory(input.directory) || typeof input.write !== 'boolean' || !setLocalProjectWriteAccess(input.directory, input.write)) {
      return Response.json({ error: '写入权限只能设置到当前已授权的具体项目目录。' }, { status: 400, headers: noStore });
    }
    const grant = await readLocalProjectGrant(binding, token);
    return Response.json(projectAccessState(grant), { headers: noStore });
  }
  if (input?.action === 'remove') {
    if (!isAgentProjectDirectory(input.directory)) {
      return Response.json({ error: '请选择要从项目列表移除的已授权目录。' }, { status: 400, headers: noStore });
    }
    const currentGrant = await readLocalProjectGrant(binding, token);
    if (!removeLocalProjectDirectory(input.directory)) {
      return Response.json({ error: '该目录已不在授权项目列表中，请刷新后重试。' }, { status: 400, headers: noStore });
    }
    const removingGrantedProject = currentGrant?.directory && samePath(currentGrant.directory, input.directory);
    if (removingGrantedProject) await revokeLocalProjectAccess(binding, token);
    closeStdioServer('filesystem');
    clearMcpToolCache('filesystem');
    const headers = removingGrantedProject
      ? { ...noStore, 'Set-Cookie': grantCookie(request, '') }
      : noStore;
    return Response.json(projectAccessState(removingGrantedProject ? null : currentGrant), { headers });
  }
  if (input?.action === 'pick') {
    let picked: Awaited<ReturnType<typeof pickFolder>>;
    try { picked = await chooseFolder(); }
    catch { return Response.json({ error: '未能打开系统文件夹选择器，请重试。' }, { status: 503, headers: noStore }); }
    if (request.signal.aborted) return new Response(null, { status: 400, headers: noStore });
    let directory: string | null = null;
    try { if (picked.path) directory = addPickedLocalProject(picked.path); }
    catch { return Response.json({ error: '无法添加此目录。请选择可访问的具体文件夹，或检查本地文件授权是否已满。' }, { status: 400, headers: noStore }); }
    const access = projectAccessState(await readLocalProjectGrant(binding, token));
    return Response.json({ directory, access } satisfies AgentProjectPickResult, { headers: noStore });
  }
  const directory = input && 'directory' in input ? input.directory : undefined;
  const granted = isAgentProjectDirectory(directory)
    ? await grantLocalProjectAccess(binding, directory) : null;
  if (!granted) return Response.json({ error: '所选目录不是当前已授权的可信项目。' }, { status: 400, headers: noStore });
  return Response.json(projectAccessState(granted.grant),
    { headers: { ...noStore, 'Set-Cookie': grantCookie(request, granted.token) } });
}
