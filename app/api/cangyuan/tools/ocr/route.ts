import { handleCangyuanOcrRequest } from '@/apps/api/cangyuan-tools-transport';

export const runtime = 'nodejs';
export const maxDuration = 300;

export async function POST(request: Request) {
  return handleCangyuanOcrRequest(request);
}
