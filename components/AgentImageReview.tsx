import { isCreativeReviewReport } from '@/packages/contracts/creative-review';
import type { GalleryItem } from '@/lib/client-history';
import CreativeReviewPanel from './CreativeReviewPanel';

/** History is untrusted. Never show an old assessment against a replacement image. */
export default function AgentImageReview({ images }: { images: readonly Pick<GalleryItem, 'url' | 'creativeReview'>[] }) {
  const reports = images.flatMap(({ url, creativeReview }) => isCreativeReviewReport(creativeReview)
    && creativeReview.mediaKind === 'image' && creativeReview.artifactRef === url ? [creativeReview] : []);
  if (!reports.length) return null;
  const report = images.length === 1 ? reports[0] : undefined;
  const visual = report?.capability.evidence.find((entry) => entry.dimension === 'brief_visual_compliance');
  const corrected = report?.capability.evidence.some((entry) => entry.dimension === 'aspect_ratio_correction' && entry.status === 'pass');
  return <>
    {report && <details className="creative-review-panel">
      <summary>图片自检 · {report.capability.status === 'fail' || report.safety.status === 'fail' ? '发现问题' : visual?.status === 'pass' ? '画面符合需求' : '画面与需求是否相符尚未确认'}</summary>
      <div className="creative-review-panel-content">
        {corrected && <p>已修正画幅比例并重新检查，原图保留。</p>}
        {report.capability.evidence.filter((item) => ['image_decode', 'pixel_dimensions', 'requested_aspect_ratio', 'brief_visual_compliance'].includes(item.dimension))
          .map((item, i) => <p key={i}>{item.status === 'pass' ? '通过' : item.status === 'fail' ? '未通过' : '未确认'} · {item.reason}</p>)}
        <small>本地抽检只覆盖列出的项目，不代表审美评分。</small>
      </div>
    </details>}
    <CreativeReviewPanel reports={reports} />
  </>;
}
