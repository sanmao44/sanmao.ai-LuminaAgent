import { isTrustedAppRequest } from '@/lib/auth';
import { streamLocalDeviceDelivery } from '@/lib/agent/local-device-delivery';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  if (!isTrustedAppRequest(request)) return new Response('Unauthorized', { status: 401 });
  const target = new URL(request.url).searchParams.get('path');
  return streamLocalDeviceDelivery(target);
}
