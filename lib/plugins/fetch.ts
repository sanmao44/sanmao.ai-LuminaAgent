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
