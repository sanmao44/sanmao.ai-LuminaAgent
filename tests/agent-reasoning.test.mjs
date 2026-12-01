import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { chatCompletion, chatCompletionStream, supportsChatReasoningEffort } = load('./lib/providers');
const AgentReasoningControl = load('./components/AgentReasoningControl').default;
const deepSeek = { id: 'deepseek', name: 'DeepSeek', type: 'openai-compatible', platform: 'deepseek', baseUrl: 'https://gateway.test/v1', apiKey: 'fake' };
const messages = [{ role: 'user', content: '提炼配色建议。' }];

test('the DeepSeek adapter uses its existing reasoning protocol in JSON and SSE requests', async (t) => {
  const requests = [];
  const response = {
    model: 'deepseek-flash', status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text: '配色建议' }] }],
  };
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const payload = JSON.parse(init.body);
    requests.push(payload);
    return payload.stream
      ? new Response(`data: ${JSON.stringify({ type: 'response.output_text.delta', delta: '配色建议' })}\n\ndata: ${JSON.stringify({ type: 'response.completed', response })}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } })
      : Response.json(response);
  });
  assert.equal(supportsChatReasoningEffort(deepSeek, 'deepseek-flash'), true);
  assert.equal(supportsChatReasoningEffort(deepSeek, 'deepseek-v4-pro'), true);
  assert.equal(supportsChatReasoningEffort(deepSeek, 'deepseek-chat'), false);
  assert.equal(supportsChatReasoningEffort({ ...deepSeek, platform: 'custom' }, 'deepseek-flash'), false);
  assert.equal(supportsChatReasoningEffort(deepSeek, 'deepseek-flash', [
    { role: 'user', content: [{ type: 'video_url', video_url: { url: 'https://media.test/clip.mp4' } }] },
  ]), false);

  assert.equal((await chatCompletion(deepSeek, 'deepseek-flash', { messages, reasoningEffort: 'low' })).choices[0].message.content, '配色建议');
  const stream = await chatCompletionStream(deepSeek, 'deepseek-flash', { messages, reasoningEffort: 'max' });
  assert.match(await stream.text(), /配色建议/);
  await chatCompletion(deepSeek, 'deepseek-flash', { messages });
  assert.deepEqual(requests.map((payload) => [payload.stream, payload.reasoning]), [
    [undefined, { effort: 'low' }], [true, { effort: 'max' }], [undefined, undefined],
  ]);
});

test('the reasoning control is keyboard accessible and publishes only supported selections', () => {
  const seen = [];
  const control = (available) => AgentReasoningControl({ value: 'high', available, onChange: (effort) => seen.push(effort) });
  const active = control(true);
  assert.match(renderToStaticMarkup(active), /<select aria-label="推理强度".*<option value="high" selected="">/);
  active.props.children.props.onChange({ currentTarget: { value: 'max' } });
  active.props.children.props.onChange({ currentTarget: { value: 'unknown' } });
  const disabled = control(false);
  assert.match(renderToStaticMarkup(disabled), /<select .*disabled="".*<option value="auto" selected="">/);
  disabled.props.children.props.onChange({ currentTarget: { value: 'max' } });
  assert.deepEqual(seen, ['max']);
});
