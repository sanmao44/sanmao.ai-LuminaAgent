import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { Agent } from 'undici';
import test, { afterEach } from 'node:test';
import ts from 'typescript';

const sourceUrl = new URL('../lib/video-providers.ts', import.meta.url);
const source = await readFile(sourceUrl, 'utf8');
const cangyuanCapabilitiesSource = (await readFile(new URL('../lib/cangyuan-video-capabilities.ts', import.meta.url), 'utf8'))
  .replace("import { parseCangyuanRoutedModelName } from '../packages/contracts/cangyuan-model-routing';", '');
const cangyuanVideoCatalogGeneratedSource = await readFile(new URL('../lib/cangyuan-video-model-catalog.generated.ts', import.meta.url), 'utf8');
const cangyuanRoutingSource = await readFile(new URL('../packages/contracts/cangyuan-model-routing.ts', import.meta.url), 'utf8');
const cangyuanVideoCatalogSource = await readFile(new URL('../lib/cangyuan-video-model-catalog.ts', import.meta.url), 'utf8');
const videoPlatformSource = await readFile(new URL('../lib/video-platform.ts', import.meta.url), 'utf8');
const cangyuanProviderSource = await readFile(new URL('../lib/cangyuan-provider.ts', import.meta.url), 'utf8');
const signedSource = await readFile(new URL('../lib/signed-media.ts', import.meta.url), 'utf8');
globalThis.__providerTestSharp = sharp;
globalThis.__providerTestUndiciAgent = Agent;
const signedCompiled = ts.transpileModule(signedSource
  .replace("import { Agent } from 'undici';", 'const Agent = globalThis.__providerTestUndiciAgent;')
  .replace("import { isSvgImageBytes } from './svg-image';", 'const isSvgImageBytes = () => false;')
  .replace("import sharp from 'sharp';", 'const sharp = globalThis.__providerTestSharp;')
  .replace(/import \{ resolveStoredFileWithFallback \} from '\.\/image-storage';\r?\n/, 'const resolveStoredFileWithFallback = () => null;\n')
  .replace(/import \{ resolveStoredVideoFileWithFallback \} from '\.\/video-storage';\r?\n/, 'const resolveStoredVideoFileWithFallback = () => null;\n')
  .replace(/import \{ resolveStoredAudioFileWithFallback \} from '\.\/audio-storage';\r?\n/, 'const resolveStoredAudioFileWithFallback = () => null;\n')
  .replace(/import \{ isSqliteActive \} from '\.\/database\/sqlite';\r?\n/, 'const isSqliteActive = () => false;\n')
  .replace(/import \{ readAuthoritativeProviderSettings \} from '\.\/repositories\/server-provider-config';\r?\n/, 'const readAuthoritativeProviderSettings = () => null;\n')
  .replace(/import \{ renameWithRetry, withFileLock \} from '\.\/file-lock';\r?\n/, 'const withFileLock = async (_filePath, operation) => operation(); const renameWithRetry = async (from, to, renameFile = rename) => renameFile(from, to);\n')
  .replace(/import \{ resolveLocalDataDir, resolveProviderConfigDir \} from '\.\/data-paths';\r?\n/, 'const resolveLocalDataDir = () => process.env.SANMAO_DATA_DIR || path.join(process.cwd(), ".data"); const resolveProviderConfigDir = resolveLocalDataDir;\n'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  fileName: new URL('../lib/signed-media.ts', import.meta.url).pathname,
}).outputText;
const signedModuleUrl = `data:text/javascript;base64,${Buffer.from(signedCompiled).toString('base64')}`;
const bundledSource = `const __signedMedia = await import(${JSON.stringify(signedModuleUrl)});\n${videoPlatformSource}\n${cangyuanVideoCatalogGeneratedSource}\n${cangyuanVideoCatalogSource
  .replace("import { CANGYUAN_VIDEO_MODEL_CATALOG } from './cangyuan-video-model-catalog.generated';", '')
  .replace("import { speechVoiceLabel } from '@/packages/contracts/audio-synthesis';", 'const speechVoiceLabel = () => "";')}\n${cangyuanRoutingSource}\n${cangyuanCapabilitiesSource
  .replace(/import \{[^}]+\} from '\.\/cangyuan-video-model-catalog';\r?\n/g, '')}\n${cangyuanProviderSource}\n${source
  .replace(/import \{[^}]+\} from '\.\/video-platform';\r?\n/, '')
  .replace("import { isJimengCanvasCliAvailable, resolveJimengCanvasCliCommand } from './jimeng-cli';", "const isJimengCanvasCliAvailable = () => false; const resolveJimengCanvasCliCommand = (value) => value || 'dreamina-canvas';")
  .replace("import { buildCangyuanVideoPayload } from './cangyuan-video-capabilities';", '')
  .replace("import { isCangyuanProvider } from './cangyuan-provider';", '')
  .replace("(await import('./signed-media')).preparePublicMediaUrl", '__signedMedia.preparePublicMediaUrl')}`;
const compiled = ts.transpileModule(bundledSource, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  fileName: sourceUrl.pathname,
}).outputText;
const video = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
delete globalThis.__providerTestSharp;
delete globalThis.__providerTestUndiciAgent;

