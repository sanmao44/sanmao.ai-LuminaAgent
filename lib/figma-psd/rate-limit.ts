export function retryAfterSeconds(value: string | null, now = Date.now()): number | undefined {
  const header = value?.trim();
  if (!header) return;
  const seconds = /^\d+$/.test(header) ? Number(header) : /GMT$/i.test(header) ? Math.ceil((Date.parse(header) - now) / 1000) : NaN;
  if (Number.isSafeInteger(seconds) && seconds > 0 && Number.isFinite(new Date(now + seconds * 1000).getTime())) return seconds;
}

const plans = new Map([['starter', 'Starter'], ['pro', 'Professional'], ['org', 'Organization'], ['enterprise', 'Enterprise'], ['student', 'Education']]);

export class FigmaRateLimitError extends Error {
  readonly retryAt: number;
  readonly plan?: string;
  readonly tier?: string;
  readonly reported: boolean;
  constructor(headers: Headers, now = Date.now()) {
    const seconds = retryAfterSeconds(headers.get('Retry-After'), now);
    const retryAt = now + (seconds ?? 60) * 1000;
    const plan = plans.get(headers.get('X-Figma-Plan-Tier') || '');
    const rate = headers.get('X-Figma-Rate-Limit-Type');
    const tier = rate === 'low' ? 'View / Collab' : rate === 'high' ? 'Dev / Full' : undefined;
    const info = [plan, tier].filter(Boolean).join(' · ');
    const time = new Date(retryAt).toLocaleString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    const wait = !seconds ? 'Figma 未告知恢复时间，工具会暂停请求 1 分钟。'
      : seconds < 3600 ? `约 ${Math.ceil(seconds / 60)} 分钟后可重试。` : `建议在本地时间 ${time} 后重试。`;
    super(`Figma 链接读取已限流（HTTP 429${info ? ' · ' + info : ''}）。${wait}首次拆分通常会请求两次：读图层、导出画板。也可以用本地保字插件，无需令牌。`);
    this.name = 'FigmaRateLimitError';
    this.retryAt = retryAt;
    this.reported = !!seconds;
    this.plan = plan;
    this.tier = tier;
  }
}
