/** A link returned by a search provider, without its raw response or page text. */
export type AgentSearchSourceLink = { title: string; url: string };

const PRIVATE_PARAMETER = /^(?:(?:.*[_-])?(?:token|auth|signature|credential|secret|password|session(?:id)?|api[_-]?key)|key|sig|code|jwt)$/i;

export function agentSearchSourceLinks(results: readonly AgentSearchSourceLink[] | undefined): AgentSearchSourceLink[] {
  const links = new Map<string, AgentSearchSourceLink>();
  if (!Array.isArray(results)) return [];
  for (const result of results) {
    if (typeof result?.url !== 'string' || result.url.length > 2048 || !/^https?:\/\//i.test(result.url)) continue;
    let url: URL;
    try {
      url = new URL(result.url);
    } catch {
      continue;
    }
    if (!url.hostname || url.username || url.password || !['http:', 'https:'].includes(url.protocol)) continue;
    const fragment = new URLSearchParams(url.hash.slice(1).split('?').at(-1));
    if ([...url.searchParams.keys(), ...fragment.keys()].some((name) => PRIVATE_PARAMETER.test(name.replace(/([a-z0-9])([A-Z])/g, '$1_$2')))) continue;
    if (links.has(url.href)) continue;
    const title = typeof result.title === 'string' ? result.title.trim().slice(0, 240) : '';
    links.set(url.href, { url: url.href, title: title || url.hostname });
    if (links.size === 12) break;
  }
  return [...links.values()];
}
