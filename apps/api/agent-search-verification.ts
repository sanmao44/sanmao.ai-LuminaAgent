import { agentSearchSourceLinks } from '@/packages/contracts/agent-search';
import type { AgentSearchResponse } from './agent-composition';

/** Search already tried alternate queries. Keep partial leads, but only let usable evidence drive the next action. */
export function assessSearchSources(search: AgentSearchResponse) {
  const { status, coverage } = search;
  if (status === 'SEARCH_TIMEOUT') return { usable: false, reason: '搜索请求超时' };
  if (status === 'SEARCH_API_ERROR') return { usable: false, reason: '搜索服务暂不可用' };
  if (status === 'SEARCH_ZERO_RESULTS' || !(search.resultCount > 0) || !agentSearchSourceLinks(search.results).length) {
    return { usable: false, reason: '搜索服务没有返回可核验的来源' };
  }
  // The adapter uses DATE_MISMATCH for both zero matches and too few matches to cover a whole news cycle.
  if (status === 'SEARCH_DATE_MISMATCH') {
    if (coverage?.matchedTimeRange > 0) return { usable: true, reason: '时间范围内的来源数量不足，只能覆盖部分信息' };
    return { usable: false, reason: coverage?.datedResults > 0
      ? '没有来源落在用户要求的时间范围内' : '来源缺少可核验的发布时间' };
  }
  if (status === 'SEARCH_LOW_RELEVANCE') {
    return { usable: coverage?.highQualityResults > 0, reason: '搜索结果相关性或覆盖度不足' };
  }
  return { usable: status === 'SEARCH_SUCCESS', reason: status === 'SEARCH_SUCCESS' ? '' : '搜索结果状态未确认' };
}
