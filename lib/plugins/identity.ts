import { createHash } from 'node:crypto';
import { GITHUB_COMMIT_ID } from '@/lib/plugins/github-archive';
import type { PluginCatalogEntry, PluginInstallationIdentity } from '@/packages/contracts/plugin';

export function githubRepositoryParts(value: string) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'github.com') return null;
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return null;
    return { owner: parts[0], repo: parts[1].replace(/\.git$/i, '') };
  } catch {
    return null;
  }
}

export function pluginSourceUrl(plugin: PluginCatalogEntry) {
  const raw = plugin.repositoryUrl || plugin.source.url || '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    url.username = '';
    url.password = '';
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch { return ''; }
}

export function pluginOriginKey(plugin: PluginCatalogEntry, packageDigest?: string) {
  const source = plugin.source;
  const location = packageDigest && source.kind === 'local'
    ? ['package-content-sha256', packageDigest]
    : source.kind === 'github' && source.owner && source.repo
      ? ['github', source.owner.toLowerCase(), source.repo.toLowerCase(), (source.path || '').replaceAll('\\', '/').split('/').filter(Boolean).join('/')]
      : source.url
        ? ['url', pluginSourceUrl(plugin)]
        : ['catalog', plugin.id.toLowerCase()];
  return createHash('sha256').update(JSON.stringify([plugin.marketplace, ...location])).digest('hex');
}

export function pluginPublisherRepository(plugin: PluginCatalogEntry) {
  const { source, repositoryUrl } = plugin;
  if (source.kind !== 'github' || !source.path || !repositoryUrl || source.sha || GITHUB_COMMIT_ID.test(source.ref || '')) return null;
  const repository = githubRepositoryParts(repositoryUrl);
  if (!repository || (repository.owner.toLowerCase() === source.owner?.toLowerCase()
    && repository.repo.toLowerCase() === source.repo?.toLowerCase())) return null;
  return repository;
}

/** Older installs used the downloaded publisher repository as their package identity. */
export function pluginInstallationIdentity(plugin: PluginCatalogEntry, packageDigest?: string): PluginInstallationIdentity {
  const key = pluginOriginKey(plugin, packageDigest);
  const repository = pluginPublisherRepository(plugin);
  const legacyPublisherKey = repository && pluginOriginKey({ ...plugin, source: { kind: 'github', ...repository } });
  return { key, ...(legacyPublisherKey ? { legacyPublisherKey } : {}) };
}
