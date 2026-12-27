import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import test, { after, afterEach } from 'node:test';
import ts from 'typescript';
import { createTsRequire } from './ts-require.mjs';

const relayTestPngBytes = await sharp({
  create: { width: 1, height: 1, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } },
}).png().toBuffer();
const relayTestPng = `data:image/png;base64,${relayTestPngBytes.toString('base64')}`;

async function importTypeScript(sourceUrl, source, fileName = sourceUrl.pathname) {
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    fileName,
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
}

const providersUrl = new URL('../lib/providers.ts', import.meta.url);
const providersSource = await readFile(providersUrl, 'utf8');
globalThis.__agnesAudioModelClassification = createTsRequire(process.cwd())('./lib/audio-model-classification');
globalThis.__agnesCangyuanVideoCatalog = createTsRequire(process.cwd())('./lib/cangyuan-video-model-catalog');
globalThis.__agnes65535ImageCapabilities = createTsRequire(process.cwd())('./lib/65535-image-capabilities');
globalThis.__agnes65535ImageTaskPrompt = createTsRequire(process.cwd())('./lib/65535-image-task-prompt');
globalThis.__agnesSpeechContract = createTsRequire(process.cwd())('./packages/contracts/audio-synthesis');
globalThis.__agnesCangyuanMediaContract = createTsRequire(process.cwd())('./packages/contracts/cangyuan-media');
const providersWithAudioClassifier = providersSource
  .replace("import { classifyAudioModelPurpose } from './audio-model-classification';", 'const { classifyAudioModelPurpose } = globalThis.__agnesAudioModelClassification;')
  .replace("import { getSpeechModelProfile } from '../packages/contracts/audio-synthesis';", 'const { getSpeechModelProfile } = globalThis.__agnesSpeechContract;')
    .replace("import { getCangyuanMusicModelProfile } from '../packages/contracts/cangyuan-media';", 'const { getCangyuanMusicModelProfile } = globalThis.__agnesCangyuanMediaContract;')
  .replace("import { getCangyuanVideoModelCatalogEntry } from './cangyuan-video-model-catalog';", 'const { getCangyuanVideoModelCatalogEntry } = globalThis.__agnesCangyuanVideoCatalog;')
  .replace("import { BANANA3_IMAGE_RESOLUTIONS, BANANA3_SVG_MAX_DIMENSION, GPT_IMAGE_2_N_RESOLUTIONS, is65535Banana3Model, is65535GptImage2NModel, is65535ImageComplexityModel } from './65535-image-capabilities';", 'const { BANANA3_IMAGE_RESOLUTIONS, BANANA3_SVG_MAX_DIMENSION, GPT_IMAGE_2_N_RESOLUTIONS, is65535Banana3Model, is65535GptImage2NModel, is65535ImageComplexityModel } = globalThis.__agnes65535ImageCapabilities;')
  .replace("import { update65535ImageTaskPrompt } from './65535-image-task-prompt';", 'const { update65535ImageTaskPrompt } = globalThis.__agnes65535ImageTaskPrompt;');
const signedMediaImport = `import('./signed-media')`;
const detectionSource = await readFile(new URL('../lib/native-search-detection.ts', import.meta.url), 'utf8');
const modelKindSource = await readFile(new URL('../lib/model-kind.ts', import.meta.url), 'utf8');
const agnesSource = await readFile(new URL('../lib/agnes.ts', import.meta.url), 'utf8');
globalThis.__providerImageReferenceReaderModule = createTsRequire(process.cwd())('./lib/provider-image-reference-reader');
globalThis.__agnesTestSharp = sharp;
globalThis.__providerTestSharp = sharp;
const providers = await importTypeScript(providersUrl, [
  detectionSource.replace('export function inferNativeSearch', 'function inferNativeSearch'),
  modelKindSource,
  agnesSource.replace(/^import .+;\r?\n/gm, ''),
  providersWithAudioClassifier
    .replace("import { isSvgImageBytes } from './svg-image';", 'const isSvgImageBytes = () => false;')
    .replace("await import('./image-storage')", "Promise.resolve({ resolveStoredImageReference: async (value) => value })")
    .replace("import { getCangyuanImageModelProfile } from './cangyuan-image-capabilities';", 'const getCangyuanImageModelProfile = () => null;')
    .replace("import { isCangyuanProvider } from './cangyuan-provider';", 'const isCangyuanProvider = () => false;')
    .replace("import sharp from 'sharp';", 'const sharp = globalThis.__providerTestSharp;')
    .replace("import { isPublicImageAddress, providerImageReferenceReader, PROVIDER_IMAGE_REFERENCE_MAX_BYTES } from './provider-image-reference-reader';", 'const { isPublicImageAddress, providerImageReferenceReader, PROVIDER_IMAGE_REFERENCE_MAX_BYTES } = globalThis.__providerImageReferenceReaderModule;')
    .replace("import { inferNativeSearch } from './native-search-detection';", '')
    .replace("import { inferModelKind } from './model-kind';", '')
    .replace("import { agnesModelCatalog } from './agnes';", '')
    .replace("import { inspectJimengCli } from './jimeng-cli';", "const inspectJimengCli = async () => ({ installed: false, version: '', loginHint: 'stub' });")
    .replace("import { MAX_IMAGE_REFERENCES } from '@/packages/contracts/creative';", 'const MAX_IMAGE_REFERENCES = 16;')
    .replace("import sharp from 'sharp';", 'const sharp = globalThis.__agnesTestSharp;'),
].join('\n').replaceAll(signedMediaImport, `Promise.resolve({ preparePublicMediaUrl: async (value, kind, ttlMs, options) => {
  const signed = await globalThis.__providerTestSignedMedia.preparePublicMediaUrl(value, kind, ttlMs, options);
  return signed;
}, getInlineImageFallbackDataUrl: async (value) => {
  const fallback = globalThis.__providerTestSignedMedia?.getInlineImageFallbackDataUrl;
  return typeof fallback === 'function' ? fallback(value) : null;
} })`));
delete globalThis.__providerImageReferenceReaderModule;
delete globalThis.__agnesTestSharp;
delete globalThis.__agnesAudioModelClassification;
delete globalThis.__agnesCangyuanVideoCatalog;
delete globalThis.__agnes65535ImageCapabilities;
delete globalThis.__agnes65535ImageTaskPrompt;
delete globalThis.__agnesSpeechContract;
delete globalThis.__agnesCangyuanMediaContract;
delete globalThis.__providerTestSharp;

const videoUrl = new URL('../lib/video-providers.ts', import.meta.url);
const videoPlatformSource = await readFile(new URL('../lib/video-platform.ts', import.meta.url), 'utf8');
const cangyuanProviderSource = await readFile(new URL('../lib/cangyuan-provider.ts', import.meta.url), 'utf8');
const videoSource = (await readFile(videoUrl, 'utf8'))
  .replace(/import \{[^}]+\} from '\.\/video-platform';\r?\n/, '')
  .replace(/import \{[^}]+\} from '\.\/jimeng-cli';\r?\n/, "const isJimengCanvasCliAvailable = () => false; const resolveJimengCanvasCliCommand = (value) => value || 'dreamina-canvas';\n")
  .replace("import { buildCangyuanVideoPayload } from './cangyuan-video-capabilities';", 'const buildCangyuanVideoPayload = () => ({});')
  .replace("import { isCangyuanProvider } from './cangyuan-provider';", '');
const video = await importTypeScript(videoUrl, `${videoPlatformSource}\n${videoSource}\n${cangyuanProviderSource}`);

const signedUrl = new URL('../lib/signed-media.ts', import.meta.url);
const signedSource = await readFile(signedUrl, 'utf8');
globalThis.__providerTestUndiciAgent = createTsRequire(process.cwd())('undici').Agent;
globalThis.__providerTestSharp = sharp;
const signed = await importTypeScript(signedUrl, signedSource
  .replace("import { Agent } from 'undici';", 'const Agent = globalThis.__providerTestUndiciAgent;')
  .replace("import sharp from 'sharp';", 'const sharp = globalThis.__providerTestSharp;')
  .replace(/import \{ resolveStoredFileWithFallback \} from '\.\/image-storage';\r?\n/, 'const resolveStoredFileWithFallback = () => null;\n')
  .replace(/import \{ resolveStoredVideoFileWithFallback \} from '\.\/video-storage';\r?\n/, 'const resolveStoredVideoFileWithFallback = () => null;\n')
  .replace(/import \{ resolveStoredAudioFileWithFallback \} from '\.\/audio-storage';\r?\n/, 'const resolveStoredAudioFileWithFallback = () => null;\n')
  .replace(/import \{ isSqliteActive \} from '\.\/database\/sqlite';\r?\n/, 'const isSqliteActive = () => false;\n')
  .replace(/import \{ readAuthoritativeProviderSettings \} from '\.\/repositories\/server-provider-config';\r?\n/, 'const readAuthoritativeProviderSettings = () => null;\n')
  .replace(/import \{ resolveLocalDataDir, resolveProviderConfigDir \} from '\.\/data-paths';\r?\n/, 'const resolveLocalDataDir = () => process.env.SANMAO_DATA_DIR || path.join(process.cwd(), ".data"); const resolveProviderConfigDir = resolveLocalDataDir;\n')
  .replace(/import \{ renameWithRetry, withFileLock \} from '\.\/file-lock';\r?\n/, 'const withFileLock = async (_filePath, operation) => operation(); const renameWithRetry = async (from, to, renameFile = rename) => renameFile(from, to);\n'));
delete globalThis.__providerTestSharp;
delete globalThis.__providerTestUndiciAgent;

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function agnesProvider(overrides = {}) {
  return {
    id: 'agnes-provider',
    name: 'Agnes',
    type: 'openai-compatible',
    platform: 'agnes',
    baseUrl: 'https://apihub.agnes-ai.com/v1',
    apiKey: 'server-only-key',
    videoTransport: 'agnes-videos',
    videoBaseUrl: 'https://apihub.agnes-ai.com',
    videoGenerationPath: '/v1/videos',
    videoQueryPath: '/agnesapi',
    chatPath: '/chat/completions',
    responsesPath: '/responses',
    authHeader: 'Authorization',
    authPrefix: 'Bearer ',
    ...overrides,
  };
}

