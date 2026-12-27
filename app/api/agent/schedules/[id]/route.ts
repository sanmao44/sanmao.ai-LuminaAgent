import { handleAgentScheduleChangeRequest } from '@/apps/api/agent-schedule-transport';

export const runtime = 'nodejs';

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handleAgentScheduleChangeRequest(request, id);
}
