import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const previousFetch = globalThis.fetch;
let providerCalls;
const provider = createTsRequire(process.cwd(), {
  './providers': {
    authHeaders: () => ({ Authorization: 'Bearer test-key' }),
    runtimeBaseUrl: (runtimeProvider) => runtimeProvider.baseUrl,
  },
})('./lib/cangyuan-audio-isolation-provider');
const application = createTsRequire(process.cwd())('./apps/api/audio-isolation-application');

test.after(() => { globalThis.fetch = previousFetch; });

test('MiniMax isolation sends only the documented fields and downloads the returned audio URL', async () => {
  providerCalls = [];
  globalThis.fetch = async (url, init) => {
    providerCalls.push({ url: String(url), init });
    if (providerCalls.length === 1) {
      return Response.json({
        audio_url: 'https://cdn.example.test/result.wav',
        metadata: { duration: 12.4 },
        usage: { minutes: 0.25 },
      });
    }
    return new Response(Uint8Array.from([1, 2, 3]), {
      headers: { 'content-type': 'audio/wav' },
    });
  };

  const result = await provider.isolateCangyuanAudio({
    model: { id: 'model-1', rawId: 'minimax-audio-voice-isolator@ID53744', displayName: 'MiniMax 人声提取' },
    provider: { baseUrl: 'https://ai.cangyuansuanli.cn/v1', apiKey: 'test-key' },
  }, {
    modelId: 'model-1', audioUrl: 'https://cdn.example.test/source.mp4', source: 'workspace',
  });

  assert.equal(providerCalls[0].url, 'https://direct-api.cangyuansuanli.cn/v1/audio/speech');
  assert.equal(providerCalls[0].init.method, 'POST');
  assert.equal(providerCalls[0].init.headers.Authorization, 'Bearer test-key');
  assert.deepEqual(JSON.parse(providerCalls[0].init.body), {
    model: 'minimax-audio-voice-isolator@ID53744',
    audio_url: 'https://cdn.example.test/source.mp4',
  });
  assert.equal(providerCalls[1].url, 'https://cdn.example.test/result.wav');
  assert.equal(providerCalls[1].init.headers, undefined);
  assert.equal(providerCalls[1].init.redirect, 'error');
  assert.deepEqual(Array.from(result.data), [1, 2, 3]);
  assert.equal(result.contentType, 'audio/wav');
  assert.equal(result.durationSeconds, 12.4);
  assert.equal(result.billingMinutes, 0.25);
});

test('audio isolation validates the public source URL and records result and usage metadata', async () => {
  const started = [];
  const finished = [];
  const persisted = [];
  const result = await application.isolateAudio({
    modelId: 'minimax-model-id', audioUrl: 'https://cdn.example.test/source.mp3', source: 'workspace',
  }, {
    provider: { isolate: async (input) => {
      assert.equal(input.audioUrl, 'https://cdn.example.test/source.mp3');
      return {
        data: Uint8Array.from([4, 5]), contentType: 'audio/mpeg',
        modelId: input.modelId, modelName: 'MiniMax 人声提取', durationSeconds: 8, billingMinutes: 0.14,
      };
    } },
    persistence: { persist: async (data, contentType) => {
      persisted.push({ data: Array.from(data), contentType });
      return { url: '/api/storage/audio?name=isolated.mp3' };
    } },
    startLog: async (entry) => { started.push(entry); return 'audio-log-1'; },
    finishLog: async (id, patch) => { finished.push({ id, patch }); },
  });

  assert.equal(started[0].sourceAudioName, 'source.mp3');
  assert.equal(started[0].source, 'workspace');
  assert.deepEqual(persisted, [{ data: [4, 5], contentType: 'audio/mpeg' }]);
  assert.equal(result.storageUrl, '/api/storage/audio?name=isolated.mp3');
  assert.equal(finished[0].id, 'audio-log-1');
  assert.equal(finished[0].patch.status, 'success');
  assert.equal(finished[0].patch.audioDurationSeconds, 8);
  assert.equal(finished[0].patch.audioBillingMinutes, 0.14);

  let providerCalls = 0;
  await assert.rejects(() => application.isolateAudio({
    modelId: 'minimax-model-id', audioUrl: 'https://cdn.example.test/source.txt',
  }, {
    provider: { isolate: async () => { providerCalls += 1; throw new Error('must not call'); } },
    persistence: { persist: async () => ({ url: '' }) },
    startLog: async () => 'unused', finishLog: async () => {},
  }), application.AudioIsolationInputError);
  assert.equal(providerCalls, 0);
});

test('audio isolation route returns playable bytes and documented result headers', async () => {
  let released = 0;
  const modules = {
    '@/apps/api/audio-isolation-application': {
      AudioIsolationInputError: class AudioIsolationInputError extends Error {},
      AudioIsolationUnavailableError: class AudioIsolationUnavailableError extends Error {},
    },
    '@/apps/api/audio-isolation-composition': {
      isolateAudioWithSelectedModel: async () => ({
        data: Uint8Array.from([9, 8]), contentType: 'audio/wav',
        modelId: 'minimax-model-id', modelName: 'MiniMax 人声提取',
        storageUrl: '/api/storage/audio?name=isolated.wav', durationSeconds: 5.2, billingMinutes: 0.09,
      }),
    },
    '@/lib/auth': { isTrustedAppRequest: () => true },
    '@/lib/runtime-operation': {
      beginRuntimeRequest: async () => async () => { released += 1; },
      RuntimeDrainingError: class RuntimeDrainingError extends Error {},
    },
  };
  const route = createTsRequire(process.cwd(), modules)('./app/api/audio/isolation/route');
  const response = await route.POST(new Request('http://localhost/api/audio/isolation', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ modelId: 'minimax-model-id', audioUrl: 'https://cdn.example.test/source.mp3' }),
  }));

  assert.equal(response.status, 200);
  assert.deepEqual(Array.from(new Uint8Array(await response.arrayBuffer())), [9, 8]);
  assert.equal(response.headers.get('Content-Type'), 'audio/wav');
  assert.equal(response.headers.get('X-Audio-Extension'), 'wav');
  assert.equal(response.headers.get('X-Audio-Url'), '/api/storage/audio?name=isolated.wav');
  assert.equal(response.headers.get('X-Audio-Duration'), '5.2');
  assert.equal(response.headers.get('X-Audio-Billing-Minutes'), '0.09');
  assert.equal(decodeURIComponent(response.headers.get('X-Audio-Model')), 'MiniMax 人声提取');
  assert.equal(released, 1);
});
