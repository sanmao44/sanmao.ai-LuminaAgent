import sharp from 'sharp';
import { createHash } from 'node:crypto';
import type { VerifySavedAgentImage } from '@/packages/contracts/agent-image-delivery';
import { constants } from 'node:fs';
import { lstat, open, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { CreativeReviewEvidence, CreativeReviewReport, CreativeReviewSection, CreativeReviewStatus } from '@/packages/contracts/creative-review';
import type { CreativeImageConsistencyReviewer, CreativeImageReviewer, CreativeImageReviewRequest } from '@/packages/contracts/creative-review-image';
import type { CreativeVisualReviewer } from '@/packages/contracts/creative-review-visual';
import { persistImageBuffer, resolveImageStoragePath } from '../image-storage';
import { reviewCreativeBrief } from './visual-evidence';

const MAX_REVIEW_BYTES = 100 * 1024 * 1024;
const MAX_REFERENCE_BYTES = 8 * 1024 * 1024;
const ASPECT_TOLERANCE = 0.02;
function unknownConsistencyEvidence(reason: string): CreativeReviewEvidence[] {
  return [
    { dimension: 'reference_subject_similarity', source: 'embedding', status: 'unknown', criterion: '整图余弦相似度参考线，非验收阈值', expected: 0.8, observed: '未测得', reason },
    { dimension: 'reference_layout_similarity', source: 'embedding', status: 'unknown', criterion: '同位置图块平均余弦相似度参考线，非验收阈值', expected: 0.8, observed: '未测得', reason },
    { dimension: 'reference_face_consistency', source: 'embedding', status: 'unknown', criterion: '需要已标定的人脸区域检测和参考脸向量阈值', observed: '未进行人脸比对', expected: '独立的人脸向量与标定阈值', reason: '整图向量不能证明人脸保持一致，也不用于识别人物身份。' },
  ];
}
const STORED_IMAGE_REF = /^\/api\/storage\/file\?name=([0-9A-Za-z._-]+\.(?:png|jpe?g|webp|gif|bmp|svg))$/i;

function section(evidence: CreativeReviewEvidence[]): CreativeReviewSection {
  const status: CreativeReviewStatus = evidence.some((item) => item.status === 'fail')
    ? 'fail'
    : evidence.some((item) => item.status === 'unknown') ? 'unknown' : 'pass';
  return { status, evidence };
}

function expectedRatio(value: string | undefined) {
  const match = String(value || '').match(/^\s*(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)\s*$/);
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return width > 0 && height > 0 ? width / height : null;
}

function makeUnavailableReport(ref: string, reason: string, capabilityStatus: CreativeReviewStatus = 'unknown'): CreativeReviewReport {
  return {
    version: 'p1',
    mediaKind: 'image',
    artifactRef: STORED_IMAGE_REF.test(ref) ? ref : 'unavailable',
    checkedAt: new Date().toISOString(),
    capability: section([{
      dimension: 'local_artifact_read',
      status: capabilityStatus,
      criterion: '产物必须能从本地图片库安全读取后才能检查',
      ...(capabilityStatus === 'fail' ? { observed: '已拒绝读取' } : {}),
      reason,
      source: 'rule',
    }]),
    safety: section([{
      dimension: 'content_safety',
      status: 'unknown',
      criterion: '需要已校准的内容安全评审器',
      reason: '当前没有已校准的本地内容安全评审器；不能据此确认安全。',
      source: 'vision',
    }]),
  };
}

/** Inspect only a locally persisted image returned by the trusted image-storage adapter. */
type ImageReviewInput = CreativeImageReviewRequest & { visualReviewer?: CreativeVisualReviewer };

type StoredImageRead = Buffer | CreativeReviewReport;

async function readStoredImageBytes(ref: string, storagePath?: string, limit = MAX_REVIEW_BYTES): Promise<StoredImageRead> {
  if (!STORED_IMAGE_REF.test(ref)) {
    return makeUnavailableReport(ref, '评审拒绝非本地或格式不受支持的图片引用；不会请求外部 URL 或读取任意路径。', 'fail');
  }

  const artifactName = ref.match(STORED_IMAGE_REF)?.[1];
  if (!artifactName) return makeUnavailableReport(ref, '本地图片引用格式无法识别。', 'fail');
  const root = resolveImageStoragePath(storagePath);
  let bytes: Buffer | null = null;
  let fileHandle: Awaited<ReturnType<typeof open>> | null = null;
  try {
    const realRoot = await realpath(root);
    const candidate = path.join(realRoot, artifactName);
    // Pin the opened file first, then verify that the authorized path still
    // resolves to that exact file. This also fails closed where O_NOFOLLOW is
    // unavailable, including Windows.
    fileHandle = await open(candidate, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    const before = await fileHandle.stat();
    if (!before.isFile()) return makeUnavailableReport(ref, '本地图片不是普通文件，评审已拒绝读取。', 'fail');
    const [linkInfo, realFile] = await Promise.all([lstat(candidate), realpath(candidate)]);
    const relative = path.relative(realRoot, realFile);
    if (linkInfo.isSymbolicLink() || !relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
      return makeUnavailableReport(ref, '本地图片解析到了授权存储目录之外；评审已拒绝读取。', 'fail');
    }
    const resolvedInfo = await stat(realFile);
    if (!before.ino || !resolvedInfo.ino || before.dev !== resolvedInfo.dev || before.ino !== resolvedInfo.ino) {
      return makeUnavailableReport(ref, '打开期间图片路径发生变化或文件身份无法验证；评审已拒绝读取。', 'fail');
    }
    if (before.size > limit) {
      return makeUnavailableReport(ref, `图片大小 ${before.size} 字节，超过 ${limit} 字节检查上限。`);
    }
    bytes = Buffer.alloc(before.size);
    const { bytesRead } = await fileHandle.read(bytes, 0, before.size, 0);
    const after = await fileHandle.stat();
    if (bytesRead !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs) {
      return makeUnavailableReport(ref, '读取期间本地图片发生变化，无法确认评审对应的文件版本。');
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    const accessRejected = code === 'ELOOP';
    return makeUnavailableReport(ref, accessRejected ? '图片路径触发符号链接保护，评审已拒绝访问。' : '图片无法从当前授权存储目录读取，无法完成文件检查。', accessRejected ? 'fail' : 'unknown');
  } finally {
    await fileHandle?.close().catch(() => undefined);
  }
  if (!bytes) return makeUnavailableReport(ref, '本地图片当前不可读取，无法完成文件检查。');
  return bytes;
}

export async function readPersistedAgentImageBytes(ref: string, storagePath?: string): Promise<Buffer | null> {
  const loaded = await readStoredImageBytes(ref, storagePath);
  return Buffer.isBuffer(loaded) ? loaded : null;
}

function imageDigest(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Compare a previously reviewed file against the current, authorized image library. */
export async function verifySavedAgentImage(input: Parameters<VerifySavedAgentImage>[0] & { storagePath?: string }) {
  input.signal.throwIfAborted();
  const bytes = await readStoredImageBytes(input.artifactRef, input.storagePath);
  input.signal.throwIfAborted();
  return Buffer.isBuffer(bytes) && imageDigest(bytes) === input.sha256;
}

async function reviewImageArtifactUncaught(input: ImageReviewInput): Promise<CreativeReviewReport> {
  const ref = String(input.artifactRef || '').trim();
  const loaded = await readStoredImageBytes(ref, input.storagePath);
  if (!Buffer.isBuffer(loaded)) return loaded;
  return reviewImageBuffer(ref, loaded, input);
}

async function reviewImageBuffer(ref: string, bytes: Buffer, input: ImageReviewInput): Promise<CreativeReviewReport> {
  if (!bytes.length || bytes.length > MAX_REVIEW_BYTES) {
    return makeUnavailableReport(ref, `图片大小 ${bytes.length} 字节不在 1–${MAX_REVIEW_BYTES} 字节检查范围内。`);
  }

  let metadata: sharp.Metadata;
  try {
    const decodeOptions = { limitInputPixels: 100_000_000, failOn: 'warning' as const };
    metadata = await sharp(bytes, decodeOptions).metadata();
    // metadata() parses headers only. stats() runs the pixel decode so files
    // with a valid header but truncated image data cannot pass this check.
    await sharp(bytes, decodeOptions).stats();
  } catch {
    return {
      version: 'p1',
      mediaKind: 'image',
      artifactRef: ref,
      checkedAt: new Date().toISOString(),
      capability: section([{
        dimension: 'image_decode', status: 'fail', criterion: 'sharp 必须解析图片元数据并完成像素解码',
        observed: false, expected: true, reason: '图片字节存在，但解码器无法识别该图片。', source: 'rule',
      }]),
      safety: section([{
        dimension: 'content_safety', status: 'unknown', criterion: '需要已校准的内容安全评审器',
        reason: '图片无法解码，无法检查其可见内容；不能据此确认安全。', source: 'vision',
      }]),
    };
  }

  const width = Number(metadata.width) || 0;
  const height = Number(metadata.height) || 0;
  const swapsDisplayDimensions = [5, 6, 7, 8].includes(Number(metadata.orientation));
  const displayWidth = swapsDisplayDimensions ? height : width;
  const displayHeight = swapsDisplayDimensions ? width : height;
  const actualRatio = displayWidth > 0 && displayHeight > 0 ? displayWidth / displayHeight : 0;
  const ratio = expectedRatio(input.expectedAspectRatio);
  const briefEvidence = await reviewImageBrief(bytes, input);

  const capabilityEvidence: CreativeReviewEvidence[] = [
    {
      dimension: 'image_decode', status: 'pass', criterion: 'sharp 必须解析图片元数据并完成像素解码',
      observed: `${metadata.format || 'unknown'} ${width}×${height}`, expected: '可识别的图片格式与非零尺寸',
      reason: `已解码为 ${metadata.format || '未知格式'}，尺寸 ${width}×${height}。`, source: 'rule',
    },
    {
      dimension: 'pixel_dimensions', status: width > 0 && height > 0 ? 'pass' : 'fail',
      criterion: '宽度和高度均大于 0', observed: `${width}×${height}`, expected: 'width > 0 且 height > 0',
      reason: width > 0 && height > 0 ? `实测宽 ${width} px、高 ${height} px。` : '图片的宽度或高度为零，无法交付。', source: 'rule',
    },
    ratio ? {
      dimension: 'requested_aspect_ratio',
      status: actualRatio > 0 && Math.abs(actualRatio - ratio) / ratio <= ASPECT_TOLERANCE ? 'pass' : 'fail',
      criterion: `与需求比例的相对误差不超过 ${ASPECT_TOLERANCE * 100}%`,
      observed: actualRatio ? `${displayWidth}:${displayHeight} (${actualRatio.toFixed(4)}:1)${swapsDisplayDimensions ? `；已应用 EXIF 方向 ${metadata.orientation}` : ''}` : '不可测量',
      expected: `${input.expectedAspectRatio} (${ratio.toFixed(4)}:1)`,
      reason: actualRatio > 0 && Math.abs(actualRatio - ratio) / ratio <= ASPECT_TOLERANCE
        ? `按显示方向实测比例 ${actualRatio.toFixed(4)}:1，符合目标比例 ${input.expectedAspectRatio} 的容差。`
        : `按显示方向实测比例 ${actualRatio.toFixed(4)}:1，与目标比例 ${input.expectedAspectRatio} 相差超过容差。`,
      source: 'rule',
    } : {
      dimension: 'requested_aspect_ratio', status: 'unknown', criterion: '仅在需求给出明确宽高比时校验',
      observed: actualRatio ? `${displayWidth}:${displayHeight} (${actualRatio.toFixed(4)}:1)${swapsDisplayDimensions ? `；已应用 EXIF 方向 ${metadata.orientation}` : ''}` : '不可测量',
      reason: '本轮没有可解析的明确目标比例；不擅自推断商品图构图要求。', source: 'rule',
    },
    {
      dimension: 'artifact_sha256', status: 'pass', criterion: '对本次实际检查的文件字节记录 SHA-256，用于日后核对同一版本',
      observed: imageDigest(bytes), reason: '这是文件指纹；不代表视觉质量或内容安全通过。', source: 'rule',
    },
    briefEvidence,
    {
      dimension: 'visual_quality', status: 'unknown', criterion: '清晰度、主体完整性与视觉质量',
      reason: '没有可验证的质量模型与标注样本阈值；为避免误伤合格作品，不以未经校准的像素启发式判定。', source: 'embedding',
    },
  ];

  return {
    version: 'p1', mediaKind: 'image', artifactRef: ref, checkedAt: new Date().toISOString(),
    capability: section(capabilityEvidence),
    safety: section([{
      dimension: 'content_safety', status: 'unknown', criterion: '需要已校准的内容安全评审器',
      reason: '本地文件和比例检查不分析画面语义；当前不能确认图片安全。', source: 'vision',
    }]),
  };
}

function reviewImageBrief(bytes: Buffer, input: ImageReviewInput, reference?: Buffer) {
  const toFrame = async (image: Buffer, location: string) => {
    const frame = await sharp(image, { limitInputPixels: 100_000_000, failOn: 'warning' })
      .rotate().resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 70, mozjpeg: true }).toBuffer();
    return { dataUrl: 'data:image/jpeg;base64,' + frame.toString('base64'), location };
  };
  return reviewCreativeBrief({
    mediaKind: 'image', dimension: 'brief_visual_compliance', brief: input.brief,
    generationPrompt: input.generationPrompt, visualReviewer: input.visualReviewer, signal: input.signal,
    loadFrames: () => Promise.all(reference
      ? [toFrame(bytes, '第 1 帧：待验收产物'), toFrame(reference, '第 2 帧：原始编辑底图，仅用于对比')]
      : [toFrame(bytes, '整张图片')]),
  });
}

async function correctImageAspectRatio(input: ImageReviewInput, report: CreativeReviewReport): Promise<CreativeReviewReport | null> {
  const failed = report.capability.evidence.filter((item) => item.status === 'fail');
  const ratioFailure = failed[0];
  const targetRatio = expectedRatio(input.expectedAspectRatio);
  if (failed.length !== 1 || ratioFailure.dimension !== 'requested_aspect_ratio'
    || ratioFailure.source !== 'rule' || !targetRatio || targetRatio < 0.05 || targetRatio > 20
    || !String(ratioFailure.expected || '').startsWith(String(input.expectedAspectRatio || '').trim())
    || report.safety.evidence.some((item) => item.status === 'fail') || input.signal?.aborted) return null;

  const ref = String(input.artifactRef || '').trim();
  const loaded = await readStoredImageBytes(ref, input.storagePath);
  if (!Buffer.isBuffer(loaded)) return null;
  const metadata = await sharp(loaded, { limitInputPixels: 100_000_000, failOn: 'warning' }).metadata();
  if (Number(metadata.pages || 1) > 1) return null;
  const swapsDisplayDimensions = [5, 6, 7, 8].includes(Number(metadata.orientation));
  const width = Number(swapsDisplayDimensions ? metadata.height : metadata.width) || 0;
  const height = Number(swapsDisplayDimensions ? metadata.width : metadata.height) || 0;
  if (!width || !height) return null;

  // The crop is deterministic and centered. It only removes excess canvas on
  // the axis that prevents the explicitly requested ratio; no model is called.
  const cropWidth = width / height > targetRatio ? Math.max(1, Math.round(height * targetRatio)) : width;
  const cropHeight = width / height > targetRatio ? height : Math.max(1, Math.round(width / targetRatio));
  if (cropWidth > width || cropHeight > height) return null;
  const correctedBytes = await sharp(loaded, { limitInputPixels: 100_000_000, failOn: 'warning' })
    .rotate()
    .extract({
      left: Math.floor((width - cropWidth) / 2),
      top: Math.floor((height - cropHeight) / 2),
      width: cropWidth,
      height: cropHeight,
    })
    .png({ compressionLevel: 9, adaptiveFiltering: false })
    .toBuffer();
  const candidate = await reviewImageBuffer(ref, correctedBytes, input);
  const correctedRatio = candidate.capability.evidence.find((item) => item.dimension === 'requested_aspect_ratio');
  if (correctedRatio?.status !== 'pass'
    || candidate.capability.evidence.some((item) => item.status === 'fail')
    || candidate.safety.evidence.some((item) => item.status === 'fail')
    || input.signal?.aborted) return null;

  const saved = await persistImageBuffer(correctedBytes, 'image/png', input.storagePath);
  const correctionEvidence: CreativeReviewEvidence = {
    dimension: 'aspect_ratio_correction', status: 'pass',
    criterion: '唯一失败维度为目标比例时，生成并复核确定性中心裁切副本；不覆盖原图',
    observed: ref + ' → ' + saved.url + '；裁切 ' + cropWidth + '×' + cropHeight + ' px',
    expected: String(input.expectedAspectRatio),
    reason: '仅修改比例；复核确认副本符合目标比例，原图仍保留，未调用生图模型。',
    source: 'rule',
  };
  return {
    ...candidate,
    artifactRef: saved.url,
    capability: section([...candidate.capability.evidence, correctionEvidence]),
  };
}

export async function reviewImageArtifact(input: ImageReviewInput): Promise<CreativeReviewReport> {
  try {
    const report = await reviewImageArtifactUncaught(input);
    if (!input.autoCorrectAspectRatio) return report;
    try {
      return await correctImageAspectRatio(input, report) || report;
    } catch {
      // Correction is best-effort and non-destructive: a failed correction
      // must preserve the original generated artifact and its original review.
      return report;
    }
  } catch {
    return makeUnavailableReport(String(input.artifactRef || '').trim(), '评审器未能完成本地检查；产物仍然保留，但本次结论为 unknown。');
  }
}

async function readEditReference(ref: string | undefined, storagePath?: string): Promise<Buffer | undefined> {
  if (!ref || ref.length > Math.ceil(MAX_REFERENCE_BYTES / 3) * 4 + 40) return;
  const inline = /^data:image\/(?:png|jpe?g|webp);base64,([A-Za-z0-9+/]+={0,2})$/u.exec(ref)?.[1];
  const bytes = inline ? Buffer.from(inline, 'base64')
    : STORED_IMAGE_REF.test(ref) && /\.(?:png|jpe?g|webp)$/iu.test(ref) ? await readStoredImageBytes(ref, storagePath, MAX_REFERENCE_BYTES)
    : undefined;
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > MAX_REFERENCE_BYTES) return;
  try {
    const format = await sharp(bytes, { limitInputPixels: 24_000_000, failOn: 'warning' }).metadata();
    if (!['png', 'jpeg', 'webp'].includes(format.format ?? '') || (format.pages ?? 1) !== 1) return;
  } catch { return; }
  return bytes;
}

/** Apply semantic checks to the exact stored bytes selected by the technical review, never the preview or provider URL. */
export function createAgentImageReviewer(ports: {
  visualReviewer: CreativeVisualReviewer;
  consistencyReviewer: CreativeImageConsistencyReviewer;
}): CreativeImageReviewer {
  return async (input) => {
    const report = await reviewImageArtifact(input);
    if (!input.localReview || input.signal?.aborted || report.capability.status === 'fail') return report;
    const digest = report.capability.evidence.find((item) => item.dimension === 'artifact_sha256')?.observed;
    if (typeof digest !== 'string') return report;
    const bytes = await readStoredImageBytes(report.artifactRef, input.storagePath);
    if (!Buffer.isBuffer(bytes) || imageDigest(bytes) !== digest) {
      const evidence: CreativeReviewEvidence = {
        dimension: 'review_snapshot_integrity', source: 'rule', status: 'fail',
        criterion: '语义评审必须使用与规则评审 SHA-256 相同的文件字节',
        expected: digest, observed: Buffer.isBuffer(bytes) ? imageDigest(bytes) : '不可读',
        reason: '图片在两层评审之间发生变化或不可读；未继续复核，也未改写图片。',
      };
      return { ...report, capability: section([...report.capability.evidence, evidence]) };
    }
    const { edit, editReference } = input.localReview;
    const reference = edit ? await readEditReference(editReference, input.storagePath) : undefined;
    const noReference = '没有可读取的唯一编辑底图；不读取外部 URL 或任意文件，不使用单图推断修改前后的差异。';
    const consistencyWork = reference
      ? ports.consistencyReviewer({ reference, artifact: bytes, signal: input.signal }).catch(() => unknownConsistencyEvidence('本地向量评审未完成。'))
      : Promise.resolve(edit ? unknownConsistencyEvidence(noReference) : []);
    const visualWork = edit && !reference ? Promise.resolve<CreativeReviewEvidence>({
      dimension: 'brief_visual_compliance', source: 'vision', status: 'unknown',
      criterion: '编辑任务需同时比较交付图与实际编辑底图', observed: '未测得', expected: '可访问的唯一底图', reason: noReference,
    }) : reviewImageBrief(bytes, { ...input, visualReviewer: ports.visualReviewer }, reference);
    const [visual, consistency] = await Promise.all([visualWork, consistencyWork]);
    const referenceEvidence: CreativeReviewEvidence[] = reference ? [{
      dimension: 'review_reference_sha256', source: 'rule', status: 'pass',
      criterion: '记录实际参与评审的底图 SHA-256', observed: imageDigest(reference),
      reason: '仅用于复核同一底图，不代表参考图许可或内容安全。',
    }] : [];
    const evidence = report.capability.evidence.map((item) => item.dimension === visual.dimension ? visual : item);
    return { ...report, capability: section([...evidence, ...referenceEvidence, ...consistency]) };
  };
}
