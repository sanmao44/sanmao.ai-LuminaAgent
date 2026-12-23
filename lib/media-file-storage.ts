import { open, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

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
