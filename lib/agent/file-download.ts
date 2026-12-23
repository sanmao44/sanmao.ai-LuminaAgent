import { lookup as lookupDns } from 'node:dns/promises';
import { createHash } from 'node:crypto';
import { BlockList, isIP } from 'node:net';
import path from 'node:path';
import type { LookupAddress, LookupOptions } from 'node:dns';
import { Agent, fetch as undiciFetch, type RequestInit as UndiciRequestInit } from 'undici';
import type { AgentFileDownloadPort } from '@/packages/contracts/file-download';
import type { ArtifactStore } from '@/lib/artifacts/storage';
import { ARTIFACT_MAX_BYTES } from '@/lib/artifacts/limits';

const MAX_REDIRECTS = 5;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const BLOCKED_HOSTS = new Set(['localhost', 'metadata', 'metadata.google.internal', 'metadata.goog', 'instance-data', 'host.docker.internal']);
const BLOCKED_SUFFIXES = ['.local', '.internal', '.localhost', '.home.arpa', '.lan'];

const blockedIpv4 = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blockedIpv4.addSubnet(address, prefix, 'ipv4');

const publicIpv6 = new BlockList();
publicIpv6.addSubnet('2000::', 3, 'ipv6');
const blockedIpv6 = new BlockList();
for (const [address, prefix] of [
  ['::', 128], ['::1', 128], ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
  ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
] as const) blockedIpv6.addSubnet(address, prefix, 'ipv6');

export class AgentFileDownloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AgentFileDownloadError';
  }
}

type PinnedLookup = (
  hostname: string,
  options: LookupOptions,
  callback: (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
) => void;

type DownloadDependencies = {
  resolveAddresses(hostname: string, signal?: AbortSignal): Promise<LookupAddress[]>;
  fetchAsset(url: URL, init: UndiciRequestInit & { dispatcher: Agent }): Promise<Response>;
  createDispatcher(lookup: PinnedLookup): Agent;
};

function normalizedHostname(value: string) {
  return value.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
}

function isPublicAddress(value: string) {
  const address = value.replace(/^\[|\]$/g, '');
  const family = isIP(address);
  if (family === 4) return !blockedIpv4.check(address, 'ipv4');
  if (family === 6) return publicIpv6.check(address, 'ipv6') && !blockedIpv6.check(address, 'ipv6');
  return false;
}

function parsePublicUrl(value: string) {
  let url: URL;
  try { url = new URL(value); } catch { throw new AgentFileDownloadError('下载地址无效。'); }
  const hostname = normalizedHostname(url.hostname);
  if (!['http:', 'https:'].includes(url.protocol) || !hostname || url.username || url.password
    || BLOCKED_HOSTS.has(hostname) || BLOCKED_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) {
    throw new AgentFileDownloadError('文件下载只允许不带账号密码的公开 HTTP/HTTPS 地址。');
  }
  return url;
}

async function resolvePublicAddresses(hostname: string, signal?: AbortSignal) {
  if (signal?.aborted) throw signal.reason || new Error('FILE_DOWNLOAD_CANCELLED');
  const family = isIP(hostname);
  const addresses = family ? [{ address: hostname, family }] : await lookupDns(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new AgentFileDownloadError('下载地址解析到了非公网 IP，已阻止访问。');
  }
  return addresses;
}

function createPinnedLookup(expectedHostname: string, addresses: LookupAddress[]): PinnedLookup {
  return (hostname, options, callback) => {
    if (normalizedHostname(hostname) !== expectedHostname) {
      callback(Object.assign(new Error('Unexpected download host.'), { code: 'EHOSTUNREACH' }), options.all ? [] : '', 0);
      return;
    }
    const candidates = options.family ? addresses.filter((item) => item.family === options.family) : addresses;
    if (!candidates.length) {
      callback(Object.assign(new Error('No pinned public download address.'), { code: 'EHOSTUNREACH' }), options.all ? [] : '', 0);
      return;
    }
    if (options.all) callback(null, candidates);
    else callback(null, candidates[0].address, candidates[0].family);
  };
}

function filenameFromContentDisposition(value: string | null) {
  if (!value) return '';
  const encoded = /filename\*\s*=\s*(?:UTF-8''|utf-8'')?([^;]+)/i.exec(value)?.[1]?.trim().replace(/^"|"$/g, '');
  if (encoded) {
    try { return decodeURIComponent(encoded); } catch { /* fall through to ASCII filename */ }
  }
  return /filename\s*=\s*(?:"([^"]+)"|([^;]+))/i.exec(value)?.slice(1).find(Boolean)?.trim() || '';
}

function safeFilename(value: string) {
  const basename = path.posix.basename(value.replaceAll('\\', '/')).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return basename.slice(0, 160) || '';
}

