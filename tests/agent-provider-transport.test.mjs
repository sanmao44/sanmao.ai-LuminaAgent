import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const { chatCompletion, fetchStreamingResponse } = createTsRequire(process.cwd())('./lib/providers');
const provider = { id: 'local-test', name: 'Fixture', type: 'openai-compatible', platform: 'custom', baseUrl: 'https://provider.example/v1', apiKey: 'fixture' };
const operations = [
  () => chatCompletion(provider, 'test-model', { messages: [{ role: 'user', content: 'fixture' }] }),
  () => fetchStreamingResponse(`${provider.baseUrl}/chat/completions`, { method: 'POST' }, 3000),
];

test('JSON 与流式 POST 仅对有明确连接前故障的回执允许重连', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  for (const operation of operations) {
    for (const [code, possible] of [['ECONNREFUSED', false], ['ENOTFOUND', false], ['EAI_AGAIN', false],
      ['UND_ERR_CONNECT_TIMEOUT', false], ['ECONNRESET', true], ['UND_ERR_SOCKET', true], ['ETIMEDOUT', true]]) {
      let calls = 0;
      globalThis.fetch = async () => {
        calls++;
        throw new TypeError(code.includes('TIME') ? 'connection timed out' : 'fetch failed', { cause: { code } });
      };
      await assert.rejects(operation(), e => e.providerPossiblyAccepted === possible && e.providerMethod === 'POST', code);
      assert.equal(calls, 1);
    }
    globalThis.fetch = async () => new Response('{}', { status: 429, headers: { 'retry-after': '2' } });
    await assert.rejects(operation(), e => e.providerStatus === 429 && e.providerRetryAfterMs === 2000);
  }
});