const cliSourceUrl = new URL('../lib/jimeng-cli.ts', import.meta.url);
const cliSource = await readFile(cliSourceUrl, 'utf8');
const cliCompiled = ts.transpileModule(cliSource, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  fileName: cliSourceUrl.pathname,
}).outputText;
const jimengCli = await import(`data:text/javascript;base64,${Buffer.from(cliCompiled).toString('base64')}`);

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function provider(overrides = {}) {
  return {
    id: 'p1', name: 'fixture', type: 'openai-compatible', platform: '65535',
    baseUrl: 'https://gateway.example/v1', apiKey: 'secret',
    videoTransport: 'native-task', videoBaseUrl: 'https://task-api.example',
    videoTaskPath: '/v1/tasks', videoTaskStatusPath: '/v1/tasks/{id}',
    videoGenerationPath: '/v1/videos', authHeader: 'Authorization', authPrefix: 'Bearer ',
    ...overrides,
  };
}

test('builds the 65535 native task payload and preserves idempotency', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ task_id: 'task-123', status: 'pending' }), { status: 202, headers: { 'content-type': 'application/json' } });
  };
  const result = await video.submitRemoteVideo(provider(), 'seedance-video', {
    prompt: 'cinematic ocean sunrise', operation: 'generate', seconds: 5, aspectRatio: '16:9', resolution: '720p',
    firstFrame: 'https://example.com/first.png', referenceImages: [],
  }, 'idem-123');
  assert.equal(result.providerTaskId, 'task-123');
  assert.equal(result.status, 'pending');
  assert.equal(calls[0].url, 'https://task-api.example/v1/tasks');
  assert.equal(calls[0].init.headers['Idempotency-Key'], 'idem-123');
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    kind: 'video', model: 'seedance-video', operation: 'generate', input: {
      prompt: 'cinematic ocean sunrise', seconds: 5, aspect_ratio: '16:9', resolution: '720p', input_mode: 'first_frame',
      input_reference: { image_url: 'https://example.com/first.png' }, reference_image_urls: [], audio_urls: [],
    },
  });
});

test('maps native two-frame input to the documented reference mode', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ task_id: 'task-frames', status: 'pending' }), { status: 202, headers: { 'content-type': 'application/json' } });
  };
  await video.submitRemoteVideo(provider(), 'veo-omni-3-1', {
    prompt: 'smooth transition', seconds: 5, aspectRatio: '16:9', resolution: '720p',
    firstFrame: 'https://example.com/first.png', lastFrame: 'https://example.com/last.png',
  }, 'idem-frames');
  const payload = JSON.parse(calls[0].init.body);
  assert.equal(payload.input.input_mode, 'reference');
  assert.deepEqual(payload.input.reference_image_urls, ['https://example.com/first.png', 'https://example.com/last.png']);
  assert.equal(payload.input.input_reference, undefined);
  assert.equal(payload.input.last_frame_url, undefined);
  assert.notEqual(payload.input.input_mode, 'frames');
});

test('keeps legacy 65535 hosts on the native task transport', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ task_id: 'legacy-task', status: 'pending' }), { status: 202, headers: { 'content-type': 'application/json' } });
  };
  const result = await video.submitRemoteVideo({ ...provider(), platform: 'custom', baseUrl: 'https://task-api-1-cn.65535.space', videoTransport: undefined, videoBaseUrl: '' }, 'legacy-video', {
    prompt: 'legacy host', seconds: 5, aspectRatio: '16:9', resolution: '720p', referenceImages: [],
  }, 'idem-legacy');
  assert.equal(result.providerTaskId, 'legacy-task');
  assert.equal(calls[0].url, 'https://task-api-1-cn.65535.space/v1/tasks');
});

test('normalizes done results from common video URL fields', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ id: 'v-1', status: 'completed', result_urls: ['https://cdn.example/a.mp4'], cost_usd: 0.42 }), { status: 200, headers: { 'content-type': 'application/json' } });
  const result = await video.submitRemoteVideo(provider({ platform: 'custom', videoTransport: 'openai-videos', videoBaseUrl: 'https://compat.example', videoTaskStatusPath: '/v1/videos/{id}' }), 'sora-compatible', { prompt: 'a paper boat', seconds: 5, aspectRatio: '16:9', resolution: '720p' }, 'idem-456');
  assert.equal(result.status, 'done');
  assert.equal(result.videos[0].url, 'https://cdn.example/a.mp4');
  assert.equal(result.costUsd, 0.42);
});

test('Cangyuan video submission rejects models outside the official catalog', async () => {
  let request;
  globalThis.fetch = async (url, init) => {
    request = { url: String(url), init };
    return new Response(JSON.stringify({ task_id: 'cangyuan-task-1', status: 'queued' }), { status: 202, headers: { 'content-type': 'application/json' } });
  };
  await assert.rejects(video.submitRemoteVideo(provider({
    platform: 'custom',
    videoTransport: 'cangyuan-videos',
    videoBaseUrl: 'https://api.cangyuan.example/v1',
    videoGenerationPath: undefined,
  }), 'cangyuan-video-model', { prompt: 'a paper boat' }, 'cangyuan-idem-1'), /未出现在当前官方目录/u);
  assert.equal(request, undefined);
});

