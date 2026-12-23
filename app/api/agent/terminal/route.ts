import { handleAgentTerminalRequest } from '@/apps/api/agent-terminal-transport';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  return handleAgentTerminalRequest(request);
}

export async function POST(request: Request) {
  return handleAgentTerminalRequest(request);
}
