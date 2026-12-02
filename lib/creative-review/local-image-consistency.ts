import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { CreativeImageConsistencyReviewer, CreativeImageFeatures } from '@/packages/contracts/creative-review-image';
import { scoreImageConsistency, unknownImageConsistency } from '@/packages/tool-runtime/image-consistency-capability';
import { resolveLocalDataDir } from '../data-paths';

const REVISION = 'c2bb04a51fab207c420665f1946016107bffc701';
const MODEL_DIRECTORY = `dinov2-small-onnx-${REVISION.slice(0, 7)}`;
const MODEL = `DINOv2-small q8 @${REVISION.slice(0, 7)}`;
const FILES = [
  ['config.json', 899, '471007e1c59df520030a2690998f4e0ba5d810bc4f959d1984f630d198faa07e'],
  ['preprocessor_config.json', 436, '14e780d86fa1861f8751f868d7f45425b5feb55c38ca26f152ca5097ab30f828'],
  ['onnx/model_quantized.onnx', 24451943, '3afdc8bc63b50558d6e5770f5b799bb82455c2311183a2de43803f343a29d917'],
] as const;
const EDGE = 224;
const GRID = 16;
const FEATURE_WIDTH = 384;
const DEADLINE_MS = 12_000;

type EmbedPair = (reference: Uint8Array, artifact: Uint8Array) => Promise<readonly [CreativeImageFeatures, CreativeImageFeatures]>;

async function loadEmbedder(directory: string): Promise<EmbedPair> {
  for (const [name, size, digest] of FILES) {
    const file = path.join(directory, name);
    const info = await lstat(file);
    if (!info.isFile() || info.size !== size || createHash('sha256').update(await readFile(file)).digest('hex') !== digest) {
      throw new Error('Local weights do not match the pinned files');
    }
  }
  const { AutoImageProcessor, AutoModel, RawImage } = await import('@huggingface/transformers');
  const processor = await AutoImageProcessor.from_pretrained(directory, { local_files_only: true });
  const model = await AutoModel.from_pretrained(directory, { device: 'cpu', dtype: 'q8', local_files_only: true });
  const image = async (bytes: Uint8Array) => {
    // Preserve the full field of view; center cropping would hide the edge
    // movement this comparison is designed to expose.
    const data = await sharp(bytes, { limitInputPixels: 24_000_000, failOn: 'warning' })
      .rotate().resize(EDGE, EDGE, { fit: 'fill' }).flatten({ background: '#808080' }).toColourspace('srgb').raw().toBuffer();
    return new RawImage(new Uint8ClampedArray(data), EDGE, EDGE, 3);
  };
  return async (reference, artifact) => {
    const images = await Promise.all([image(reference), image(artifact)]);
    const { pixel_values } = await processor(images, { do_resize: false, do_center_crop: false });
    try {
      const { last_hidden_state } = await model({ pixel_values });
      try {
        const length = (GRID * GRID + 1) * FEATURE_WIDTH;
        const data = last_hidden_state?.data;
        if (!(data instanceof Float32Array) || last_hidden_state.dims.join(',') !== `2,${GRID * GRID + 1},${FEATURE_WIDTH}`
          || data.length !== length * 2) throw new Error('Unexpected local embedding shape');
        const features = (start: number): CreativeImageFeatures => ({ model: MODEL, grid: GRID, width: FEATURE_WIDTH, tokens: data.slice(start, start + length) });
        return [features(0), features(length)];
      } finally {
        last_hidden_state?.dispose();
      }
    } finally {
      pixel_values.dispose();
    }
  };
}

export function createLocalImageConsistencyReviewer(options: {
  load?: (directory: string) => Promise<EmbedPair>;
  deadlineMs?: number;
} = {}): CreativeImageConsistencyReviewer {
  let active = false;
  let loaded: { directory: string; promise: Promise<EmbedPair> } | undefined;
  const deadlineMs = options.deadlineMs ?? DEADLINE_MS;
  return async ({ reference, artifact, signal }) => {
    if (signal?.aborted) return unknownImageConsistency('本地向量评审已取消。');
    if (active) return unknownImageConsistency('本地向量评审正忙；本次不排队、不改用远端模型。');
    const configured = process.env.SANMAO_CREATIVE_REVIEW_EMBEDDING_MODEL_DIR?.trim();
    const directory = configured ? path.resolve(configured) : path.join(resolveLocalDataDir(), 'models', MODEL_DIRECTORY);
    active = true;
    let expired = false;
    const work = (async () => {
      try {
        loaded ??= { directory, promise: (options.load ?? loadEmbedder)(directory) };
        // One immutable model per process, not multiple resident ONNX sessions.
        if (loaded.directory !== directory) return unknownImageConsistency('本地向量模型目录已改变；重启服务后才会加载新目录。');
        let embed: EmbedPair;
        try { embed = await loaded.promise; } catch {
          loaded = undefined;
          return unknownImageConsistency('未找到或无法加载固定版本的本地向量权重；不会在线下载。');
        }
        if (signal?.aborted || expired) return unknownImageConsistency('本地向量评审已取消或超过时限。');
        const [base, output] = await embed(reference, artifact);
        return scoreImageConsistency(base, output);
      } catch {
        return unknownImageConsistency('本地向量模型没有完成解码或推理，不能确认一致性。');
      } finally {
        active = false;
      }
    })();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    try {
      return await Promise.race([work, new Promise<ReturnType<typeof unknownImageConsistency>>((resolve) => {
        timer = setTimeout(() => {
          expired = true;
          resolve(unknownImageConsistency(`本地向量评审超过 ${deadlineMs} ms 时限；不切换到远端。`));
        }, deadlineMs);
        onAbort = () => resolve(unknownImageConsistency('本地向量评审已取消。'));
        if (signal?.aborted) onAbort();
        else signal?.addEventListener('abort', onAbort, { once: true });
      })]);
    } finally {
      clearTimeout(timer);
      if (onAbort) signal?.removeEventListener('abort', onAbort);
    }
  };
}

export const reviewImageConsistencyLocally = createLocalImageConsistencyReviewer();
