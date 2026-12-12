import type { AgentCommandStep } from '@/packages/contracts/local-command';

const states = new Set(['running', 'succeeded', 'failed', 'timed_out', 'cancelled', 'unknown']);
const MAX_STORED_COMMAND_ARGUMENT_CHARS = 2_048;
const MAX_STORED_OUTPUT_CHARS = 4_000;

/** A non-zero exit is a settled local run, unlike an unconfirmed outcome. */
export function hasProjectCommandExit(value: unknown): boolean {
  const steps = readCommandSteps(value);
  return steps.length > 0 && steps.every((step) => (step.state === 'succeeded' || step.state === 'failed') && step.exitCode !== null);
}

export function readCommandSteps(value: unknown, live = false): AgentCommandStep[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 24).flatMap((raw: unknown) => {
    if (!raw || typeof raw !== 'object') return [];
    const step = raw as Partial<AgentCommandStep>;
    if (typeof step.id !== 'string' || typeof step.label !== 'string' || typeof step.directory !== 'string'
      || typeof step.executable !== 'string' || !Array.isArray(step.args) || !step.args.every((arg) => typeof arg === 'string')
      || !step.state || !states.has(step.state)) return [];
    const stdout = typeof step.stdout === 'string' ? step.stdout : '';
    const stderr = typeof step.stderr === 'string' ? step.stderr : '';
    return [{
      id: step.id.slice(0, 160), label: step.label.slice(0, 120), directory: step.directory.slice(0, 640),
      ...(step.kind === 'file' ? { kind: 'file' as const } : {}),
      ...(typeof step.agentRunId === 'string' && /^[A-Za-z0-9_-]{6,64}$/u.test(step.agentRunId) ? { agentRunId: step.agentRunId } : {}),
      executable: step.executable.slice(0, 120), args: step.args.slice(0, 16).map((arg: string) => arg.slice(0, MAX_STORED_COMMAND_ARGUMENT_CHARS)),
      state: step.state === 'running' && !live ? 'unknown' as const : step.state,
      exitCode: typeof step.exitCode === 'number' && Number.isInteger(step.exitCode) ? step.exitCode : null,
      durationMs: typeof step.durationMs === 'number' && Number.isFinite(step.durationMs) ? Math.max(0, step.durationMs) : 0,
      stdout: stdout.slice(0, MAX_STORED_OUTPUT_CHARS),
      stderr: stderr.slice(0, MAX_STORED_OUTPUT_CHARS),
      outputTruncated: step.outputTruncated === true || stdout.length > MAX_STORED_OUTPUT_CHARS || stderr.length > MAX_STORED_OUTPUT_CHARS,
      ...(typeof step.error === 'string' ? { error: step.error.slice(0, 320) } : {}),
    }];
  });
}