test('exposes the complete Agnes catalog with official billing defaults and limits', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ data: [{ id: 'agnes-2.5-flash' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const models = await providers.discoverModels(agnesProvider());
  assert.deepEqual(models.map((model) => model.id), [
    'agnes-3.0-flash', 'agnes-2.5-flash', 'agnes-2.5-pro-alpha', 'agnes-2.5-pro-beta', 'agnes-2.5-pro',
    'agnes-image-2.0-flash', 'agnes-image-2.1-flash', 'agnes-video-2.5', 'agnes-video-2.5-flash',
  ]);
  assert.deepEqual(models.find((model) => model.id === 'agnes-3.0-flash').capabilities, ['chat', 'vision']);
  assert.equal(models.find((model) => model.id === 'agnes-3.0-flash').enabledByDefault, true);
  assert.equal(models.find((model) => model.id === 'agnes-2.0-flash'), undefined);
  assert.equal(models.find((model) => model.id === 'agnes-video-v2.0'), undefined);
  assert.equal(models.find((model) => model.id === 'agnes-2.5-pro').contextWindow, 1000000);
  assert.equal(models.find((model) => model.id === 'agnes-2.5-pro').enabledByDefault, false);
  assert.equal(models.find((model) => model.id === 'agnes-video-2.5-flash').billing, 'temporary-free');
  assert.equal(calls[0].url, 'https://apihub.agnes-ai.com/v1/models');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer server-only-key');
});

test('validates Agnes credentials before reporting a connection', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'invalid token' } }), { status: 401, headers: { 'content-type': 'application/json', 'x-request-id': 'agnes-test-401' } });
  await assert.rejects(() => providers.testProviderConnection(agnesProvider()), (error) => {
    assert.equal(error.status, 401);
    assert.equal(error.providerStatus, 401);
    assert.equal(error.providerRequestId, 'agnes-test-401');
    assert.match(error.message, /API Key 无效/);
    return true;
  });
});

