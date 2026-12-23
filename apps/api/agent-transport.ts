import { isTrustedAppRequest } from '@/lib/auth';
import { normalizeAgentRunId } from '@/lib/agent/progress';
import { startAgentAssistantRun, readAgentAssistantRun, controlAgentAssistantRun, resumeInterruptedAgentAssistantRun, submitAgentAssistantRunGuidance } from '@/apps/api/agent-entrypoint';
import { runComposedAgentApplication } from '@/apps/api/agent-entrypoint';
import { readAgentHttpInput } from '@/apps/api/agent-http-contract';
import type { AgentApplicationOutput } from '@/apps/api/agent-application-contract';
import { runComposedAgentApplication as runAgent, steerAgentAssistantRun } from '@/apps/api/agent-entrypoint';
import { assistantRunOwner, browserBinding, projectGrantForTurn } from './agent-project-access-transport';


export async function handleAgentHttpRequest(request: Request): Promise<Response> {
  if (!isTrustedAppRequest(request)) return Response.json({ error: '需要管理员登录。' }, { status: 401 });
  const input = await readAgentHttpInput(request);
  if (input.body.managedRun !== true) return serializeAgentApplicationOutput(await runComposedAgentApplication(input));
  const runId = normalizeAgentRunId(input.body.runId);
  if (!runId) return Response.json({ error: '任务编号无效。' }, { status: 400 });
  let currentProjectGrant = projectGrantForTurn(request);
  let device = browserBinding(request) ?? undefined;
  const run = await startAgentAssistantRun(input, runId, assistantRunOwner(request), (runInput, execution) => {
    const grant = currentProjectGrant;
    // In-memory guidance gets a different invocation; it cannot inherit this grant.
    const localDevice = device;
    device = undefined;
    currentProjectGrant = undefined;
    return runAgent({ ...runInput, signal: execution.signal, execution, localDevice, currentProjectGrant: grant });
  });
  return Response.json(run, { status: 202, headers: { 'Cache-Control': 'no-store' } });
}

export async function handleAgentAssistantRunExecutionRequest(request: Request, rawId: string): Promise<Response> {
  if (!isTrustedAppRequest(request)) return Response.json({ error: '需要管理员登录。' }, { status: 401 });
  const runId = normalizeAgentRunId(rawId);
  if (!runId) return Response.json({ error: '任务编号无效。' }, { status: 400 });
  const owner = assistantRunOwner(request);
  if (request.method === 'GET') {
    const run = await readAgentAssistantRun(owner, runId);
    return run ? Response.json(run, { headers: { 'Cache-Control': 'no-store' } }) : Response.json({ error: '找不到这个任务。' }, { status: 404 });
  }
  const parsed: unknown = await request.json().catch(() => null);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return Response.json({ error: '请求内容无效。' }, { status: 400 });
  }
  const body = parsed as { action?: unknown };
  if (body.action !== 'pause' && body.action !== 'resume' && body.action !== 'resume_interrupted' && body.action !== 'resume_mcp_job' && body.action !== 'cancel') return Response.json({ error: '任务操作无效。' }, { status: 400 });
  if (body.action === 'resume_interrupted' || body.action === 'resume_mcp_job') {
    const outcome = await resumeInterruptedAgentAssistantRun(owner, runId, (runInput, execution) =>
      runAgent({ ...runInput, signal: execution.signal, execution }), body.action === 'resume_mcp_job' ? 'auto_job_only' : 'manual');
    if (!outcome.ok) return Response.json({ error: outcome.error }, { status: outcome.status, headers: { 'Cache-Control': 'no-store' } });
    return Response.json(outcome.reply, { status: 202, headers: { 'Cache-Control': 'no-store' } });
  }
  const run = await controlAgentAssistantRun(owner, runId, body.action);
  return run ? Response.json(run, { headers: { 'Cache-Control': 'no-store' } }) : Response.json({ error: '找不到这个任务。' }, { status: 404 });
}

export async function handleAgentAssistantRunGuidanceRequest(request: Request, rawId: string): Promise<Response> {
  if (!isTrustedAppRequest(request)) return Response.json({ error: '需要管理员登录。' }, { status: 401 });
  const runId = normalizeAgentRunId(rawId);
  if (!runId) return Response.json({ error: '任务编号无效。' }, { status: 400 });
  const parsed: unknown = await request.json().catch(() => null);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return Response.json({ error: '请求内容无效。' }, { status: 400 });
  }
  const body = parsed as { kind?: unknown; itemId?: unknown; questionId?: unknown; text?: unknown; message?: unknown };
  const text = typeof body.text === 'string' ? body.text : typeof body.message === 'string' ? body.message : '';
  const outcome = body.kind === 'steer'
    ? await steerAgentAssistantRun(assistantRunOwner(request), runId, typeof body.itemId === 'string' ? body.itemId : '', text)
    : await submitAgentAssistantRunGuidance(
    assistantRunOwner(request),
    runId,
    typeof body.questionId === 'string' ? body.questionId : '',
    text,
    (runInput, execution) => runAgent({ ...runInput, signal: execution.signal, execution }),
  );
  if (!outcome.ok) return Response.json({ error: outcome.error }, { status: outcome.status, headers: { 'Cache-Control': 'no-store' } });
  return Response.json(outcome.reply, { status: 202, headers: { 'Cache-Control': 'no-store' } });
}

export function serializeAgentApplicationOutput(output: AgentApplicationOutput): Response {
  if (output.kind === 'stream') {
    return new Response(output.body, {
      status: output.status,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', ...output.headers },
    });
  }
  return Response.json(output.body, { status: output.status });
}