test('recognizes an existing Cangyuan API hostname with a documented model when its provider was saved as generic', async () => {
  let request;
  globalThis.fetch = async (url, init) => {
    request = { url: String(url), init };
    return new Response(JSON.stringify({ task_id: 'legacy-cangyuan-task', status: 'queued' }), { status: 202, headers: { 'content-type': 'application/json' } });
  };
  const result = await video.submitRemoteVideo(provider({
    platform: 'custom',
    baseUrl: 'https://ai.cangyuansuanli.cn/v1',
    videoTransport: undefined,
    videoBaseUrl: '',
    videoGenerationPath: undefined,
  }), 'sd20-seedance-2.0-fast', { prompt: 'a paper boat', seconds: 8, aspectRatio: '16:9' }, 'legacy-cangyuan-idem');

  assert.equal(request.url, 'https://ai.cangyuansuanli.cn/v1/videos');
  assert.deepEqual(JSON.parse(request.init.body), {
    model: 'sd20-seedance-2.0-fast',
    prompt: 'a paper boat',
    duration: 8,
    aspect_ratio: '16:9',
    resolution: '480p',
  });
  assert.equal(result.providerTaskId, 'legacy-cangyuan-task');
});

test('Cangyuan Seedance Fast maps only its documented video fields', async () => {
  let request;
  globalThis.fetch = async (url, init) => {
    request = { url: String(url), init };
    return new Response(JSON.stringify({ task_id: 'cangyuan-seedance-task', status: 'queued' }), { status: 202, headers: { 'content-type': 'application/json' } });
  };
  const result = await video.submitRemoteVideo(provider({
    platform: 'custom',
    videoTransport: 'cangyuan-videos',
    videoBaseUrl: 'https://api.cangyuan.example/v1',
    videoGenerationPath: undefined,
  }), 'sd20-seedance-2.0-fast', {
    prompt: 'slow camera move through a garden',
    seconds: 8,
    aspectRatio: '4:3',
    resolution: '720p',
    referenceImages: ['https://assets.example/reference.png'],
    referenceVideos: ['https://assets.example/reference.mp4'],
    audios: ['https://assets.example/reference.wav'],
  }, 'cangyuan-seedance-idem');

  assert.equal(request.url, 'https://api.cangyuan.example/v1/videos');
  assert.deepEqual(JSON.parse(request.init.body), {
    model: 'sd20-seedance-2.0-fast',
    prompt: 'slow camera move through a garden',
    duration: 8,
    aspect_ratio: '4:3',
    resolution: '720p',
    reference_image_urls: ['https://assets.example/reference.png'],
    reference_videos: ['https://assets.example/reference.mp4'],
    reference_audios: ['https://assets.example/reference.wav'],
  });
  assert.equal(result.providerTaskId, 'cangyuan-seedance-task');
});

test('Cangyuan Gemini reference images stay on the reference-image wire field', async () => {
  let request;
  globalThis.fetch = async (url, init) => {
    request = { url: String(url), init };
    return new Response(JSON.stringify({ task_id: 'cangyuan-gemini-reference', status: 'queued' }), { status: 202, headers: { 'content-type': 'application/json' } });
  };
  await video.submitRemoteVideo(provider({
    platform: 'cangyuan', videoTransport: 'cangyuan-videos', videoBaseUrl: 'https://api.cangyuan.example/v1',
  }), 'gf1-gemini-omni-1.2-flash', {
    prompt: 'preserve the referenced subject', referenceImages: ['https://assets.example/reference.png'],
  }, 'cangyuan-gemini-reference-idem');
  assert.equal(request.url, 'https://api.cangyuan.example/v1/videos');
  const body = JSON.parse(request.init.body);
  assert.deepEqual(body.reference_image_urls, ['https://assets.example/reference.png']);
  assert.equal('first_image_url' in body, false);
});