test('recognizes the domestic Agnes host', async () => {
  globalThis.fetch = async (url) => {
    assert.equal(String(url), 'https://api.agnes-ai.cn/v1/models');
    return new Response(JSON.stringify({ data: [{ id: 'agnes-2.5-flash' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  assert.equal(providers.isAgnesProvider({ platform: 'custom', baseUrl: 'https://api.agnes-ai.cn/v1' }), true);
  const result = await providers.testProviderConnection(agnesProvider({ platform: 'custom', baseUrl: 'https://api.agnes-ai.cn/v1', videoBaseUrl: 'https://api.agnes-ai.cn' }));
  assert.equal(result.verified, true);
});

test('keeps the international Agnes gateway compatible', async () => {
  globalThis.fetch = async (url) => {
    assert.equal(String(url), 'https://apihub.agnes-ai.com/v1/models');
    return new Response(JSON.stringify({ data: [{ id: 'agnes-2.5-flash' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  assert.equal(providers.isAgnesProvider({ platform: 'custom', baseUrl: 'https://apihub.agnes-ai.com/v1' }), true);
  assert.equal(providers.isAgnesProvider({ platform: 'custom', baseUrl: 'https://api.agnes-ai.com/v1' }), true);
});

test('supports Agnes Chat Completions, Responses and Messages protocols', async () => {
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init, body: JSON.parse(init.body) });
    const body = requests.at(-1).body;
    if (body.input) {
      return new Response(JSON.stringify({
        model: body.model,
        status: 'completed',
        output: [{ type: 'reasoning', summary: [] }, { type: 'message', content: [{ type: 'output_text', text: 'responses answer' }] }],
        usage: { input_tokens: 3, output_tokens: 4 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (body.system) {
      return new Response(JSON.stringify({ model: body.model, content: [{ type: 'text', text: 'messages answer' }], stop_reason: 'end_turn', usage: { prompt_tokens: 5, completion_tokens: 6 } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ model: body.model, choices: [{ message: { role: 'assistant', content: 'chat answer' } }], usage: { prompt_tokens: 1, completion_tokens: 2 } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  const messages = [{ role: 'system', content: 'Be concise.' }, { role: 'user', content: [{ type: 'text', text: 'Describe this.' }, { type: 'image_url', image_url: { url: 'https://cdn.example/image.png' } }] }];
  const chat = await providers.chatCompletion(agnesProvider({ textProtocol: 'chat-completions' }), 'agnes-2.5-flash', { messages });
  const responses = await providers.chatCompletion(agnesProvider({ textProtocol: 'responses' }), 'agnes-2.5-flash', { messages });
  const anthropic = await providers.chatCompletion(agnesProvider({ textProtocol: 'messages' }), 'agnes-2.5-flash', { messages });
  const functionTools = [{ type: 'function', function: { name: 'project_terminal', description: 'Run a project command', parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] } } }];
  await providers.chatCompletion(agnesProvider({ textProtocol: 'chat-completions' }), 'agnes-2.5-flash', { messages, tools: functionTools, tool_choice: 'required' });
  await providers.chatCompletion(agnesProvider({ textProtocol: 'responses' }), 'agnes-2.5-flash', { messages, tools: functionTools, tool_choice: 'required' });
  await providers.chatCompletion(agnesProvider({ textProtocol: 'messages' }), 'agnes-2.5-flash', { messages, tools: functionTools, tool_choice: 'required' });

  assert.equal(requests[0].url, 'https://apihub.agnes-ai.com/v1/chat/completions');
  assert.equal(requests[0].body.max_tokens, 65536);
  assert.equal(requests[0].body.messages[1].content[1].image_url.url, 'https://cdn.example/image.png');
  assert.equal(requests[0].init.headers.Authorization, 'Bearer server-only-key');
  assert.equal(responses.choices[0].message.content, 'responses answer');
  assert.deepEqual(responses.usage, { prompt_tokens: 3, input_tokens: 3, completion_tokens: 4, output_tokens: 4, total_tokens: 7 });
  assert.equal(requests[1].url, 'https://apihub.agnes-ai.com/v1/responses');
  assert.equal(requests[1].body.input[0].role, 'system');
  assert.equal(requests[1].body.max_output_tokens, 65536);
  assert.equal(anthropic.choices[0].message.content, 'messages answer');
  assert.equal(requests[2].url, 'https://apihub.agnes-ai.com/v1/messages');
  assert.equal(requests[2].body.system, 'Be concise.');
  assert.equal(requests[2].body.messages[0].role, 'user');
  assert.equal(requests[2].init.headers['x-api-key'], 'server-only-key');
  assert.equal(requests[2].init.headers['anthropic-version'], '2023-06-01');
  assert.equal(requests[2].init.headers.Authorization, undefined);
  assert.equal(requests[3].body.tool_choice, 'required');
  assert.equal(requests[4].body.tool_choice, 'required');
  assert.deepEqual(requests[5].body.tool_choice, { type: 'any' });
});

test('uses inline image data for Agnes when the public media relay is unavailable', async () => {
  const originalSignedMedia = globalThis.__providerTestSignedMedia;
  const mediaPreparations = [];
  globalThis.__providerTestSignedMedia = {
    preparePublicMediaUrl: async (value, kind, _ttlMs, options) => {
      mediaPreparations.push({ value, kind, options });
      throw Object.assign(new Error('private relay diagnostic'), { code: 'AGNES_MEDIA_RELAY_UNAVAILABLE' });
    },
    getInlineImageFallbackDataUrl: async (value) => value,
  };
  const providerCalls = [];
  globalThis.fetch = async (url, init) => {
    providerCalls.push({ url: String(url), body: JSON.parse(String(init.body)), init });
    if (String(init.headers?.Accept || '').includes('text/event-stream')) {
      return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n', {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    }
    return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'ok' } }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  const imageDataUrl = relayTestPng;
  const messages = [{ role: 'user', content: [{ type: 'image_url', image_url: { url: imageDataUrl } }] }];
  try {
    const chat = await providers.chatCompletion(agnesProvider(), 'agnes-2.5-flash', { messages });
    const stream = await providers.chatCompletionStream(agnesProvider(), 'agnes-2.5-flash', { messages });
    assert.equal(chat.choices[0].message.content, 'ok');
    assert.ok(stream instanceof Response);
    await stream.body?.cancel();
    assert.equal(providerCalls.length, 2);
    for (const request of providerCalls) {
      assert.equal(request.body.messages[0].content[0].image_url.url, imageDataUrl);
      assert.equal(request.init.headers.Authorization, 'Bearer server-only-key');
    }
    assert.equal(mediaPreparations.length, 2);
    for (const preparation of mediaPreparations) {
      assert.equal(preparation.value, imageDataUrl);
      assert.equal(preparation.kind, 'image');
      assert.equal(preparation.options.automaticRecoveryWaitMs, 2_000);
    }
  } finally {
    if (originalSignedMedia === undefined) delete globalThis.__providerTestSignedMedia;
    else globalThis.__providerTestSignedMedia = originalSignedMedia;
  }
});

test('retries an Agnes image with inline bytes after the relay URL is explicitly rejected', async () => {
  const originalSignedMedia = globalThis.__providerTestSignedMedia;
  globalThis.__providerTestSignedMedia = {
    preparePublicMediaUrl: async (value, kind) => {
      assert.equal(value, relayTestPng);
      assert.equal(kind, 'image');
      return 'https://relay.example/api/relay/media/signed-image';
    },
    getInlineImageFallbackDataUrl: async (value) => {
      assert.equal(value, relayTestPng);
      return relayTestPng;
    },
  };
  const messages = [{ role: 'user', content: [{ type: 'image_url', image_url: { url: relayTestPng } }] }];
  try {
    for (const stream of [false, true]) {
      const providerCalls = [];
      globalThis.fetch = async (url, init) => {
        const request = { url: String(url), body: JSON.parse(String(init.body)), init };
        providerCalls.push(request);
        if (providerCalls.length === 1) {
          return new Response(JSON.stringify({ error: { message: 'image URL rejected' } }), {
            status: 400,
            headers: { 'content-type': 'application/json' },
          });
        }
        return stream
          ? new Response('data: {"choices":[{"delta":{"content":"图像已读取"}}]}\n\ndata: [DONE]\n\n', {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          })
          : new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '图像已读取' } }] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
      };

      if (stream) {
        const response = await providers.chatCompletionStream(agnesProvider(), 'agnes-3.0-flash', { messages });
        assert.equal(response.status, 200);
        await response.body?.cancel();
      } else {
        const response = await providers.chatCompletion(agnesProvider(), 'agnes-3.0-flash', { messages });
        assert.equal(response.choices[0].message.content, '图像已读取');
      }
      assert.equal(providerCalls.length, 2);
      assert.equal(providerCalls[0].body.messages[0].content[0].image_url.url, 'https://relay.example/api/relay/media/signed-image');
      assert.equal(providerCalls[1].body.messages[0].content[0].image_url.url, relayTestPng);
    }

    const responsesProtocolCalls = [];
    globalThis.fetch = async (url, init) => {
      const request = { url: String(url), body: JSON.parse(String(init.body)) };
      responsesProtocolCalls.push(request);
      if (responsesProtocolCalls.length === 1) {
        return new Response(JSON.stringify({ error: { message: 'image URL rejected' } }), {
          status: 422,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({
        status: 'completed',
        output: [{ type: 'message', content: [{ type: 'output_text', text: 'Responses 协议图片已读取' }] }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const responsesProtocolResult = await providers.chatCompletion(
      agnesProvider({ textProtocol: 'responses' }),
      'agnes-3.0-flash',
      { messages },
    );
    assert.equal(responsesProtocolResult.choices[0].message.content, 'Responses 协议图片已读取');
    assert.equal(responsesProtocolCalls.length, 2);
    assert.equal(responsesProtocolCalls[0].body.input[0].content[0].image_url.url, 'https://relay.example/api/relay/media/signed-image');
    assert.equal(responsesProtocolCalls[1].body.input[0].content[0].image_url.url, relayTestPng);
    let ambiguousCalls = 0;
    globalThis.fetch = async () => {
      ambiguousCalls += 1;
      return new Response(JSON.stringify({ error: { message: 'busy' } }), { status: 503, headers: { 'content-type': 'application/json' } });
    };
    await assert.rejects(() => providers.chatCompletion(agnesProvider(), 'agnes-3.0-flash', { messages }));
    assert.equal(ambiguousCalls, 1, 'ambiguous server failures must not retry the same request with duplicate input');
  } finally {
    if (originalSignedMedia === undefined) delete globalThis.__providerTestSignedMedia;
    else globalThis.__providerTestSignedMedia = originalSignedMedia;
  }
});

test('does not retry the same unavailable shared relay before using inline image input', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-relay-inline-fallback-'));
  const previous = {
    dataDir: process.env.SANMAO_DATA_DIR,
    mode: process.env.SANMAO_RELAY_MODE,
    failover: process.env.SANMAO_RELAY_FAILOVER_ENABLED,
    relay: process.env.SANMAO_MEDIA_RELAY_URL,
    defaultRelay: process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL,
    publicBase: process.env.SANMAO_PUBLIC_BASE_URL,
  };
  process.env.SANMAO_DATA_DIR = root;
  process.env.SANMAO_RELAY_MODE = '1';
  process.env.SANMAO_RELAY_FAILOVER_ENABLED = '1';
  process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL = 'https://unavailable-shared-relay.example';
  delete process.env.SANMAO_MEDIA_RELAY_URL;
  delete process.env.SANMAO_PUBLIC_BASE_URL;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    throw new TypeError('connect timeout');
  };
  try {
    await assert.rejects(
      () => signed.preparePublicMediaUrl(relayTestPng, 'image', undefined, { automaticRecoveryWaitMs: 0 }),
      (error) => {
        assert.equal(error.code, 'AGNES_MEDIA_RELAY_UNAVAILABLE');
        return true;
      },
    );
    assert.deepEqual(calls, ['https://unavailable-shared-relay.example/api/relay/media']);
  } finally {
    if (previous.dataDir === undefined) delete process.env.SANMAO_DATA_DIR; else process.env.SANMAO_DATA_DIR = previous.dataDir;
    if (previous.mode === undefined) delete process.env.SANMAO_RELAY_MODE; else process.env.SANMAO_RELAY_MODE = previous.mode;
    if (previous.failover === undefined) delete process.env.SANMAO_RELAY_FAILOVER_ENABLED; else process.env.SANMAO_RELAY_FAILOVER_ENABLED = previous.failover;
    if (previous.relay === undefined) delete process.env.SANMAO_MEDIA_RELAY_URL; else process.env.SANMAO_MEDIA_RELAY_URL = previous.relay;
    if (previous.defaultRelay === undefined) delete process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL; else process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL = previous.defaultRelay;
    if (previous.publicBase === undefined) delete process.env.SANMAO_PUBLIC_BASE_URL; else process.env.SANMAO_PUBLIC_BASE_URL = previous.publicBase;
    await rm(root, { recursive: true, force: true });
  }
});

test('reports an actionable input error for local Agnes images when the relay is unavailable', async () => {
  const originalSignedMedia = globalThis.__providerTestSignedMedia;
  globalThis.__providerTestSignedMedia = {
    preparePublicMediaUrl: async () => {
      throw Object.assign(new Error('private relay diagnostic'), { code: 'AGNES_MEDIA_RELAY_UNAVAILABLE' });
    },
  };
  let providerCalls = 0;
  globalThis.fetch = async () => {
    providerCalls += 1;
    return new Response('{}', { status: 200 });
  };
  const messages = [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'http://127.0.0.1:3210/api/storage/file?name=image.png' } }] }];
  try {
    for (const invoke of [
      () => providers.chatCompletion(agnesProvider(), 'agnes-2.5-flash', { messages }),
      () => providers.chatCompletionStream(agnesProvider(), 'agnes-2.5-flash', { messages }),
    ]) {
      await assert.rejects(invoke, (error) => {
        assert.equal(error.providerFailureKind, 'input');
        assert.equal(error.providerResponse, false);
        assert.equal(error.providerInputErrorCode, 'media_input_unavailable');
        assert.doesNotMatch(error.message, /private relay diagnostic/);
        return true;
      });
    }
    assert.equal(providerCalls, 0, 'a local storage URL is not sent to Agnes as a public URL');
  } finally {
    if (originalSignedMedia === undefined) delete globalThis.__providerTestSignedMedia;
    else globalThis.__providerTestSignedMedia = originalSignedMedia;
  }
});

test('streaming provider failures keep status metadata and expose an actionable message', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'upstream unavailable' } }), {
    status: 503,
    headers: { 'content-type': 'application/json', 'x-request-id': 'agnes-stream-503' },
  });
  await assert.rejects(() => providers.chatCompletionStream(
    agnesProvider({ textProtocol: 'chat-completions' }),
    'agnes-2.5-flash',
    { messages: [{ role: 'user', content: 'hello' }] },
  ), (error) => {
    assert.equal(error.providerStatus, 503);
    assert.equal(error.providerRequestId, 'agnes-stream-503');
    assert.match(providers.describeProviderFailure(error), /切换到其他对话模型/);
    return true;
  });
});

test('builds Agnes image 2.0 and 2.1 payloads using documented fields', () => {
  const v20 = providers.buildAgnesImagePayload('agnes-image-2.0-flash', {
    prompt: 'product', width: 1001, height: 777, count: 2, outputFormat: 'jpeg', responseFormat: 'b64_json',
  }, ['https://cdn.example/a.png', 'https://cdn.example/b.png']);
  assert.equal(v20.size, '1001x777');
  assert.deepEqual(v20.extra_body.image, ['https://cdn.example/a.png', 'https://cdn.example/b.png']);
  assert.equal(v20.extra_body.response_format, 'b64_json');
  assert.equal(v20.response_format, undefined);

  const v21 = providers.buildAgnesImagePayload('agnes-image-2.1-flash', {
    prompt: 'wallpaper', aspectRatio: '21:9', resolution: '3K', outputFormat: 'webp',
  });
  assert.equal(v21.size, '3K');
  assert.equal(v21.ratio, '21:9');
  assert.equal(v21.extra_body.response_format, 'url');

  const legacySize = providers.buildAgnesImagePayload('agnes-image-2.1-flash', {
    prompt: 'legacy', width: 1920, height: 1080, aspectRatio: '16:9',
  });
  assert.equal(legacySize.size, '1920x1080');
  assert.equal(providers.normalizeProviderImages({ data: [{ url: 'https://cdn.example/result.png', revised_prompt: 'revised' }] })[0].revisedPrompt, 'revised');
  assert.equal(providers.normalizeProviderImages({ data: [{ b64_json: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB' }] })[0].url, 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB');
});

test('builds Agnes V2.0 image and keyframe video payloads', () => {
  const text = video.buildAgnesVideoPayload('agnes-video-v2.0', { prompt: 'cat', width: 1152, height: 768, numFrames: 121, frameRate: 24 });
  assert.deepEqual(text, {
    model: 'agnes-video-v2.0', prompt: 'cat', width: 1152, height: 768, num_frames: 121, frame_rate: 24,
    metadata: { size_mapping: { requested: '1152x768', normalized: '720p', width: 1152, height: 768 } },
  });
  const ratioPreset = video.buildAgnesVideoPayload('agnes-video-v2.0', { prompt: 'cat', aspectRatio: '16:9' });
  assert.equal(ratioPreset.width, 1024);
  assert.equal(ratioPreset.height, 576);
  const image = video.buildAgnesVideoPayload('agnes-video-v2.0', { prompt: 'cat', firstFrame: 'https://cdn.example/first.png', width: 1152, height: 768 });
  assert.equal(image.image, 'https://cdn.example/first.png');
  assert.equal(image.extra_body, undefined);
  const keyframes = video.buildAgnesVideoPayload('agnes-video-v2.0', { prompt: 'transition', videoMode: 'keyframe', firstFrame: 'https://cdn.example/first.png', lastFrame: 'https://cdn.example/last.png' });
  assert.deepEqual(keyframes.extra_body, { image: ['https://cdn.example/first.png', 'https://cdn.example/last.png'], mode: 'keyframes' });
  assert.equal(keyframes.image, undefined);
  assert.throws(
    () => video.buildAgnesVideoPayload('agnes-video-v2.0', { prompt: 'incomplete', videoMode: 'keyframe', firstFrame: 'https://cdn.example/first.png' }),
    (error) => error.code === 'AGNES_KEYFRAME_REQUIRED' && /两张图片/.test(error.message),
  );
  assert.throws(
    () => video.buildAgnesVideoPayload('agnes-video-v2.0', { prompt: 'text with image', videoMode: 'text', firstFrame: 'https://cdn.example/first.png' }),
    (error) => error.code === 'AGNES_TEXT_MEDIA_NOT_ALLOWED',
  );
  assert.throws(
    () => video.buildAgnesVideoPayload('agnes-video-v2.0', { prompt: 'empty reference mode', videoMode: 'reference' }),
    (error) => error.code === 'AGNES_REFERENCE_REQUIRED',
  );
  assert.throws(() => video.buildAgnesVideoPayload('agnes-video-v2.0', { prompt: 'bad size', width: 1153, height: 768 }), /宽度和高度必须是 64 的倍数/);
  assert.throws(() => video.buildAgnesVideoPayload('agnes-video-v2.0', { prompt: 'bad', referenceVideo: 'https://cdn.example/ref.mp4' }), /不接受参考视频/);
  assert.throws(() => video.buildAgnesVideoPayload('agnes-video-v2.0', { prompt: 'bad', numFrames: 82 }), /8n \+ 1/);
});

test('builds Agnes 2.5 modes and enforces Flash restrictions', () => {
  const text = video.buildAgnesVideoPayload('agnes-video-2.5', { prompt: 'city', seconds: 5, videoMode: 'text', aspectRatio: '2:3', videoSize: '960P' });
  assert.deepEqual(text, { model: 'agnes-video-2.5', prompt: 'city', seconds: '5', size: '960P', mode: 'text', aspect_ratio: '2:3' });
  const reference = video.buildAgnesVideoPayload('agnes-video-2.5', {
    prompt: 'use sources', seconds: 8, videoMode: 'reference', videoSize: '2K', referenceImages: ['a.png', 'b.png'], audios: ['a.mp3'], referenceVideos: ['v.mp4'], referenceVideoStartSeconds: 1, referenceVideoEndSeconds: 6, requireAudio: true,
  });
  assert.deepEqual(reference.images, ['a.png', 'b.png']);
  assert.deepEqual(reference.audios, ['a.mp3']);
  assert.deepEqual(reference.videos, [{ url: 'v.mp4', start_seconds: 1, end_seconds: 6, require_audio: true }]);
  const flash = video.buildAgnesVideoPayload('agnes-video-2.5-flash', { prompt: 'fast', seconds: 4, videoMode: 'reference', referenceImages: ['1.png'], audios: ['a.mp3'] });
  assert.equal(flash.size, '720P');
  assert.deepEqual(flash.images, ['1.png']);
  const keyframe = video.buildAgnesVideoPayload('agnes-video-2.5-flash', { prompt: 'animate source', seconds: 12, videoMode: 'keyframe', aspectRatio: '9:16', firstFrame: 'first.png' });
  assert.equal(keyframe.aspect_ratio, undefined);
  assert.equal(keyframe.first_frame, 'first.png');
  assert.deepEqual(flash.audios, ['a.mp3']);
  assert.throws(() => video.buildAgnesVideoPayload('agnes-video-2.5-flash', { prompt: 'too many', seconds: 5, videoMode: 'reference', referenceImages: ['1', '2', '3', '4', '5', '6'] }), /最多接收 5 张/);
  assert.throws(() => video.buildAgnesVideoPayload('agnes-video-2.5-flash', { prompt: 'video', seconds: 5, videoMode: 'reference', referenceVideos: ['v.mp4'] }), /不支持参考视频/);
  assert.throws(() => video.buildAgnesVideoPayload('agnes-video-2.5', { prompt: 'bad', seconds: 5, videoMode: 'text', referenceImages: ['image.png'] }), /text 模式不允许/);
  assert.throws(() => video.buildAgnesVideoPayload('agnes-video-2.5', { prompt: 'bad', seconds: 5, videoMode: 'keyframe', firstFrame: 'first.png', referenceImages: ['image.png'] }), /keyframe 模式不允许/);
});

test('prioritizes video_id and queries Agnes at /agnesapi with model_name only for 2.5', async () => {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (calls.length === 1) return new Response(JSON.stringify({ id: 'task-1', task_id: 'task-1', video_id: 'video-1', status: 'queued', progress: 0 }), { status: 200, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify({ id: 'task-1', task_id: 'task-1', video_id: 'video-1', status: 'completed', progress: 100, metadata: { url: 'https://cdn.example/generated.mp4' } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const created = await video.submitRemoteVideo(agnesProvider(), 'agnes-video-2.5', { prompt: 'city', seconds: 5, videoMode: 'text' }, 'idem-1');
  assert.equal(created.videoId, 'video-1');
  assert.equal(created.providerTaskId, 'video-1');
  const completed = await video.pollRemoteVideo(agnesProvider(), created.providerTaskId, undefined, 'agnes-video-2.5');
  assert.equal(completed.status, 'done');
  assert.deepEqual(completed.videos, [{ url: 'https://cdn.example/generated.mp4' }]);
  assert.equal(calls[0], 'https://apihub.agnes-ai.com/v1/videos');
  assert.equal(calls[1], 'https://apihub.agnes-ai.com/agnesapi?video_id=video-1&model_name=agnes-video-2.5');

  let v20Url = '';
  globalThis.fetch = async (url) => {
    v20Url = String(url);
    return new Response(JSON.stringify({ status: 'completed', metadata: { url: 'https://cdn.example/v20.mp4' } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  await video.pollRemoteVideo(agnesProvider(), 'video-v20', undefined, 'agnes-video-v2.0');
  assert.equal(v20Url, 'https://apihub.agnes-ai.com/agnesapi?video_id=video-v20');
});

test('extracts Agnes task identifiers from nested provider success envelopes', async () => {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (calls.length === 1) return new Response(JSON.stringify({
      data: { result: { task: { task_id: 'task-nested', video_id: 'video-nested', status: 'queued' } } },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify({ data: { result: { status: 'completed', video_url: 'https://cdn.example/nested.mp4' } } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const created = await video.submitRemoteVideo(agnesProvider(), 'agnes-video-2.5-flash', {
    prompt: 'nested response', seconds: 5, videoMode: 'text',
  }, 'idem-nested');
  assert.equal(created.videoId, 'video-nested');
  assert.equal(created.providerTaskId, 'video-nested');

  const completed = await video.pollRemoteVideo(agnesProvider(), created.providerTaskId, undefined, 'agnes-video-2.5-flash');
  assert.equal(completed.status, 'done');
  assert.deepEqual(completed.videos, [{ url: 'https://cdn.example/nested.mp4' }]);
  assert.equal(new URL(calls[1]).searchParams.get('video_id'), 'video-nested');
});

test('uses a nested video object id without mistaking model metadata for the task handle', async () => {
  let requestedUrl = '';
  globalThis.fetch = async (url) => {
    requestedUrl = String(url);
    return new Response(JSON.stringify({ data: { result: { model: { id: 'model-not-task' }, video: { id: 'video-object-id', status: 'processing' } } } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const created = await video.submitRemoteVideo(agnesProvider(), 'agnes-video-2.5-flash', {
    prompt: 'wrapped video', seconds: 5, videoMode: 'text',
  }, 'idem-video-object');
  assert.equal(created.videoId, 'video-object-id');
  assert.equal(created.providerTaskId, 'video-object-id');
  assert.match(requestedUrl, /\/v1\/videos$/);
});

test('extracts an Agnes task id from a nested submission object when video_id is omitted', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({
    payload: { submission: { id: 'task-submission-id', status: 'queued' } },
  }), { status: 202, headers: { 'content-type': 'application/json' } });
  const created = await video.submitRemoteVideo(agnesProvider(), 'agnes-video-2.5-flash', {
    prompt: 'submission envelope', seconds: 5, videoMode: 'text',
  }, 'idem-task-submission');
  assert.equal(created.videoId, undefined);
  assert.equal(created.providerTaskId, 'task-submission-id');
});

test('retains an accepted Agnes response when no task handle can be found', async () => {
  const providerResponse = { data: { task: { status: 'queued' }, model: { id: 'not-a-task' } } };
  globalThis.fetch = async () => new Response(JSON.stringify(providerResponse), { status: 202, headers: { 'content-type': 'application/json' } });
  await assert.rejects(() => video.submitRemoteVideo(agnesProvider(), 'agnes-video-2.5-flash', {
    prompt: 'preserve accepted response', seconds: 5, videoMode: 'text',
  }, 'idem-missing-handle'), (error) => {
    assert.equal(error.code, 'AGNES_VIDEO_ID_MISSING');
    assert.equal(error.possiblyAccepted, true);
    assert.deepEqual(error.providerResponse, providerResponse);
    return true;
  });
});

test('classifies an explicit Agnes video queue-full 503 as a rejection, not an accepted task', async () => {
  const responses = [
    new Response(JSON.stringify({ error: { code: 'VIDEO_QUERY_FULL', message: 'Video Query is full. Please try again later.' } }), {
      status: 503, headers: { 'content-type': 'application/json', 'retry-after': '45' },
    }),
    new Response('Video Query Full', { status: 503, headers: { 'content-type': 'text/plain' } }),
  ];
  for (const response of responses) {
    globalThis.fetch = async () => response;
    await assert.rejects(() => video.submitRemoteVideo(agnesProvider(), 'agnes-video-2.5-flash', {
      prompt: 'queue rejection', seconds: 5, videoMode: 'text',
    }, 'idem-queue-full'), (error) => {
      assert.equal(error.status, 503);
      assert.equal(error.code, 'AGNES_VIDEO_QUEUE_FULL');
      assert.equal(error.possiblyAccepted, undefined);
      assert.match(error.message, /明确未接收/);
      assert.deepEqual(error.providerResponse, { httpStatus: 503, code: 'AGNES_VIDEO_QUEUE_FULL' });
      return true;
    });
  }
});

test('leaves other ambiguous video 503 submissions unconfirmed', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'upstream unavailable' } }), {
    status: 503, headers: { 'content-type': 'application/json' },
  });
  const provider = agnesProvider({
    name: 'Generic video provider', platform: 'custom', videoTransport: 'openai-videos',
    baseUrl: 'https://video.example/v1', videoBaseUrl: 'https://video.example',
  });
  await assert.rejects(() => video.submitRemoteVideo(provider, 'generic-video', {
    prompt: 'ambiguous upstream failure', seconds: 5,
  }, 'idem-ambiguous-503'), (error) => {
    assert.equal(error.status, 503);
    assert.equal(error.code, undefined);
    assert.equal(error.possiblyAccepted, true);
    assert.match(error.message, /HTTP 503/);
    return true;
  });
});

test('accepts documented Agnes completed video URL fields', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ status: 'succeeded', remixed_from_video_id: 'https://cdn.example/remixed.mp4' }), { status: 200, headers: { 'content-type': 'application/json' } });
  const completed = await video.pollRemoteVideo(agnesProvider(), 'video-remixed', undefined, 'agnes-video-2.5');
  assert.equal(completed.status, 'done');
  assert.deepEqual(completed.videos, [{ url: 'https://cdn.example/remixed.mp4' }]);
});

test('surfaces Agnes failed and rate-limited polling responses without accepting non-completed media', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ status: 'failed', error: { message: 'quota exceeded' }, metadata: { url: 'https://should-not-be-used.mp4' } }), { status: 200, headers: { 'content-type': 'application/json' } });
  const failed = await video.pollRemoteVideo(agnesProvider(), 'video-failed', undefined, 'agnes-video-2.5');
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'quota exceeded');
  assert.deepEqual(failed.videos, []);

  globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'slow down' } }), { status: 429, headers: { 'retry-after': '2' } });
  await assert.rejects(() => video.pollRemoteVideo(agnesProvider(), 'video-rate', undefined, 'agnes-video-2.5'), (error) => {
    assert.equal(error.status, 429);
    assert.equal(error.retryAfterMs, 2000);
    return true;
  });
});

test('does not retry a per-minute video submission limit and gives an actionable message', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response(JSON.stringify({ error: { message: 'video generation rate limit exceeded: allows 1 requests per 1 minute(s)' } }), { status: 429, headers: { 'content-type': 'application/json' } });
  };
  await assert.rejects(() => video.submitRemoteVideo(agnesProvider(), 'agnes-video-2.5-flash', { prompt: 'a quiet ocean', seconds: 4, videoMode: 'text' }, 'idem-rate-limit'), (error) => {
    assert.equal(calls, 1);
    assert.equal(error.code, 'VIDEO_RATE_LIMITED');
    assert.match(error.message, /每 1 分钟最多生成 1 个视频/);
    assert.match(error.message, /等待约 60 秒/);
    return true;
  });
});

test('uses the shared media relay for local images without sending API credentials', async () => {
  const previous = {
    relay: process.env.SANMAO_MEDIA_RELAY_URL,
    defaultRelay: process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL,
    publicBase: process.env.SANMAO_PUBLIC_BASE_URL,
    uploadToken: process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN,
  };
  process.env.SANMAO_MEDIA_RELAY_URL = 'https://relay.example';
  delete process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL;
  delete process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN;
  delete process.env.SANMAO_PUBLIC_BASE_URL;
  globalThis.__providerTestSignedMedia = signed;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (!String(url).endsWith('/api/relay/media')) {
      return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'ok' } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    const form = init.body;
    assert.equal(form.get('kind'), 'image');
    assert.equal(form.get('file').type, 'image/png');
    return new Response(JSON.stringify({ ok: true, url: 'https://relay.example/api/relay/media/signed-token', expiresAt: '2026-08-29T00:30:00.000Z' }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const response = await providers.chatCompletion({
      id: 'agnes-provider', name: 'Agnes', type: 'openai-compatible', platform: 'agnes',
      baseUrl: 'https://api.agnes-ai.cn/v1', apiKey: 'server-only-key',
    }, 'agnes-3.0-flash', {
      messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAECAw==' } }] }],
    });
    assert.equal(response.choices[0].message.content, 'ok');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, 'https://relay.example/api/relay/media');
    assert.equal(calls[0].init.headers, undefined);
    const requestBody = JSON.parse(calls[1].init.body);
    assert.equal(requestBody.messages[0].content[0].image_url.url, 'https://relay.example/api/relay/media/signed-token');
    assert.equal(calls[1].init.headers.Authorization, 'Bearer server-only-key');
  } finally {
    delete globalThis.__providerTestSignedMedia;
    if (previous.relay === undefined) delete process.env.SANMAO_MEDIA_RELAY_URL; else process.env.SANMAO_MEDIA_RELAY_URL = previous.relay;
    if (previous.defaultRelay === undefined) delete process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL; else process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL = previous.defaultRelay;
    if (previous.publicBase === undefined) delete process.env.SANMAO_PUBLIC_BASE_URL; else process.env.SANMAO_PUBLIC_BASE_URL = previous.publicBase;
    if (previous.uploadToken === undefined) delete process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN; else process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN = previous.uploadToken;
  }
});

test('uses the stable default relay without forwarding the local tunnel token', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-default-relay-'));
  const previous = {
    dataDir: process.env.SANMAO_DATA_DIR,
    mode: process.env.SANMAO_RELAY_MODE,
    relay: process.env.SANMAO_MEDIA_RELAY_URL,
    defaultRelay: process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL,
    publicBase: process.env.SANMAO_PUBLIC_BASE_URL,
    uploadToken: process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN,
  };
  process.env.SANMAO_DATA_DIR = root;
  process.env.SANMAO_RELAY_MODE = '1';
  process.env.SANMAO_MEDIA_RELAY_URL = 'https://stale.trycloudflare.com';
  process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL = 'https://shared-relay.example';
  process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN = 'runtime-local-secret';
  delete process.env.SANMAO_PUBLIC_BASE_URL;
  await mkdir(path.join(root, 'free-relay'), { recursive: true });
  await writeFile(path.join(root, 'free-relay', 'public-url.txt'), 'https://stale.trycloudflare.com\n');
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({
      ok: true,
      url: 'https://shared-relay.example/api/relay/media/shared-token',
      expiresAt: '2099-01-01T00:00:00.000Z',
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  try {
    const url = await signed.preparePublicMediaUrl(relayTestPng, 'image');
    assert.equal(url, 'https://shared-relay.example/api/relay/media/shared-token');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://shared-relay.example/api/relay/media');
    assert.equal(calls[0].init.headers['content-type'], 'image/png');
    assert.equal(calls[0].init.headers['x-sanmao-relay-token'], undefined);
    assert.ok(calls[0].init.body instanceof Blob);
    assert.deepEqual(await calls[0].init.body.arrayBuffer(), relayTestPngBytes.buffer.slice(
      relayTestPngBytes.byteOffset,
      relayTestPngBytes.byteOffset + relayTestPngBytes.byteLength,
    ));
  } finally {
    if (previous.dataDir === undefined) delete process.env.SANMAO_DATA_DIR; else process.env.SANMAO_DATA_DIR = previous.dataDir;
    if (previous.mode === undefined) delete process.env.SANMAO_RELAY_MODE; else process.env.SANMAO_RELAY_MODE = previous.mode;
    if (previous.relay === undefined) delete process.env.SANMAO_MEDIA_RELAY_URL; else process.env.SANMAO_MEDIA_RELAY_URL = previous.relay;
    if (previous.defaultRelay === undefined) delete process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL; else process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL = previous.defaultRelay;
    if (previous.publicBase === undefined) delete process.env.SANMAO_PUBLIC_BASE_URL; else process.env.SANMAO_PUBLIC_BASE_URL = previous.publicBase;
    if (previous.uploadToken === undefined) delete process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN; else process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN = previous.uploadToken;
    await rm(root, { recursive: true, force: true });
  }
});

test('fails over from the shared Worker to the current local tunnel and avoids stale cached tunnel URLs', async () => {
  const relayFailoverPngBytes = await sharp({ create: { width: 1, height: 1, channels: 4, background: { r: 17, g: 93, b: 201, alpha: 1 } } }).png().toBuffer();
  const relayFailoverPng = `data:image/png;base64,${relayFailoverPngBytes.toString('base64')}`;
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-relay-failover-'));
  const previous = {
    dataDir: process.env.SANMAO_DATA_DIR,
    mode: process.env.SANMAO_RELAY_MODE,
    failover: process.env.SANMAO_RELAY_FAILOVER_ENABLED,
    relay: process.env.SANMAO_MEDIA_RELAY_URL,
    defaultRelay: process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL,
    publicBase: process.env.SANMAO_PUBLIC_BASE_URL,
    uploadToken: process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN,
  };
  process.env.SANMAO_DATA_DIR = root;
  process.env.SANMAO_RELAY_MODE = '1';
  process.env.SANMAO_RELAY_FAILOVER_ENABLED = '1';
  process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL = 'https://shared-relay.example';
  process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN = 'runtime-local-secret';
  delete process.env.SANMAO_MEDIA_RELAY_URL;
  delete process.env.SANMAO_PUBLIC_BASE_URL;
  await mkdir(path.join(root, 'free-relay'), { recursive: true });
  const relayPath = path.join(root, 'free-relay', 'public-url.txt');
  await writeFile(relayPath, 'https://backup-one.trycloudflare.com\n');
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const address = String(url);
    if (address.startsWith('https://shared-relay.example/')) {
      calls.push({ origin: 'https://shared-relay.example', headers: init.headers, dispatcher: init.dispatcher });
      throw new TypeError('connect timeout');
    }
    const origin = new URL(address).origin;
    calls.push({ origin, headers: init.headers, body: init.body, dispatcher: init.dispatcher });
    return new Response(JSON.stringify({
      ok: true,
      url: origin + '/api/relay/media/fallback-token',
      expiresAt: '2099-01-01T00:30:00.000Z',
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  try {
    const first = await signed.preparePublicMediaUrl(relayFailoverPng, 'image');
    assert.equal(first, 'https://backup-one.trycloudflare.com/api/relay/media/fallback-token');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].origin, 'https://shared-relay.example');
    assert.equal(calls[0].headers?.['x-sanmao-relay-token'], undefined);
    assert.equal(calls[0].dispatcher, undefined, 'shared Worker keeps the normal system-proxy route');
    assert.equal(calls[1].origin, 'https://backup-one.trycloudflare.com');
    assert.ok(calls[1].dispatcher, 'Quick Tunnel requests use an explicit direct dispatcher');
    assert.equal(calls[1].headers['x-sanmao-relay-token'], 'runtime-local-secret');
    assert.equal(calls[1].body.get('kind'), 'image');

    assert.equal(await signed.preparePublicMediaUrl(relayFailoverPng, 'image'), first);
    assert.equal(calls.length, 2);

    await writeFile(relayPath, 'https://backup-two.trycloudflare.com\n');
    const recovered = await signed.preparePublicMediaUrl(relayFailoverPng, 'image');
    assert.equal(recovered, 'https://backup-two.trycloudflare.com/api/relay/media/fallback-token');
    assert.equal(calls.length, 3);
    assert.equal(calls[2].origin, 'https://backup-two.trycloudflare.com');
  } finally {
    if (previous.dataDir === undefined) delete process.env.SANMAO_DATA_DIR; else process.env.SANMAO_DATA_DIR = previous.dataDir;
    if (previous.mode === undefined) delete process.env.SANMAO_RELAY_MODE; else process.env.SANMAO_RELAY_MODE = previous.mode;
    if (previous.failover === undefined) delete process.env.SANMAO_RELAY_FAILOVER_ENABLED; else process.env.SANMAO_RELAY_FAILOVER_ENABLED = previous.failover;
    if (previous.relay === undefined) delete process.env.SANMAO_MEDIA_RELAY_URL; else process.env.SANMAO_MEDIA_RELAY_URL = previous.relay;
    if (previous.defaultRelay === undefined) delete process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL; else process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL = previous.defaultRelay;
    if (previous.publicBase === undefined) delete process.env.SANMAO_PUBLIC_BASE_URL; else process.env.SANMAO_PUBLIC_BASE_URL = previous.publicBase;
    if (previous.uploadToken === undefined) delete process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN; else process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN = previous.uploadToken;
    await rm(root, { recursive: true, force: true });
  }
});

test('falls back to the local tunnel when the shared relay reports exhausted capacity', async () => {
  const relayCapacityPngBytes = await sharp({ create: { width: 1, height: 1, channels: 4, background: { r: 213, g: 47, b: 89, alpha: 1 } } }).png().toBuffer();
  const relayCapacityPng = `data:image/png;base64,${relayCapacityPngBytes.toString('base64')}`;
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-relay-capacity-'));
  const previous = {
    dataDir: process.env.SANMAO_DATA_DIR,
    mode: process.env.SANMAO_RELAY_MODE,
    failover: process.env.SANMAO_RELAY_FAILOVER_ENABLED,
    relay: process.env.SANMAO_MEDIA_RELAY_URL,
    defaultRelay: process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL,
    publicBase: process.env.SANMAO_PUBLIC_BASE_URL,
    uploadToken: process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN,
  };
  process.env.SANMAO_DATA_DIR = root;
  process.env.SANMAO_RELAY_MODE = '1';
  process.env.SANMAO_RELAY_FAILOVER_ENABLED = '1';
  process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL = 'https://capacity-relay.example';
  process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN = 'runtime-local-secret';
  delete process.env.SANMAO_MEDIA_RELAY_URL;
  delete process.env.SANMAO_PUBLIC_BASE_URL;
  await mkdir(path.join(root, 'free-relay'), { recursive: true });
  await writeFile(path.join(root, 'free-relay', 'public-url.txt'), 'https://capacity-backup.trycloudflare.com\n');
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const address = String(url);
    calls.push({ url: address, headers: init.headers });
    if (address === 'https://capacity-relay.example/api/relay/media') {
      return new Response(JSON.stringify({ error: '共享免费中转容量暂时已用完，请稍后重试' }), {
        status: 429,
        headers: { 'content-type': 'application/json', 'retry-after': '900' },
      });
    }
    const origin = new URL(address).origin;
    return new Response(JSON.stringify({
      ok: true,
      url: origin + '/api/relay/media/capacity-token',
      expiresAt: '2099-01-01T00:30:00.000Z',
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  try {
    const url = await signed.preparePublicMediaUrl(relayCapacityPng, 'image');
    assert.equal(url, 'https://capacity-backup.trycloudflare.com/api/relay/media/capacity-token');
    assert.deepEqual(calls.map((call) => call.url), [
      'https://capacity-relay.example/api/relay/media',
      'https://capacity-backup.trycloudflare.com/api/relay/media',
    ]);
    assert.equal(calls[0].headers?.['x-sanmao-relay-token'], undefined);
    assert.equal(calls[1].headers['x-sanmao-relay-token'], 'runtime-local-secret');
  } finally {
    if (previous.dataDir === undefined) delete process.env.SANMAO_DATA_DIR; else process.env.SANMAO_DATA_DIR = previous.dataDir;
    if (previous.mode === undefined) delete process.env.SANMAO_RELAY_MODE; else process.env.SANMAO_RELAY_MODE = previous.mode;
    if (previous.failover === undefined) delete process.env.SANMAO_RELAY_FAILOVER_ENABLED; else process.env.SANMAO_RELAY_FAILOVER_ENABLED = previous.failover;
    if (previous.relay === undefined) delete process.env.SANMAO_MEDIA_RELAY_URL; else process.env.SANMAO_MEDIA_RELAY_URL = previous.relay;
    if (previous.defaultRelay === undefined) delete process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL; else process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL = previous.defaultRelay;
    if (previous.publicBase === undefined) delete process.env.SANMAO_PUBLIC_BASE_URL; else process.env.SANMAO_PUBLIC_BASE_URL = previous.publicBase;
    if (previous.uploadToken === undefined) delete process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN; else process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN = previous.uploadToken;
    await rm(root, { recursive: true, force: true });
  }
});

test('does not bypass the shared relay upload rate limit', async () => {
  const relayCapacityPngBytes = await sharp({ create: { width: 1, height: 1, channels: 4, background: { r: 213, g: 47, b: 89, alpha: 1 } } }).png().toBuffer();
  const relayCapacityPng = `data:image/png;base64,${relayCapacityPngBytes.toString('base64')}`;
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-relay-rate-limit-'));
  const previous = {
    dataDir: process.env.SANMAO_DATA_DIR,
    mode: process.env.SANMAO_RELAY_MODE,
    failover: process.env.SANMAO_RELAY_FAILOVER_ENABLED,
    relay: process.env.SANMAO_MEDIA_RELAY_URL,
    defaultRelay: process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL,
    publicBase: process.env.SANMAO_PUBLIC_BASE_URL,
    uploadToken: process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN,
  };
  process.env.SANMAO_DATA_DIR = root;
  process.env.SANMAO_RELAY_MODE = '1';
  process.env.SANMAO_RELAY_FAILOVER_ENABLED = '1';
  process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL = 'https://rate-limit-relay.example';
  process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN = 'runtime-local-secret';
  delete process.env.SANMAO_MEDIA_RELAY_URL;
  delete process.env.SANMAO_PUBLIC_BASE_URL;
  await mkdir(path.join(root, 'free-relay'), { recursive: true });
  await writeFile(path.join(root, 'free-relay', 'public-url.txt'), 'https://rate-limit-backup.trycloudflare.com\n');
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ error: '上传过于频繁，请稍后重试' }), {
      status: 429,
      headers: { 'content-type': 'application/json', 'retry-after': '60' },
    });
  };

  try {
    await assert.rejects(
      signed.preparePublicMediaUrl(relayCapacityPng, 'image'),
      /上传过于频繁，请稍后重试/,
    );
    assert.deepEqual(calls, ['https://rate-limit-relay.example/api/relay/media']);
  } finally {
    if (previous.dataDir === undefined) delete process.env.SANMAO_DATA_DIR; else process.env.SANMAO_DATA_DIR = previous.dataDir;
    if (previous.mode === undefined) delete process.env.SANMAO_RELAY_MODE; else process.env.SANMAO_RELAY_MODE = previous.mode;
    if (previous.failover === undefined) delete process.env.SANMAO_RELAY_FAILOVER_ENABLED; else process.env.SANMAO_RELAY_FAILOVER_ENABLED = previous.failover;
    if (previous.relay === undefined) delete process.env.SANMAO_MEDIA_RELAY_URL; else process.env.SANMAO_MEDIA_RELAY_URL = previous.relay;
    if (previous.defaultRelay === undefined) delete process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL; else process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL = previous.defaultRelay;
    if (previous.publicBase === undefined) delete process.env.SANMAO_PUBLIC_BASE_URL; else process.env.SANMAO_PUBLIC_BASE_URL = previous.publicBase;
    if (previous.uploadToken === undefined) delete process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN; else process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN = previous.uploadToken;
    await rm(root, { recursive: true, force: true });
  }
});

test('live relay status uses the healthy local tunnel when the shared Worker is unreachable', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-relay-live-status-'));
  const previous = {
    dataDir: process.env.SANMAO_DATA_DIR,
    mode: process.env.SANMAO_RELAY_MODE,
    defaultRelay: process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL,
    relay: process.env.SANMAO_MEDIA_RELAY_URL,
  };
  process.env.SANMAO_DATA_DIR = root;
  process.env.SANMAO_RELAY_MODE = '1';
  process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL = 'https://shared-relay.example';
  delete process.env.SANMAO_MEDIA_RELAY_URL;
  await mkdir(path.join(root, 'free-relay'), { recursive: true });
  await writeFile(path.join(root, 'free-relay', 'public-url.txt'), 'https://status-backup.trycloudflare.com\n');
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), dispatcher: init?.dispatcher });
    if (String(url).startsWith('https://shared-relay.example/')) throw new TypeError('connect timeout');
    return new Response(JSON.stringify({ service: 'sanmao-ai-studio', ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const status = await signed.getPublicMediaTransportStatusLive();
    assert.equal(status.mode, 'relay');
    assert.equal(status.reachable, true);
    assert.equal(status.publicUrl, 'https://status-backup.trycloudflare.com');
    assert.equal(calls[0].dispatcher, undefined, 'shared Worker keeps the normal system-proxy route');
    assert.ok(calls[1].dispatcher, 'Quick Tunnel health checks bypass the startup-captured proxy');
  } finally {
    if (previous.dataDir === undefined) delete process.env.SANMAO_DATA_DIR; else process.env.SANMAO_DATA_DIR = previous.dataDir;
    if (previous.mode === undefined) delete process.env.SANMAO_RELAY_MODE; else process.env.SANMAO_RELAY_MODE = previous.mode;
    if (previous.defaultRelay === undefined) delete process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL; else process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL = previous.defaultRelay;
    if (previous.relay === undefined) delete process.env.SANMAO_MEDIA_RELAY_URL; else process.env.SANMAO_MEDIA_RELAY_URL = previous.relay;
    await rm(root, { recursive: true, force: true });
  }
});

test('publishes uploaded audio through the default relay and returns its expiry', async () => {
  const previous = {
    mode: process.env.SANMAO_RELAY_MODE,
    relay: process.env.SANMAO_MEDIA_RELAY_URL,
    defaultRelay: process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL,
    publicBase: process.env.SANMAO_PUBLIC_BASE_URL,
    uploadToken: process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN,
  };
  process.env.SANMAO_RELAY_MODE = '0';
  delete process.env.SANMAO_MEDIA_RELAY_URL;
  process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL = 'https://shared-relay.example';
  delete process.env.SANMAO_PUBLIC_BASE_URL;
  delete process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({
      ok: true,
      url: 'https://shared-relay.example/api/relay/media/audio-token',
      expiresAt: '2099-01-01T00:30:00.000Z',
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  try {
    const bytes = Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00]);
    const result = await signed.preparePublicMediaBytes(bytes, 'audio/mpeg', 'audio');
    assert.deepEqual(result, {
      url: 'https://shared-relay.example/api/relay/media/audio-token',
      expiresAt: '2099-01-01T00:30:00.000Z',
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://shared-relay.example/api/relay/media');
    assert.equal(calls[0].init.headers['content-type'], 'audio/mpeg');
    assert.ok(calls[0].init.body instanceof Blob);
    assert.deepEqual(new Uint8Array(await calls[0].init.body.arrayBuffer()), new Uint8Array(bytes));
  } finally {
    if (previous.mode === undefined) delete process.env.SANMAO_RELAY_MODE; else process.env.SANMAO_RELAY_MODE = previous.mode;
    if (previous.relay === undefined) delete process.env.SANMAO_MEDIA_RELAY_URL; else process.env.SANMAO_MEDIA_RELAY_URL = previous.relay;
    if (previous.defaultRelay === undefined) delete process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL; else process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL = previous.defaultRelay;
    if (previous.publicBase === undefined) delete process.env.SANMAO_PUBLIC_BASE_URL; else process.env.SANMAO_PUBLIC_BASE_URL = previous.publicBase;
    if (previous.uploadToken === undefined) delete process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN; else process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN = previous.uploadToken;
  }
});

test('publishes Cangyuan video references as raw media to the default relay', async () => {
  const previous = {
    mode: process.env.SANMAO_RELAY_MODE,
    relay: process.env.SANMAO_MEDIA_RELAY_URL,
    defaultRelay: process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL,
    publicBase: process.env.SANMAO_PUBLIC_BASE_URL,
    uploadToken: process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN,
  };
  process.env.SANMAO_RELAY_MODE = '0';
  delete process.env.SANMAO_MEDIA_RELAY_URL;
  process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL = 'https://shared-relay.example';
  delete process.env.SANMAO_PUBLIC_BASE_URL;
  delete process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({
      ok: true,
      url: 'https://shared-relay.example/api/relay/media/video-token',
      expiresAt: '2099-01-01T00:30:00.000Z',
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  try {
    const bytes = Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
    const result = await signed.preparePublicMediaBytes(bytes, 'video/mp4', 'video');
    assert.deepEqual(result, {
      url: 'https://shared-relay.example/api/relay/media/video-token',
      expiresAt: '2099-01-01T00:30:00.000Z',
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://shared-relay.example/api/relay/media');
    assert.equal(calls[0].init.headers['content-type'], 'video/mp4');
    assert.ok(calls[0].init.body instanceof Blob);
    assert.deepEqual(new Uint8Array(await calls[0].init.body.arrayBuffer()), new Uint8Array(bytes));
    await assert.rejects(() => signed.preparePublicMediaBytes(Buffer.from([1, 2, 3, 4]), 'video/mp4', 'video'), /视频仅支持有效/);
  } finally {
    if (previous.mode === undefined) delete process.env.SANMAO_RELAY_MODE; else process.env.SANMAO_RELAY_MODE = previous.mode;
    if (previous.relay === undefined) delete process.env.SANMAO_MEDIA_RELAY_URL; else process.env.SANMAO_MEDIA_RELAY_URL = previous.relay;
    if (previous.defaultRelay === undefined) delete process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL; else process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL = previous.defaultRelay;
    if (previous.publicBase === undefined) delete process.env.SANMAO_PUBLIC_BASE_URL; else process.env.SANMAO_PUBLIC_BASE_URL = previous.publicBase;
    if (previous.uploadToken === undefined) delete process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN; else process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN = previous.uploadToken;
  }
});

test('uses the latest automatically recovered relay URL without restarting the server', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-relay-refresh-'));
  const previous = {
    dataDir: process.env.SANMAO_DATA_DIR,
    mode: process.env.SANMAO_RELAY_MODE,
    relay: process.env.SANMAO_MEDIA_RELAY_URL,
    publicBase: process.env.SANMAO_PUBLIC_BASE_URL,
  };
  process.env.SANMAO_DATA_DIR = root;
  process.env.SANMAO_RELAY_MODE = '1';
  process.env.SANMAO_MEDIA_RELAY_URL = 'https://stale.trycloudflare.com';
  delete process.env.SANMAO_PUBLIC_BASE_URL;
  await mkdir(path.join(root, 'free-relay'), { recursive: true });
  await writeFile(path.join(root, 'free-relay', 'public-url.txt'), 'https://recovered.trycloudflare.com\n');
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ service: 'sanmao-ai-studio', ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const url = await signed.prepareAgnesMediaUrl(relayTestPng, 'image');
    assert.match(url, /^https:\/\/recovered\.trycloudflare\.com\/api\/relay\/media\/[A-Za-z0-9_.-]+$/);
    assert.deepEqual(calls, ['https://recovered.trycloudflare.com/api/health']);
    const stored = await signed.readSignedMedia(url.split('/').at(-1));
    assert.deepEqual(stored.data, relayTestPngBytes);
  } finally {
    if (previous.dataDir === undefined) delete process.env.SANMAO_DATA_DIR; else process.env.SANMAO_DATA_DIR = previous.dataDir;
    if (previous.mode === undefined) delete process.env.SANMAO_RELAY_MODE; else process.env.SANMAO_RELAY_MODE = previous.mode;
    if (previous.relay === undefined) delete process.env.SANMAO_MEDIA_RELAY_URL; else process.env.SANMAO_MEDIA_RELAY_URL = previous.relay;
    if (previous.publicBase === undefined) delete process.env.SANMAO_PUBLIC_BASE_URL; else process.env.SANMAO_PUBLIC_BASE_URL = previous.publicBase;
    await rm(root, { recursive: true, force: true });
  }
});

test('retries an image upload after the automatic relay recovers from an outage', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-relay-recovery-'));
  const previous = {
    dataDir: process.env.SANMAO_DATA_DIR,
    mode: process.env.SANMAO_RELAY_MODE,
    relay: process.env.SANMAO_MEDIA_RELAY_URL,
    publicBase: process.env.SANMAO_PUBLIC_BASE_URL,
  };
  process.env.SANMAO_DATA_DIR = root;
  process.env.SANMAO_RELAY_MODE = '1';
  process.env.SANMAO_MEDIA_RELAY_URL = 'https://stale.relay.example';
  delete process.env.SANMAO_PUBLIC_BASE_URL;
  await mkdir(path.join(root, 'free-relay'), { recursive: true });
  await writeFile(path.join(root, 'free-relay', 'public-url.txt'), 'https://stale.relay.example\n');
  const calls = [];
  const relayFile = path.join(root, 'free-relay', 'public-url.txt');
  globalThis.fetch = async (url) => {
    const current = String(url);
    calls.push(current);
    if (calls.length === 1) {
      await writeFile(relayFile, 'https://recovered.trycloudflare.com\n');
      return new Response('{}', { status: 502 });
    }
    return new Response(JSON.stringify({ service: 'sanmao-ai-studio', ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const url = await signed.preparePublicMediaUrl(relayTestPng, 'image');
    assert.match(url, /^https:\/\/recovered\.trycloudflare\.com\/api\/relay\/media\/[A-Za-z0-9_.-]+$/);
    assert.deepEqual(calls, [
      'https://stale.relay.example/api/health',
      'https://recovered.trycloudflare.com/api/health',
    ]);
  } finally {
    if (previous.dataDir === undefined) delete process.env.SANMAO_DATA_DIR; else process.env.SANMAO_DATA_DIR = previous.dataDir;
    if (previous.mode === undefined) delete process.env.SANMAO_RELAY_MODE; else process.env.SANMAO_RELAY_MODE = previous.mode;
    if (previous.relay === undefined) delete process.env.SANMAO_MEDIA_RELAY_URL; else process.env.SANMAO_MEDIA_RELAY_URL = previous.relay;
    if (previous.publicBase === undefined) delete process.env.SANMAO_PUBLIC_BASE_URL; else process.env.SANMAO_PUBLIC_BASE_URL = previous.publicBase;
    await rm(root, { recursive: true, force: true });
  }
});

test('keeps waiting when the first recovered tunnel still fails its health check', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-relay-repeated-recovery-'));
  const previous = {
    dataDir: process.env.SANMAO_DATA_DIR,
    mode: process.env.SANMAO_RELAY_MODE,
    relay: process.env.SANMAO_MEDIA_RELAY_URL,
    publicBase: process.env.SANMAO_PUBLIC_BASE_URL,
  };
  const initialRelay = 'https://stale-repeated.trycloudflare.com';
  const firstRecovery = 'https://first-recovery.trycloudflare.com';
  const secondRecovery = 'https://second-recovery.trycloudflare.com';
  const relayFile = path.join(root, 'free-relay', 'public-url.txt');
  process.env.SANMAO_DATA_DIR = root;
  process.env.SANMAO_RELAY_MODE = '1';
  delete process.env.SANMAO_MEDIA_RELAY_URL;
  delete process.env.SANMAO_PUBLIC_BASE_URL;
  await mkdir(path.dirname(relayFile), { recursive: true });
  await writeFile(relayFile, `${initialRelay}\n`);
  const calls = [];
  globalThis.fetch = async (url) => {
    const current = String(url);
    calls.push(current);
    if (calls.length === 1) {
      await writeFile(relayFile, `${firstRecovery}\n`);
      return new Response('{}', { status: 502 });
    }
    if (calls.length === 2) {
      await writeFile(relayFile, `${secondRecovery}\n`);
      return new Response('{}', { status: 502 });
    }
    return new Response(JSON.stringify({ service: 'sanmao-ai-studio', ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  try {
    const url = await signed.preparePublicMediaUrl(relayTestPng, 'image');
    assert.match(url, new RegExp(`^${secondRecovery}/api/relay/media/[A-Za-z0-9_.-]+$`));
    assert.deepEqual(calls, [
      `${initialRelay}/api/health`,
      `${firstRecovery}/api/health`,
      `${secondRecovery}/api/health`,
    ]);
  } finally {
    if (previous.dataDir === undefined) delete process.env.SANMAO_DATA_DIR; else process.env.SANMAO_DATA_DIR = previous.dataDir;
    if (previous.mode === undefined) delete process.env.SANMAO_RELAY_MODE; else process.env.SANMAO_RELAY_MODE = previous.mode;
    if (previous.relay === undefined) delete process.env.SANMAO_MEDIA_RELAY_URL; else process.env.SANMAO_MEDIA_RELAY_URL = previous.relay;
    if (previous.publicBase === undefined) delete process.env.SANMAO_PUBLIC_BASE_URL; else process.env.SANMAO_PUBLIC_BASE_URL = previous.publicBase;
    await rm(root, { recursive: true, force: true });
  }
});

test('waits briefly for the automatic relay during tunnel startup', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-relay-startup-'));
  const previous = {
    dataDir: process.env.SANMAO_DATA_DIR,
    mode: process.env.SANMAO_RELAY_MODE,
    relay: process.env.SANMAO_MEDIA_RELAY_URL,
    publicBase: process.env.SANMAO_PUBLIC_BASE_URL,
  };
  process.env.SANMAO_DATA_DIR = root;
  process.env.SANMAO_RELAY_MODE = '1';
  delete process.env.SANMAO_MEDIA_RELAY_URL;
  delete process.env.SANMAO_PUBLIC_BASE_URL;
  await mkdir(path.join(root, 'free-relay'), { recursive: true });
  let healthChecks = 0;
  globalThis.fetch = async (url) => {
    healthChecks += 1;
    assert.equal(String(url), 'https://ready.trycloudflare.com/api/health');
    return new Response(JSON.stringify({ service: 'sanmao-ai-studio', ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const pending = signed.prepareAgnesMediaUrl(relayTestPng, 'image');
    await new Promise((resolve) => setTimeout(resolve, 100));
    await writeFile(path.join(root, 'free-relay', 'public-url.txt'), 'https://ready.trycloudflare.com\n');
    assert.match(await pending, /^https:\/\/ready\.trycloudflare\.com\/api\/relay\/media\/[A-Za-z0-9_.-]+$/);
    assert.equal(healthChecks, 1);
  } finally {
    if (previous.dataDir === undefined) delete process.env.SANMAO_DATA_DIR; else process.env.SANMAO_DATA_DIR = previous.dataDir;
    if (previous.mode === undefined) delete process.env.SANMAO_RELAY_MODE; else process.env.SANMAO_RELAY_MODE = previous.mode;
    if (previous.relay === undefined) delete process.env.SANMAO_MEDIA_RELAY_URL; else process.env.SANMAO_MEDIA_RELAY_URL = previous.relay;
    if (previous.publicBase === undefined) delete process.env.SANMAO_PUBLIC_BASE_URL; else process.env.SANMAO_PUBLIC_BASE_URL = previous.publicBase;
    await rm(root, { recursive: true, force: true });
  }
});

test('waits through an automatic relay watchdog restart before rejecting image input', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-relay-watchdog-recovery-'));
  const previous = {
    dataDir: process.env.SANMAO_DATA_DIR,
    mode: process.env.SANMAO_RELAY_MODE,
    relay: process.env.SANMAO_MEDIA_RELAY_URL,
    publicBase: process.env.SANMAO_PUBLIC_BASE_URL,
  };
  process.env.SANMAO_DATA_DIR = root;
  process.env.SANMAO_RELAY_MODE = '1';
  delete process.env.SANMAO_MEDIA_RELAY_URL;
  delete process.env.SANMAO_PUBLIC_BASE_URL;
  await mkdir(path.join(root, 'free-relay'), { recursive: true });
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ service: 'sanmao-ai-studio', ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  try {
    const pending = signed.preparePublicMediaUrl(relayTestPng, 'image');
    const outcome = pending.then((value) => ({ value }), (error) => ({ error }));

    // The launcher watchdog can take over 15 seconds to publish a replacement URL.
    for (let index = 0; index < 68; index += 1) {
      t.mock.timers.tick(250);
      await Promise.resolve();
    }
    await writeFile(path.join(root, 'free-relay', 'public-url.txt'), 'https://watchdog-recovered.trycloudflare.com\n');
    for (let index = 0; index < 4 && calls.length === 0; index += 1) {
      t.mock.timers.tick(250);
      await Promise.resolve();
    }

    const result = await outcome;
    assert.equal(result.error, undefined);
    assert.match(result.value, /^https:\/\/watchdog-recovered\.trycloudflare\.com\/api\/relay\/media\/[A-Za-z0-9_.-]+$/);
    assert.deepEqual(calls, ['https://watchdog-recovered.trycloudflare.com/api/health']);
  } finally {
    t.mock.timers.reset();
    if (previous.dataDir === undefined) delete process.env.SANMAO_DATA_DIR; else process.env.SANMAO_DATA_DIR = previous.dataDir;
    if (previous.mode === undefined) delete process.env.SANMAO_RELAY_MODE; else process.env.SANMAO_RELAY_MODE = previous.mode;
    if (previous.relay === undefined) delete process.env.SANMAO_MEDIA_RELAY_URL; else process.env.SANMAO_MEDIA_RELAY_URL = previous.relay;
    if (previous.publicBase === undefined) delete process.env.SANMAO_PUBLIC_BASE_URL; else process.env.SANMAO_PUBLIC_BASE_URL = previous.publicBase;
    await rm(root, { recursive: true, force: true });
  }
});

test('does not relay public Agnes image URLs and gives a recoverable error when relay is unavailable', async () => {
  const previous = {
    relay: process.env.SANMAO_MEDIA_RELAY_URL,
    defaultRelay: process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL,
    publicBase: process.env.SANMAO_PUBLIC_BASE_URL,
  };
  process.env.SANMAO_MEDIA_RELAY_URL = 'https://relay.example';
  delete process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL;
  delete process.env.SANMAO_PUBLIC_BASE_URL;
  globalThis.fetch = async () => { throw new Error('relay offline'); };
  try {
    assert.equal(await signed.prepareAgnesMediaUrl('https://cdn.example/source.png', 'image'), 'https://cdn.example/source.png');
    await assert.rejects(() => signed.prepareAgnesMediaUrl('data:image/png;base64,AAECAw==', 'image'), (error) => {
      assert.equal(error.code, 'AGNES_MEDIA_RELAY_UNAVAILABLE');
      assert.match(error.message, /中转服务不可用/);
      return true;
    });
  } finally {
    if (previous.relay === undefined) delete process.env.SANMAO_MEDIA_RELAY_URL; else process.env.SANMAO_MEDIA_RELAY_URL = previous.relay;
    if (previous.defaultRelay === undefined) delete process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL; else process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL = previous.defaultRelay;
    if (previous.publicBase === undefined) delete process.env.SANMAO_PUBLIC_BASE_URL; else process.env.SANMAO_PUBLIC_BASE_URL = previous.publicBase;
  }
});

test('reuses the signed relay URL for repeated identical local images', async () => {
  const previous = {
    relay: process.env.SANMAO_MEDIA_RELAY_URL,
    defaultRelay: process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL,
    publicBase: process.env.SANMAO_PUBLIC_BASE_URL,
  };
  process.env.SANMAO_MEDIA_RELAY_URL = 'https://cache-relay.example';
  delete process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL;
  delete process.env.SANMAO_PUBLIC_BASE_URL;
  let uploadCalls = 0;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/api/relay/media')) {
      uploadCalls += 1;
      return new Response(JSON.stringify({ ok: true, url: 'https://cache-relay.example/api/relay/media/cache-token', expiresAt: '2099-01-01T00:00:00.000Z' }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    throw new Error('unexpected provider request');
  };
  try {
    const input = 'data:image/png;base64,AAECAw==';
    const [first, second] = await Promise.all([
      signed.prepareAgnesMediaUrl(input, 'image'),
      signed.prepareAgnesMediaUrl(input, 'image'),
    ]);
    assert.equal(first, 'https://cache-relay.example/api/relay/media/cache-token');
    assert.equal(second, first);
    assert.equal(uploadCalls, 1);
    assert.equal(await signed.prepareAgnesMediaUrl(input, 'image'), first);
    assert.equal(uploadCalls, 1);
  } finally {
    if (previous.relay === undefined) delete process.env.SANMAO_MEDIA_RELAY_URL; else process.env.SANMAO_MEDIA_RELAY_URL = previous.relay;
    if (previous.defaultRelay === undefined) delete process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL; else process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL = previous.defaultRelay;
    if (previous.publicBase === undefined) delete process.env.SANMAO_PUBLIC_BASE_URL; else process.env.SANMAO_PUBLIC_BASE_URL = previous.publicBase;
  }
});

test('does not contact the media relay for Agnes text-to-video', async () => {
  const previous = process.env.SANMAO_MEDIA_RELAY_URL;
  process.env.SANMAO_MEDIA_RELAY_URL = 'https://relay.example';
  const previousDefaultRelay = process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL;
  delete process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ id: 'text-video-task', status: 'queued' }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    await video.submitRemoteVideo(agnesProvider(), 'agnes-video-2.5', { prompt: 'a quiet ocean', seconds: 5, videoMode: 'text' }, 'idem-text');
    assert.deepEqual(calls, ['https://apihub.agnes-ai.com/v1/videos']);
  } finally {
    if (previous === undefined) delete process.env.SANMAO_MEDIA_RELAY_URL; else process.env.SANMAO_MEDIA_RELAY_URL = previous;
    if (previousDefaultRelay === undefined) delete process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL; else process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL = previousDefaultRelay;
  }
});

test('does not pass local HTTP storage URLs through to Agnes', async () => {
  const previous = process.env.SANMAO_MEDIA_RELAY_URL;
  process.env.SANMAO_MEDIA_RELAY_URL = 'https://relay.example';
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error('local storage should be resolved before any network request'); };
  try {
    await assert.rejects(() => signed.prepareAgnesMediaUrl('http://localhost:3210/api/storage/file?name=missing.png', 'image'), (error) => {
      assert.notEqual(error.code, undefined);
      return true;
    });
    assert.equal(calls, 0);
  } finally {
    if (previous === undefined) delete process.env.SANMAO_MEDIA_RELAY_URL; else process.env.SANMAO_MEDIA_RELAY_URL = previous;
  }
});

test('signs Agnes media, enforces expiry and protects the media path', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-agnes-media-'));
  const previous = {
    dataDir: process.env.SANMAO_DATA_DIR,
    publicBase: process.env.SANMAO_PUBLIC_BASE_URL,
    relay: process.env.SANMAO_MEDIA_RELAY_URL,
    signingKey: process.env.SANMAO_MEDIA_SIGNING_KEY,
    defaultRelay: process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL,
  };
  process.env.SANMAO_DATA_DIR = root;
  process.env.SANMAO_PUBLIC_BASE_URL = 'https://studio.example';
  delete process.env.SANMAO_MEDIA_RELAY_URL;
  delete process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL;
  process.env.SANMAO_MEDIA_SIGNING_KEY = 'test-signing-key';
  try {
    const url = await signed.prepareAgnesMediaUrl('data:image/png;base64,AAECAw==', 'image');
    assert.match(url, /^https:\/\/studio\.example\/api\/media\//);
    const token = new URL(url).pathname.split('/').pop();
    const media = await signed.readSignedAgnesMedia(token);
    assert.deepEqual([...media.data], [0, 1, 2, 3]);
    assert.equal(media.mime, 'image/png');
    const decoded = decodeURIComponent(token);
    const tampered = `${decoded.slice(0, -1)}${decoded.endsWith('A') ? 'B' : 'A'}`;
    assert.equal(await signed.readSignedAgnesMedia(tampered), null);

    const [mediaId] = decoded.split('.');
    const expiredAt = Date.now() - 1000;
    const expiredPayload = `${mediaId}.${expiredAt}`;
    const expiredToken = `${expiredPayload}.${createHmac('sha256', 'test-signing-key').update(expiredPayload).digest('base64url')}`;
    assert.equal(await signed.readSignedAgnesMedia(expiredToken), null);

    const outside = path.join(root, 'outside.txt');
    await writeFile(outside, 'must survive');
    const manifestPath = path.join(root, 'agnes-media', 'manifest.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.evil = { id: 'evil', filename: '../outside.txt', mime: 'image/png', kind: 'image', expiresAt: Date.now() - 1 };
    await writeFile(manifestPath, JSON.stringify(manifest));
    const cleanup = await signed.cleanupExpiredAgnesMedia();
    assert.equal(cleanup.removed >= 1, true);
    assert.equal(await readFile(outside, 'utf8'), 'must survive');

    delete process.env.SANMAO_PUBLIC_BASE_URL;
    await assert.rejects(() => signed.prepareAgnesMediaUrl('data:image/png;base64,AA==', 'image'), (error) => error.code === 'AGNES_MEDIA_RELAY_REQUIRED');
    process.env.SANMAO_PUBLIC_BASE_URL = 'http://localhost:3210';
    await assert.rejects(() => signed.prepareAgnesMediaUrl('data:image/png;base64,AA==', 'image'), (error) => error.code === 'AGNES_PUBLIC_MEDIA_URL_INVALID');
    await assert.rejects(() => signed.prepareAgnesMediaUrl('data:video/mp4;base64,AA==', 'image'), (error) => error.code === 'AGNES_MEDIA_TYPE_NOT_ALLOWED');
  } finally {
    if (previous.dataDir === undefined) delete process.env.SANMAO_DATA_DIR; else process.env.SANMAO_DATA_DIR = previous.dataDir;
    if (previous.publicBase === undefined) delete process.env.SANMAO_PUBLIC_BASE_URL; else process.env.SANMAO_PUBLIC_BASE_URL = previous.publicBase;
    if (previous.relay === undefined) delete process.env.SANMAO_MEDIA_RELAY_URL; else process.env.SANMAO_MEDIA_RELAY_URL = previous.relay;
    if (previous.defaultRelay === undefined) delete process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL; else process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL = previous.defaultRelay;
    if (previous.signingKey === undefined) delete process.env.SANMAO_MEDIA_SIGNING_KEY; else process.env.SANMAO_MEDIA_SIGNING_KEY = previous.signingKey;
    await rm(root, { recursive: true, force: true });
  }
});
