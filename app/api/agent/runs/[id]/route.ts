import { isAdminRequest, isTrustedAppRequest } from '@/lib/auth';
import { beginRuntimeRequest } from '@/lib/runtime-operation';
import { RESUME_TIMEOUT_MS, resumeAgentRun } from '@/lib/agent/resume';
import { approvedHyperframesExecutor } from '@/apps/api/agent-local-command';
import { runHyperframes } from '@/lib/agent/hyperframes';
import type { AgentCommandStep, AgentCommandStepListener } from '@/packages/contracts/local-command';

export const runtime = 'nodejs';

function decode(value: string) {
  try { return decodeURIComponent(value); } catch { return value; }
}

/**
 * 待到确认操作的续跑（任务书 §15）。
 *
 * 请求体只认 action。审批调用参数和单次文件撤销内容均由服务端记录决定。
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!isTrustedAppRequest(request)) return Response.json({ error: '非法请求来源。' }, { status: 403 });
  const body = await request.json().catch(() => ({}));
  let release: (() => Promise<void>) | null = null;
  try {
    release = await beginRuntimeRequest('agent');
  } catch {
    // 正在更新或维护时不开新的外部执行。
    return Response.json({ error: '应用正在更新或维护，请稍后再试。', retryable: true }, { status: 409 });
  }
  const { id } = await context.params;
  const controller = new AbortController();
  const signal = AbortSignal.any([request.signal, controller.signal, AbortSignal.timeout(RESUME_TIMEOUT_MS)]);
  const steps = new Map<string, AgentCommandStep>();
  async function run(onStep?: AgentCommandStepListener) {
    try {
      const outcome = await resumeAgentRun({
        id: decode(id),
        action: (body as { action?: unknown })?.action,
        allowLocalProjectTypecheck: true,
        allowLocalProjectCommand: true,
        signal,
        ...(isAdminRequest(request) ? { executeHyperframes: approvedHyperframesExecutor(runHyperframes) } : {}),
        onCommandStep: (step) => { steps.set(step.id, step); onStep?.(step); },
      });
      return { status: outcome.status, body: { ...outcome.body, ...(steps.size ? { commandSteps: [...steps.values()] } : {}) } };
    } catch {
      return { status: 502, body: { error: '未能核对续跑结果，请先检查实际输出。' } };
    } finally {
      await release?.().catch(() => undefined);
    }
  }
  if (request.headers.get('accept')?.includes('text/event-stream')) {
    const encoder = new TextEncoder();
    let disconnected = false;
    const stream = new ReadableStream<Uint8Array>({
      start(writer) {
        const send = (event: Record<string, unknown>) => {
          if (disconnected) return;
          try { writer.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`)); }
          catch { disconnected = true; controller.abort(); }
        };
        void run((commandStep) => send({ type: 'command_step', commandStep })).then((outcome) => {
          if (disconnected) return;
          send({ type: 'final', ...outcome.body, resumeStatus: outcome.status });
          if (!disconnected) writer.close();
        });
      },
      cancel() {
        disconnected = true;
        controller.abort();
      },
    });
    return new Response(stream, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' } });
  }
  const outcome = await run();
  return Response.json(outcome.body, { status: outcome.status });
}
