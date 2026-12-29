import { checkCanvasImageAvailability } from '@/apps/api/canvas-image-availability';
import { isTrustedAppRequest } from '@/lib/auth';
import { CANVAS_IMAGE_CHECK_LIMIT, isCanvasLibraryImageName } from '@/packages/contracts/canvas-image';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  if (!isTrustedAppRequest(request)) return new Response('Unauthorized', { status: 401 });
  const body: unknown = await request.json().catch(() => null);
  const names = body && typeof body === 'object' && 'names' in body ? body.names : null;
  if (!Array.isArray(names) || !names.length || names.length > CANVAS_IMAGE_CHECK_LIMIT || !names.every(isCanvasLibraryImageName)) {
    return Response.json({ error: '无效的画布图片列表' }, { status: 400 });
  }
  return Response.json(await checkCanvasImageAvailability({ names }));
}
