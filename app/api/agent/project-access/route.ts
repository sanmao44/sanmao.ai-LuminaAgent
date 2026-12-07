import { handleAgentProjectAccessRequest } from '@/apps/api/agent-project-access-transport';

export const runtime = 'nodejs';
export const GET = handleAgentProjectAccessRequest;
export const POST = handleAgentProjectAccessRequest;
export const DELETE = handleAgentProjectAccessRequest;
