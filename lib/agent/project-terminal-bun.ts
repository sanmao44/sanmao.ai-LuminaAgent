import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';

export type BunInvocation = { commandName: string };

/** Only a standalone Bun executable command can trigger private runtime setup. */
export function bunInvocationFor(command: string): BunInvocation | null {
  const text = String(command || '').trim();
  if (!text || text.length > 4_096 || /[;&|<>\r\n]/u.test(text)) return null;
  const match = /^(bun(?:\.exe)?)(?:\s|$)/iu.exec(text);
  return match ? { commandName: match[1] } : null;
}

/** Use only an exact packageManager pin from a regular project manifest. */
export function requestedBunVersion(directory: string): string | undefined {
  const manifestPath = path.join(directory, 'package.json');
  try {
    const metadata = lstatSync(manifestPath);
    if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > 256 * 1024) return undefined;
    const parsed: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    const packageManager = (parsed as { packageManager?: unknown }).packageManager;
    if (typeof packageManager !== 'string') return undefined;
    const match = /^bun@(\d{1,3}\.\d{1,3}\.\d{1,4})$/iu.exec(packageManager.trim());
    return match?.[1];
  } catch {
    return undefined;
  }
}

export function bunToolchainMissing(command: string, output: string): boolean {
  if (!bunInvocationFor(command)) return false;
  return /\bbun(?:\.exe)?\s*:\s*(?:command )?not found\b/iu.test(output)
    || /the term ['"]?bun(?:\.exe)?['"]? is not recognized/iu.test(output)
    || /\bbun(?:\.exe)?\b.{0,100}is not recognized as (?:the name of )?(?:a cmdlet|an internal or external command)/iu.test(output)
    || (/commandnotfoundexception/iu.test(output) && /\bbun(?:\.exe)?\b/iu.test(output));
}
