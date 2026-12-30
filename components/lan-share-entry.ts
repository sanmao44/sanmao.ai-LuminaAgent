export const lanEntries = [
  { id: 'canvas', label: '超级画布', path: '/canvas' },
  { id: 'agent', label: 'Agent 对话', path: '/?section=agent' },
] as const;

export type LanEntry = typeof lanEntries[number];

/** Only the origin advertised by the host and a fixed destination go into an invitation. */
export function lanEntryAddresses(urls: readonly string[], entry: LanEntry, currentOrigin?: string) {
  const origins = new Set<string>();
  for (const value of urls) {
    try {
      const url = new URL(value);
      if (url.protocol === 'http:' || url.protocol === 'https:') origins.add(url.origin);
    } catch { /* One unavailable adapter must not hide other addresses. */ }
  }
  return [...origins].map(origin => ({ url: origin + entry.path, current: origin === currentOrigin }))
    .sort((a, b) => Number(b.current) - Number(a.current));
}

export function isAgentEntry(search: string) {
  return new URLSearchParams(search).get('section') === 'agent';
}