test('legacy OpenAI transport on a Cangyuan connection submits the documented first-frame fields once', async () => {
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    return new Response(JSON.stringify(init.method === 'POST'
      ? { id: 'task-gf1-first-frame', status: 'queued' }
      : { id: 'task-gf1-first-frame', status: 'completed', video_url: 'https://cdn.example/gf1.mp4' }), {
      status: init.method === 'POST' ? 202 : 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  const legacyProvider = provider({
    platform: 'custom',
    baseUrl: 'https://direct-api.cangyuansuanli.cn/v1',
    videoBaseUrl: '',
    videoTransport: 'openai-videos',
  });
  const submitted = await video.submitRemoteVideo(legacyProvider, 'gf1-gemini-omni-1.2-flash', {
    prompt: 'preserve the first frame', seconds: 15, aspectRatio: '9:16', resolution: '1080P',
    firstFrame: 'https://assets.example/first.png',
  }, 'idem-gf1-first-frame');
  assert.equal(submitted.status, 'pending');
  assert.equal(submitted.providerTaskId, 'task-gf1-first-frame');
  assert.deepEqual(JSON.parse(requests[0].init.body), {
    model: 'gf1-gemini-omni-1.2-flash', prompt: 'preserve the first frame',
    duration: 15, aspect_ratio: '9:16', resolution: '1080P',
    first_image_url: 'https://assets.example/first.png',
  });
  const completed = await video.pollRemoteVideo(legacyProvider, submitted.providerTaskId);
  assert.equal(completed.status, 'done');
  assert.deepEqual(completed.videos, [{ url: 'https://cdn.example/gf1.mp4' }]);
  assert.deepEqual(requests.map(({ url, init }) => [init.method, url]), [
    ['POST', 'https://direct-api.cangyuansuanli.cn/v1/videos'],
    ['GET', 'https://direct-api.cangyuansuanli.cn/v1/videos/task-gf1-first-frame'],
  ]);
  assert.equal(requests[0].init.headers['Idempotency-Key'], 'idem-gf1-first-frame');
});

test('Cangyuan connections with legacy OpenAI transport preserve reference-image input', async () => {
  let request;
  globalThis.fetch = async (url, init) => {
    request = { url: String(url), init };
    return new Response(JSON.stringify({ id: 'task-gf1-reference', status: 'queued' }), { status: 202 });
  };
  await video.submitRemoteVideo(provider({
    platform: 'cangyuan', baseUrl: 'https://gateway.example/v1', videoBaseUrl: '', videoTransport: 'openai-videos',
  }), 'gf1-gemini-omni-1.2-flash', {
    prompt: 'preserve the referenced subject', referenceImages: ['https://assets.example/reference.png'],
  }, 'idem-gf1-reference');
  assert.deepEqual(JSON.parse(request.init.body), {
    model: 'gf1-gemini-omni-1.2-flash', prompt: 'preserve the referenced subject',
    duration: 5, aspect_ratio: '16:9', resolution: '720P',
    reference_image_urls: ['https://assets.example/reference.png'],
  });
});

test('explicit native task configuration remains authoritative for custom video adapters', () => {
  assert.equal(video.resolveVideoTransport(provider({
    platform: 'cangyuan', baseUrl: 'https://direct-api.cangyuansuanli.cn/v1', videoTransport: 'native-task',
  })), 'native-task');
  assert.equal(video.resolveVideoTransport(provider({
    platform: 'custom', baseUrl: 'https://compat.example/v1', videoTransport: 'openai-videos',
  })), 'openai-videos');
});

test('Cangyuan polling repairs all inherited native task path placeholders', async () => {
  const requestedUrls = [];
  globalThis.fetch = async (url) => {
    requestedUrls.push(String(url));
    return new Response(JSON.stringify({ status: 'in_progress' }), { status: 200 });
  };
  for (const statusPath of ['/v1/tasks/{id}', '/v1/tasks/{taskId}', ' /v1/tasks/{task_id}/ ']) {
    const result = await video.pollRemoteVideo(provider({
      platform: 'custom', baseUrl: 'https://ai.cangyuansuanli.cn/v1', videoBaseUrl: '',
      videoTransport: 'cangyuan-videos', videoTaskStatusPath: statusPath,
    }), 'task /?');
    assert.equal(result.status, 'running');
  }
  assert.deepEqual(requestedUrls, Array(3).fill('https://ai.cangyuansuanli.cn/v1/videos/task%20%2F%3F'));
});

test('Cangyuan polling preserves custom status query paths', async () => {
  let requestedUrl;
  globalThis.fetch = async (url) => {
    requestedUrl = String(url);
    return new Response(JSON.stringify({ status: 'in_progress' }), { status: 200 });
  };
  await video.pollRemoteVideo(provider({
    platform: 'cangyuan', videoTransport: 'cangyuan-videos',
    videoBaseUrl: 'https://gateway.example/v1', videoTaskStatusPath: '/custom/video-status/{task_id}',
  }), 'task-1');
  assert.equal(requestedUrl, 'https://gateway.example/v1/custom/video-status/task-1');
});

test('Cangyuan video polling uses the video task endpoint and parses data URL results', async () => {
  let request;
  globalThis.fetch = async (url, init) => {
    request = { url: String(url), init };
    return new Response(JSON.stringify({
      task_id: 'cangyuan-task-2',
      status: 'completed',
      data: [{ url: 'https://cdn.example/cangyuan.mp4' }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const result = await video.pollRemoteVideo(provider({
    platform: 'custom',
    videoTransport: 'cangyuan-videos',
    videoBaseUrl: 'https://api.cangyuan.example/v1',
    videoTaskStatusPath: undefined,
  }), 'cangyuan-task-2');

  assert.equal(request.url, 'https://api.cangyuan.example/v1/videos/cangyuan-task-2');
  assert.equal(request.init.method, 'GET');
  assert.equal(result.status, 'done');
  assert.deepEqual(result.videos, [{ url: 'https://cdn.example/cangyuan.mp4' }]);
});

test('Cangyuan video polling also accepts the documented video_url result field', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({
    task_id: 'cangyuan-task-3',
    status: 'completed',
    progress: 100,
    usage: { completion_tokens: 121, total_tokens: 128 },
    video_url: 'https://cdn.example/cangyuan-video-url.mp4',
  }), { status: 200, headers: { 'content-type': 'application/json' } });
  const result = await video.pollRemoteVideo(provider({
    platform: 'custom',
    videoTransport: 'cangyuan-videos',
    videoBaseUrl: 'https://api.cangyuan.example/v1',
    videoTaskStatusPath: undefined,
  }), 'cangyuan-task-3');

  assert.equal(result.status, 'done');
  assert.deepEqual(result.videos, [{ url: 'https://cdn.example/cangyuan-video-url.mp4' }]);
  assert.equal(result.progress, 100);
  assert.deepEqual(result.usage, { completionTokens: 121, totalTokens: 128 });
});

test('Cangyuan queued responses do not treat echoed reference media as generated videos', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({
    task_id: 'cangyuan-task-queued',
    status: 'queued',
    reference_videos: ['https://assets.example/reference.mp4'],
  }), { status: 202, headers: { 'content-type': 'application/json' } });
  const result = await video.pollRemoteVideo(provider({
    platform: 'custom',
    videoTransport: 'cangyuan-videos',
    videoBaseUrl: 'https://api.cangyuan.example/v1',
    videoTaskStatusPath: undefined,
  }), 'cangyuan-task-queued');

  assert.equal(result.status, 'pending');
  assert.deepEqual(result.videos, []);
});

test('relays local images for a non-Agnes OpenAI-compatible video provider', async () => {
  const previous = {
    relay: process.env.SANMAO_MEDIA_RELAY_URL,
    defaultRelay: process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL,
    publicBase: process.env.SANMAO_PUBLIC_BASE_URL,
  };
  process.env.SANMAO_MEDIA_RELAY_URL = 'https://relay.example';
  delete process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL;
  delete process.env.SANMAO_PUBLIC_BASE_URL;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url) === 'https://relay.example/api/relay/media') {
      assert.equal(init.body.get('kind'), 'image');
      assert.equal(init.body.get('file').type, 'image/png');
      return new Response(JSON.stringify({ ok: true, url: 'https://relay.example/api/relay/media/signed-token' }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ id: 'remote-video-task', status: 'queued' }), { status: 202, headers: { 'content-type': 'application/json' } });
  };
  try {
    const result = await video.submitRemoteVideo(provider({ platform: 'custom', videoTransport: 'openai-videos', videoBaseUrl: 'https://compat.example' }), 'remote-video-model', {
      prompt: 'a paper boat', seconds: 5, firstFrame: 'data:image/png;base64,AAECAw==',
    }, 'idem-relay');
    assert.equal(result.providerTaskId, 'remote-video-task');
    assert.deepEqual(calls.map((call) => call.url), [
      'https://relay.example/api/relay/media',
      'https://compat.example/v1/videos',
    ]);
    const payload = JSON.parse(calls[1].init.body);
    assert.equal(payload.first_frame, 'https://relay.example/api/relay/media/signed-token');
    assert.equal(payload.input_reference, undefined);
  } finally {
    if (previous.relay === undefined) delete process.env.SANMAO_MEDIA_RELAY_URL; else process.env.SANMAO_MEDIA_RELAY_URL = previous.relay;
    if (previous.defaultRelay === undefined) delete process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL; else process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL = previous.defaultRelay;
    if (previous.publicBase === undefined) delete process.env.SANMAO_PUBLIC_BASE_URL; else process.env.SANMAO_PUBLIC_BASE_URL = previous.publicBase;
  }
});

