import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

function createUpscaleRoute(options = {}) {
  const logs = new Map();
  const calls = { persist: 0, providerSignal: 'not-called' };
  const runtimeModel = {
    model: { id: 'legacy-model', rawId: 'seedvr2-7b', displayName: 'Legacy Upscale' },
    provider: { id: 'provider-1', name: 'Test Provider', platform: '65535', baseUrl: 'https://provider.example/v1' },
  };
  const modules = {
    '@/lib/providers': {
      imageDownloadAuth: () => undefined,
      upscaleImage: async (_provider, _model, input, signal) => {
        calls.providerSignal = signal;
        if (options.onProviderCall) await options.onProviderCall({ signal, onTaskAccepted: input.onTaskAccepted });
        if (options.providerError) throw options.providerError;
        return [{ url: 'data:image/png;base64,aW1hZ2U=' }];
      },
    },
    '@/lib/generation-log': {
      appendGenerationLog: async () => {},
      finishGenerationLog: async (id, patch) => logs.set(id, { ...logs.get(id), ...patch }),
      startGenerationLog: async (input, id) => {
        logs.set(id, { ...input, id, status: 'pending' });
        return id;
      },
    },
    '@/lib/image-storage': { resolveStoredImageReference: async (reference) => reference },
    '@/lib/generation-persistence': {
      persistGenerationResult: async ({ images, logId }) => {
        calls.persist += 1;
        logs.set(logId, { ...logs.get(logId), status: 'success', imageUrls: images.map((image) => image.url) });
        return { images, path: '' };
      },
    },
    '@/lib/store': {
      getPublicState: async () => ({ settings: { imageStoragePath: '' }, upscaleConnections: [] }),
      getRuntimeImageModelForCapability: async () => runtimeModel,
    },
    '@/lib/auth': { isTrustedAppRequest: () => true },
    '@/lib/reference-images': { referenceRecordsForLog: () => [] },
    '@/lib/generation-source': { normalizeGenerationSource: (_source, fallback) => fallback },
    '@/apps/worker/task-entry': { runUpscaleGeneration: async () => { throw new Error('unexpected cloud upscale'); } },
    '@/lib/upscale-catalog': { isUpscaleModelId: () => false },
    '@/lib/runtime-operation': {
      beginRuntimeRequest: async () => async () => {},
      RuntimeDrainingError: class RuntimeDrainingError extends Error {},
    },
  };
  const { POST } = createTsRequire(process.cwd(), modules)('./app/api/upscale/route');
  return { POST, logs, calls };
}

function request(signal) {
  return new Request('http://localhost:3210/api/upscale', {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      taskId: 'canvas-upscale-request',
      prompt: 'Upscale this image',
      model: 'legacy-model',
      reference: 'data:image/png;base64,c291cmNl',
      size: '2048x2048',
    }),
  });
}

test('upscale route persists an already received result after the browser disconnects', async () => {
  const controller = new AbortController();
  let identitySaved;
  const route = createUpscaleRoute({ onProviderCall: async ({ onTaskAccepted }) => {
    await onTaskAccepted('accepted-upscale');
    const log = route.logs.get('canvas-upscale-request');
    identitySaved = log.status === 'pending' && log.providerTaskId === 'accepted-upscale';
    controller.abort();
  } });
  const response = await route.POST(request(controller.signal));

  assert.equal(response.status, 200);
  assert.equal(route.calls.providerSignal, undefined);
  assert.equal(identitySaved, true);
  assert.equal(route.calls.persist, 1);
  assert.equal(route.logs.get('canvas-upscale-request').status, 'success');
});

test('upscale route keeps ambiguous provider acceptance recoverable without retrying it', async () => {
  const providerError = Object.assign(new Error('upstream response was lost'), {
    providerPossiblyAccepted: true,
    providerTaskId: 'provider-task-1',
  });
  const route = createUpscaleRoute({ providerError });
  const response = await route.POST(request());
  const body = await response.json();

  assert.equal(response.status, 502);
  assert.equal(body.providerPossiblyAccepted, true);
  assert.equal(body.providerTaskId, 'provider-task-1');
  assert.equal(route.logs.get('canvas-upscale-request').status, 'pending');
  assert.equal(route.logs.get('canvas-upscale-request').providerTaskId, 'provider-task-1');
  assert.equal(body.upscaleRequestNotSubmitted, undefined);
  assert.equal(body.upscaleTaskTerminal, undefined);
  assert.equal(route.calls.persist, 0);
});

test('upscale only marks a missing input as unsubmitted before calling the provider', async () => {
  const route = createUpscaleRoute();
  const response = await route.POST(new Request('http://localhost/api/upscale', {
    method: 'POST', body: JSON.stringify({ taskId: 'bad-input' }),
  }));
  assert.equal(response.status, 400);
  assert.equal((await response.json()).upscaleRequestNotSubmitted, true);
  assert.equal(route.calls.providerSignal, 'not-called');
});

test('upscale distinguishes a terminal provider task from a stopped local wait', async () => {
  const terminal = Object.assign(new Error('provider task rejected'), { providerTaskTerminalFailure: true });
  const route = createUpscaleRoute({ providerError: terminal });
  const response = await route.POST(request());
  assert.equal((await response.json()).upscaleTaskTerminal, true);
  assert.equal(route.logs.get('canvas-upscale-request').errorCode, 'upscale_provider_failed');

  const cancelled = createUpscaleRoute({ providerError: new Error('GENERATION_CANCELLED') });
  const stopped = await cancelled.POST(request());
  assert.equal(stopped.status, 499);
  assert.equal((await stopped.json()).upscaleTaskTerminal, undefined);
});
