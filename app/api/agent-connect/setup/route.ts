import { isAuthorizedHostRequest } from '@/lib/auth';
import path from 'node:path';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  if (!isAuthorizedHostRequest(request)) {
    return Response.json({ error: '请在主机本机或已登录的局域网页面配置智能体接入。' }, { status: 403 });
  }

  const requestUrl = new URL(request.url);
  const hostHeader = request.headers.get('x-forwarded-host') || request.headers.get('host') || '';
  const hostPort = hostHeader.match(/:(\d+)$/)?.[1];
  const port = Number(requestUrl.port || hostPort || 3210);
  const projectRoot = process.cwd();
  const serverPath = path.resolve(projectRoot, 'scripts', 'sanmao-agent-mcp-server.mjs');
  const skillPath = path.resolve(projectRoot, 'skills', 'sanmao-media', 'SKILL.md');

  return Response.json({
    command: process.execPath,
    args: [serverPath],
    skillPath,
    port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : 3210,
    appVersion: process.env.npm_package_version || 'unknown',
    transport: 'stdio',
    defaultPorts: { start: 3210, end: 3220 },
  }, {
    headers: { 'Cache-Control': 'no-store' },
  });
}
