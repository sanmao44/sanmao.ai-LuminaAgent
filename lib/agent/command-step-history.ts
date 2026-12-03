import type { AgentCommandStep } from '@/packages/contracts/local-command';

const states = new Set(['running', 'succeeded', 'failed', 'timed_out', 'cancelled', 'unknown']);

export function readCommandSteps(value: unknown): AgentCommandStep[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 12).flatMap((raw: unknown) => {
    if (!raw || typeof raw !== 'object') return [];
    const step = raw as Partial<AgentCommandStep>;
    if (typeof step.id !== 'string' || typeof step.label !== 'string' || typeof step.directory !== 'string'
      || typeof step.executable !== 'string' || !Array.isArray(step.args) || !step.args.every((arg) => typeof arg === 'string')
      || !step.state || !states.has(step.state)) return [];
    return [{
      id: step.id.slice(0, 160), label: step.label.slice(0, 120), directory: step.directory.slice(0, 640),
      executable: step.executable.slice(0, 120), args: step.args.slice(0, 16).map((arg: string) => arg.slice(0, 320)),
      state: step.state === 'running' ? 'unknown' as const : step.state,
      exitCode: typeof step.exitCode === 'number' && Number.isInteger(step.exitCode) ? step.exitCode : null,
      durationMs: typeof step.durationMs === 'number' && Number.isFinite(step.durationMs) ? Math.max(0, step.durationMs) : 0,
      stdout: typeof step.stdout === 'string' ? step.stdout.slice(0, 4_000) : '',
      stderr: typeof step.stderr === 'string' ? step.stderr.slice(0, 4_000) : '',
      outputTruncated: step.outputTruncated === true,
      ...(typeof step.error === 'string' ? { error: step.error.slice(0, 320) } : {}),
    }];
  });
}
