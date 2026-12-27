import { handleAgentSchedulesRequest } from '@/apps/api/agent-schedule-transport';

export const runtime = 'nodejs';
const handle = (request: Request) => handleAgentSchedulesRequest(request);
export const GET = handle;
export const POST = handle;
