import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { lstat, open } from 'node:fs/promises';
import path from 'node:path';
import { isPs2AeHeader, type Ps2AeOutput } from '@/packages/contracts/ps2ae';

// A ticket only authorizes selecting one verified PSD, not arbitrary local paths or commands.
const signingKey = randomBytes(32);
const sign = (data: string) => createHmac('sha256', signingKey).update('ps2ae:reveal:' + data).digest();
function ticket(file: string) {
  const payload = Buffer.from(JSON.stringify([Date.now() + 24 * 3600_000, file])).toString('base64url');
  return payload + '.' + sign(payload).toString('base64url');
}

async function isOutput(file: string) {
  if (!path.isAbsolute(file) || !/_AE(?:_\d+)?\.psd$/i.test(file) || /[\0-\x1f"]/u.test(file)) return false;
  const info = await lstat(file);
  if (!info.isFile() || info.size < 26) return false;
  const handle = await open(file, 'r');
  try {
    const header = Buffer.alloc(6);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    return bytesRead === 6 && isPs2AeHeader(header, file);
  } finally { await handle.close(); }
}

export async function verifyPs2AeOutputs(receipt: string): Promise<Ps2AeOutput[]> {
  const results: Ps2AeOutput[] = [];
  for (const line of receipt.split(/\r?\n/)) {
    if (!line) continue;
    try {
      const [status, encoded, description] = line.split('\t');
      const detail = decodeURIComponent(description || '');
      if (status === 'failed') { results.push({ status, detail: detail || '未完成整理。' }); continue; }
      const file = decodeURIComponent(encoded || '');
      if ((status === 'optimized' || status === 'cleanup' || status === 'backup') && await isOutput(file)) {
        results.push({ status, detail, path: file, ticket: ticket(file) });
        continue;
      }
    } catch { /* Retain other verified results if one output is missing. */ }
    results.push({ status: 'failed', detail: '无法核实成品文件，请检查保存位置。' });
  }
  return results;
}

export async function revealPs2AeOutput(value: string): Promise<boolean> {
  if (process.platform !== 'win32' || !/^[\w-]+\.[\w-]{43}$/.test(value) || value.length > 8192) return false;
  try {
    const [payload, signature] = value.split('.');
    if (!timingSafeEqual(Buffer.from(sign(payload).toString('base64url')), Buffer.from(signature))) return false;
    const [expires, file] = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (expires < Date.now() || !(await isOutput(file))) return false;
    return await new Promise<boolean>((resolve) => {
      const explorer = path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe');
      const child = spawn(explorer, ['/select,', file], { detached: true, shell: false, stdio: 'ignore' });
      child.once('error', () => resolve(false));
      child.once('spawn', () => resolve(true));
      child.unref();
    });
  } catch { return false; }
}
