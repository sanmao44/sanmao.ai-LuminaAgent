import type { CreativeReviewEvidence } from '../contracts/creative-review';
import type { CreativeImageFeatures } from '../contracts/creative-review-image';

// Provisional reporting bands, not pass/fail thresholds. Independent labels
// for this model and preprocessing are needed to calibrate an acceptance gate.
const SUBJECT_GUIDE = 0.8;
const LAYOUT_GUIDE = 0.8;
const SUBJECT = 'reference_subject_similarity';
const LAYOUT = 'reference_layout_similarity';

function faceUnavailable(): CreativeReviewEvidence {
  return {
    dimension: 'reference_face_consistency', source: 'embedding', status: 'unknown',
    criterion: '需要已标定的人脸区域检测和参考脸向量阈值',
    observed: '未进行人脸比对', expected: '独立的人脸向量与标定阈值',
    reason: '整图向量不能证明人脸保持一致，也不用于识别人物身份。',
  };
}

export function unknownImageConsistency(reason: string): CreativeReviewEvidence[] {
  return [
    { dimension: SUBJECT, source: 'embedding', status: 'unknown', criterion: '整图余弦相似度参考线，非验收阈值', expected: SUBJECT_GUIDE, observed: '未测得', reason },
    { dimension: LAYOUT, source: 'embedding', status: 'unknown', criterion: '同位置图块平均余弦相似度参考线，非验收阈值', expected: LAYOUT_GUIDE, observed: '未测得', reason },
    faceUnavailable(),
  ];
}

function cosine(a: Float32Array, b: Float32Array, start: number, width: number): number | null {
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (let index = start; index < start + width; index += 1) {
    const x = a[index];
    const y = b[index];
    dot += x * y;
    aa += x * x;
    bb += y * y;
  }
  const value = dot / Math.sqrt(aa * bb);
  return Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : null;
}

/** Distinct global and aligned-layout signals, without classifying an edit as acceptable. */
export function scoreImageConsistency(reference: CreativeImageFeatures, artifact: CreativeImageFeatures): CreativeReviewEvidence[] {
  const { grid, width, model } = reference;
  const tokenCount = (grid * grid + 1) * width;
  if (!model || artifact.model !== model || !Number.isInteger(grid) || grid < 4 || grid > 32 || grid % 4 !== 0
    || !Number.isInteger(width) || width < 1 || width > 2048 || artifact.grid !== grid || artifact.width !== width
    || reference.tokens.length !== tokenCount || artifact.tokens.length !== tokenCount) {
    return unknownImageConsistency('参考图与产物的向量模型或网格形状不一致，不能比较。');
  }
  const subject = cosine(reference.tokens, artifact.tokens, 0, width);
  let sum = 0;
  const zones = Array<number>(16).fill(0);
  for (let tile = 0; tile < grid * grid; tile += 1) {
    const similarity = cosine(reference.tokens, artifact.tokens, (tile + 1) * width, width);
    if (similarity === null) return unknownImageConsistency('本地模型返回了不可比较的图块向量。');
    sum += similarity;
    const zone = Math.floor(Math.floor(tile / grid) * 4 / grid) * 4 + Math.floor((tile % grid) * 4 / grid);
    zones[zone] += similarity;
  }
  if (subject === null) return unknownImageConsistency('本地模型返回了不可比较的整图向量。');
  const layout = sum / (grid * grid);
  const leastAligned = zones.indexOf(Math.min(...zones));
  const rounded = (value: number) => Number(value.toFixed(4));
  return [
    {
      dimension: SUBJECT, source: 'embedding', status: 'unknown',
      criterion: `${model} 整图余弦相似度；候选参考线 ≥ ${SUBJECT_GUIDE}，未标定`,
      observed: rounded(subject), expected: SUBJECT_GUIDE,
      reason: `整图相似度${subject < SUBJECT_GUIDE ? '低于' : '达到'}参考线。它只提供主体相似线索，背景与风格也会影响得分，不能据此通过或否决。`,
    },
    {
      dimension: LAYOUT, source: 'embedding', status: 'unknown',
      criterion: `归一化画面的 ${grid}×${grid} 同位置图块平均余弦相似度；候选参考线 ≥ ${LAYOUT_GUIDE}，未标定`,
      observed: rounded(layout), expected: LAYOUT_GUIDE,
      reason: `图块一致性${layout < LAYOUT_GUIDE ? '低于' : '达到'}参考线；不能单独区分预期改动和构图偏移，不触发重绘。`,
      location: `最低相似区域：4×4 网格第 ${Math.floor(leastAligned / 4) + 1} 行、第 ${leastAligned % 4 + 1} 列（${rounded(zones[leastAligned] * 16 / (grid * grid))}）`,
    },
    faceUnavailable(),
  ];
}
