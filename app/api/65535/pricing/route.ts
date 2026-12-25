import { platform65535PricingApplication } from '@/apps/api/65535-pricing-composition';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  try {
    const snapshot = await platform65535PricingApplication.getSnapshot();
    return Response.json(snapshot, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json(
      { error: '65535 价格目录暂时无法读取' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
