import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const MP4_HEADER = Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=';

test('self-hosted relay publishes a valid video and rejects malformed or oversized input', async () => {
  const previousMode = process.env.SANMAO_RELAY_MODE;
  const previousUploadToken = process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN;
  process.env.SANMAO_RELAY_MODE = '1';
  delete process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN;
  const stored = [];
  const route = createTsRequire(process.cwd(), {
    '@/lib/signed-media': {
      PUBLIC_MEDIA_TTL_MS: 30 * 60 * 1000,
      storeSignedMedia: async (bytes, mime, kind, options) => {
        stored.push({ bytes, mime, kind, options });
        return { url: 'https://relay.example/api/relay/media/video-token', expiresAt: Date.now() + options.ttlMs, bytes: bytes.byteLength };
      },
    },
    '@/lib/runtime-operation': {
      beginRuntimeRequest: async () => async () => {},
      RuntimeDrainingError: class RuntimeDrainingError extends Error {},
    },
  })('./app/api/relay/media/route');

  const request = (bytes, mime = 'video/mp4', token) => {
    const form = new FormData();
    form.set('file', new File([bytes], 'reference.mp4', { type: mime }));
    form.set('kind', 'video');
    return new Request('https://relay.example/api/relay/media', {
      method: 'POST',
      ...(token ? { headers: { 'x-sanmao-relay-token': token } } : {}),
      body: form,
    });
  };

  try {
    const unconfigured = await route.POST(request(MP4_HEADER));
    assert.equal(unconfigured.status, 503);
    assert.equal(stored.length, 0);

    process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN = 'test-self-hosted-upload-token';
    const unauthorized = await route.POST(request(MP4_HEADER, 'video/mp4', 'wrong-token'));
    assert.equal(unauthorized.status, 401);
    assert.equal(stored.length, 0);

    const valid = await route.POST(request(MP4_HEADER, 'video/mp4', process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN));
    assert.equal(valid.status, 200);
    assert.equal(stored[0].kind, 'video');
    assert.equal(stored[0].mime, 'video/mp4');
    assert.deepEqual([...stored[0].bytes], [...MP4_HEADER]);

    const malformed = await route.POST(request(Uint8Array.from([1, 2, 3, 4]), 'video/mp4', process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN));
    assert.equal(malformed.status, 415);
    const oversized = await route.POST(request(new Uint8Array(25 * 1024 * 1024 + 1), 'video/mp4', process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN));
    assert.equal(oversized.status, 413);
    assert.equal(stored.length, 1);
  } finally {
    if (previousMode === undefined) delete process.env.SANMAO_RELAY_MODE;
    else process.env.SANMAO_RELAY_MODE = previousMode;
    if (previousUploadToken === undefined) delete process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN;
    else process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN = previousUploadToken;
  }
});

test('self-hosted signed media read route serves only supported media MIME types', async () => {
  let mime = 'video/mp4';
  const route = createTsRequire(process.cwd(), {
    '@/lib/signed-media': {
      readSignedMedia: async () => ({ mime, data: Buffer.from(MP4_HEADER) }),
      isSupportedRelayMime: (value) => new Set([
        'image/jpeg', 'image/png', 'image/webp', 'image/gif',
        'audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/flac', 'audio/aac', 'audio/mp4',
        'video/mp4', 'video/quicktime', 'video/webm',
      ]).has(value),
    },
  })('./app/api/relay/media/[token]/route');

  const supported = await route.GET(new Request('https://relay.example/api/relay/media/token'), { params: Promise.resolve({ token: 'token' }) });
  assert.equal(supported.status, 200);
  assert.equal(supported.headers.get('content-type'), 'video/mp4');

  mime = 'video/x-msvideo';
  const unsupported = await route.GET(new Request('https://relay.example/api/relay/media/token'), { params: Promise.resolve({ token: 'token' }) });
  assert.equal(unsupported.status, 404);
});

test('ordinary shared relay throttles do not bypass limits, while explicit capacity exhaustion can use the tunnel', async () => {
  const environmentKeys = [
    'SANMAO_RELAY_MODE', 'SANMAO_RELAY_FAILOVER_ENABLED', 'SANMAO_DEFAULT_MEDIA_RELAY_URL',
    'SANMAO_MEDIA_RELAY_UPLOAD_TOKEN', 'SANMAO_DATA_DIR', 'SANMAO_PUBLIC_BASE_URL', 'SANMAO_RELAY_PUBLIC_BASE_URL',
  ];
  const previousEnvironment = new Map(environmentKeys.map((key) => [key, process.env[key]]));
  const previousFetch = globalThis.fetch;
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'sanmao-relay-upload-'));
  const sharedRelay = 'https://shared-relay.example';
  const backupRelay = 'https://backup-relay.trycloudflare.com';
  const requests = [];
  let sharedError = '上传过于频繁，请稍后重试';
  try {
    mkdirSync(path.join(dataDir, 'free-relay'), { recursive: true });
    writeFileSync(path.join(dataDir, 'free-relay', 'public-url.txt'), backupRelay + '\n');
    process.env.SANMAO_RELAY_MODE = '1';
    delete process.env.SANMAO_RELAY_FAILOVER_ENABLED;
    process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL = sharedRelay;
    process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN = 'fixture-token';
    process.env.SANMAO_DATA_DIR = dataDir;
    delete process.env.SANMAO_PUBLIC_BASE_URL;
    delete process.env.SANMAO_RELAY_PUBLIC_BASE_URL;
    globalThis.fetch = async (input, init = {}) => {
      const url = String(input);
      requests.push({ url, init });
      if (url === sharedRelay + '/api/relay/media') {
        return new Response(JSON.stringify({ error: sharedError }), {
          status: 429,
          headers: { 'content-type': 'application/json', 'retry-after': '60' },
        });
      }
      if (url === backupRelay + '/api/relay/media') {
        return new Response(JSON.stringify({
          url: backupRelay + '/api/relay/media/signed-token',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      throw new Error('unexpected relay URL: ' + url);
    };

    const { getInlineImageFallbackDataUrl, preparePublicMediaUrl } = createTsRequire(process.cwd())('./lib/signed-media');
    const input = 'data:image/png;base64,' + PNG;

    await assert.rejects(() => preparePublicMediaUrl(input, 'image'), /上传过于频繁/u);
    assert.deepEqual(requests.map((request) => request.url), [sharedRelay + '/api/relay/media']);

    requests.length = 0;
    sharedError = '共享免费中转容量已用完，请稍后重试';
    const uploaded = await preparePublicMediaUrl(input, 'image');

    assert.equal(uploaded, backupRelay + '/api/relay/media/signed-token');
    assert.deepEqual(requests.map((request) => request.url), [
      sharedRelay + '/api/relay/media',
      backupRelay + '/api/relay/media',
    ]);
    assert.equal(requests[1].init.headers['x-sanmao-relay-token'], 'fixture-token');
    assert.equal(await getInlineImageFallbackDataUrl(input), input);
  } finally {
    globalThis.fetch = previousFetch;
    for (const [key, value] of previousEnvironment) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(dataDir, { recursive: true, force: true });
  }
});
