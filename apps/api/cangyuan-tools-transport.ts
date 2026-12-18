import { CangyuanToolsInputError } from './cangyuan-tools-application';
import { cangyuanToolsApplication } from './cangyuan-tools-composition';
import { MalformedMultipartRequestError, MultipartBodyTooLargeError, readBoundedMultipartFormData } from './multipart-upload-http';
import { isTrustedAppRequest } from '@/lib/auth';
import { beginRuntimeRequest, RuntimeDrainingError } from '@/lib/runtime-operation';
import { CANGYUAN_DEEPSEEK_OCR_MAX_BYTES } from '@/packages/contracts/cangyuan-tools';

const MAX_MULTIPART_BYTES = CANGYUAN_DEEPSEEK_OCR_MAX_BYTES + 256 * 1024;
const OCR_TIMEOUT_MS = 300_000;

export async function handleCangyuanOcrRequest(request: Request) {
  if (!isTrustedAppRequest(request)) return Response.json({ error: '需要管理员登录。' }, { status: 401 });
  let releaseRuntimeRequest = async () => {};
  try {
    releaseRuntimeRequest = await beginRuntimeRequest('cangyuan-ocr');
    const form = await readBoundedMultipartFormData(request, MAX_MULTIPART_BYTES);
    const file = form.get('file');
    if (!(file instanceof File)) return Response.json({ error: '请选择一个 OCR 文件。' }, { status: 400 });
    if (file.size > CANGYUAN_DEEPSEEK_OCR_MAX_BYTES) return Response.json({ error: 'OCR 文件不能超过 100 MiB。' }, { status: 413 });
    const result = await cangyuanToolsApplication.recognizeDocument({
      providerId: form.get('providerId'),
      purpose: form.get('purpose'),
      file: { name: file.name, mimeType: file.type, bytes: new Uint8Array(await file.arrayBuffer()) },
    }, AbortSignal.any([request.signal, AbortSignal.timeout(OCR_TIMEOUT_MS)]));
    return Response.json({ result }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof MalformedMultipartRequestError) return Response.json({ error: '上传请求格式无效，请重新选择文件。' }, { status: 400 });
    if (error instanceof MultipartBodyTooLargeError) return Response.json({ error: 'OCR 文件不能超过 100 MiB。' }, { status: 413 });
    if (error instanceof RuntimeDrainingError) return Response.json({ error: error.message, retryable: true }, { status: 409 });
    if (error instanceof CangyuanToolsInputError) return Response.json({ error: error.message }, { status: 400 });
    return Response.json({ error: error instanceof Error ? error.message : '沧元 OCR 请求失败。' }, { status: 502 });
  } finally {
    await releaseRuntimeRequest();
  }
}
