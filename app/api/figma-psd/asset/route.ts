import { requestFigmaAsset } from '@/apps/api/figma-asset-application';
import { downloadFigmaAsset } from '@/lib/figma-psd/asset-download';
import { FIGMA_LIMIT } from '@/packages/contracts/figma-psd';

export const runtime = 'nodejs';

// Only the local workbench can request a relay. A signed asset address is a short-lived
// capability: never expose it in a query string, error message, cache or application log.
export async function POST(request: Request) {
  const headers = request.headers;
  const host = headers.get('host');
  if (!host || !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host) ||
      !['http://' + host, 'https://' + host].includes(headers.get('origin') ?? '') ||
      headers.get('x-sanmao-figma-asset') !== 'svg' || headers.has('x-figma-token') || headers.has('authorization')) {
    return new Response(null, { status: 403 });
  }
  const size = Number(headers.get('content-length'));
  if (!Number.isSafeInteger(size) || size < 1 || size > FIGMA_LIMIT.assetUrl) return new Response(null, { status: 400 });
  const asset = await requestFigmaAsset(await request.text(), request.signal, downloadFigmaAsset);
  if (asset.status !== 200) return new Response(null, { status: asset.status });
  const response = new Headers({ 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  if (asset.size) response.set('Content-Length', String(asset.size));
  return new Response(asset.stream, { headers: response });
}
