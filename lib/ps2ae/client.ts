import { PS2AE, PS2AE_LIMIT, isPs2AeHeader, parsePs2AeManifest, type Ps2AeReply } from '@/packages/contracts/ps2ae';
import { PS2AE_PLAN_HEADER, parsePs2AePlan, type Ps2AePlan } from '@/packages/contracts/ps2ae-motion';
import { isPhotoshopFile } from '@/packages/contracts/photoshop';
import type { ChatFile } from '@/lib/client-history';

// Drafts, pasted text and restored history may share names/IDs. Only the exact,
// still-attached summary can resolve to a user-selected File in this composer.
export function createDesignSources() {
  const sources = new WeakMap<ChatFile, File>();
  return {
    remember(summaries: readonly ChatFile[], inputs: readonly File[]) {
      summaries.forEach((summary, index) => {
        const file = inputs[index];
        if (file && isPhotoshopFile(file) && summary.name === file.name) sources.set(summary, file);
      });
    },
    consumed(summaries: readonly ChatFile[], files: readonly File[], reply: Ps2AeReply) {
      if (reply.status !== 'completed' || !reply.outputs?.length || reply.outputs.some(row => row.status !== 'optimized')
        || (files.length && files.length !== reply.outputs.length)) return null;
      return summaries.filter(summary => {
        const source = sources.get(summary);
        return source && files.includes(source);
      });
    },
    resolve(summaries: readonly ChatFile[]) {
      return summaries.flatMap(summary => {
        const file = sources.get(summary);
        return file ? [file] : [];
      });
    },
  };
}

export function designBatchProblem(files: readonly File[]): string {
  if (!files.length) return '';
  if (files.length > PS2AE_LIMIT.files || files.reduce((n, file) => n + file.size, 0) > PS2AE_LIMIT.bytes) {
    return `每批最多 ${PS2AE_LIMIT.files} 份、合计 ${PS2AE_LIMIT.bytes / 1024 ** 3} GB。请移除部分文件，或在 Photoshop 中直接选稿。`;
  }
  const empty = files.find(file => file.size < 26);
  if (empty) return `「${empty.name}」为空或不完整，无法整理。`;
  return parsePs2AeManifest(designManifest(files)) ? '' : '请检查 PSD / PSB 扩展名、缩短文件名，或在 Photoshop 中直接选稿。';
}

function designManifest(files: readonly File[]) {
  return encodeURIComponent(JSON.stringify(files.map(({ name, size }) => ({ name, size }))));
}

// File inputs hide absolute paths. Equal metadata is a hint, never proof of identity.
export function designIdentityHint(file: File) {
  return JSON.stringify([file.name, file.size, file.lastModified, file.webkitRelativePath || '']);
}

export function splitDesignFiles(input: ArrayLike<File>, invoked = false) {
  const designs: File[] = [], other: File[] = [];
  for (const file of Array.from(input)) (invoked && isPhotoshopFile(file) ? designs : other).push(file);
  return { designs, other };
}

export function isLocalDesignHost(hostname: string) {
  return ['localhost', '127.0.0.1', '[::1]'].includes(hostname.toLowerCase());
}

export async function sendDesigns(files: File[], signal: AbortSignal, plan?: Ps2AePlan): Promise<Ps2AeReply> {
  if (!isLocalDesignHost(window.location.hostname)) return { status: 'blocked', message: '请在本机运行 Photoshop 脚本。' };
  const headers: Record<string, string> = {};
  if (plan) {
    const header = JSON.stringify(plan);
    if (!parsePs2AePlan(header, files.length)) return { status: 'invalid', message: '分层设置与当前选稿不匹配，请重新读取图层。' };
    headers[PS2AE_PLAN_HEADER] = header;
  }
  if (!files.length) {
    const response = await fetch(PS2AE.api, { method: 'POST', headers: { ...headers, 'X-Sanmao-PS2AE': 'launch' },
      mode: 'same-origin', redirect: 'error', cache: 'no-store', signal });
    if (response.status === 403) return { status: 'blocked', message: '本机连接不可用，请改用 Photoshop 脚本。' };
    return response.json();
  }
  const invalid = (message: string): Ps2AeReply => ({ status: 'invalid', message });
  const problem = designBatchProblem(files);
  if (problem) return invalid(problem);
  const manifest = designManifest(files);
  for (const file of files) {
    const header = await file.slice(0, 6).arrayBuffer();
    if (!isPs2AeHeader(new Uint8Array(header), file.name)) return invalid(`「${file.name}」的文件内容与格式不符，请检查原稿。`);
  }
  const response = await fetch(PS2AE.api, {
    method: 'POST', mode: 'same-origin', redirect: 'error', cache: 'no-store', signal,
    headers: { ...headers, 'X-Sanmao-PS2AE': 'local-files', 'X-Sanmao-PS2AE-Files': manifest },
    body: new Blob(files, { type: 'application/octet-stream' }),
  });
  const reply: Ps2AeReply = await response.json();
  if (response.status === 403) return { status: 'blocked', message: '本机连接不可用，请改用 Photoshop 脚本。' };
  return reply;
}
