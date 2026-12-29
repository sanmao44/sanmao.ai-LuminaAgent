import { open, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

export type MediaReadResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: 'invalid' | 'missing' | 'unavailable' };

/** A stale or unreadable primary copy must not hide a usable historical copy. */
export async function readMediaWithFallback<T>(
  roots: readonly string[],
  name: string,
  resolveFile: (root: string, name: string) => string | null,
  read: (file: string) => Promise<T | null>,
): Promise<MediaReadResult<T>> {
  if (!name || name.includes('\0') || path.isAbsolute(name) || name.split(/[\\/]/).includes('..')) {
    return { ok: false, reason: 'invalid' };
  }
  let unavailable = false;
  for (const root of roots) {
    const file = resolveFile(root, name);
    if (!file || file === root) return { ok: false, reason: 'invalid' };
    try {
      const value = await read(file);
      if (value !== null) return { ok: true, value };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR' && code !== 'EISDIR') unavailable = true;
    }
  }
  return { ok: false, reason: unavailable ? 'unavailable' : 'missing' };
}

/** Commit complete media files atomically before their URLs are returned. */
export async function writeDurableMediaFile(file: string, contents: Buffer) {
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temporary, 'wx');
    await handle.writeFile(contents);
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temporary, file);
  } catch (error) {
    await handle?.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}