test('does not contact the relay for non-Agnes text-to-video', async () => {
  const previous = process.env.SANMAO_MEDIA_RELAY_URL;
  process.env.SANMAO_MEDIA_RELAY_URL = 'https://relay.example';
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ id: 'remote-text-task', status: 'queued' }), { status: 202, headers: { 'content-type': 'application/json' } });
  };
  try {
    await video.submitRemoteVideo(provider({ platform: 'custom', videoTransport: 'openai-videos', videoBaseUrl: 'https://compat.example' }), 'remote-video-model', {
      prompt: 'a paper boat', seconds: 5,
    }, 'idem-text-relay');
    assert.deepEqual(calls, ['https://compat.example/v1/videos']);
  } finally {
    if (previous === undefined) delete process.env.SANMAO_MEDIA_RELAY_URL; else process.env.SANMAO_MEDIA_RELAY_URL = previous;
  }
});

test('accepts a top-level id as a native asynchronous task identifier', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ id: 'native-id-1', status: 'queued' }), { status: 202, headers: { 'content-type': 'application/json' } });
  const result = await video.submitRemoteVideo(provider(), 'veo-omni-3-1', { prompt: 'a quiet lake', seconds: 8, resolution: '720p' }, 'idem-top-level-id');
  assert.equal(result.providerTaskId, 'native-id-1');
  assert.equal(result.status, 'pending');
});

test('maps pending and failed task status responses', async () => {
  const responses = [
    new Response(JSON.stringify({ state: 'running' }), { status: 200 }),
    new Response(JSON.stringify({ state: 'failed', error: { message: 'quota' } }), { status: 200 }),
  ];
  globalThis.fetch = async () => responses.shift();
  const pending = await video.pollRemoteVideo(provider(), 'task-1');
  const failed = await video.pollRemoteVideo(provider(), 'task-1');
  assert.equal(pending.status, 'running');
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'quota');
});

