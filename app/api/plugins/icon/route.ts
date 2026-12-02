import { isAdminRequest } from '@/lib/auth';
import { loadOfficialPluginIcon, loadPluginMarketplace } from '@/lib/plugins/catalog';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  if (!isAdminRequest(request)) return new Response(null, { status: 401 });
  const pluginId = new URL(request.url).searchParams.get('pluginId')?.slice(0, 300) || '';
  if (!pluginId) return new Response(null, { status: 400 });
  const marketplace = await loadPluginMarketplace();
  const plugin = marketplace.plugins.find((item) => item.id === pluginId);
  if (!plugin) return new Response(null, { status: 404 });
  const icon = await loadOfficialPluginIcon(plugin);
  if (!icon) return new Response(null, { status: 404, headers: { 'Cache-Control': 'private, max-age=60' } });
  return new Response(Buffer.from(icon.bytes), {
    headers: {
      'Content-Type': icon.contentType,
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    },
  });
}
