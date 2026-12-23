import type { AgentProjectTerminalResult, ProjectTerminalObservation, ProjectToolAvailability } from '../contracts/project-terminal';

const projectToolNames: (keyof ProjectToolAvailability)[] = ['ffmpeg', 'ffprobe', 'pandoc', 'soffice'];

export const markers = ['package.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'tsconfig.json',
  'pyproject.toml', 'requirements.txt', 'go.mod', 'Cargo.toml', 'pom.xml', 'build.gradle', 'src', 'tests', 'test', 'app', 'node_modules'];
export const scripts = ['test', 'check', 'typecheck', 'type-check', 'lint', 'build', 'verify', 'validate', 'start', 'dev', 'test:unit', 'test:e2e'];

const list = /^(?:ls(?: -1)?|Get-ChildItem -Name)(?: (?:\.|\.\/|\.\\))?$/iu;
const manifest = /^(?:cat|Get-Content(?: -Raw)?) (?:\.[\\/])?package\.json(?: -Raw)?$/iu;
const version = /^(?:node|npm|pnpm|yarn|bun|python3?|git|cargo|tsc)(?:\.cmd|\.exe)? --version$/iu;
const test = /^(?:(?:npm|pnpm|yarn|bun)(?:\.cmd|\.exe)?\s+(?:run\s+)?test(?:[:.][\w-]+)*|node(?:\.exe)?\s+--test)(?:\s+[\w./\\-]+)*$/iu;

export function readOnlyProjectObservation(command: string, probe?: string) {
  return command === probe || list.test(command) || manifest.test(command) || version.test(command);
}

/** Treat stdout as untrusted data even for the platform-generated probe. */
export function projectObservation(result: Pick<AgentProjectTerminalResult, 'stdout' | 'exitCode' | 'outputTruncated'> & {
  command?: string; error?: string; cancelled?: boolean; timedOut?: boolean;
}, probe?: string): ProjectTerminalObservation | undefined {
  const command = result.command?.trim();
  if (!command || result.exitCode !== 0 || result.outputTruncated || result.cancelled || result.timedOut || result.error
    || result.stdout.length > 262144) return;
  const text = result.stdout.trim();
  if (command === probe || manifest.test(command)) {
    try {
      const data: unknown = JSON.parse(text);
      if (!data || typeof data !== 'object' || Array.isArray(data)) return;
      const value = data as Record<string, unknown>;
      const names = value.scripts;
      const files = value.markers;
      if (command === probe) {
        if (!Array.isArray(names) || !Array.isArray(files)) return;
        const reported = value.tools && typeof value.tools === 'object' && !Array.isArray(value.tools)
          ? value.tools as Record<string, unknown> : undefined;
        const toolStatus: ProjectToolAvailability = {};
        for (const name of projectToolNames) {
          if (typeof reported?.[name] === 'boolean') toolStatus[name] = reported[name];
        }
        return { markers: markers.filter(key => files.includes(key)), scripts: scripts.filter(key => names.includes(key)),
          ...(Object.keys(toolStatus).length ? { tools: toolStatus } : {}) };
      }
      if (names && typeof names === 'object' && !Array.isArray(names)) {
        return { scripts: scripts.filter(key => typeof (names as Record<string, unknown>)[key] === 'string') };
      }
    } catch { /* Invalid or partial JSON cannot establish script availability. */ }
  } else if (list.test(command)) {
    const files = new Set(text.split(/\r?\n/u));
    return { markers: markers.filter(key => files.has(key)) };
  } else if (version.test(command)) {
    const value = /^(?:(?:git version|Python|Version) )?v?(\d{1,4}\.\d{1,4}\.\d{1,5})(?:\.windows\.\d{1,4})?$/iu.exec(text)?.[1];
    if (value) return { version: value };
  } else if (test.test(command)) {
    const counts = [...text.matchAll(/^(?:#|ℹ) (tests|pass|fail) (\d{1,7})\s*$/gmu)];
    const { tests: total, pass: passed, fail: failed } = Object.fromEntries(counts.map(([, name, number]) => [name, Number(number)]));
    if (counts.length === 3 && passed + failed <= total) return { tests: { total, passed, failed } };
  }
}
