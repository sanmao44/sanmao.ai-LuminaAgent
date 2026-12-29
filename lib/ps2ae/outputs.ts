import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { isPs2AeHeader, type Ps2AeOutput } from '@/packages/contracts/ps2ae';
import { resolveLocalDataDir } from '@/lib/data-paths';

// A ticket only authorizes selecting one verified PSD, not arbitrary local paths or commands.
let signingKey: Buffer | undefined;
function getSigningKey() {
  if (signingKey) return signingKey;
  const keyPath = path.join(resolveLocalDataDir(), 'ps2ae', 'output-ticket.key');
  mkdirSync(path.dirname(keyPath), { recursive: true });
  try { signingKey = readFileSync(keyPath); } catch {
    const generated = randomBytes(32);
    try { writeFileSync(keyPath, generated, { flag: 'wx', mode: 0o600 }); } catch { /* Another process may have initialized it. */ }
    signingKey = readFileSync(keyPath);
  }
  if (signingKey.length !== 32) throw new Error('Invalid PS2AE output ticket key');
  return signingKey;
}
const sign = (data: string) => createHmac('sha256', getSigningKey()).update('ps2ae:reveal:' + data).digest();
function ticket(file: string) {
  const payload = Buffer.from(JSON.stringify([Date.now() + 24 * 3600_000, file])).toString('base64url');
  return payload + '.' + sign(payload).toString('base64url');
}

