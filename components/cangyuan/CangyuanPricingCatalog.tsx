'use client';

import { createPortal } from 'react-dom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import SelectMenu from '@/components/SelectMenu';
import { useBodyScrollLock } from '@/lib/use-body-scroll-lock';
import { CANGYUAN_PRICING_REFRESH_INTERVAL_MS, type CangyuanPricingModel, type CangyuanPricingSnapshot } from '@/packages/contracts/cangyuan-pricing';
import styles from './CangyuanPricingCatalog.module.css';

const PRICE_REFRESH_INTERVAL_MS = CANGYUAN_PRICING_REFRESH_INTERVAL_MS;
const UNIT_FILTERS = [
  { value: 'all', label: '全部计费方式' },
  { value: 'per_second', label: '按秒' },
  { value: 'per_generation', label: '按次 / 按条' },
  { value: 'per_request', label: '按请求' },
  { value: 'per_image', label: '按张' },
  { value: 'per_point', label: '按点' },
  { value: 'per_token', label: '按 Token' },
  { value: 'per_kchar', label: '按字符' },
] as const;

const UNIT_LABELS: Record<string, string> = {
  per_second: '秒',
  per_generation: '次 / 条',
  per_request: '请求',
  per_image: '张',
  per_point: '点',
  per_token: 'Token',
  per_kchar: '千字符',
};

function amountText(value: number, currency: string | null) {
  const amount = new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 8 }).format(value);
  if (currency === 'USD') return `$${amount}`;
  if (currency === 'CNY' || currency === 'RMB') return `¥${amount}`;
  return currency ? `${amount} ${currency}` : `${amount}（币种未标注）`;
}

function unitText(unit: string | null) {
  return unit ? `/${UNIT_LABELS[unit] || unit.replace(/^per_/, '')}` : '';
}

function timeText(value: string | null) {
  if (!value) return '来源未提供更新时间';
  const timestamp = new Date(value);
  if (Number.isNaN(timestamp.getTime())) return '来源未提供更新时间';
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(timestamp);
}

function modelMatchesUnit(model: CangyuanPricingModel, unit: string) {
  if (unit === 'all') return true;
  return model.billingUnit === unit || model.listings.some((listing) => listing.quote?.billingUnit === unit);
}

function priceSummary(model: CangyuanPricingModel) {
  const details = model.listings.flatMap((listing) => {
    const quote = listing.quote;
    if (!quote) return [];
    const unit = quote.billingUnit || model.billingUnit;
    const label = listing.name || listing.sourceType || '线路';
    const prices = quote.tiers.length
      ? quote.tiers.map((tier) => `${tier.label} ${amountText(tier.unitPrice, tier.currency || quote.currency)}${unitText(unit)}`)
      : quote.amount !== null
        ? [`${amountText(quote.amount, quote.currency)}${unitText(unit)}`]
        : quote.billingExpression
          ? ['按计费公式结算']
          : [];
    return prices.map((price) => ({ label, price, ratio: listing.groupRatio }));
  });
  if (details.length) return details;
  if (model.modelPrice !== null && model.modelPrice > 0) {
    return [{ label: '模型目录基准值', price: `${amountText(model.modelPrice, null)}${unitText(model.billingUnit)}`, ratio: null }];
  }
  if (model.billingExpression) return [{ label: '计费规则', price: '按参数公式结算', ratio: null }];
  return [{ label: '报价', price: '来源未提供结构化单价', ratio: null }];
}

function searchableText(model: CangyuanPricingModel) {
  return [
    model.modelName,
    model.description,
    model.vendorName,
    ...model.enableGroups,
    ...model.listings.flatMap((listing) => [listing.name, listing.sourceType, listing.description]),
  ].filter(Boolean).join(' ').toLocaleLowerCase();
}

