import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const { streamAgentResult } = createTsRequire(process.cwd())('./apps/api/agent-stream');
const encoder = new TextEncoder();
const metadata = { images: [], files: [], generations: [], model: 'test', deliverable: 'TEXT' };

function responseWith(chunks) {
  return { body: new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  }) };
}

async function eventsFrom(response) {
  return (await response.text()).split('\n\n').filter(Boolean)
    .map((frame) => JSON.parse(frame.replace(/^data: /, '')));
}

function delta(text) {
  return `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] })}\n\n`;
}

test('an upstream stream ending without a terminal signal fails instead of marking partial text complete', async () => {
  const partial = 'A'.repeat(180);
  let settlement;
  const events = await eventsFrom(streamAgentResult(responseWith([delta(partial)]), metadata, undefined, (result) => { settlement = result; }));

  assert.equal(events.some((event) => event.type === 'final'), false);
  assert.equal(events.at(-1).type, 'error');
  assert.match(events.at(-1).message, /模型服务暂时无法连接/);
  assert.equal(settlement.status, 'error');
  assert.equal(settlement.responseChars, partial.length);
});

test('a terminal finish_reason is sufficient when a provider omits the trailing DONE marker', async () => {
  const text = '完整回答';
  const events = await eventsFrom(streamAgentResult(responseWith([
    delta(text),
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`,
  ]), metadata));

  assert.equal(events.find((event) => event.type === 'final')?.message, text);
  assert.equal(events.some((event) => event.type === 'error'), false);
});

test('a DONE marker in the final unterminated SSE frame is recognized at EOF', async () => {
  const text = '完整回答';
  const events = await eventsFrom(streamAgentResult(responseWith([
    delta(text),
    'data: [DONE]',
  ]), metadata));

  assert.equal(events.find((event) => event.type === 'final')?.message, text);
  assert.equal(events.some((event) => event.type === 'error'), false);
});

test('a complete JSON completion remains accepted by the existing stream fallback', async () => {
  const body = JSON.stringify({ choices: [{ message: { role: 'assistant', content: '完整 JSON 回答' }, finish_reason: 'stop' }] });
  const events = await eventsFrom(streamAgentResult(responseWith([body]), metadata));

  assert.equal(events.find((event) => event.type === 'final')?.message, '完整 JSON 回答');
  assert.equal(events.some((event) => event.type === 'error'), false);
});

test('a successful final event carries bounded structured follow-ups', async () => {
  const events = await eventsFrom(streamAgentResult(responseWith([
    delta('回答正文\n\n### 你还可以继续\n1. 比较两种方案'),
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`,
  ]), {
    ...metadata,
    followUps: [{ label: '比较方案', prompt: '比较两种方案', kind: 'question', risk: 'none' }],
  }));

  assert.deepEqual(events.find((event) => event.type === 'final')?.followUps?.map((item) => item.prompt), ['比较两种方案']);
});

test('a completed image stream without content directions sends an explicit empty follow-up list', async () => {
  const events = await eventsFrom(streamAgentResult(responseWith([
    delta('图片已保存。视觉分析暂时失败。'),
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`,
  ]), { ...metadata, images: [{ url: '/image.png' }] }));

  assert.deepEqual(events.find((event) => event.type === 'final')?.followUps, []);
});


test('a bounded interrupted text stream continues once without repeating an already emitted prefix', async () => {
  const prefix = 'A'.repeat(512);
  let continuationCalls = 0;
  const events = await eventsFrom(streamAgentResult(responseWith([delta(prefix)]), {
    ...metadata,
    continueAfterInterruption: async (received) => {
      continuationCalls += 1;
      assert.equal(received, prefix);
      return responseWith([
        delta(`${prefix} - continued`),
        `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`,
      ]);
    },
  }));

  assert.equal(continuationCalls, 1);
  assert.equal(events.find((event) => event.type === 'final')?.message, `${prefix} - continued`);
  assert.equal(events.filter((event) => event.type === 'error').length, 0);
});

test('an explicit output-token limit gets one continuation attempt', async () => {
  const prefix = 'B'.repeat(512);
  let continuationCalls = 0;
  const events = await eventsFrom(streamAgentResult(responseWith([
    delta(prefix),
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'length' }] })}\n\n`,
    'data: [DONE]\n\n',
  ]), {
    ...metadata,
    continueAfterInterruption: async () => {
      continuationCalls += 1;
      return responseWith([
        delta(' final part'),
        `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`,
      ]);
    },
  }));

  assert.equal(continuationCalls, 1);
  assert.equal(events.find((event) => event.type === 'final')?.message, `${prefix} final part`);
});

test('a continuation that also ends early fails without a retry loop', async () => {
  const prefix = 'C'.repeat(512);
  let continuationCalls = 0;
  const events = await eventsFrom(streamAgentResult(responseWith([delta(prefix)]), {
    ...metadata,
    continueAfterInterruption: async () => {
      continuationCalls += 1;
      return responseWith([delta('still incomplete')]);
    },
  }));

  assert.equal(continuationCalls, 1);
  assert.equal(events.some((event) => event.type === 'final'), false);
  assert.equal(events.at(-1).type, 'error');
});

test('short prefixes and unexecuted tool markup never trigger automatic continuation', async () => {
  let continuationCalls = 0;
  const shortEvents = await eventsFrom(streamAgentResult(responseWith([delta('short prefix')]), {
    ...metadata,
    continueAfterInterruption: async () => { continuationCalls += 1; return responseWith([]); },
  }));
  const toolMarkup = `${'D'.repeat(512)}<tool_call>{"name":"dangerous_write","arguments":{}}</tool_call>`;
  const toolEvents = await eventsFrom(streamAgentResult(responseWith([delta(toolMarkup)]), {
    ...metadata,
    continueAfterInterruption: async () => { continuationCalls += 1; return responseWith([]); },
  }));

  assert.equal(continuationCalls, 0);
  assert.equal(shortEvents.at(-1).type, 'error');
  assert.equal(toolEvents.at(-1).type, 'error');
});


test('a continuation that returns no answer text cannot promote the prefix to a final result', async () => {
  const prefix = 'E'.repeat(512);
  let continuationCalls = 0;
  const events = await eventsFrom(streamAgentResult(responseWith([delta(prefix)]), {
    ...metadata,
    continueAfterInterruption: async () => {
      continuationCalls += 1;
      return responseWith([`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`]);
    },
  }));

  assert.equal(continuationCalls, 1);
  assert.equal(events.some((event) => event.type === 'final'), false);
  assert.equal(events.at(-1).type, 'error');
});

test('an explicit provider stream error after partial text does not trigger another billable call', async () => {
  const prefix = 'F'.repeat(512);
  let continuationCalls = 0;
  const events = await eventsFrom(streamAgentResult(responseWith([
    delta(prefix),
    `data: ${JSON.stringify({ error: { message: 'private provider diagnostic' } })}\n\n`,
  ]), {
    ...metadata,
    continueAfterInterruption: async () => {
      continuationCalls += 1;
      return responseWith([delta('continued')]);
    },
  }));

  assert.equal(continuationCalls, 0);
  assert.equal(events.some((event) => event.type === 'final'), false);
  assert.equal(events.at(-1).type, 'error');
  assert.doesNotMatch(events.at(-1).message, /private provider diagnostic/);
});
