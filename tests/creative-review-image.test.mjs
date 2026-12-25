import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import test from 'node:test';
import { buildLibModules } from './lib-build.mjs';
import { createTsRequire } from './ts-require.mjs';

const { isCreativeReviewReport } = createTsRequire(process.cwd())('./packages/contracts/creative-review');

const { main: review } = await buildLibModules(
  ['lib/media-file-storage', 'lib/image-storage', 'lib/media-paths', 'lib/creative-review/visual-evidence', 'lib/creative-review/image'],
  'lib/creative-review/image',
);

async function withImageRoot(run) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-creative-review-'));
  await mkdir(root, { recursive: true });
  try { await run(root); } finally { await rm(root, { recursive: true, force: true }); }
}

async function save(root, bytes, extension = 'png') {
  const name = `${Date.now()}-${randomUUID()}.${extension}`;
  await writeFile(path.join(root, name), bytes);
  return `/api/storage/file?name=${name}`;
}

test('image review reports measured pixels and catches a requested ratio mismatch', async () => {
  await withImageRoot(async (root) => {
    const bytes = await sharp({ create: { width: 900, height: 900, channels: 3, background: '#fff' } }).png().toBuffer();
    const artifactRef = await save(root, bytes);
    const report = await review.reviewImageArtifact({ artifactRef, expectedAspectRatio: '9:16', storagePath: root });
    assert.equal(report.mediaKind, 'image');
    assert.equal(report.capability.status, 'fail', 'the measured aspect-ratio violation is a concrete failure');
    assert.equal(report.safety.status, 'unknown', 'technical validation cannot certify semantic safety');
    const ratio = report.capability.evidence.find((item) => item.dimension === 'requested_aspect_ratio');
    assert.equal(ratio.status, 'fail');
    assert.equal(ratio.observed, '900:900 (1.0000:1)');
    assert.equal(ratio.expected, '9:16 (0.5625:1)');
    assert.match(ratio.reason, /相差超过容差/);
    assert.deepEqual(report.capability.evidence.find((item) => item.dimension === 'pixel_dimensions').observed, '900×900');
  });
});

