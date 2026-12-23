import type {
  AgentProjectTerminalJobSnapshot,
  AgentProjectTerminalJobsPort,
  AgentProjectTerminalJobOutputRead,
  AgentProjectTerminalPort,
} from '../contracts/project-terminal';
import type { ChatMessage } from '../contracts/chat';
import type { ToolRuntimeCall } from './runtime';
import { projectTerminalDiagnostics } from './project-terminal-diagnostics';

const toolMessage = (callId: string | undefined, payload: unknown): ChatMessage => ({
  role: 'tool',
  tool_call_id: callId,
  content: JSON.stringify(payload),
});

function visibleJob(job: AgentProjectTerminalJobSnapshot, terminal?: AgentProjectTerminalPort, output?: AgentProjectTerminalJobOutputRead) {
  const completed = ['succeeded', 'failed', 'timed_out', 'cancelled', 'unknown'].includes(job.state);
  const result = job.result;
  return {
    jobId: job.id,
    command: job.command,
    state: job.state,
    version: job.version,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    ...(job.durable !== undefined ? { durable: job.durable } : {}),
    ...(job.detached ? { detached: true } : {}),
    completed,
    ...(job.step ? {
      outputTruncated: job.step.outputTruncated,
    } : {}),
    ...(output ? {
      output: output.chunks,
      nextOutputOffset: output.next,
      outputLossy: output.lossy || output.chunks.some((chunk) => chunk.gapBefore === true),
    } : {}),
    ...(result ? projectTerminalDiagnostics(result, terminal?.observationCommand) : {}),
    ...(!result && job.error ? { error: job.error } : {}),
  };
}

function response(input: { call: ToolRuntimeCall; result: Record<string, unknown> }) {
  return { message: toolMessage(input.call.id, input.result), result: input.result };
}

export async function executeProjectTerminalJobsCapability(input: {
  call: ToolRuntimeCall;
  args: Record<string, unknown>;
  signal: AbortSignal;
  owner?: string | null;
  directory?: string;
  terminal?: AgentProjectTerminalPort;
  jobs?: AgentProjectTerminalJobsPort;
}) {
  const action = typeof input.args.action === 'string' ? input.args.action : '';
  if (!['list', 'read', 'wait'].includes(action)) {
    return response({ call: input.call, result: { ok: false, error: '后台任务操作无效。', errorCode: 'INVALID_JOB_ACTION' } });
  }
  if (!input.owner || !input.directory || !input.terminal || !input.jobs) {
    return response({ call: input.call, result: { ok: false, error: '没有可读取的本轮后台终端任务。', errorCode: 'PROJECT_JOB_UNAVAILABLE' } });
  }
  const selected = input.terminal.validateDirectory(input.directory, input.terminal.listAuthorizedRoots());
  if (!selected.ok || selected.directory !== input.directory) {
    return response({ call: input.call, result: { ok: false, error: '当前项目授权已失效；没有读取任务记录。', errorCode: 'PROJECT_PATH_REJECTED' } });
  }

  if (action === 'list') {
    return response({
      call: input.call,
      result: {
        ok: true,
        jobs: (await input.jobs.list({ owner: input.owner, directory: input.directory, terminal: input.terminal }))
          .map((job) => visibleJob(job, input.terminal)),
      },
    });
  }

  const jobId = typeof input.args.job_id === 'string' ? input.args.job_id : '';
  if (!jobId || jobId.length > 64) {
    return response({ call: input.call, result: { ok: false, error: '后台任务 ID 无效。', errorCode: 'INVALID_JOB_ID' } });
  }
  let job = await input.jobs.read({ owner: input.owner, jobId, directory: input.directory, terminal: input.terminal });
  if (!job) {
    return response({ call: input.call, result: { ok: false, error: '任务不存在、已过期或不属于当前 AgentRun。', errorCode: 'PROJECT_JOB_NOT_FOUND' } });
  }
  const requestedOutputOffset = input.args.output_offset === undefined ? 0 : input.args.output_offset;
  if (!Number.isSafeInteger(requestedOutputOffset) || (requestedOutputOffset as number) < 0) {
    return response({ call: input.call, result: { ok: false, error: '输出游标无效；请传入上次 nextOutputOffset 返回的非负整数。', errorCode: 'INVALID_OUTPUT_OFFSET' } });
  }
  if (action === 'wait') {
    const requestedWait = typeof input.args.wait_ms === 'number' && Number.isFinite(input.args.wait_ms)
      ? input.args.wait_ms : 30_000;
    const requestedVersion = typeof input.args.after_version === 'number' && Number.isSafeInteger(input.args.after_version)
      ? input.args.after_version : job.version;
    const waited = await input.jobs.wait({
      owner: input.owner,
      jobId,
      directory: input.directory,
      afterVersion: requestedVersion,
      timeoutMs: Math.max(0, Math.min(30_000, requestedWait)),
      signal: input.signal,
      terminal: input.terminal,
    });
    if (!waited) {
      return response({ call: input.call, result: { ok: false, error: '任务在等待期间已过期；不能确认其执行状态。', errorCode: 'PROJECT_JOB_NOT_FOUND' } });
    }
    job = waited;
  }
  const output = await input.jobs.readOutput({
    owner: input.owner,
    jobId,
    directory: input.directory,
    from: requestedOutputOffset as number,
  });
  if (!output) {
    return response({ call: input.call, result: { ok: false, error: '任务输出在读取期间已过期。', errorCode: 'PROJECT_JOB_NOT_FOUND' } });
  }
  return response({
    call: input.call,
    result: { ok: true, job: visibleJob(job, input.terminal, output) },
  });
}

