import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { chatCompletion, chatCompletionStream, chatReasoningEfforts, supportsChatReasoningEffort } = load('./lib/providers');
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

test('Agnes 3.0 Flash sends the documented Thinking settings for Chat Completions and Messages', async (t) => {
  const requests = [];
  const agnes = { ...deepSeek, id: 'agnes', name: 'Agnes', platform: 'agnes' };
  const flash = 'agnes-3.0-flash';
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const payload = JSON.parse(init.body);
    requests.push({ url: String(url), payload });
    const response = { model: payload.model, choices: [{ message: { content: '配色建议' }, delta: { content: '配色建议' } }] };
    return payload.stream
      ? new Response(`data: ${JSON.stringify(response)}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } })
      : Response.json(response);
  });
  assert.deepEqual(chatReasoningEfforts(agnes, flash), ['enabled']);
  assert.deepEqual(chatReasoningEfforts({ ...agnes, textProtocol: 'messages' }, flash), ['enabled']);
  assert.deepEqual(chatReasoningEfforts({ ...agnes, textProtocol: 'responses' }, flash), []);
  assert.deepEqual(chatReasoningEfforts(agnes, 'agnes-2.5-flash'), []);
  assert.equal(supportsChatReasoningEffort(agnes, flash, messages, 'low'), false);
  assert.equal(supportsChatReasoningEffort(deepSeek, 'deepseek-flash', messages, 'enabled'), false);

  await chatCompletion(agnes, flash, { messages, reasoningEffort: 'enabled' });
  assert.match(await (await chatCompletionStream(agnes, flash, { messages, reasoningEffort: 'enabled' })).text(), /配色建议/);
  await chatCompletion(agnes, flash, { messages });
  await chatCompletion({ ...agnes, textProtocol: 'messages' }, flash, { messages, reasoningEffort: 'enabled' });
  await chatCompletion({ ...agnes, textProtocol: 'responses' }, flash, { messages });
  assert.deepEqual(requests.map(({ url, payload }) => [new URL(url).pathname, payload.stream, payload.chat_template_kwargs, payload.thinking, payload.reasoning]), [
    ['/v1/chat/completions', undefined, { enable_thinking: true }, undefined, undefined],
    ['/v1/chat/completions', true, { enable_thinking: true }, undefined, undefined],
    ['/v1/chat/completions', undefined, undefined, undefined, undefined],
    ['/v1/messages', undefined, undefined, { type: 'enabled', budget_tokens: 2048 }, undefined],
    ['/v1/responses', undefined, undefined, undefined, undefined],
  ]);
});

test('the reasoning menu allows only the selected model’s options and offers usable alternatives', () => {
  const base = { enabled: true, published: true, kind: 'chat', capabilities: ['chat'], providerName: 'Fixture' };
  const model = (id, agentReasoningEfforts, overrides = {}) => ({ ...base, id, rawId: id, displayName: id, agentReasoningEfforts, ...overrides });
  const models = [model('DeepSeek', ['low', 'high', 'max']), model('Agnes', ['enabled']), model('plain'), model('hidden', ['enabled'], { enabled: false })];
  const efforts = [];
  const selected = [];
  const control = (modelId, value, modelSelectionDisabled) => AgentReasoningControl({
    modelId, value, models, modelSelectionDisabled, onChange: (effort) => efforts.push(effort), onModelChange: (id) => selected.push(id),
  });
  const deepSeekMenu = control('DeepSeek', 'high');
  assert.match(renderToStaticMarkup(deepSeekMenu), /<button[^>]*aria-label="推理强度"[^>]*>/);
  assert.equal(deepSeekMenu.props.value, 'high');
  assert.deepEqual(deepSeekMenu.props.options.map(({ value }) => value), ['auto', 'low', 'high', 'max']);
  deepSeekMenu.props.onChange('max');
  deepSeekMenu.props.onChange('enabled');
  const agnesMenu = control('Agnes', 'max');
  assert.equal(agnesMenu.props.value, 'auto');
  assert.deepEqual(agnesMenu.props.options.map(({ value }) => value), ['auto', 'enabled']);
  agnesMenu.props.onChange('max');
  agnesMenu.props.onChange('enabled');
  const unsupported = control('plain', 'max');
  const html = renderToStaticMarkup(unsupported);
  assert.match(html, /不提供|不可调/);
  assert.doesNotMatch(html, /<button[^>]*disabled/);
  assert.deepEqual(unsupported.props.options.map(({ value }) => value), ['unavailable', 'model:DeepSeek', 'model:Agnes']);
  unsupported.props.onChange('model:Agnes');
  control('auto', 'auto', true).props.onChange('model:DeepSeek');
  assert.deepEqual(efforts, ['max', 'enabled']);
  assert.deepEqual(selected, ['Agnes']);
});
