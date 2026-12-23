import type { AgentVerificationGap } from '../contracts/agent-plan';
import type { AgentAssistantRunCheckpoint, AgentGeneratedFile } from '../contracts/agent';
import { projectDeliveryImageName } from '../contracts/project-artifact';
import {
  SAVED_IMAGE_UNVERIFIABLE,
  isSavedAgentImageCheckpoint,
  type AgentSavedImageDelivery,
  type VerifySavedAgentImage,
} from '../contracts/agent-image-delivery';
import { isCreativeReviewReport, type CreativeReviewReport } from '../contracts/creative-review';

/** A saved image and a visually verified delivery have different postconditions. */
export function agentImageVerificationGap(artifactRef: string, report: unknown): AgentVerificationGap | undefined {
  if (!isCreativeReviewReport(report) || report.mediaKind !== 'image' || report.artifactRef !== artifactRef) return 'visual_review';
  if (report.capability.status === 'fail' || report.safety.status === 'fail') return 'image_review';
  const checks = report.capability.evidence;
  if (!['image_decode', 'pixel_dimensions', 'brief_visual_compliance'].every((dimension) =>
    checks.some((entry) => entry.dimension === dimension && entry.status === 'pass'))) return 'visual_review';
}

export function captureAgentImageDelivery(input: {
  report: CreativeReviewReport;
  artifactRef: string;
  generationTaskId: string;
  modelId: string;
  modelName: string;
  providerName: string;
  projectFile?: AgentGeneratedFile;
}): AgentSavedImageDelivery | undefined {
  const { artifactRef, report, generationTaskId } = input;
  const imageName = typeof artifactRef === 'string' ? projectDeliveryImageName(artifactRef) : undefined;
  if (!imageName
    || typeof generationTaskId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(generationTaskId)
    || typeof input.modelId !== 'string' || typeof input.modelName !== 'string' || typeof input.providerName !== 'string'
    || !isCreativeReviewReport(report) || report.mediaKind !== 'image' || report.artifactRef !== artifactRef
    || report.capability.status === 'fail' || report.safety.status === 'fail') return;
  const rules = report.capability.evidence.filter((item) => item.status === 'pass' && item.source === 'rule');
  if (!rules.some((item) => item.dimension === 'image_decode') || !rules.some((item) => item.dimension === 'pixel_dimensions')) return;
  const sha256 = rules.find((item) => item.dimension === 'artifact_sha256')?.observed;
  if (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) return;
  const file = input.projectFile;
  const projectFile = file?.name === imageName && file.downloadUrl === artifactRef && typeof file.mimeType === 'string'
    && Number.isSafeInteger(file.size) && file.size >= 0 ? {
      name: imageName, downloadUrl: artifactRef, mimeType: file.mimeType, size: file.size,
      ...(file.projectSaved === true && typeof file.projectFileName === 'string' && !/[\/\\]/.test(file.projectFileName)
        ? { projectSaved: true, projectFileName: file.projectFileName } : {}),
      ...(typeof file.projectSaveError === 'string' ? { projectSaveError: file.projectSaveError } : {}),
    } : undefined;
  return {
    sha256,
    ...(projectFile ? { projectFile } : {}),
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
    ...(receipt.projectFile ? { files: [receipt.projectFile] } : {}),
    images: [{ url: report.artifactRef, modelId, modelName, providerName, creativeReview: report }],
  };
}
