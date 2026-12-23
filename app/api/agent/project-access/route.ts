import { handleAgentProjectAccessRequest } from '@/apps/api/agent-project-access-transport';

export const runtime = 'nodejs';
const handle = (request: Request) => handleAgentProjectAccessRequest(request);
export const GET = handle;
export const POST = handle;
export const DELETE = handle;
