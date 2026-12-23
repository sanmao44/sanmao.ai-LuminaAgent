import { createHash } from 'node:crypto';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { ProjectRetestPort } from '@/packages/contracts/agent-project-retest';

// Only self-contained small projects. Never skip unknown dependencies, follow links,
// cache source text, or let a large workspace scan delay normal tool execution.
export const fingerprintRetestProject: ProjectRetestPort['fingerprint'] = async (directory, script, signal) => {
  const files = new Map<string, string>();
  let bytesLeft = 2 * 1024 * 1024;
  let entriesLeft = 128;
  const end = Date.now() + 1500;
  async function visit(folder: string, depth: number): Promise<boolean> {
    if (depth > 5 || signal.aborted || Date.now() >= end || await realpath(folder) !== folder) return false;
    for await (const item of await opendir(folder)) {
      if (--entriesLeft < 0 || signal.aborted || Date.now() >= end || item.name.startsWith('.') || item.name === 'node_modules') return false;
      const file = path.join(folder, item.name);
      if (item.isDirectory()) {
        if (!await visit(file, depth + 1)) return false;
        continue;
      }
      if (!item.isFile() || !/\.(?:[cm]?[jt]sx?|json|md|txt)$/iu.test(item.name)) return false;
      const info = await lstat(file, { bigint: true });
      if (!info.isFile() || info.nlink !== 1n || info.size > BigInt(bytesLeft) || await realpath(file) !== file) return false;
      const handle = await open(file, 'r');
      try {
        const opened = await handle.stat({ bigint: true });
        if (!opened.isFile() || opened.dev !== info.dev || opened.ino !== info.ino || opened.size !== info.size) return false;
        const content = Buffer.alloc(Number(info.size) + 1);
        const { bytesRead } = await handle.read(content, 0, content.length, 0);
        if (bytesRead !== Number(info.size) || (await handle.stat({ bigint: true })).mtimeNs !== info.mtimeNs) return false;
        bytesLeft -= bytesRead;
        files.set(path.relative(directory, file), createHash('sha256').update(content.subarray(0, bytesRead)).digest('hex'));
      } finally { await handle.close(); }
    }
    return true;
  }
  try {
    if (!await visit(directory, 0) || signal.aborted || Date.now() >= end) return null;
    const scriptSha256 = files.get(script);
    if (!scriptSha256) return null;
    const projectSha256 = createHash('sha256').update(JSON.stringify([directory, [...files.keys()].sort().map(key => [key, files.get(key)])])).digest('hex');
    return { projectSha256, scriptSha256 };
  } catch { return null; }
};