test('applies EXIF orientation before checking the requested aspect ratio', async () => {
  await withImageRoot(async (root) => {
    const bytes = await sharp({ create: { width: 320, height: 480, channels: 3, background: '#fff' } }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const metadata = await sharp(bytes).metadata();
    assert.equal(metadata.orientation, 6, 'the fixture must retain portrait pixels with a clockwise display orientation');
    const artifactRef = await save(root, bytes, 'jpg');
    const report = await review.reviewImageArtifact({ artifactRef, expectedAspectRatio: '3:2', storagePath: root });
    const ratio = report.capability.evidence.find((item) => item.dimension === 'requested_aspect_ratio');
    assert.equal(ratio.status, 'pass');
    assert.equal(ratio.observed, '480:320 (1.5000:1)；已应用 EXIF 方向 6');
  });
});

test('image review passes structural checks but leaves uncalibrated quality and safety unknown', async () => {
  await withImageRoot(async (root) => {
    const bytes = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#fff' } }).png().toBuffer();
    const artifactRef = await save(root, bytes);
    const report = await review.reviewImageArtifact({ artifactRef, expectedAspectRatio: '3:2', storagePath: root });
    assert.equal(report.capability.status, 'unknown');
    assert.equal(report.capability.evidence.find((item) => item.dimension === 'image_decode').status, 'pass');
    assert.equal(report.capability.evidence.find((item) => item.dimension === 'requested_aspect_ratio').status, 'pass');
    assert.equal(report.capability.evidence.find((item) => item.dimension === 'brief_visual_compliance').status, 'unknown');
    assert.equal(report.capability.evidence.find((item) => item.dimension === 'visual_quality').status, 'unknown');
    assert.equal(report.safety.status, 'unknown');
  });
});

test('corrupt local image receives a structured decode failure without a false safety pass', async () => {
  await withImageRoot(async (root) => {
    const artifactRef = await save(root, Buffer.from('not an image'), 'png');
    const report = await review.reviewImageArtifact({ artifactRef, storagePath: root });
    assert.equal(report.capability.status, 'fail');
    assert.equal(report.capability.evidence[0].dimension, 'image_decode');
    assert.equal(report.capability.evidence[0].status, 'fail');
    assert.equal(report.safety.status, 'unknown');
  });
});

test('image review rejects a valid header with truncated pixel data', async () => {
  await withImageRoot(async (root) => {
    const complete = await sharp({ create: { width: 256, height: 256, channels: 3, background: '#fff' } }).png().toBuffer();
    const truncated = complete.subarray(0, complete.length - 20);
    assert.equal((await sharp(truncated).metadata()).width, 256, 'the test input must retain a readable header');
    const artifactRef = await save(root, truncated);
    const report = await review.reviewImageArtifact({ artifactRef, storagePath: root });
    assert.equal(report.capability.status, 'fail');
    assert.equal(report.capability.evidence.find((item) => item.dimension === 'image_decode').status, 'fail');
    assert.equal(report.safety.status, 'unknown');
  });
});

test('external URLs and path-shaped references are rejected without fetching', async () => {
  const external = await review.reviewImageArtifact({ artifactRef: 'https://example.invalid/image.png' });
  assert.equal(external.capability.status, 'fail');
  assert.equal(external.safety.status, 'unknown');
  assert.equal(external.artifactRef, 'unavailable');
  assert.match(external.capability.evidence[0].reason, /不会请求外部 URL/);
  const traversal = await review.reviewImageArtifact({ artifactRef: '/api/storage/file?name=..%2Foutside.png' });
  assert.equal(traversal.capability.status, 'fail');
  assert.equal(isCreativeReviewReport(external), true, 'Canvas can display the rejected URL finding');
  assert.equal(isCreativeReviewReport(traversal), true, 'Canvas can display the rejected path finding');
  assert.equal(traversal.safety.status, 'unknown');
  assert.equal(traversal.artifactRef, 'unavailable');
});

test('image review rejects a stored filename that is a symlink outside the authorized root', async (t) => {
  await withImageRoot(async (root) => {
    const outsideRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-creative-review-outside-'));
    try {
      const outside = path.join(outsideRoot, 'outside.png');
      await writeFile(outside, await sharp({ create: { width: 10, height: 10, channels: 3, background: '#fff' } }).png().toBuffer());
      const linkName = `1795703699782-${randomUUID()}.png`;
      try {
        await symlink(outside, path.join(root, linkName));
      } catch (error) {
        if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error?.code)) return t.skip('host does not permit creating a symlink for this test');
        throw error;
      }
      const report = await review.reviewImageArtifact({ artifactRef: `/api/storage/file?name=${linkName}`, storagePath: root });
      assert.equal(report.capability.status, 'fail');
      assert.equal(report.safety.status, 'unknown');
      assert.match(report.capability.evidence[0].reason, /授权存储目录之外|符号链接保护/);
    } finally {
      await rm(outsideRoot, { recursive: true, force: true });
    }
  });
});

test('missing local images return unknown and never block the generated artifact', async () => {
  await withImageRoot(async (root) => {
    const artifactRef = `/api/storage/file?name=${Date.now()}-${randomUUID()}.png`;
    const report = await review.reviewImageArtifact({ artifactRef, storagePath: root });
    assert.equal(report.capability.status, 'unknown');
    assert.equal(report.safety.status, 'unknown');
  });
});


test('ordinary Agent image delivery keeps technical checks without running visual inference', async () => {
  let visualCalls = 0;
  const load = createTsRequire(process.cwd(), {
    '@/lib/creative-review/local-vision': {
      reviewCreativeVisualsLocally: async () => {
        visualCalls++;
        return { status: 'pass', observed: 'fixture', reason: 'fixture' };
      },
    },
  });
  const { createAgentApplicationInfrastructure } = load('./apps/api/agent-composition');
  await withImageRoot(async (root) => {
    const bytes = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#fff' } }).png().toBuffer();
    const artifactRef = await save(root, bytes);
    const report = await createAgentApplicationInfrastructure().creativeReview.reviewImageArtifact({
      artifactRef, storagePath: root, expectedAspectRatio: '4:3', brief: '画一张白底商品图。',
    });
    assert.equal(visualCalls, 0);
    assert.equal(isCreativeReviewReport(report), true);
    assert.equal(report.capability.evidence.find((item) => item.dimension === 'image_decode')?.status, 'pass');
    assert.equal(report.capability.evidence.find((item) => item.dimension === 'requested_aspect_ratio')?.status, 'pass');
    assert.equal(report.capability.evidence.find((item) => item.dimension === 'brief_visual_compliance')?.status, 'unknown');
    assert.equal(report.safety.status, 'unknown');
  });
});


