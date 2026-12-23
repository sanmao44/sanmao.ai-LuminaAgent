import type { EnvHttpProxyAgent } from 'undici';

let environmentProxyAgent: EnvHttpProxyAgent | undefined;
type PluginFetchInit = RequestInit & { dispatcher?: EnvHttpProxyAgent };

async function proxyDispatcher() {
  const httpProxy = process.env.HTTP_PROXY || process.env.http_proxy;
  const httpsProxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const noProxy = process.env.NO_PROXY || process.env.no_proxy;
  if (!httpProxy && !httpsProxy) return undefined;
  if (!environmentProxyAgent) {
    const { EnvHttpProxyAgent } = await import('undici');
    environmentProxyAgent = new EnvHttpProxyAgent({ httpProxy, httpsProxy, noProxy, autoSelectFamily: true });
  }
  return environmentProxyAgent;
}

/** Use the same environment-proxy behavior as plugin Skill downloads on Node hosts. */
export async function pluginFetch(input: string | URL, init: RequestInit = {}) {
  const dispatcher = await proxyDispatcher();
  return fetch(input, dispatcher ? { ...init, dispatcher } as PluginFetchInit : init);
}

export async function readResponseBounded(response: Response, maxBytes: number) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('下载响应没有可读取的内容');
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel('payload size limit exceeded').catch(() => undefined);
        throw new Error(`内容超过 ${Math.floor(maxBytes / (1024 * 1024))}MB 安全上限`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
}
