import { isTrustedAppRequest } from '@/lib/auth';
import { assistantRunOwner } from './agent-project-access-transport';
import { changeAgentSchedule, createAgentSchedule, deleteAgentSchedule, listAgentSchedules, retryAgentSchedule, editAgentSchedule, readAgentScheduleOccurrence, runAgentScheduleNow } from './agent-schedule-composition';

const noStore = { 'Cache-Control': 'no-store' };

export async function handleAgentSchedulesRequest(request: Request) {
  if (!isTrustedAppRequest(request)) return Response.json({ error: '需要管理员登录。' }, { status: 401, headers: noStore });
  const owner = assistantRunOwner(request);
  if (request.method === 'GET') {
    try { return Response.json(await listAgentSchedules(owner), { headers: noStore }); }
    catch { return Response.json({ error: '暂时无法读取定时任务。' }, { status: 503, headers: noStore }); }
  }
  if (request.method !== 'POST') return Response.json({ error: '不支持的请求。' }, { status: 405, headers: noStore });
  const body: unknown = await request.json().catch(() => null);
  try {
    const schedule = await createAgentSchedule(owner, body);
    return schedule
      ? Response.json(schedule, { status: 201, headers: noStore })
      : Response.json({ error: '定时任务请求编号与其他会话冲突。' }, { status: 409, headers: noStore });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : '定时任务内容无效。' }, { status: 400, headers: noStore });
  }
}

export async function handleAgentScheduleOccurrenceRequest(request: Request, id: string) {
  if (!isTrustedAppRequest(request)) return Response.json({ error: '需要管理员登录。' }, { status: 401, headers: noStore });
  const runId = new URL(request.url).searchParams.get('runId')?.trim();
  if (!runId || runId.length > 200) return Response.json({ error: '运行记录编号无效。' }, { status: 400, headers: noStore });
  try {
    const reply = await readAgentScheduleOccurrence(assistantRunOwner(request), id, runId);
    return reply ? Response.json(reply, { headers: noStore })
      : Response.json({ error: '运行记录已过期或不存在。' }, { status: 404, headers: noStore });
  } catch {
    return Response.json({ error: '暂时无法读取完整结果。' }, { status: 503, headers: noStore });
  }
}

export async function handleAgentScheduleChangeRequest(request: Request, id: string) {
  if (!isTrustedAppRequest(request)) return Response.json({ error: '需要管理员登录。' }, { status: 401, headers: noStore });
  const parsed: unknown = await request.json().catch(() => null);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return Response.json({ error: '请求内容无效。' }, { status: 400, headers: noStore });
  }
  const action = (parsed as Record<string, unknown>).action;
  if (action === 'edit' || action === 'runNow' || action === 'delete') {
    const { expectedUpdatedAt, definition, requestId } = parsed as Record<string, unknown>;
    if (typeof expectedUpdatedAt !== 'string' || !expectedUpdatedAt || (action === 'runNow' && typeof requestId !== 'string')) {
      return Response.json({ error: '缺少计划版本或请求编号。' }, { status: 400, headers: noStore });
    }
    try {
      const owner = assistantRunOwner(request);
      if (action === 'delete') {
        const deleted = await deleteAgentSchedule(owner, id, expectedUpdatedAt);
        return deleted
          ? new Response(null, { status: 204, headers: noStore })
          : Response.json({ error: '只能删除已取消或已结束、且没有运行中任务的计划，请刷新后重试。' }, { status: 409, headers: noStore });
      }
      const schedule = action === 'edit' ? await editAgentSchedule(owner, id, expectedUpdatedAt, definition)
        : await runAgentScheduleNow(owner, id, expectedUpdatedAt, String(requestId));
      return schedule ? Response.json(schedule, { headers: noStore })
        : Response.json({ error: '计划已变化或仍有任务在执行。请刷新后重试。' }, { status: 409, headers: noStore });
    } catch (error) {
      return Response.json({ error: error instanceof Error ? error.message : '请检查任务设置。' }, { status: 400, headers: noStore });
    }
  }
  if (action === 'retry') {
    const runId = (parsed as Record<string, unknown>).runId;
    if (typeof runId !== 'string' || !runId.trim() || runId.length > 512) {
      return Response.json({ error: '运行记录编号无效。' }, { status: 400, headers: noStore });
    }
    try {
      const schedule = await retryAgentSchedule(assistantRunOwner(request), id, runId.trim());
      return schedule ? Response.json(schedule, { headers: noStore })
        : Response.json({ error: '这条失败记录已变化，或计划当前无法重跑；请刷新后重试。' }, { status: 409, headers: noStore });
    } catch {
      return Response.json({ error: '定时任务重跑失败。' }, { status: 503, headers: noStore });
    }
  }
  if (action !== 'pause' && action !== 'resume' && action !== 'cancel') {
    return Response.json({ error: '计划操作无效。' }, { status: 400, headers: noStore });
  }
  try {
    const schedule = await changeAgentSchedule(assistantRunOwner(request), id, action);
    return schedule ? Response.json(schedule, { headers: noStore })
      : Response.json({ error: '找不到可操作的定时任务。' }, { status: 404, headers: noStore });
  } catch {
    return Response.json({ error: '定时任务操作失败。' }, { status: 503, headers: noStore });
  }
}