test('local consistency scoring separates identical layout from a shifted tile', () => {
  const { scoreImageConsistency } = createTsRequire(process.cwd())('./packages/tool-runtime/image-consistency-capability');
  const tokenCount = (16 * 16 + 1) * 384;
  const reference = { model: 'fixture', grid: 16, width: 384, tokens: new Float32Array(tokenCount).fill(1) };
  const shiftedTokens = new Float32Array(reference.tokens);
  shiftedTokens.fill(1, 0, 384);
  shiftedTokens.fill(-1, 11 * 384, 12 * 384);
  const identical = scoreImageConsistency(reference, reference);
  const shifted = scoreImageConsistency(reference, { ...reference, tokens: shiftedTokens });
  assert.equal(identical.find((item) => item.dimension === 'reference_subject_similarity')?.observed, 1);
  assert.equal(identical.find((item) => item.dimension === 'reference_layout_similarity')?.observed, 1);
  assert.equal(shifted.find((item) => item.dimension === 'reference_subject_similarity')?.observed, 1);
  assert.ok(Number(shifted.find((item) => item.dimension === 'reference_layout_similarity')?.observed) < 1);
  assert.ok(shifted.find((item) => item.dimension === 'reference_layout_similarity')?.location?.includes('最低相似区域'));
  assert.ok(shifted.every((item) => item.status === 'unknown'), 'uncalibrated signals must not become an acceptance decision');
});

test('single local edit review compares the saved artifact with the exact edit source', async () => {
  await withImageRoot(async (root) => {
    const artifactBytes = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#1d4ed8' } }).png().toBuffer();
    const referenceBytes = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#dc2626' } }).png().toBuffer();
    const artifactRef = await save(root, artifactBytes);
    const referenceRef = await save(root, referenceBytes);
    const visualFrames = [];
    const consistencyCalls = [];
    const reviewer = review.createAgentImageReviewer({
      visualReviewer: async (input) => {
        visualFrames.push(...input.frames);
        return { dimension: 'brief_visual_compliance', source: 'vision', status: 'unknown', criterion: 'fixture', observed: 'fixture', reason: 'fixture' };
      },
      consistencyReviewer: async (input) => {
        consistencyCalls.push(input);
        return [{ dimension: 'reference_subject_similarity', source: 'embedding', status: 'unknown', criterion: 'fixture', observed: 0.91, expected: 0.8, reason: 'fixture' }];
      },
    });
    const report = await reviewer({
      artifactRef, storagePath: root, expectedAspectRatio: '4:3', brief: '保持商品主体和构图。',
      localReview: { edit: true, editReference: referenceRef },
    });
    assert.equal(consistencyCalls.length, 1);
    assert.deepEqual(Buffer.from(consistencyCalls[0].reference), referenceBytes);
    assert.deepEqual(Buffer.from(consistencyCalls[0].artifact), artifactBytes);
    assert.deepEqual(visualFrames.map((frame) => frame.location), ['第 1 帧：待验收产物', '第 2 帧：原始编辑底图，仅用于对比']);
    assert.equal(report.capability.evidence.find((item) => item.dimension === 'review_reference_sha256')?.status, 'pass');
    assert.equal(report.capability.evidence.find((item) => item.dimension === 'reference_subject_similarity')?.observed, 0.91);
  });
});

test('edit review reports missing source evidence without inventing a comparison', async () => {
  await withImageRoot(async (root) => {
    const bytes = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#fff' } }).png().toBuffer();
    const artifactRef = await save(root, bytes);
    let visualCalls = 0;
    let consistencyCalls = 0;
    const reviewer = review.createAgentImageReviewer({
      visualReviewer: async () => { visualCalls += 1; return { dimension: 'brief_visual_compliance', source: 'vision', status: 'pass', criterion: 'fixture', observed: 'fixture', reason: 'fixture' }; },
      consistencyReviewer: async () => { consistencyCalls += 1; return []; },
    });
    const report = await reviewer({
      artifactRef, storagePath: root, brief: '编辑这张图',
      localReview: { edit: true, editReference: 'https://example.invalid/reference.png' },
    });
    assert.equal(visualCalls, 0);
    assert.equal(consistencyCalls, 0);
    const semantic = report.capability.evidence.find((item) => item.dimension === 'brief_visual_compliance');
    assert.equal(semantic?.status, 'unknown');
    assert.match(String(semantic?.reason), /唯一编辑底图/);
    assert.equal(report.capability.evidence.some((item) => item.dimension === 'reference_subject_similarity' && item.status === 'unknown'), true);
  });
});

