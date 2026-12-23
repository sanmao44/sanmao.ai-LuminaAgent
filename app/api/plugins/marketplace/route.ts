import { isAdminRequest } from '@/lib/auth';
import { filterPluginMarketplace, loadPluginMarketplace } from '@/lib/plugins/catalog';
import { installPluginFromCatalogEntry } from '@/lib/plugins/installer';
import { connectPluginMarketplaceConnector } from '@/apps/api/plugin-marketplace-connector-application';
import type { PluginMarketplaceSourceId } from '@/packages/contracts/plugin';

export const runtime = 'nodejs';

function sourceValue(value: string | null): PluginMarketplaceSourceId | 'all' | undefined {
  if (!value || value === 'all') return value === 'all' ? 'all' : undefined;
  return value === 'codex-official' || value === 'codex-community' || value === 'claude-official' || value === 'doubao-compatible' || value === 'sanmao-mcp' ? value : undefined;
}

export async function GET(request: Request) {
  if (!isAdminRequest(request)) return Response.json({ error: '需要管理员登录。' }, { status: 401 });
  const url = new URL(request.url);
  const snapshot = await loadPluginMarketplace({ force: url.searchParams.get('refresh') === '1' });
  const plugins = filterPluginMarketplace(snapshot, {
    query: url.searchParams.get('q') || '',
    marketplace: sourceValue(url.searchParams.get('source')),
    category: url.searchParams.get('category') || undefined,
  });
  return Response.json({ ok: true, sources: snapshot.sources, plugins, total: plugins.length, fetchedAt: snapshot.fetchedAt });
}

export async function POST(request: Request) {
  if (!isAdminRequest(request)) return Response.json({ error: '需要管理员登录。' }, { status: 401 });
  try {
    const body = await request.json().catch(() => ({}));
    const pluginId = typeof body?.pluginId === 'string' ? body.pluginId.trim() : '';
    if (!pluginId) return Response.json({ error: '缺少 pluginId。' }, { status: 400 });
    const snapshot = await loadPluginMarketplace();
    const plugin = snapshot.plugins.find((item) => item.id === pluginId);
    if (!plugin) return Response.json({ error: '插件不在当前精选目录中，不能静默安装。' }, { status: 404 });
    if (plugin.connector) {
      const token = typeof body?.token === 'string' ? body.token : '';
      const result = await connectPluginMarketplaceConnector(plugin, token);
      return Response.json({ ok: result.body.verification?.ok === true, ...result.body }, { status: result.status });
    }
    if (!plugin.installable) return Response.json({ error: '这个插件依赖原宿主运行时，当前只能查看，不能直接安装到 SANMAO。' }, { status: 409 });
    const result = await installPluginFromCatalogEntry(plugin, { overwrite: body?.overwrite === true });
    const hasUsableComponent = result.installedSkills.length > 0 || result.installedCommands.length > 0 || result.installedMcpServers.length > 0;
    if (!hasUsableComponent) {
      return Response.json({
        ok: false,
        error: result.skipped.length
          ? '已读取插件，但其中没有 SANMAO 可接管的技能或远程 MCP；原宿主应用、命令和钩子不会被伪装成已安装。'
          : '插件未导入任何可运行组件；请检查插件包结构或来源。',
        ...result,
      }, { status: 409 });
    }
    return Response.json({ ok: true, ...result });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : '安装插件失败。' }, { status: 400 });
  }
}
