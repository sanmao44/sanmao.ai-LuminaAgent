import { lookup as lookupDns } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import type { LookupAddress, LookupOptions } from 'node:dns';
import { Agent, fetch as undiciFetch, type RequestInit as UndiciRequestInit } from 'undici';

const blockedIpv4 = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blockedIpv4.addSubnet(address, prefix, 'ipv4');

const publicIpv6 = new BlockList();
publicIpv6.addSubnet('2000::', 3, 'ipv6');
const blockedIpv6 = new BlockList();
for (const [address, prefix] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20], ['64:ff9b::', 96], ['64:ff9b:1::', 48],
  ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
] as const) blockedIpv6.addSubnet(address, prefix, 'ipv6');

const BLOCKED_HOSTS = new Set(['localhost', 'metadata', 'metadata.google.internal', 'host.docker.internal']);
const BLOCKED_SUFFIXES = ['.local', '.internal', '.localhost', '.home.arpa', '.lan'];

export class PublicRemoteMcpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PublicRemoteMcpError';
  }
}

type PinnedLookup = (
  hostname: string,
  options: LookupOptions,
  callback: (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
) => void;

type PublicMcpRequest = { response: Response; dispose(): Promise<void> };
type PublicMcpDependencies = {
  resolveAddresses(hostname: string, signal?: AbortSignal): Promise<LookupAddress[]>;
  fetchAsset(url: URL, init: UndiciRequestInit & { dispatcher: Agent }): Promise<Response>;
  createDispatcher(lookup: PinnedLookup): Agent;
};

export type PinnedPublicHttpsRequest = { response: Response; dispose(): Promise<void> };
export type PinnedPublicHttpsRequestFactory = (input: string | URL, init: RequestInit) => Promise<PinnedPublicHttpsRequest>;

function isBlockedAddress(address: string) {
  const normalized = address.replace(/^\[|\]$/g, '');
  const family = isIP(normalized);
  if (family === 6 && /^(?:::ffff:|0:0:0:0:0:ffff:)/i.test(normalized)) return true;
  if (family === 6 && (!publicIpv6.check(normalized, 'ipv6') || blockedIpv6.check(normalized, 'ipv6'))) return true;
  return family === 0 || blockedIpv4.check(normalized, 'ipv4');
}

function publicUrl(input: string | URL) {
  let url: URL;
  try { url = new URL(input); } catch { throw new PublicRemoteMcpError('MCP 公网地址格式无效。'); }
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')
    || BLOCKED_HOSTS.has(hostname) || BLOCKED_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) {
    throw new PublicRemoteMcpError('插件导入的远程 MCP 仅允许标准端口上的公开 HTTPS 地址。');
  }
  return url;
}

async function resolvePublicAddresses(hostname: string, signal?: AbortSignal) {
  const directFamily = isIP(hostname);
  let addresses: LookupAddress[];
  if (directFamily) addresses = [{ address: hostname, family: directFamily }];
  else {
    if (signal?.aborted) throw signal.reason || new Error('MCP_TIMEOUT');
    let onAbort: (() => void) | undefined;
    try {
      const aborted = new Promise<never>((_resolve, reject) => {
        onAbort = () => reject(signal?.reason || new Error('MCP_TIMEOUT'));
        signal?.addEventListener('abort', onAbort, { once: true });
      });
      addresses = await Promise.race([lookupDns(hostname, { all: true, verbatim: true }), aborted]);
    } finally {
      if (onAbort) signal?.removeEventListener('abort', onAbort);
    }
  }
  if (signal?.aborted) throw signal.reason || new Error('MCP_TIMEOUT');
  if (!addresses.length || addresses.some(({ address }) => isBlockedAddress(address))) {
    throw new PublicRemoteMcpError('MCP 公网地址解析到了非公网 IP；请求已阻止。');
  }
  return addresses;
}

function createAgent(lookup: PinnedLookup) {
  return new Agent({ connect: { lookup } });
}

/**
 * Marketplace-imported Remote MCP requests always resolve and pin public DNS
 * addresses, reject redirect following and retain the dispatcher until the
 * bounded MCP response body has been consumed.
 */
export async function createPinnedPublicHttpsRequest(
  input: string | URL,
  init: RequestInit,
  overrides: Partial<PublicMcpDependencies> = {},
): Promise<PinnedPublicHttpsRequest> {
  const url = publicUrl(input);
  const dependencies: PublicMcpDependencies = {
    resolveAddresses: resolvePublicAddresses,
    fetchAsset: (target, request) => undiciFetch(target, request) as unknown as Promise<Response>,
    createDispatcher: createAgent,
    ...overrides,
  };
  const expectedHost = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const addresses = await dependencies.resolveAddresses(expectedHost, init.signal || undefined);
  if (!addresses.length || addresses.some(({ address }) => isBlockedAddress(address))) {
    throw new PublicRemoteMcpError('MCP 公网地址解析到了非公网 IP；请求已阻止。');
  }
  const lookup: PinnedLookup = (hostname, options, callback) => {
    if (hostname.toLowerCase() !== expectedHost) {
      callback(Object.assign(new Error('Unexpected MCP hostname.'), { code: 'EHOSTUNREACH' }), options.all ? [] : '', 0);
      return;
    }
    const candidates = options.family ? addresses.filter((item) => item.family === options.family) : addresses;
    if (!candidates.length) {
      callback(Object.assign(new Error('No pinned MCP address for requested family.'), { code: 'EHOSTUNREACH' }), options.all ? [] : '', 0);
      return;
    }
    if (options.all) callback(null, candidates);
    else callback(null, candidates[0].address, candidates[0].family);
  };
  const dispatcher = dependencies.createDispatcher(lookup);
  try {
    const requestInit = { ...init, redirect: 'error', dispatcher } as unknown as UndiciRequestInit & { dispatcher: Agent };
    const response = await dependencies.fetchAsset(url, requestInit);
    let disposed = false;
    return {
      response,
      async dispose() {
        if (disposed) return;
        disposed = true;
        await dispatcher.destroy();
      },
    };
  } catch (error) {
    await dispatcher.destroy().catch(() => undefined);
    throw error;
  }
}

/** Compatibility name used by the Remote MCP adapter. */
export const createPinnedPublicMcpRequest = createPinnedPublicHttpsRequest;
