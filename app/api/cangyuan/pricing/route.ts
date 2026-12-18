import { cangyuanPricingApplication } from '@/apps/api/cangyuan-pricing-composition';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  try {
    const snapshot = await cangyuanPricingApplication.getSnapshot();
    return Response.json(snapshot, {
      headers: {
        'Cache-Control': 'no-store',
        'X-Cangyuan-Pricing-Version': snapshot.pricingVersion || 'unknown',
      },
    });
  } catch {
    return Response.json({ error: '沧元价格目录暂时无法读取' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
