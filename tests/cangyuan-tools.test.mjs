import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const { cangyuanDeepSeekToolForModel, cangyuanDeepSeekTtsBillingCharacterCount, truncateCangyuanDeepSeekTtsText } = createTsRequire(process.cwd())('./packages/contracts/cangyuan-tools');
const { createCangyuanToolsApplication } = createTsRequire(process.cwd())('./apps/api/cangyuan-tools-application');

let calls;
const tools = createTsRequire(process.cwd(), {
  './providers': {
    authHeaders: (provider) => ({ Authorization: `Bearer ${provider.apiKey}` }),
    runtimeBaseUrl: (provider) => provider.baseUrl,
  },
})('./lib/cangyuan-tools');
const previousFetch = globalThis.fetch;
test.after(() => { globalThis.fetch = previousFetch; });

function cangyuanProvider(baseUrl = 'https://ai.cangyuansuanli.cn/v1') {
  return { platform: 'cangyuan', baseUrl, apiKey: 'test-key' };
}

test('resolves endpoint model aliases and applies DeepSeek weighted TTS character limits', () => {
  assert.equal(cangyuanDeepSeekToolForModel('deepseek-tools-asr@ID62557'), 'asr');
  assert.equal(cangyuanDeepSeekToolForModel('deepseek-tools-ocr'), 'ocr');
  assert.equal(cangyuanDeepSeekToolForModel('deepseek-chat'), null);
  assert.equal(cangyuanDeepSeekTtsBillingCharacterCount('A中文😀'), 7);
  assert.equal(truncateCangyuanDeepSeekTtsText('a中b', 3), 'a中');
  assert.equal(truncateCangyuanDeepSeekTtsText('😀x', 1), '');
});

test('DeepSeek OCR sends the documented multipart fields and validates the paged result', async () => {
  calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init, form: init.body });
    return Response.json({ id: 'ocr-1', object: 'ocr.result', purpose: 'rich_layout_recognition', page_count: 1, pages: [{ index: 0, text: '# Heading' }] });
  };
  const result = await tools.recognizeCangyuanDocument(cangyuanProvider(), {
    file: { name: 'contract.pdf', mimeType: 'application/pdf', bytes: new Uint8Array([1, 2, 3]) },
    purpose: 'rich_layout_recognition',
  });

  assert.equal(calls[0].url, 'https://direct-api.cangyuansuanli.cn/v1/tools/ocr');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer test-key');
  assert.equal(calls[0].init.headers['Content-Type'], undefined);
  assert.equal(calls[0].form.get('purpose'), 'rich_layout_recognition');
  assert.equal(calls[0].form.get('file').name, 'contract.pdf');
  assert.deepEqual(result.pages, [{ index: 0, text: '# Heading' }]);
});

test('DeepSeek TTS sends the native JSON body and receives WAV audio', async () => {
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init, body: JSON.parse(init.body) });
    return new Response(new Uint8Array([82, 73, 70, 70]), { headers: { 'content-type': 'audio/wav' } });
  };
  calls = [];
  const result = await tools.synthesizeCangyuanDeepSeekTts(cangyuanProvider(), { text: '你好', voiceId: 'tide', format: 'wav' });

  assert.equal(calls[0].url, 'https://direct-api.cangyuansuanli.cn/v1/tools/tts');
  assert.deepEqual(calls[0].body, { text: '你好', voice_id: 'tide', format: 'wav', filter_markdown: true });
  assert.equal(result.contentType, 'audio/wav');
  assert.equal(result.bytes.length, 4);
});

test('DeepSeek ASR sends only the audio file and returns text and duration', async () => {
  calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init, form: init.body });
    return Response.json({ request_id: 'asr-1', text: 'recognized', duration_ms: 2100 });
  };
  const result = await tools.transcribeCangyuanDeepSeekAsr(cangyuanProvider(), {
    file: { name: 'speech.wav', mimeType: 'audio/wav', bytes: new Uint8Array([1, 2, 3]) },
  });

  assert.equal(calls[0].url, 'https://direct-api.cangyuansuanli.cn/v1/tools/asr');
  assert.equal(calls[0].init.headers['Content-Type'], undefined);
  assert.equal([...calls[0].form.keys()].join(','), 'file');
  assert.equal(calls[0].form.get('file').name, 'speech.wav');
  assert.deepEqual(result, { request_id: 'asr-1', text: 'recognized', duration_ms: 2100 });
});

test('OCR application accepts supported uploads and rejects unsupported formats before calling the port', async () => {
  const requests = [];
  const application = createCangyuanToolsApplication({
    async recognizeDocument(input) {
      requests.push(input);
      return { id: 'ocr-2', object: 'ocr.result', purpose: input.purpose, page_count: 0, pages: [] };
    },
  });
  const valid = await application.recognizeDocument({
    providerId: 'provider-1', purpose: 'text_recognition',
    file: { name: 'scan.png', mimeType: 'image/png', bytes: new Uint8Array([1]) },
  });
  assert.equal(valid.id, 'ocr-2');
  assert.equal(requests.length, 1);
  await assert.rejects(application.recognizeDocument({
    providerId: 'provider-1', purpose: 'text_recognition',
    file: { name: 'notes.txt', mimeType: 'text/plain', bytes: new Uint8Array([1]) },
  }), /OCR 支持/);
  assert.equal(requests.length, 1);
});