function mimeTypeFor(filename: string, header: string | null) {
  const declared = String(header || '').split(';', 1)[0].trim().toLowerCase();
  if (/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(declared)) return declared;
  const extension = path.extname(filename).toLowerCase();
  const known: Record<string, string> = {
    '.pdf': 'application/pdf', '.zip': 'application/zip', '.gz': 'application/gzip', '.7z': 'application/x-7z-compressed',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
    '.svg': 'image/svg+xml', '.json': 'application/json', '.txt': 'text/plain;charset=utf-8', '.html': 'text/html;charset=utf-8',
    '.exe': 'application/vnd.microsoft.portable-executable', '.msi': 'application/x-msi', '.dmg': 'application/x-apple-diskimage',
  };
  return known[extension] || 'application/octet-stream';
}

async function readBoundedBody(response: Response, signal: AbortSignal, onProgress?: (message: string) => void) {
  const header = response.headers.get('content-length');
  if (header !== null && (!/^\d+$/.test(header) || Number(header) > ARTIFACT_MAX_BYTES)) {
    await response.body?.cancel().catch(() => undefined);
    throw new AgentFileDownloadError(`文件超过 ${Math.floor(ARTIFACT_MAX_BYTES / (1024 * 1024))} MiB 上限，未保存。`);
  }
  if (!response.body) throw new AgentFileDownloadError('下载响应没有文件内容。');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > ARTIFACT_MAX_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new AgentFileDownloadError(`文件超过 ${Math.floor(ARTIFACT_MAX_BYTES / (1024 * 1024))} MiB 上限，未保存。`);
      }
      chunks.push(value);
      onProgress?.(`已接收 ${total} 字节`);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function requestWithPinnedDns(url: URL, signal: AbortSignal, dependencies: DownloadDependencies) {
  const host = normalizedHostname(url.hostname);
  const addresses = await dependencies.resolveAddresses(host, signal);
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new AgentFileDownloadError('下载地址解析到了非公网 IP，已阻止访问。');
  }
  const dispatcher = dependencies.createDispatcher(createPinnedLookup(host, addresses));
  try {
    const response = await dependencies.fetchAsset(url, {
      method: 'GET',
      headers: { Accept: '*/*', 'Accept-Encoding': 'identity', 'User-Agent': 'SANMAO.AI-Agent/1.0' },
      redirect: 'manual',
      signal,
      dispatcher,
    });
    return {
      response,
      async dispose() { await dispatcher.destroy().catch(() => undefined); },
    };
  } catch (error) {
    await dispatcher.destroy().catch(() => undefined);
    throw error;
  }
}

export function createAgentFileDownloadPort(store: Pick<ArtifactStore, 'save'>, overrides: Partial<DownloadDependencies> = {}): AgentFileDownloadPort {
  const dependencies: DownloadDependencies = {
    resolveAddresses: resolvePublicAddresses,
    fetchAsset: async (url, init) => await undiciFetch(url, init) as unknown as Response,
    createDispatcher: (lookup) => new Agent({ connect: { lookup } }),
    ...overrides,
  };
  return {
    async download(input) {
      const signal = AbortSignal.any([input.signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]);
      let url = parsePublicUrl(input.url);
      let response: Response | undefined;
      let finalRequest: { response: Response; dispose(): Promise<void> } | undefined;
      for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
        signal.throwIfAborted();
        const request = await requestWithPinnedDns(url, signal, dependencies);
        response = request.response;
        if (![301, 302, 303, 307, 308].includes(response.status)) {
          finalRequest = request;
          break;
        }
        const location = response.headers.get('location');
        await response.body?.cancel().catch(() => undefined);
        await request.dispose();
        if (!location) throw new AgentFileDownloadError(`下载服务器返回 HTTP ${response.status}，但没有跳转地址。`);
        if (redirect === MAX_REDIRECTS) throw new AgentFileDownloadError(`下载跳转超过 ${MAX_REDIRECTS} 次，已停止。`);
        url = parsePublicUrl(new URL(location, url).toString());
      }
      if (!response || !finalRequest || !response.ok) {
        await finalRequest?.dispose();
        throw new AgentFileDownloadError(`文件服务器返回 HTTP ${response?.status ?? 'unknown'}。`);
      }
      const finalResponse = finalRequest.response;
      if (!finalResponse.ok) {
        await finalRequest.dispose();
        throw new AgentFileDownloadError(`文件服务器返回 HTTP ${finalResponse.status}。`);
      }
      let bytes: Uint8Array;
      try {
        bytes = await readBoundedBody(finalResponse, signal, input.onProgress);
      } finally {
        await finalRequest.dispose();
      }
      if (!bytes.length) throw new AgentFileDownloadError('下载结果为空，未保存。');
      const hintedName = safeFilename(input.filename || filenameFromContentDisposition(finalResponse.headers.get('content-disposition')))
        || safeFilename(decodeURIComponent(url.pathname.split('/').filter(Boolean).at(-1) || ''))
        || 'downloaded-file';
      const contentType = mimeTypeFor(hintedName, finalResponse.headers.get('content-type'));
      const artifact = await store.save({ kind: 'file', name: hintedName, mimeType: contentType, data: Buffer.from(bytes), signal });
      return {
        artifact,
        sourceUrl: url.toString(),
        sha256: createHash('sha256').update(bytes).digest('hex'),
        contentType,
      };
    },
  };
}