test('uses /v1/videos/{id} when auto mode targets a standard compatible provider', async () => {
  let requestedUrl = '';
  globalThis.fetch = async (url) => {
    requestedUrl = String(url);
    return new Response(JSON.stringify({ status: 'running' }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const result = await video.pollRemoteVideo(provider({
    platform: 'custom', baseUrl: 'https://compat.example/v1', videoBaseUrl: '', videoTransport: 'auto', videoTaskStatusPath: '/v1/tasks/{id}',
  }), 'task-auto');
  assert.equal(result.status, 'running');
  assert.equal(requestedUrl, 'https://compat.example/v1/videos/task-auto');
});

test('surfaces 429 and retry-after for exponential backoff', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ message: 'slow down' }), { status: 429, headers: { 'retry-after': '4' } });
  await assert.rejects(() => video.pollRemoteVideo(provider(), 'task-429'), (error) => {
    assert.equal(error.status, 429);
    assert.equal(error.retryAfterMs, 4000);
    return true;
  });
});

test('POST timeouts and gateway errors preserve uncertain acceptance without retrying the request', async () => {
  for (const status of [408, 500, 502, 503, 504]) {
    let requestCount = 0;
    globalThis.fetch = async () => {
      requestCount += 1;
      return new Response(JSON.stringify({ error: { message: 'upstream response unavailable' } }), {
        status, headers: { 'content-type': 'application/json' },
      });
    };
    await assert.rejects(
      () => video.submitRemoteVideo(provider(), 'video-model', { prompt: 'one video', seconds: 5 }, 'idem-uncertain'),
      (error) => {
        assert.equal(error.status, status);
        assert.equal(error.possiblyAccepted, true);
        return true;
      },
    );
    assert.equal(requestCount, 1);
  }
});

test('explicit HTTP rejection does not mark a video POST as possibly accepted', async () => {
  for (const status of [400, 401, 403, 422, 429]) {
    let requestCount = 0;
    globalThis.fetch = async () => {
      requestCount += 1;
      return new Response(JSON.stringify({ error: { message: 'video rejected' } }), { status });
    };
    await assert.rejects(
      () => video.submitRemoteVideo(provider(), 'video-model', { prompt: 'one video', seconds: 5 }, 'idem-rejected'),
      (error) => {
        assert.equal(error.status, status);
        assert.equal(error.possiblyAccepted, undefined);
        return true;
      },
    );
    assert.equal(requestCount, 1);
  }
});

test('unreadable or malformed successful POST responses preserve uncertain acceptance', async () => {
  const responses = [
    () => new Response(new ReadableStream({ start(controller) { controller.error(new Error('terminated')); } }), { status: 202 }),
    () => new Response('not valid JSON', { status: 200 }),
    () => new Response(JSON.stringify({ status: 'queued' }), { status: 202 }),
  ];
  for (const response of responses) {
    let requestCount = 0;
    globalThis.fetch = async () => { requestCount += 1; return response(); };
    await assert.rejects(
      () => video.submitRemoteVideo(provider(), 'video-model', { prompt: 'one video', seconds: 5 }, 'idem-malformed'),
      (error) => {
        assert.equal(error.possiblyAccepted, true);
        return true;
      },
    );
    assert.equal(requestCount, 1);
  }
});

test('a Cangyuan submission without its task handle is possibly accepted', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ status: 'queued' }), { status: 202 });
  await assert.rejects(
    () => video.submitRemoteVideo(provider({ videoTransport: 'cangyuan-videos' }), 'gf1-gemini-omni-1.2-flash', {
      prompt: 'one video',
    }, 'idem-cangyuan-missing-handle'),
    (error) => {
      assert.equal(error.code, 'CANGYUAN_VIDEO_TASK_ID_MISSING');
      assert.equal(error.possiblyAccepted, true);
      return true;
    },
  );
});

test('query failures never become possibly accepted submissions', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'gateway unavailable' } }), { status: 502 });
  await assert.rejects(() => video.pollRemoteVideo(provider(), 'existing-task'), (error) => {
    assert.equal(error.status, 502);
    assert.equal(error.possiblyAccepted, undefined);
    return true;
  });
});

test('maps Dreamina image and frame inputs to their official flags', () => {
  assert.deepEqual(video.buildJimengCliArgs({ prompt: 'single image', firstFrame: 'first.png', seconds: 5, resolution: '720p' }), [
    'image2video', '--image', 'first.png', '--prompt', 'single image', '--duration', '5', '--video_resolution', '720p',
  ]);
  assert.deepEqual(video.buildJimengCliArgs({ prompt: 'between frames', firstFrame: 'first.png', lastFrame: 'last.png', seconds: 8, resolution: '1080p' }), [
    'frames2video', '--first', 'first.png', '--last', 'last.png', '--prompt', 'between frames', '--duration', '8', '--video_resolution', '1080p',
  ]);
});

test('maps Dreamina multimodal inputs without leaking unsupported frame flags', () => {
  assert.deepEqual(video.buildJimengCliArgs({ prompt: 'edit this', firstFrame: 'cover.png', referenceVideo: 'source.mp4', audio: 'voice.mp3', seconds: 5, aspectRatio: '16:9', resolution: '720p' }), [
    'multimodal2video', '--image', 'cover.png', '--video', 'source.mp4', '--audio', 'voice.mp3', '--prompt', 'edit this', '--duration', '5', '--ratio', '16:9', '--video_resolution', '720p',
  ]);
});