function isPs2AeOutputPath(file: string) {
  if (!path.isAbsolute(file) || !/_AE(?:_\d+)?\.psd$/i.test(file) || /[\0-\x1f"]/u.test(file)) return false;
  return true;
}

type OutputInspection =
  | { ok: true }
  | { ok: false; reason: 'invalid-path' | 'missing' | 'not-file' | 'incomplete' | 'unreadable' | 'invalid-header'; code?: string };

function errorCode(error: unknown) {
  return error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
}

async function inspectOutput(file: string): Promise<OutputInspection> {
  if (!isPs2AeOutputPath(file)) return { ok: false, reason: 'invalid-path' };
  let info: Awaited<ReturnType<typeof lstat>>;
  try { info = await lstat(file); }
  catch (error) {
    const code = errorCode(error);
    return code === 'ENOENT'
      ? { ok: false, reason: 'missing', code }
      : { ok: false, reason: 'unreadable', ...(code ? { code } : {}) };
  }
  if (!info.isFile()) return { ok: false, reason: 'not-file' };
  if (info.size < 26) return { ok: false, reason: 'incomplete' };
  let handle: Awaited<ReturnType<typeof open>>;
  try { handle = await open(file, 'r'); }
  catch (error) {
    const code = errorCode(error);
    return { ok: false, reason: 'unreadable', ...(code ? { code } : {}) };
  }
  try {
    const header = Buffer.alloc(6);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    return bytesRead === 6 && isPs2AeHeader(header, file)
      ? { ok: true }
      : { ok: false, reason: 'invalid-header' };
  } catch (error) {
    const code = errorCode(error);
    return { ok: false, reason: 'unreadable', ...(code ? { code } : {}) };
  } finally { await handle.close(); }
}

async function isOutput(file: string) {
  return (await inspectOutput(file)).ok;
}

const OUTPUT_VERIFY_ATTEMPTS = 120;
const OUTPUT_VERIFY_INTERVAL_MS = 500;

async function waitForOutput(file: string): Promise<OutputInspection> {
  let inspection = await inspectOutput(file);
  if (inspection.ok || inspection.reason === 'invalid-path' || inspection.reason === 'not-file') return inspection;
  // Large saves and antivirus scanners can keep a valid PSD unavailable after
  // Photoshop writes its receipt. Wait up to 60 seconds and retain the actual
  // final check so the chat can explain why verification failed.
  for (let attempt = 1; attempt < OUTPUT_VERIFY_ATTEMPTS; attempt++) {
    await new Promise(resolve => setTimeout(resolve, OUTPUT_VERIFY_INTERVAL_MS));
    inspection = await inspectOutput(file);
    if (inspection.ok || inspection.reason === 'invalid-path' || inspection.reason === 'not-file') return inspection;
  }
  return inspection;
}

function verificationFailure(inspection: Exclude<OutputInspection, { ok: true }>) {
  switch (inspection.reason) {
    case 'invalid-path': return '回报路径不是有效的绝对 PSD 成品路径。';
    case 'missing': return '等待 60 秒后，仍未在回报路径找到文件（ENOENT）。';
    case 'not-file': return '回报路径指向的不是普通文件。';
    case 'incomplete': return '文件仍未写入完整的 PSD/PSB 文件头，可能还在保存。';
    case 'invalid-header': return '文件已出现，但文件头不是有效的 PSD/PSB（8BPS）格式。';
    case 'unreadable': return `文件存在但无法读取${inspection.code ? `（${inspection.code}）` : ''}；可能仍被 Photoshop 或系统进程占用。`;
  }
}

export async function verifyPs2AeOutputs(receipt: string): Promise<Ps2AeOutput[]> {
  const results: Ps2AeOutput[] = [];
  for (const line of receipt.split(/\r?\n/)) {
    if (!line) continue;
    let file: string | undefined;
    try {
      const [status, encoded, description] = line.split('\t');
      const detail = decodeURIComponent(description || '');
      if (status === 'failed') { results.push({ status, detail: detail || '未完成整理。' }); continue; }
      file = decodeURIComponent(encoded || '');
      if (status === 'optimized' || status === 'cleanup' || status === 'backup') {
        const verification = await waitForOutput(file);
        if (verification.ok) {
          let accessTicket: string | undefined;
          try { accessTicket = ticket(file); } catch { /* A verified local PSD remains a successful result without convenience actions. */ }
          results.push({
            status,
            detail: accessTicket ? detail : `${detail}${detail ? '\n' : ''}成品已核验；本机下载和定位功能暂不可用。`,
            path: file,
            ...(accessTicket ? { ticket: accessTicket } : {}),
          });
        } else {
          results.push({ status: 'failed', path: file, detail: `Photoshop 已返回此成品路径，但核验失败：${verificationFailure(verification)}请检查保存位置：${file}` });
        }
        continue;
      }
      results.push({ status: 'failed', detail: '无法核实成品文件，请检查保存位置。' });
    } catch {
      results.push({
        status: 'failed',
        ...(file ? { path: file } : {}),
        detail: file
          ? `Photoshop 已返回成品路径，但核验过程发生异常。请检查保存位置：${file}`
          : '无法核实成品文件，请检查保存位置。',
      });
    }
  }
  return results;
}

export async function verifiedTicketFile(value: string, acceptPath?: (file: string) => boolean) {
  if (!/^[\w-]+\.[\w-]{43}$/.test(value) || value.length > 8192) return null;
  try {
    const [payload, signature] = value.split('.');
    const expected = sign(payload).toString('base64url');
    if (signature.length !== expected.length || !timingSafeEqual(Buffer.from(expected), Buffer.from(signature))) return null;
    const decoded: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!Array.isArray(decoded) || !Number.isSafeInteger(decoded[0]) || typeof decoded[1] !== 'string'
      || decoded[0] < Date.now() || (acceptPath && !acceptPath(decoded[1])) || !(await isOutput(decoded[1]))) return null;
    return decoded[1];
  } catch { return null; }
}

export async function downloadPs2AeOutput(value: string) {
  const file = await verifiedTicketFile(value);
  if (!file) return null;
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.size < 26) return null;
    return {
      name: path.basename(file),
      size: info.size,
      body: Readable.toWeb(createReadStream(file)) as ReadableStream<Uint8Array>,
    };
  } catch { return null; }
}

export async function revealPs2AeOutput(value: string): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  try {
    const file = await verifiedTicketFile(value);
    if (!file) return false;
    return await new Promise<boolean>((resolve) => {
      const explorer = path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe');
      const child = spawn(explorer, ['/select,', file], { detached: true, shell: false, stdio: 'ignore' });
      child.once('error', () => resolve(false));
      child.once('spawn', () => resolve(true));
      child.unref();
    });
  } catch { return false; }
}
