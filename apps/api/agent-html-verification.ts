import type { AgentVerificationGap } from '@/packages/contracts/agent-plan';
import type { HtmlReview, HtmlReviewPort } from '@/packages/contracts/agent-html-review';
import { requestsHtmlAnimation, type TextFileFallbackResult } from '@/lib/agent/text-file-fallback';

// Only remove standalone packaging clauses. A title, color, action or any other
// visible requirement stays verbatim, even when it mentions the filename.
function visualBrief(instruction: string, filename: string) {
  const clauses = instruction.split(/[，,。；;\n]/u);
  const visual = clauses.filter((part) => {
    const clause = part.trim();
    if (/^(?:请)?(?:帮我|给我)?(?:生成|创建|做|制作|交付|输出)(?:一个|一份|个)?\s*HTML\s*(?:文件|动画|动效|页面|网页)?$/iu.test(clause)) return false;
    const named = clause.match(/^(?:命名为|文件名(?:为)?|保存为|filename)\s*[:：]?\s*["“「]?([^\s"”」]+\.html?)["”」]?$/iu);
    return !named || named[1] !== filename;
  });
  return visual.length === clauses.length ? instruction : visual.map((part) => part.trim()).filter(Boolean).join('，') || instruction;
}

/** Inspect the exact file payload before Tool Runtime can persist it. Never forward browser text or pixels. */
export async function inspectAgentHtml(
  candidate: Extract<TextFileFallbackResult, { ok: true }>, brief: string, review: HtmlReviewPort | undefined,
  signal: AbortSignal, deadlineAt: number,
): Promise<{ result: TextFileFallbackResult; note: string; gap?: AgentVerificationGap }> {
  signal.throwIfAborted();
  const args: { files: { filename: string; content: string }[] } = JSON.parse(candidate.call.function.arguments);
  const remaining = Math.min(50_000, deadlineAt - Date.now());
  const animation = requestsHtmlAnimation(brief);
  const unavailable = { result: candidate, gap: 'html_runtime' as const, note: '仅通过 HTML 静态检查，本轮未取得浏览器运行及画面证据。' };
  if (!review || remaining <= 0) return unavailable;
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(remaining)]);
  let outcome: HtmlReview | undefined;
  let stop: () => void = () => {};
  const stopped = new Promise<undefined>((resolve) => { stop = () => resolve(undefined); });
  bounded.addEventListener('abort', stop, { once: true });
  try {
    outcome = await Promise.race([review({ html: args.files[0].content, brief: visualBrief(brief, args.files[0].filename), animation, signal: bounded }), stopped]);
  } catch { /* Missing review capability is not a failure of the model or a reason to charge again. */ }
  finally { bounded.removeEventListener('abort', stop); }
  signal.throwIfAborted();
  if (!outcome) return unavailable;
  const issues = new Set(outcome.issues);
  if (outcome.direction === 'fail') issues.add('wrong-direction');
  if (outcome.visual === 'fail') issues.add('visual-mismatch');
  if (animation && outcome.motion === 'fail') issues.add('still-frame');
  if (outcome.runtime === 'fail' && !issues.size) issues.add('script-error');
  if (issues.size) return {
    result: { ok: false, reason: 'invalid-document', htmlIssues: [...issues] }, note: '',
  };
  if (outcome.runtime !== 'pass') return unavailable;
  const motion = !animation ? '' : outcome.motion === 'pass' ? '，多帧画面有变化' : '，动画变化未确认';
  const direction = outcome.direction === 'pass' ? '，抽样中主体位移方向与要求一致' : outcome.direction === 'unknown' ? '，主体位移方向未确认' : '';
  const visualConfirmed = outcome.visual === 'pass' && outcome.direction !== 'unknown';
  const visual = visualConfirmed ? '本地视觉抽检与需求相符。' : '画面与需求是否相符尚未确认。';
  const gap = animation && outcome.motion !== 'pass' ? 'html_runtime' : !visualConfirmed ? 'visual_review' : undefined;
  return { result: candidate, gap, note: `已在隔离浏览器试运行，抽样画面有内容且未捕获脚本异常${motion}${direction}。${visual}` };
}
