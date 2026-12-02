import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequire } from './ts-require.mjs';

const requireTs = createTsRequire(process.cwd());
const { agentParallelReviewBrief, createAgentParallelReview } = requireTs('./packages/tool-runtime/agent-parallel-review-capability');
const { readAgentReviewReceipts } = requireTs('./packages/contracts/agent-parallel-review');
const { AgentParallelReviewControl } = requireTs('./components/AgentReasoningControl');
const ReviewDetails = requireTs('./components/AgentParallelReviewDetails').default;

const brief = '请策划一次冬季读书周活动。';
const toolOutput = (result) => JSON.parse(result.results[0].content);
const execute = (options = {}) => createAgentParallelReview({
  parentRunId: 'bounded-review', modelId: 'test-model', brief: agentParallelReviewBrief(brief),
  signal: new AbortController().signal, onStart: () => {}, onSettled: () => {}, ...options,
});

test('invalid reviewer dimensions or operands cannot dispatch a model call', async () => {
  const executeReview = execute({ invoke: async () => assert.fail('invalid args must not call model') });
  for (const invalid of [
    { focuses: ['risks'] },
    { focuses: ['risks', 'risks'] },
    { focuses: ['risks', 'shell'] },
    { focuses: ['risks', 'quality'], objective: 'must not override the brief' },
  ]) assert.equal(toolOutput(await executeReview('bad-review', invalid)).code, 'INVALID_TOOL_ARGUMENTS');
  assert.deepEqual(JSON.parse(agentParallelReviewBrief(brief)), { brief });
  assert.equal(agentParallelReviewBrief('好'.repeat(1_400)), null);
  assert.equal(agentParallelReviewBrief('"'.repeat(2_100)), null);
  assert.equal(agentParallelReviewBrief('   '), null);
});

test('a timed-out reviewer has unknown usage and does not block another result', { timeout: 2_000 }, async () => {
  const invoked = [];
  const executeReview = execute({ timeoutMs: 20, invoke: async ({ runId, signal }) => {
    invoked.push(runId);
    if (runId.endsWith(':quality')) return { finding: '检查计划是否包含选书标准。', totalTokens: 13 };
    return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  } });
  const output = toolOutput(await executeReview('first', { focuses: ['risks', 'quality'] }));
  assert.deepEqual(output.reviews.map(({ status, totalTokens }) => [status, totalTokens]), [['timeout', null], ['completed', 13]]);
  assert.equal(toolOutput(await executeReview('again', { focuses: ['risks', 'requirements'] })).reused, true);
  assert.equal(invoked.length, 2);
});

test('Canvas parallel-review opt-in is keyboard-accessible and receipts are rendered as plain text', () => {
  const options = { enabled: false, onChange: () => {} };
  assert.equal(renderToStaticMarkup(createElement(AgentParallelReviewControl, { ...options, visible: false })), '');
  assert.match(renderToStaticMarkup(createElement(AgentParallelReviewControl, { ...options, visible: true })), /<button type="button"[^>]*aria-pressed="false"[^>]*>并行复核/);
  let toggled;
  const view = AgentParallelReviewControl({ ...options, visible: true, onChange: (next) => { toggled = next; } });
  view.props.onClick();
  assert.equal(toggled, true);
  const receipts = readAgentReviewReceipts(JSON.parse(JSON.stringify([
    { runId: 'on-time', focus: 'quality', status: 'completed', modelId: 'test', totalTokens: 17, finding: '<script>not executable</script>' },
    { runId: 'timed-out', focus: 'risks', status: 'timeout', modelId: 'test', totalTokens: null, finding: 'not evidence' },
  ])));
  const rendered = renderToStaticMarkup(createElement(ReviewDetails, { receipts }));
  assert.match(rendered, /1\/2 完成/);
  assert.match(rendered, /17 tokens/);
  assert.match(rendered, /用量未确认/);
  assert.match(rendered, /&lt;script&gt;not executable&lt;\/script&gt;/);
  assert.doesNotMatch(rendered, /not evidence|<script>/);
});
