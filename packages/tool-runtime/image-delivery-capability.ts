import type { AgentAssistantRunCheckpoint } from '../contracts/agent';
import {
  SAVED_IMAGE_UNVERIFIABLE,
  isSavedAgentImageCheckpoint,
  type AgentSavedImageDelivery,
  type VerifySavedAgentImage,
} from '../contracts/agent-image-delivery';
import { isCreativeReviewReport, type CreativeReviewReport } from '../contracts/creative-review';

const LOCAL_IMAGE_REF = /^\/api\/storage\/file\?name=[0-9A-Za-z._-]+\.(?:png|jpe?g|webp|gif|bmp|svg)$/i;

export function captureAgentImageDelivery(input: {
  report: CreativeReviewReport;
  artifactRef: string;
  generationTaskId: string;
  modelId: string;
  modelName: string;
  providerName: string;
}): AgentSavedImageDelivery | undefined {
  const { artifactRef, report, generationTaskId } = input;
  if (typeof artifactRef !== 'string' || !LOCAL_IMAGE_REF.test(artifactRef)
    || typeof generationTaskId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(generationTaskId)
    || typeof input.modelId !== 'string' || typeof input.modelName !== 'string' || typeof input.providerName !== 'string'
    || !isCreativeReviewReport(report) || report.mediaKind !== 'image' || report.artifactRef !== artifactRef
    || report.capability.status === 'fail' || report.safety.status === 'fail') return;
  const rules = report.capability.evidence.filter((item) => item.status === 'pass' && item.source === 'rule');
  if (!rules.some((item) => item.dimension === 'image_decode') || !rules.some((item) => item.dimension === 'pixel_dimensions')) return;
  const sha256 = rules.find((item) => item.dimension === 'artifact_sha256')?.observed;
  if (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) return;
  return {
    sha256,
    report,
    generationTaskId,
    modelId: input.modelId.slice(0, 300),
    modelName: input.modelName.slice(0, 300),
    providerName: input.providerName.slice(0, 300),
  };
}

export function savedAgentImageAtCheckpoint(checkpoint?: AgentAssistantRunCheckpoint, receipt?: AgentSavedImageDelivery) {
  if (!receipt || !isSavedAgentImageCheckpoint(checkpoint) || checkpoint?.outputDigest !== receipt.sha256) return;
  // The durable receipt and the reviewed bytes must describe the same artifact.
  const validated = captureAgentImageDelivery({ ...receipt, artifactRef: receipt.report?.artifactRef });
  return validated?.sha256 === receipt.sha256 ? validated : undefined;
}

/** No model or mutating port is available to this continuation. */
export async function deliverSavedAgentImage(receipt: AgentSavedImageDelivery, verify: VerifySavedAgentImage, signal: AbortSignal) {
  signal.throwIfAborted();
  const matches = await verify({ artifactRef: receipt.report.artifactRef, sha256: receipt.sha256, signal });
  signal.throwIfAborted();
  const output = { deliverable: 'IMAGE', files: [], generations: [], generationTaskId: receipt.generationTaskId };
  if (!matches) {
    const message = '没有从当前授权图片库找到与断点 SHA-256 一致的图片。文件可能已移动、不可读或被改动；本次未重新提交或覆盖任何图片。请先核对原生成记录。';
    return { ...output, ok: false, errorCode: SAVED_IMAGE_UNVERIFIABLE, error: message, message, images: [] };
  }
  const { report, modelId, modelName, providerName } = receipt;
  return {
    ...output,
    ok: true,
    message: '已核对并交付断点前保存的图片，SHA-256 一致；本次续跑没有再调用模型。未确认的视觉和安全维度仍以评审报告为准。',
    model: modelName,
    images: [{ url: report.artifactRef, modelId, modelName, providerName, creativeReview: report }],
  };
}
