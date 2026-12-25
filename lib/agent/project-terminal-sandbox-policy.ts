import { lstatSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

const SAFE_ENVIRONMENT_KEYS = [
  'NODE_ENV', 'PATH', 'PATHEXT', 'ComSpec', 'SystemRoot', 'WINDIR', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
  'HOME', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL', 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME',
] as const;

export function projectTerminalEnvironment(source: NodeJS.ProcessEnv, tempDirectory: string): Record<string, string> {
  const environment = Object.fromEntries(SAFE_ENVIRONMENT_KEYS.flatMap((key) => {
    const value = source[key];
    return value === undefined ? [] : [[key, value]];
  }));
  environment.TEMP = tempDirectory;
  environment.TMP = tempDirectory;
  environment.TMPDIR = tempDirectory;
  return environment;
}

export function canonicalProjectTerminalDirectory(candidate: string): string | undefined {
  if (!path.isAbsolute(candidate)) return undefined;
  if (process.platform === 'win32' && !/^[a-z]:[\\/]/iu.test(candidate)) return undefined;
  try {
    const canonical = realpathSync.native(path.resolve(candidate));
    return statSync(canonical).isDirectory() ? canonical : undefined;
  } catch {
    return undefined;
  }
}

export function nonSymlinkProjectTerminalDirectory(candidate: string): string | undefined {
  if (!path.isAbsolute(candidate)) return undefined;
  if (process.platform === 'win32' && !/^[a-z]:[\\/]/iu.test(candidate)) return undefined;
  try {
    const metadata = lstatSync(path.resolve(candidate));
    return metadata.isDirectory() && !metadata.isSymbolicLink()
      ? canonicalProjectTerminalDirectory(candidate)
      : undefined;
  } catch { return undefined; }
}

export function projectTerminalPathInside(target: string, parent: string): boolean {
  const relative = path.relative(parent, target);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

export function projectTerminalPathsOverlap(first: string, second: string): boolean {
  return projectTerminalPathInside(first, second) || projectTerminalPathInside(second, first);
}

export function projectTerminalReadonlyPaths(paths: readonly string[], writablePaths: readonly string[]): string[] {
  const writable = writablePaths.map(canonicalProjectTerminalDirectory).filter((entry): entry is string => Boolean(entry));
  const result = new Set<string>();
  for (const candidate of paths) {
    const canonical = canonicalProjectTerminalDirectory(candidate);
    if (!canonical || writable.some((allowed) => projectTerminalPathsOverlap(canonical, allowed))) continue;
    result.add(canonical);
  }
  return [...result];
}