export default function CangyuanPricingCatalog() {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [query, setQuery] = useState('');
  const [unit, setUnit] = useState<string>('all');
  const [snapshot, setSnapshot] = useState<CangyuanPricingSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setMounted(true), []);
  useBodyScrollLock(open);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/cangyuan/pricing', { method: 'GET', cache: 'no-store' });
      const payload = await response.json() as CangyuanPricingSnapshot | { error?: string };
      if (!response.ok || !('models' in payload)) throw new Error('暂时无法读取价格目录');
      setSnapshot(payload);
      setError(null);
    } catch {
      setError('暂时无法更新价格目录，请稍后重试。');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void refresh();
    const interval = window.setInterval(() => void refresh(), PRICE_REFRESH_INTERVAL_MS);
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (document.querySelector('.select-menu.open')) return;
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open, refresh]);

  const visibleModels = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return (snapshot?.models || []).filter((model) =>
      modelMatchesUnit(model, unit) && (!normalizedQuery || searchableText(model).includes(normalizedQuery)),
    );
  }, [query, snapshot, unit]);

  return (
    <>
      <button ref={triggerRef} type="button" className={styles.trigger} onClick={() => setOpen(true)}>
        查看实时价格
      </button>
      {mounted && open && createPortal(
        <div className={styles.backdrop} onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
          <section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="cangyuan-pricing-title">
            <header className={styles.header}>
              <div>
                <h2 id="cangyuan-pricing-title">沧元算力模型价格</h2>
                <p>每分钟自动同步；可按模型、计费单位和线路查看。</p>
              </div>
              <button type="button" className={styles.close} onClick={() => setOpen(false)} aria-label="关闭价格目录">×</button>
            </header>
            <div className={styles.status} aria-live="polite">
              <span>{snapshot ? `来源更新时间：${timeText(snapshot.sourceUpdatedAt)}` : '正在读取官方价格目录…'}</span>
              <span>{snapshot ? `${snapshot.models.length} 个模型 · 版本 ${snapshot.pricingVersion?.slice(0, 10) || '未知'}` : ''}</span>
              <button type="button" onClick={() => void refresh()} disabled={loading}>{loading ? '更新中…' : '立即刷新'}</button>
            </div>
            {snapshot?.stale && <p className={styles.warning} role="status">上游暂时未能更新，当前显示上次成功同步的数据。</p>}
            {error && <p className={styles.warning} role="alert">{error}</p>}
            <div className={styles.filters}>
              <label>
                <span className={styles.srOnly}>搜索模型</span>
                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索模型、线路或计费组" />
              </label>
              <div>
                <SelectMenu
                  value={unit}
                  options={UNIT_FILTERS.map((filter) => ({ value: filter.value, label: filter.label }))}
                  onChange={setUnit}
                  ariaLabel="计费方式"
                  className={styles.unitFilter}
                  menuClassName={styles.unitFilterMenu}
                  portalZIndex={10001}
                />
              </div>
            </div>
            {loading && !snapshot ? <div className={styles.empty}>正在读取价格数据…</div>
              : !visibleModels.length ? <div className={styles.empty}>{snapshot ? '没有符合条件的模型。' : '价格目录暂时不可用。'}</div>
                : <div className={styles.list}>
                  {visibleModels.map((model) => (
                    <article className={styles.model} key={model.modelName}>
                      <div className={styles.modelHead}>
                        <div>
                          <h3>{model.modelName}</h3>
                          <p>{model.vendorName || '沧元算力'}{model.billingUnit ? ` · 按${UNIT_LABELS[model.billingUnit] || model.billingUnit}计费` : ''}</p>
                        </div>
                        <a href={`https://ai.cangyuansuanli.cn/pricing?search=${encodeURIComponent(model.modelName)}`} target="_blank" rel="noreferrer">官方详情 ↗</a>
                      </div>
                      <div className={styles.quotes}>
                        {priceSummary(model).map((item, index) => (
                          <div className={styles.quote} key={`${item.label}-${index}`}>
                            <span>{item.label}{item.ratio !== null ? ` · 倍率 ${item.ratio}` : ''}</span>
                            <strong>{item.price}</strong>
                          </div>
                        ))}
                      </div>
                      {model.description && <p className={styles.description}>{model.description}</p>}
                      {(model.billingExpression || model.listings.some((listing) => listing.quote?.billingExpression)) && (
                        <details className={styles.formula}>
                          <summary>查看计费公式</summary>
                          {model.billingExpression && <code>{model.billingExpression}</code>}
                          {model.listings.filter((listing) => listing.quote?.billingExpression).map((listing) => (
                            <code key={listing.code || listing.name || listing.sourceType || 'formula'}>{listing.name || listing.sourceType || '线路'}：{listing.quote?.billingExpression}</code>
                          ))}
                        </details>
                      )}
                    </article>
                  ))}
                </div>}
            <footer className={styles.footer}>
              <span>不同分组、线路和请求参数可能改变实际扣费；目录数值按来源币种展示，不做汇率换算。</span>
              <span>最近本地拉取：{timeText(snapshot?.fetchedAt || null)}</span>
            </footer>
          </section>
        </div>, document.body,
      )}
    </>
  );
}

