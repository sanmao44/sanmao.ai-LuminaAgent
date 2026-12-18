import { readApproval } from '@/lib/agent/approval';
import { resumeAgentRun, type AgentResumeOutcome } from '@/lib/agent/resume';
import { localDevicePort } from '@/lib/agent/local-device';
import { runHyperframes } from '@/lib/agent/hyperframes';
import type { LocalDeviceBinding, LocalDevicePort } from '@/packages/contracts/local-device';
import type { AgentExecutionStep, AgentExecutionStepListener } from '@/packages/contracts/agent-execution-step';
import { beginAssistantApproval } from './agent-assistant-runs';
import { approvedHyperframesExecutor } from './agent-local-command';
import { executeDeviceInstall } from './agent-local-device';
import { createAgentRuntimeObserver } from './agent-composition';

/** Keep the existing single-use claim. Bind its continuation to the same durable run before it can execute. */
export async function resumeAssistantApproval(input: {
  id: string; action: unknown; owner: string; local: LocalDeviceBinding | null; admin: boolean;
  signal: AbortSignal; onStep?: AgentExecutionStepListener;
}, device: LocalDevicePort = localDevicePort): Promise<AgentResumeOutcome> {
  const { action, id, owner, local, signal } = input;
  const record = action === 'approve' || action === 'reject' ? readApproval(id) : null;
  const install = record?.pending.find(call => call.deviceInstall)?.deviceInstall;
  if (install && (!record?.assistantRunId || !local || local.origin !== install.binding?.origin || local.owner !== install.binding.owner)) {
    return { status: 403, body: { error: '请回到发起操作的本机窗口确认。' } };
  }
  const settle = record?.assistantRunId ? await beginAssistantApproval(owner, record.assistantRunId, id) : null;
  if (record?.assistantRunId && !settle) return { status: 409, body: { error: '本次操作已处理、已过期或不属于当前任务，请核对原任务。' } };
  const steps = new Map<string, AgentExecutionStep>();
  const onStep: AgentExecutionStepListener = step => { steps.set(step.id, step); input.onStep?.(step); };
  let outcome: AgentResumeOutcome;
  try {
    outcome = await resumeAgentRun({
      id, action, signal, allowLocalProjectTypecheck: true, allowLocalProjectCommand: true, allowLocalProjectTerminal: true,
      ...(input.admin ? { executeHyperframes: approvedHyperframesExecutor(runHyperframes) } : {}),
      onCommandStep: onStep, onJobAccepted: settle?.saveMcpJob,
      executeDeviceInstall: async (claimed, decision) => {
        const [pending] = claimed.pending;
        if (!settle || !local || claimed.assistantRunId !== record?.assistantRunId || claimed.pending.length !== 1
          || !pending.deviceInstall || pending.toolId !== 'native:device_install' || pending.name !== 'device_install') {
          return { status: 403, body: { error: '安装确认无效，未执行。' } };
        }
        if (decision === 'reject') return { status: 200, body: { ok: true, rejected: true, message: '已取消安装，未执行。' } };
        return { status: 200, body: await executeDeviceInstall(pending.deviceInstall, {
          binding: local, port: device, signal: AbortSignal.any([signal, AbortSignal.timeout(420_000)]),
          observer: createAgentRuntimeObserver(), onStep,
        }) };
      },
    });
  } catch {
    outcome = { status: 502, body: { error: '未能核对续跑结果，请先检查实际输出。', consumed: true } };
  }
  const commandSteps = [...steps.values()];
  const run = await settle?.(outcome.status, outcome.body, commandSteps, outcome.verifiedJobRead);
  return { status: outcome.status, body: { ...outcome.body, ...(run?.mcpJobAvailable ? { agentRunStatus: run } : {}), ...(steps.size ? { commandSteps } : {}) } };
}
