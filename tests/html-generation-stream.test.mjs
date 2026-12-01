import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const { readChatCompletionStream } = createTsRequire(process.cwd())('./lib/agent/html-generation-stream');
const encoder = new TextEncoder();

function sseResponse(chunks) {
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  }), { headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
}

test('HTML stream reader assembles split UTF-8 SSE deltas into a complete message', async () => {
  const first = 'data: {"model":"test-model","choices":[{"index":0,"delta":{"content":"<!doctype html><html><body>骑"},"finish_reason":null}]}\r\n\r\n';
  const second = 'data: {"choices":[{"index":0,"delta":{"content":"车"},"finish_reason":null}]}\r\n\r\n';
  const third = 'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"completion_tokens":2}}\r\n\r\n';
  const bytes = encoder.encode(first + second + third + 'data: [DONE]\r\n\r\n');
  const response = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, bytes.indexOf(0xe9) + 1));
      controller.enqueue(bytes.slice(bytes.indexOf(0xe9) + 1));
      controller.close();
    },
  }), { headers: { 'content-type': 'text/event-stream' } });

  const result = await readChatCompletionStream(response);
  assert.equal(result.model, 'test-model');
  assert.equal(result.choices[0].message.content, '<!doctype html><html><body>骑车');
  assert.equal(result.choices[0].finish_reason, 'stop');
  assert.deepEqual(result.usage, { completion_tokens: 2 });
});

test('HTML stream reader rejects an early close and never returns partial file content', async () => {
  const response = sseResponse([
    'data: {"choices":[{"delta":{"content":"<!doctype html><html>partial"},"finish_reason":null}]}\n\n',
  ]);
  await assert.rejects(readChatCompletionStream(response), (error) => {
    assert.equal(error.providerFailureKind, 'transport');
    assert.equal(error.providerPossiblyAccepted, true);
    assert.match(error.message, /提前结束/);
    return true;
  });
});

test('HTML stream reader treats the provider HTTP status as bounded diagnostic data', async () => {
  const response = new Response('secret provider body must not leak', { status: 502, headers: { 'content-type': 'application/json' } });
  await assert.rejects(readChatCompletionStream(response), (error) => {
    assert.equal(error.providerFailureKind, 'http');
    assert.equal(error.providerStatus, 502);
    assert.equal(error.providerPossiblyAccepted, true);
    assert.doesNotMatch(error.message, /secret provider body/);
    return true;
  });
});

test('HTML stream reader preserves timeout classification when abort closes the reader', async () => {
  const controller = new AbortController();
  const timeout = Object.assign(new Error('HTML deadline exceeded'), { name: 'TimeoutError', providerFailureKind: 'timeout' });
  const response = new Response(new ReadableStream({ start() {} }), { headers: { 'content-type': 'text/event-stream' } });
  const reading = readChatCompletionStream(response, controller.signal);
  controller.abort(timeout);

  await assert.rejects(reading, (error) => {
    assert.equal(error, timeout);
    assert.equal(error.providerPossiblyAccepted, true);
    return true;
  });
});

test('HTML stream reader accepts a complete OpenAI-compatible JSON response', async () => {
  const response = Response.json({
    model: 'json-fallback',
    choices: [{ message: { role: 'assistant', content: '<!doctype html><html></html>' }, finish_reason: 'stop' }],
  });
  const result = await readChatCompletionStream(response);
  assert.equal(result.model, 'json-fallback');
  assert.equal(result.choices[0].message.content, '<!doctype html><html></html>');
});