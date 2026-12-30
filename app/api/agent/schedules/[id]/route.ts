import { handleAgentScheduleChangeRequest, handleAgentScheduleOccurrenceRequest } from '@/apps/api/agent-schedule-transport';

export const runtime = 'nodejs';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleAgentScheduleOccurrenceRequest(request, (await context.params).id);
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handleAgentScheduleChangeRequest(request, id);
}