test('image review sends one resized JPEG and the original brief to an injected reviewer', async () => {
  await withImageRoot(async (root) => {
    const original = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#fff' } }).png().toBuffer();
    const artifactRef = await save(root, original);
    const received = [];
    const report = await review.reviewImageArtifact({
      artifactRef, storagePath: root, expectedAspectRatio: '3:2',
      brief: 'A coffee cup centered on a clean counter.', generationPrompt: 'warm studio light',
      visualReviewer: async (input) => {
        received.push(input);
        return { dimension: 'brief_alignment', status: 'pass', criterion: '主体和构图符合 brief', observed: '画面中央有咖啡杯', reason: '观察到主体位于画面中央。', source: 'vision' };
      },
    });
    assert.equal(received.length, 1);
    assert.equal(received[0].brief, 'A coffee cup centered on a clean counter.');
    assert.equal(received[0].generationPrompt, 'warm studio light');
    assert.equal(received[0].mediaKind, 'image');
    assert.equal(received[0].frames.length, 1);
    const dataUrl = received[0].frames[0].dataUrl;
    assert.match(dataUrl, /^data:image\/jpeg;base64,/);
    const frame = Buffer.from(dataUrl.slice('data:image/jpeg;base64,'.length), 'base64');
    const metadata = await sharp(frame).metadata();
    assert.equal(metadata.format, 'jpeg');
    assert.ok(metadata.width <= 512 && metadata.height <= 512);
    assert.equal(report.capability.evidence.find((item) => item.dimension === 'brief_visual_compliance')?.status, 'pass');
  });
});

test('corrects a sole requested aspect-ratio failure into a new verified file and preserves the source', async () => {
  await withImageRoot(async (root) => {
    const sourceBytes = await sharp({ create: { width: 1000, height: 1000, channels: 3, background: '#fff' } }).png().toBuffer();
    const artifactRef = await save(root, sourceBytes);
    const sourceName = artifactRef.match(/name=([^&]+)/)[1];
    const originalOnDisk = await readFile(path.join(root, sourceName));
    const report = await review.reviewImageArtifact({
      artifactRef, expectedAspectRatio: '16:9', storagePath: root, autoCorrectAspectRatio: true,
    });

    assert.notEqual(report.artifactRef, artifactRef, 'the corrected result is a separate stored artifact');
    const ratio = report.capability.evidence.find((item) => item.dimension === 'requested_aspect_ratio');
    assert.equal(ratio.status, 'pass');
    assert.equal(ratio.expected, '16:9 (1.7778:1)');
    const correction = report.capability.evidence.find((item) => item.dimension === 'aspect_ratio_correction');
    assert.equal(correction.status, 'pass');
    assert.ok(correction.observed.includes(artifactRef));
    assert.ok(correction.observed.includes(report.artifactRef));
    const correctedName = report.artifactRef.match(/name=([^&]+)/)[1];
    const correctedPath = path.join(root, correctedName);
    const dimensions = await sharp(correctedPath).metadata();
    assert.equal(dimensions.width, 1000);
    assert.equal(dimensions.height, 563);
    assert.deepEqual(await readFile(path.join(root, sourceName)), originalOnDisk, 'the original file bytes are unchanged');
    assert.equal(report.safety.status, 'unknown', 'geometric correction does not claim semantic safety');
  });
});

test('does not correct a ratio when another review dimension also fails', async () => {
  await withImageRoot(async (root) => {
    const sourceBytes = await sharp({ create: { width: 1000, height: 1000, channels: 3, background: '#fff' } }).png().toBuffer();
    const artifactRef = await save(root, sourceBytes);
    const report = await review.reviewImageArtifact({
      artifactRef, expectedAspectRatio: '16:9', storagePath: root, autoCorrectAspectRatio: true, brief: '咖啡产品图',
      visualReviewer: async () => ({
        dimension: 'brief_alignment', status: 'fail', criterion: '必须满足画面 brief',
        observed: '不满足', expected: '满足', reason: '测试中的独立视觉失败。', source: 'vision',
      }),
    });
    assert.equal(report.artifactRef, artifactRef, 'the unmodified source remains the only result when other dimensions fail');
    assert.equal(report.capability.evidence.find((item) => item.dimension === 'requested_aspect_ratio').status, 'fail');
    assert.equal(report.capability.evidence.find((item) => item.dimension === 'brief_visual_compliance').status, 'fail');
    assert.equal(report.capability.evidence.some((item) => item.dimension === 'aspect_ratio_correction'), false);
    assert.equal((await readdir(root)).length, 1, 'no derived file is written');
  });
});
