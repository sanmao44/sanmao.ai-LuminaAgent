import { randomUUID } from 'node:crypto';
import { requestedProjectCheck } from '@/packages/agent-core/project-retest';
import type { ProjectRetest, ProjectRetestPort, ProjectRetestStamp } from '@/packages/contracts/agent-project-retest';
import type { AgentProjectTerminalPort } from '@/packages/contracts/project-terminal';
import { executeProjectTerminalCapability } from '@/packages/tool-runtime/project-terminal-capability';
import type { AgentManagedExecutionControl } from './agent-assistant-runs';
import { applicationJson } from './agent-application-contract';

/** Per-invocation evidence. An eligible pair is exactly one failed user-named
 * check followed by one confirmed repair, with no intervening tool calls. */
export function trackProjectRetest(port: ProjectRetestPort, directory: string, userText: unknown, execution: AgentManagedExecutionControl) {
  let first: (ProjectRetestStamp & { script: string; callId: string }) | undefined;
  let attempts = 0;
  const stamp = async (script: string) => {
    try {
      if (!execution.signal.aborted && await port.authorize(directory)) return await port.fingerprint(directory, script, execution.signal);
    } catch { /* An optional recovery proof must never prevent a normal check. */ }
    return null;
  };
  return {
    async beforeTool(name: string, callId: string | undefined, raw: unknown) {
      if (++attempts !== 1 || !callId || name !== 'project_terminal') return;
      let command: unknown;
      try { command = JSON.parse(String(raw)).command; } catch { return; }
      const script = requestedProjectCheck(userText, command);
      if (!script) return;
      const original = await stamp(script);
      if (original) first = { ...original, script, callId };
    },
    save: async (summary: Parameters<NonNullable<AgentManagedExecutionControl['saveVerificationSummary']>>[0], repairCallId: string, failedCheckId?: string) => {
      let pending: ProjectRetest | undefined;
      if (first && attempts === 2 && first.callId === failedCheckId && repairCallId !== first.callId) {
        const after = await stamp(first.script);
        if (after && after.scriptSha256 === first.scriptSha256 && after.projectSha256 !== first.projectSha256) {
          pending = { ...after, script: first.script, directory, repairCallId };
        }
      }
      await execution.saveVerificationSummary?.(summary, repairCallId, pending);
    },
  };
}

/** No chat/model fallback and no arbitrary command reconstruction. The sandbox
 * validates the directory again, has no network, and can write only to its temp. */
export async function runProjectRetest(proof: ProjectRetest, execution: AgentManagedExecutionControl,
  port: ProjectRetestPort, terminal: AgentProjectTerminalPort) {
  const { directory, script } = proof;
  const { signal } = execution;
  const fail = (message: string) => applicationJson({ ok: true, message, deliverable: 'TEXT', resultState: 'partial', verificationGap: 'retest' });
  const matches = async () => {
    signal.throwIfAborted();
    try {
      if (!await port.authorize(directory)) return false;
      const now = await port.fingerprint(directory, script, signal);
      return now?.projectSha256 === proof.projectSha256 && now?.scriptSha256 === proof.scriptSha256 && await port.authorize(directory);
    } catch { signal.throwIfAborted(); return false; }
  };
  const command = `node ${script}`;
  const id = randomUUID();
  const toolName = 'project_terminal';
  const checkpoint = { toolName, toolCallId: id, replay: 'manual' as const };
  await execution.checkpoint({ checkpoint: { ...checkpoint, phase: 'before_tool', outcome: 'unknown' } });
  if (!/^(?:check|verify|validate)\.[cm]?js$/u.test(script) || !await matches()) {
    await execution.checkpoint({ checkpoint: { ...checkpoint, phase: 'after_tool', outcome: 'not_started' } });
    return fail('项目内容、检查脚本或授权已变化，未执行复测，也没有重做修复。');
  }
  signal.throwIfAborted();
  const { result } = await executeProjectTerminalCapability({
    call: { id, function: { name: toolName, arguments: JSON.stringify({ command }) } },
    args: { command }, directory, port: terminal, signal, readOnly: true,
    receipt: { id, onStep: (step) => execution.recordCommandStep?.(step) },
  });
  signal.throwIfAborted();
  const passed = result.ok && 'exitCode' in result && result.exitCode === 0 && await matches();
  await execution.checkpoint({ completedToolCall: passed, checkpoint: {
    ...checkpoint, phase: 'after_tool', outcome: passed ? 'completed' : 'failed',
  } });
  await execution.saveVerificationSummary?.({
    passed: passed ? ['verify'] : [], pending: passed ? [] : ['verify'], pendingReadbacks: 0, verifiedReadbacks: 0,
    pendingRetests: passed ? 0 : 1, unconfirmed: !('exitCode' in result) || result.exitCode === null,
  }, id);
  if (!passed) return fail('原检查没有通过，或复测前后项目内容无法核对。已保留修复，未重复写入。');
  return applicationJson({ ok: true, message: `已保留项目修复，并在只读沙箱重新运行 ${command}，退出码为 0。此次验收仅覆盖该检查脚本。`, deliverable: 'TEXT' });
}