test('passes the selected Jimeng model version and resolution', () => {
  assert.deepEqual(video.buildJimengCliArgs({ prompt: 'a scene', seconds: 8, aspectRatio: '16:9', resolution: '1080p' }, 'seedance-2.5'), [
    'text2video', '--model_version', 'seedance2.5', '--prompt', 'a scene', '--duration', '8', '--ratio', '16:9', '--video_resolution', '1080p',
  ]);
  assert.equal(video.jimengModelVersion('seedance2.0_vip'), 'seedance2.0_vip');
  assert.equal(video.jimengModelVersion('seedance2.0mini'), 'seedance2.0mini');
  assert.equal(video.jimengModelVersion('seedance2.0fast'), 'seedance2.0fast');
  assert.equal(video.jimengModelVersion('seedance2.0fast_vip'), 'seedance2.0fast_vip');
  assert.equal(video.jimengModelVersion('jimeng-cli-video'), undefined);
});

test('preserves native 65535 multi-video and multi-audio inputs', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ task_id: 'task-multi', status: 'pending' }), { status: 202, headers: { 'content-type': 'application/json' } });
  };
  await video.submitRemoteVideo(provider(), 'seedance-2.0', {
    prompt: 'multi modal scene', seconds: 5, aspectRatio: '16:9', resolution: '720p',
    referenceVideos: ['https://example.com/a.mp4', 'https://example.com/b.mp4'],
    audios: ['https://example.com/a.mp3', 'https://example.com/b.mp3'],
  }, 'idem-multi');
  const payload = JSON.parse(calls[0].init.body);
  assert.deepEqual(payload.input.video, ['https://example.com/a.mp4', 'https://example.com/b.mp4']);
  assert.deepEqual(payload.input.audio_urls, ['https://example.com/a.mp3', 'https://example.com/b.mp3']);
});

test('maps Dreamina array media to repeated multimodal flags', () => {
  assert.deepEqual(video.buildJimengCliArgs({
    prompt: 'blend the sources', referenceVideos: ['a.mp4', 'b.mp4'], audios: ['a.mp3', 'b.mp3'], seconds: 5, aspectRatio: '16:9', resolution: '720p',
  }), [
    'multimodal2video', '--video', 'a.mp4', '--video', 'b.mp4', '--audio', 'a.mp3', '--audio', 'b.mp3', '--prompt', 'blend the sources', '--duration', '5', '--ratio', '16:9', '--video_resolution', '720p',
  ]);
});

test('routes selected-model multi-image references through multimodal CLI', () => {
  assert.deepEqual(video.buildJimengCliArgs({
    prompt: 'preserve the subject', referenceImages: ['a.png', 'b.png'], seconds: 15, aspectRatio: '16:9', resolution: '720p',
  }, 'seedance2.0fast'), [
    'multimodal2video', '--model_version', 'seedance2.0fast', '--image', 'a.png', '--image', 'b.png', '--prompt', 'preserve the subject', '--duration', '15', '--ratio', '16:9', '--video_resolution', '720p',
  ]);
});

test('matches the official Dreamina multi-frame image list format', () => {
  assert.deepEqual(video.buildJimengCliArgs({
    prompt: 'from day to night', referenceImages: ['a.png', 'b.png'], referenceMode: 'multiframe', seconds: 5, aspectRatio: '16:9', resolution: '720p',
  }), [
    'multiframe2video', '--images', 'a.png,b.png', '--prompt', 'from day to night', '--duration', '5', '--video_resolution', '720p',
  ]);
});

test('routes ordinary multi-image references through the selected multimodal model', () => {
  assert.deepEqual(video.buildJimengCliArgs({
    prompt: 'keep the subject and style', referenceImages: ['a.png', 'b.png'], seconds: 15, aspectRatio: '9:16', resolution: '720p',
  }, 'seedance2.0fast'), [
    'multimodal2video', '--model_version', 'seedance2.0fast', '--image', 'a.png', '--image', 'b.png', '--prompt', 'keep the subject and style', '--duration', '15', '--ratio', '9:16', '--video_resolution', '720p',
  ]);
});

test('does not send unsupported model and ratio flags to multi-frame CLI', () => {
  assert.deepEqual(video.buildJimengCliArgs({
    prompt: 'transition', referenceImages: ['a.png', 'b.png', 'c.png'], referenceMode: 'multiframe', seconds: 4, aspectRatio: '16:9', resolution: '1080p',
  }, 'seedance2.5'), [
    'multiframe2video', '--images', 'a.png,b.png,c.png', '--transition-prompt', 'transition', '--transition-duration', '4', '--transition-prompt', 'transition', '--transition-duration', '4', '--video_resolution', '1080p',
  ]);
});

