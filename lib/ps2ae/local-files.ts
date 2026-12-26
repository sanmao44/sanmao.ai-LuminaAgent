import { mkdir, mkdtemp, open, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isPs2AeHeader, type Ps2AeBatch } from '@/packages/contracts/ps2ae';

/** Local scratch space only. Each document has its own directory, even for duplicate names. */
export async function stageDesigns({ files, body }: Ps2AeBatch, signal: AbortSignal) {
  signal.throwIfAborted();
  const root = await mkdtemp(path.join(tmpdir(), 'sanmao-ps2ae-'));
  const folders: string[] = [];
  const copies: string[] = [];
  const release = async () => {
    // Never recursively delete a folder: the user picks the output directory in Photoshop.
    for (const file of copies) await unlink(file).catch(() => undefined);
    for (const dir of folders) await rmdir(dir).catch(() => undefined);
    await rmdir(root).catch(() => undefined);
  };
  try {
    const reader = body.getReader();
    const cancel = () => { void reader.cancel().catch(() => undefined); };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      let pending: Uint8Array = new Uint8Array();
      for (const { name, size } of files) {
        signal.throwIfAborted();
        const dir = path.join(root, String(folders.length));
        const file = path.join(dir, name);
        if (path.dirname(file) !== dir || path.basename(file) !== name || !/\.ps[db]$/i.test(name)) throw new Error('Invalid name');
        await mkdir(dir);
        folders.push(dir);
        const out = await open(file, 'wx', 0o600);
        copies.push(file);
        try {
          const header = new Uint8Array(6);
          let written = 0;
          while (written < size) {
            signal.throwIfAborted();
            if (!pending.length) {
              const chunk = await reader.read();
              if (chunk.done) throw new Error('Incomplete design');
              pending = chunk.value;
            }
            const part = pending.subarray(0, size - written);
            if (written < header.length) {
              header.set(part.subarray(0, header.length - written), written);
              if (written + part.length >= header.length && !isPs2AeHeader(header, name)) throw new Error('Invalid Photoshop header');
            }
            await out.writeFile(part);
            written += part.length;
            pending = pending.subarray(part.length);
          }
        } finally { await out.close(); }
      }
      if (pending.length || !(await reader.read()).done) throw new Error('Unexpected design bytes');
      signal.throwIfAborted();
      return { folders, release };
    } catch (error) {
      cancel();
      throw error;
    } finally {
      signal.removeEventListener('abort', cancel);
      reader.releaseLock();
    }
  } catch (error) {
    await release();
    throw error;
  }
}
