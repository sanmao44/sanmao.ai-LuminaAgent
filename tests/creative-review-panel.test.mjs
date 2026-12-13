import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const CreativeReviewPanel = createTsRequire(process.cwd())('./components/CreativeReviewPanel').default;

const evidence = (overrides = {}) => ({
  dimension: 'requested_aspect_ratio',
  status: 'fail',
  criterion: '相对误差不超过 2%',
  observed: '1:1 (1.0000:1)',
  expected: '9:16 (0.5625:1)',
  reason: '实测比例与目标比例相差超过容差。',
  source: 'rule',
  ...overrides,
});

function report(overrides = {}) {
  return {
    version: 'p1',
    mediaKind: 'video',
    artifactRef: 'task-1:1',
    checkedAt: '2026-11-27T00:00:00.000Z',
    capability: { status: 'fail', evidence: [evidence()] },
    safety: { status: 'unknown', evidence: [evidence({ dimension: 'content_safety', status: 'unknown', observed: undefined, expected: undefined, reason: '本地文件和比例检查不分析画面语义；当前不能确认图片安全。', source: 'vision' })] },
    ...overrides,
  };
}

test('shows only confirmed failures and hides unevaluated checks', () => {
  const html = renderToStaticMarkup(createElement(CreativeReviewPanel, { reports: [report()] }));
  const summary = html.match(/<summary>(.*?)<\/summary>/)?.[1];
  assert.equal(summary, '查看问题<span class="creative-review-status fail">发现 1 项问题</span><span class="creative-review-summary-findings">目标画面比例</span>');
  assert.match(html, /需要关注/);
  assert.match(html, /没有结论的检查不会被当作失败/);
  assert.doesNotMatch(html, /能力检查|安全判断|未评估|未得出结论|没有可用的对应评审器/);
  assert.match(html, /1:1 \(1\.0000:1\)/);
  assert.match(html, /9:16 \(0\.5625:1\)/);
  assert.doesNotMatch(html, /综合分|总分|score/i);
});

test('does not add review noise when an older task has no saved review record', () => {
  const html = renderToStaticMarkup(createElement(CreativeReviewPanel, {}));
  assert.equal(html, '');
});


test('labels multiple image reports and keeps unknown checks hidden', () => {
  const html = renderToStaticMarkup(createElement(CreativeReviewPanel, {
    reports: [report({ mediaKind: 'image' }), report({ mediaKind: 'image', artifactRef: 'image-2' })],
  }));
  assert.match(html, /第 1 张图片/);
  assert.match(html, /第 2 张图片/);
  assert.doesNotMatch(html, /第 \d+ 个视频/);
});

test('keeps the problem summary visible while both detail layers are closed by default', () => {
  const html = renderToStaticMarkup(createElement(CreativeReviewPanel, { reports: [report()] }));
  assert.match(html, /^<details class="creative-review-panel"(?![^>]*\bopen(?:\s|=|>))[^>]*><summary>查看问题<span[^>]*>发现 1 项问题<\/span><span[^>]*>目标画面比例<\/span><\/summary>/);
  assert.doesNotMatch(html, /<details class="(?:creative-review-panel|creative-review-additional)"[^>]*\bopen/u);
  assert.match(html, /<\/summary>.*需要关注.*目标画面比例/);
});

test('does not show an entry when no check found a problem', () => {
  const html = renderToStaticMarkup(createElement(CreativeReviewPanel, { reports: [report({
    capability: {
      status: 'unknown',
      evidence: [evidence({ dimension: 'visual_quality', status: 'unknown', reason: '尚无经校准的质量阈值。' })],
    },
    safety: {
      status: 'unknown',
      evidence: [evidence({ dimension: 'content_safety', status: 'unknown', observed: undefined, expected: undefined, reason: '尚无内容安全评审器。' })],
    },
  })] }));
  assert.equal(html, '');
});

test('does not leak inconclusive or unevaluated checks alongside a failure', () => {
  const html = renderToStaticMarkup(createElement(CreativeReviewPanel, {
    reports: [report({
      mediaKind: 'image',
      capability: {
        status: 'fail',
        evidence: [
          evidence(),
          evidence({
            dimension: 'brief_visual_compliance', status: 'unknown', source: 'vision',
            observed: '本地视觉评审没有生成可验证的逐项结论', reason: '视觉评审超时。',
          }),
          evidence({
            dimension: 'brief_alignment', status: 'unknown', source: 'vision',
            observed: undefined, reason: '本次未启用视觉评审器。',
          }),
          evidence({
            dimension: 'brief_alignment', status: 'unknown', source: 'vision',
            observed: '视觉评审器已调用，但未形成可复核结论。', reason: '视觉评审器返回了无法识别的判定。',
          }),
          evidence({ dimension: 'visual_quality', status: 'unknown', observed: undefined, expected: undefined, source: 'embedding', reason: '没有经校准的图像向量模型。' }),
        ],
      },
    })],
  }));
  const summary = html.match(/<summary>(.*?)<\/summary>/)?.[1];
  assert.equal(summary, '查看问题<span class="creative-review-status fail">发现 1 项问题</span><span class="creative-review-summary-findings">目标画面比例</span>');
  assert.doesNotMatch(html, /本次未启用视觉评审器|视觉评审超时|视觉评审器返回了无法识别的判定|视觉质量<\/strong>|内容安全<\/strong>/);
  assert.doesNotMatch(html, /依据：(图像向量|视觉模型)/);
});


test('measured uncalibrated embeddings are displayed as reference signals, never as acceptance or safety', () => {
  const html = renderToStaticMarkup(createElement(CreativeReviewPanel, { reports: [report({ mediaKind: 'image',
    capability: { status: 'unknown', evidence: [evidence({ dimension: 'reference_layout_similarity', status: 'unknown', source: 'embedding',
      observed: 0.7134, expected: 0.8, criterion: '候选参考线，未标定', reason: '不能单独区分预期改动和构图偏移，不触发重绘。',
      location: '最低相似区域：第 2 行、第 3 列' })] } })] }));
  assert.match(html, /查看参考图一致性/u);
  assert.match(html, /参考分，未标定/u);
  assert.match(html, /0.7134/u);
  assert.match(html, /0.8/u);
  assert.match(html, /第 2 行、第 3 列/u);
  assert.doesNotMatch(html, /发现问题|发现 \d+ 项问题|验收通过|综合分|总分/u);
});

test('chat self-review is bound to the actual image, including unknown and failed findings', () => {
  const AgentImageReview = createTsRequire(process.cwd())('./components/AgentImageReview').default;
  const render = (creativeReview, url = 'task-1:1') => renderToStaticMarkup(createElement(AgentImageReview, { images: [{ url, creativeReview }] }));
  const image = report({ mediaKind: 'image' });
  assert.equal(render(image, 'other.png'), '');
  assert.equal(render({ ...image, capability: {} }), '');
  assert.equal(render(report()), '');
  assert.match(render(image), /图片自检 · 发现问题/u);
  for (const status of ['unknown', 'pass']) {
    const entry = evidence({ status, dimension: 'brief_visual_compliance', reason: '本次抽检', source: 'vision' });
    const html = render({ ...image, capability: { status, evidence: [entry] } });
    assert.match(html, status === 'unknown' ? /是否相符尚未确认/u : /画面符合需求/u);
    assert.match(html, /本次抽检/u);
  }
});