test('extracts the official Dreamina device-flow URL without falling back to the installer page', () => {
  const challenge = jimengCli.extractJimengAuthChallenge([
    '请使用浏览器完成 OAuth Device Flow 登录。',
    'verification_uri: https://jimeng.jianying.com/ai-tool/cli-auth?verification_uri=https%3A%2F%2Fjimeng.jianying.com%2Fpassport%2Fopen%2Fscan_user_code%2F%3Fuser_code%3Dabc123',
    'user_code: abc123',
    'device_code: device-456',
  ].join('\n'));
  assert.equal(challenge.verificationUri.startsWith('https://jimeng.jianying.com/ai-tool/cli-auth?'), true);
  assert.equal(challenge.verificationUri.includes('user_code%3Dabc123'), true);
  assert.equal(challenge.deviceCode, 'device-456');
});

test('reconstructs a usable device-flow URL when an older CLI prints only user_code', () => {
  const challenge = jimengCli.extractJimengAuthChallenge('user_code: only-code\ndevice_code: only-device');
  assert.equal(challenge.verificationUri, 'https://jimeng.jianying.com/ai-tool/cli-auth?verification_uri=https%3A%2F%2Fjimeng.jianying.com%2Fpassport%2Fopen%2Fscan_user_code%2F%3Fuser_code%3Donly-code');
  assert.notEqual(challenge.verificationUri, 'https://jimeng.jianying.com/cli');
});

test('parses formatted Jimeng video results and numeric completion statuses', () => {
  const parsed = video.parseJimengCliVideoOutput(JSON.stringify({
    submit_id: 'video-task-1',
    result_json: { task: { status: 50 }, video_url: 'https://cdn.example.test/result.mp4' },
  }, null, 2));
  assert.equal(parsed.taskId, 'video-task-1');
  assert.equal(parsed.status, 'done');
  assert.deepEqual(parsed.videos, [{ url: 'https://cdn.example.test/result.mp4' }]);
});

test('uses asynchronous Jimeng submission and download-aware result polling', () => {
  assert.match(source, /cliArgs\(cliInput, rawModelId\).*--poll.*0/s);
  assert.match(source, /query_result.*--submit_id=\$\{providerTaskId\}.*--download_dir=\$\{outputDirectory\}/s);
});

test('extracts device-flow fields from JSON output', () => {
  const challenge = jimengCli.extractJimengAuthChallenge(JSON.stringify({
    device_code: 'json-device',
    user_code: 'JSON-CODE',
    verification_uri: 'https://jimeng.jianying.com/ai-tool/cli-auth?verification_uri=json',
  }));
  assert.equal(challenge.deviceCode, 'json-device');
  assert.equal(challenge.userCode, 'JSON-CODE');
  assert.equal(challenge.verificationUri, 'https://jimeng.jianying.com/ai-tool/cli-auth?verification_uri=json');
});

test('recognizes a reused Dreamina OAuth session as authenticated', () => {
  assert.equal(jimengCli.isJimengAuthenticatedOutput('已复用当前本地 OAuth 登录态。'), true);
  assert.equal(jimengCli.isJimengAuthenticatedOutput(JSON.stringify({ total_credit: 1233, user_id: '2071909462453816', vip_level: 'maestro' })), true);
  assert.equal(jimengCli.isJimengAuthenticatedOutput('{\n  "total_credit": 1233,\n  "user_id": 2071909462453816,\n  "vip_level": "maestro"\n}'), true);
  assert.equal(jimengCli.isJimengAuthenticatedOutput('login required'), false);
  assert.equal(jimengCli.isJimengAuthenticatedOutput('not logged in'), false);
});

test('parses Dreamina account credits, including a zero balance', () => {
  assert.deepEqual(jimengCli.parseJimengAccountOutput(JSON.stringify({
    total_credit: 0,
    user_id: 2071909462453816,
    user_name: '',
    vip_level: 'maestro',
  })), {
    totalCredit: 0,
    userId: '2071909462453816',
    userName: '',
    vipLevel: 'maestro',
  });
  assert.deepEqual(jimengCli.parseJimengAccountOutput(JSON.stringify({ data: { account: {
    totalCredit: '1,225', userId: 'user-1', userName: 'demo', vipLevel: 'pro',
  } } })), {
    totalCredit: 1225,
    userId: 'user-1',
    userName: 'demo',
    vipLevel: 'pro',
  });
});

test('maps common Dreamina generation failures to actionable messages', () => {
  assert.equal(jimengCli.jimengErrorCode('AigcComplianceConfirmationRequired'), 'JIMENG_FIRST_USE_REQUIRED');
  assert.match(jimengCli.jimengErrorMessage('AigcComplianceConfirmationRequired', 'fallback'), /即梦网页端/);
  assert.equal(jimengCli.jimengErrorCode('insufficient credit balance'), 'JIMENG_CREDIT_INSUFFICIENT');
  assert.match(jimengCli.jimengErrorMessage('login required', 'fallback'), /重新授权/);
});

test('keeps an unfinished Dreamina device flow pending after a polling timeout', () => {
  assert.equal(jimengCli.isJimengAuthorizationPendingOutput('等待登录超时，请重试'), true);
  assert.equal(jimengCli.isJimengAuthorizationPendingOutput('登录尚未完成，请稍后重试'), true);
  assert.equal(jimengCli.isJimengAuthorizationPendingOutput('invalid device code'), false);
  assert.equal(jimengCli.isJimengAuthorizationPendingOutput('Device authorization has not completed.'), true);
  assert.equal(jimengCli.isJimengAuthenticatedOutput('登录成功'), true);
});