export async function executeProjectTerminalJobCancelCapability(input: {
  call: ToolRuntimeCall;
  args: Record<string, unknown>;
  owner?: string | null;
  directory?: string;
  terminal?: AgentProjectTerminalPort;
  jobs?: AgentProjectTerminalJobsPort;
}) {
  const jobId = typeof input.args.job_id === 'string' ? input.args.job_id : '';
  if (!jobId || jobId.length > 64) {
    return response({ call: input.call, result: { ok: false, error: '后台任务 ID 无效。', errorCode: 'INVALID_JOB_ID' } });
  }
  if (!input.owner || !input.directory || !input.terminal || !input.jobs) {
    return response({ call: input.call, result: { ok: false, error: '没有可停止的本轮后台终端任务。', errorCode: 'PROJECT_JOB_UNAVAILABLE' } });
  }
  const selected = input.terminal.validateDirectory(input.directory, input.terminal.listAuthorizedRoots());
  if (!selected.ok || selected.directory !== input.directory) {
    return response({ call: input.call, result: { ok: false, error: '当前项目授权已失效；没有停止任务。', errorCode: 'PROJECT_PATH_REJECTED' } });
  }
  const job = await input.jobs.cancel({ owner: input.owner, jobId, directory: input.directory });
  if (!job) {
    return response({ call: input.call, result: { ok: false, error: '任务不存在、已过期或不属于当前 AgentRun。', errorCode: 'PROJECT_JOB_NOT_FOUND' } });
  }
  return response({
    call: input.call,
    result: {
      ok: job.state === 'cancelled',
      job: visibleJob(job, input.terminal),
      ...(job.state !== 'cancelled' ? { error: '沙箱没有确认任务已经停止，当前状态不能报告为已取消。' } : {}),
    },
  });
}

export async function executeProjectTerminalJobDetachCapability(input: {
  call: ToolRuntimeCall;
  args: Record<string, unknown>;
  owner?: string | null;
  directory?: string;
  terminal?: AgentProjectTerminalPort;
  jobs?: AgentProjectTerminalJobsPort;
}) {
  const jobId = typeof input.args.job_id === 'string' ? input.args.job_id : '';
  const readinessEvidence = typeof input.args.readiness_evidence === 'string' ? input.args.readiness_evidence : '';
  if (!jobId || jobId.length > 64) {
    return response({ call: input.call, result: { ok: false, error: '后台任务 ID 无效。', errorCode: 'INVALID_JOB_ID' } });
  }
  if (!input.owner || !input.directory || !input.terminal || !input.jobs) {
    return response({ call: input.call, result: { ok: false, error: '没有可脱离本轮的后台终端任务。', errorCode: 'PROJECT_JOB_UNAVAILABLE' } });
  }
  const selected = input.terminal.validateDirectory(input.directory, input.terminal.listAuthorizedRoots());
  if (!selected.ok || selected.directory !== input.directory) {
    return response({ call: input.call, result: { ok: false, error: '当前项目授权已失效；任务没有脱离本轮。', errorCode: 'PROJECT_PATH_REJECTED' } });
  }
  try {
    const job = await input.jobs.detach({ owner: input.owner, jobId, directory: input.directory, readinessEvidence });
    if (!job) {
      return response({ call: input.call, result: { ok: false, error: '任务不存在、已过期或不属于当前 AgentRun。', errorCode: 'PROJECT_JOB_NOT_FOUND' } });
    }
    return response({
      call: input.call,
      result: {
        ok: job.state === 'running' && job.detached === true,
        job: visibleJob(job, input.terminal),
        ...(job.state !== 'running' || job.detached !== true
          ? { error: '只有就绪证据已核对且仍在运行的服务才能脱离本轮。', errorCode: 'PROJECT_JOB_NOT_READY' }
          : {}),
      },
    });
  } catch (error) {
    return response({
      call: input.call,
      result: {
        ok: false,
        error: error instanceof Error ? error.message : '任务没有脱离本轮。',
        errorCode: 'PROJECT_JOB_DETACH_REJECTED',
      },
    });
  }
}
