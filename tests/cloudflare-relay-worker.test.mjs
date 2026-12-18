import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import test from 'node:test';
import worker from '../relay/cloudflare/src/index.mjs';

const PNG_1X1 = await sharp({
  create: { width: 1, height: 1, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } },
}).png().toBuffer();
const MP3_HEADER = Uint8Array.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
const AAC_ADTS_HEADER = Uint8Array.from([0xff, 0xf1, 0x50, 0x80, 0x00, 0x1f, 0xfc]);
const MP4_HEADER = Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
const WEBM_HEADER = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x93, 0x42, 0x82, 0x88]);
const SIGNING_KEY = 'test-signing-key-with-at-least-32-bytes';

async function collectBody(body) {
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader();
    const chunks = [];
    let length = 0;
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      chunks.push(result.value);
      length += result.value.byteLength;
    }
    const output = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      output.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return output;
  }
  return new Uint8Array(body);
}

class MemoryDatabase {
  objects = new Map();
  chunks = new Map();
  usage = new Map();
  reads = 0;

  prepare(query) {
    return {
      bind: (...values) => ({
        first: async () => this.first(query, values),
        run: async () => this.run(query, values),
      }),
    };
  }

  async batch(statements) {
    for (const statement of statements) await statement.run();
    return { success: true };
  }

  async first(query, values) {
    if (query.includes('INSERT INTO relay_usage_windows')) {
      const [windowStart, bytes, uploads, cutoff, maxBytes, maxUploads] = values;
      const totals = [...this.usage.entries()]
        .filter(([start]) => start >= cutoff)
        .reduce((sum, [, value]) => ({ bytes: sum.bytes + value.bytes, uploads: sum.uploads + value.uploads }), { bytes: 0, uploads: 0 });
      if (totals.bytes + bytes > maxBytes || totals.uploads + uploads > maxUploads) return null;
      const current = this.usage.get(windowStart) || { bytes: 0, uploads: 0 };
      this.usage.set(windowStart, { bytes: current.bytes + bytes, uploads: current.uploads + uploads });
      return { window_start: windowStart };
    }
    if (query.includes('FROM media_objects')) {
      this.reads += 1;
      const [id, expiresAt] = values;
      const item = this.objects.get(id);
      return item && item.expires_at === expiresAt ? { ...item } : null;
    }
    if (query.includes('FROM media_chunks')) {
      const [id, expiresAt, index] = values;
      const rows = this.chunks.get(id) || [];
      const chunk = rows.find((row) => row.expires_at === expiresAt && row.chunk_index === index);
      return chunk ? { payload: new Uint8Array(chunk.payload) } : null;
    }
    throw new Error('Unexpected in-memory D1 query');
  }

  async run(query, values) {
    if (query.includes('INSERT INTO media_chunks')) {
      const [id, expiresAt, index, payload] = values;
      const rows = this.chunks.get(id) || [];
      rows.push({ expires_at: expiresAt, chunk_index: index, payload: new Uint8Array(payload) });
      this.chunks.set(id, rows);
      return { success: true };
    }
    if (query.includes('INSERT INTO media_objects')) {
      const [id, expiresAt, mime, totalBytes, chunkCount] = values;
      this.objects.set(id, { id, expires_at: expiresAt, mime, total_bytes: totalBytes, chunk_count: chunkCount });
      return { success: true };
    }
    if (query.includes('DELETE FROM media_chunks')) {
      const [value] = values;
      for (const [id, rows] of this.chunks) {
        const kept = query.includes('WHERE id') ? id !== value : rows.filter((row) => row.expires_at > value);
        if (kept === false) this.chunks.delete(id);
        else if (Array.isArray(kept) && kept.length) this.chunks.set(id, kept);
        else if (Array.isArray(kept)) this.chunks.delete(id);
      }
      return { success: true };
    }
    if (query.includes('DELETE FROM media_objects')) {
      const [value] = values;
      for (const [id, item] of this.objects) {
        if (query.includes('WHERE id') ? id === value : item.expires_at <= value) this.objects.delete(id);
      }
      return { success: true };
    }
    if (query.includes('UPDATE relay_usage_windows')) {
      const [bytes, uploads, windowStart] = values;
      const current = this.usage.get(windowStart);
      if (current) this.usage.set(windowStart, { bytes: Math.max(0, current.bytes - bytes), uploads: Math.max(0, current.uploads - uploads) });
      return { success: true };
    }
    if (query.includes('DELETE FROM relay_usage_windows')) {
      const [cutoff] = values;
      for (const start of this.usage.keys()) if (start < cutoff) this.usage.delete(start);
      return { success: true };
    }
    throw new Error('Unexpected in-memory D1 write');
  }
}

function makeEnvironment(options = {}) {
  const database = options.database || new MemoryDatabase();
  const limiter = options.limiter || { limit: async () => ({ success: true }) };
  return {
    env: {
      MEDIA_DB: database,
      UPLOAD_LIMITER: limiter,
      MEDIA_SIGNING_KEY: SIGNING_KEY,
    },
    database,
  };
}

async function uploadRequest(bytes = PNG_1X1) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'image/png' }), 'reference.png');
  form.append('kind', 'image');
  return new Request('https://relay.example.workers.dev/api/relay/media', {
    method: 'POST',
    headers: { 'cf-connecting-ip': '192.0.2.10' },
    body: form,
  });
}

async function rawUploadRequest(bytes = PNG_1X1, contentType = 'image/png') {
  return new Request('https://relay.example.workers.dev/api/relay/media', {
    method: 'POST',
    headers: {
      'cf-connecting-ip': '192.0.2.10',
      'content-type': contentType,
    },
    body: bytes,
  });
}

async function rawAudioUploadRequest(bytes = MP3_HEADER, contentType = 'audio/mpeg') {
  return new Request('https://relay.example.workers.dev/api/relay/media', {
    method: 'POST',
    headers: {
      'cf-connecting-ip': '192.0.2.10',
      'content-type': contentType,
    },
    body: bytes,
  });
}

async function rawVideoUploadRequest(bytes = MP4_HEADER, contentType = 'video/mp4') {
  return new Request('https://relay.example.workers.dev/api/relay/media', {
    method: 'POST',
    headers: { 'cf-connecting-ip': '192.0.2.10', 'content-type': contentType },
    body: bytes,
  });
}

test('health endpoint reports ready only when storage, limiter, and signing secret exist', async () => {
  const { env } = makeEnvironment();
  const ready = await worker.fetch(new Request('https://relay.example.workers.dev/api/health'), env);
  assert.equal(ready.status, 200);
  assert.deepEqual(await ready.json(), { service: 'sanmao-ai-studio', ok: true, relay: 'd1' });

  const unconfigured = await worker.fetch(new Request('https://relay.example.workers.dev/api/health'), {});
  assert.equal(unconfigured.status, 503);
});

test('streams an image to D1 and serves it through a short-lived signed URL', async () => {
  const { env, database } = makeEnvironment();
  const uploaded = await worker.fetch(await rawUploadRequest(), env);
  assert.equal(uploaded.status, 200);
  const payload = await uploaded.json();
  assert.equal(payload.ok, true);
  assert.equal(payload.bytes, PNG_1X1.length);
  assert.ok(Date.parse(payload.expiresAt) > Date.now());
  assert.match(payload.url, /^https:\/\/relay\.example\.workers\.dev\/api\/relay\/media\//);
  assert.equal(database.objects.size, 1);

  const served = await worker.fetch(new Request(payload.url), env);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('content-type'), 'image/png');
  assert.equal(served.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(new Uint8Array(await served.arrayBuffer()), new Uint8Array(PNG_1X1));
});

test('keeps the existing multipart relay contract working', async () => {
  const { env, database } = makeEnvironment();
  const uploaded = await worker.fetch(await uploadRequest(), env);
  assert.equal(uploaded.status, 200);
  const payload = await uploaded.json();
  assert.equal(payload.bytes, PNG_1X1.length);
  const served = await worker.fetch(new Request(payload.url), env);
  assert.deepEqual(new Uint8Array(await served.arrayBuffer()), new Uint8Array(PNG_1X1));
});

test('stores raw audio uploads and serves them through a short-lived signed URL', async () => {
  const { env, database } = makeEnvironment();
  const uploaded = await worker.fetch(await rawAudioUploadRequest(), env);
  assert.equal(uploaded.status, 200);
  const payload = await uploaded.json();
  assert.equal(payload.ok, true);
  assert.equal(payload.bytes, MP3_HEADER.length);
  assert.match(payload.url, /^https:\/\/relay\.example\.workers\.dev\/api\/relay\/media\//);
  assert.equal(database.objects.size, 1);

  const served = await worker.fetch(new Request(payload.url), env);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('content-type'), 'audio/mpeg');
  assert.deepEqual(new Uint8Array(await served.arrayBuffer()), MP3_HEADER);
});

test('detects ADTS AAC before the broader MPEG frame signature', async () => {
  const { env, database } = makeEnvironment();
  const uploaded = await worker.fetch(await rawAudioUploadRequest(AAC_ADTS_HEADER, 'audio/aac'), env);
  assert.equal(uploaded.status, 200);
  const payload = await uploaded.json();
  assert.equal(payload.bytes, AAC_ADTS_HEADER.length);
  assert.equal([...database.objects.values()][0].mime, 'audio/aac');

  const form = new FormData();
  form.append('file', new Blob([AAC_ADTS_HEADER], { type: 'audio/aac' }), 'reference.aac');
  form.append('kind', 'audio');
  const multipart = await worker.fetch(new Request('https://relay.example.workers.dev/api/relay/media', {
    method: 'POST',
    headers: { 'cf-connecting-ip': '192.0.2.10' },
    body: form,
  }), env);
  assert.equal(multipart.status, 200);
});

test('accepts multipart audio and rejects audio with a mismatched declared MIME', async () => {
  const { env, database } = makeEnvironment();
  const form = new FormData();
  form.append('file', new Blob([MP3_HEADER], { type: 'audio/mpeg' }), 'reference.mp3');
  form.append('kind', 'audio');
  const accepted = await worker.fetch(new Request('https://relay.example.workers.dev/api/relay/media', {
    method: 'POST',
    headers: { 'cf-connecting-ip': '192.0.2.10' },
    body: form,
  }), env);
  assert.equal(accepted.status, 200);

  const mismatched = await worker.fetch(await rawAudioUploadRequest(MP3_HEADER, 'audio/wav'), env);
  assert.equal(mismatched.status, 415);
  assert.equal(database.objects.size, 1);
});

test('stores raw and multipart video references and serves signed videos', async () => {
  const { env, database } = makeEnvironment();
  const uploaded = await worker.fetch(await rawVideoUploadRequest(), env);
  assert.equal(uploaded.status, 200);
  const payload = await uploaded.json();
  const served = await worker.fetch(new Request(payload.url), env);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('content-type'), 'video/mp4');
  assert.deepEqual(new Uint8Array(await served.arrayBuffer()), MP4_HEADER);

  const form = new FormData();
  form.append('file', new Blob([WEBM_HEADER], { type: 'video/webm' }), 'reference.webm');
  form.append('kind', 'video');
  const multipart = await worker.fetch(new Request('https://relay.example.workers.dev/api/relay/media', {
    method: 'POST', headers: { 'cf-connecting-ip': '192.0.2.10' }, body: form,
  }), env);
  assert.equal(multipart.status, 200);
  assert.equal(database.objects.size, 2);
  assert.equal([...database.objects.values()][1].mime, 'video/webm');
});

test('rejects malformed or MIME-mismatched videos before writing to D1', async () => {
  const { env, database } = makeEnvironment();
  const malformed = await worker.fetch(await rawVideoUploadRequest(Uint8Array.from([1, 2, 3, 4])), env);
  assert.equal(malformed.status, 415);
  const mismatch = await worker.fetch(await rawVideoUploadRequest(MP4_HEADER, 'video/webm'), env);
  assert.equal(mismatch.status, 415);
  assert.equal(database.objects.size, 0);
});

test('enforces the streaming video limit without relying on Content-Length', async () => {
  const { env, database } = makeEnvironment();
  const request = new Request('https://relay.example.workers.dev/api/relay/media', {
    method: 'POST',
    headers: { 'cf-connecting-ip': '192.0.2.10', 'content-type': 'video/mp4' },
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(MP4_HEADER);
        controller.enqueue(new Uint8Array(25 * 1024 * 1024 - MP4_HEADER.byteLength + 1));
        controller.close();
      },
    }),
    duplex: 'half',
  });
  const response = await worker.fetch(request, env);
  assert.equal(response.status, 413);
  assert.equal(database.objects.size, 0);
});

test('rejects raw audio over the 50 MiB relay limit before reading it', async () => {
  const { env, database } = makeEnvironment();
  const response = await worker.fetch(new Request('https://relay.example.workers.dev/api/relay/media', {
    method: 'POST',
    headers: {
      'cf-connecting-ip': '192.0.2.10',
      'content-type': 'audio/mpeg',
      'content-length': String(50 * 1024 * 1024 + 1),
    },
    body: MP3_HEADER,
  }), env);
  assert.equal(response.status, 413);
  assert.equal(database.objects.size, 0);
});

test('rejects malformed images before writing to D1', async () => {
  const { env, database } = makeEnvironment();
  const response = await worker.fetch(await uploadRequest(Uint8Array.from([1, 2, 3, 4])), env);
  assert.equal(response.status, 415);
  assert.equal(database.objects.size, 0);
});

test('rejects truncated PNG streams before completing a D1 object', async () => {
  const { env, database } = makeEnvironment();
  const response = await worker.fetch(await rawUploadRequest(PNG_1X1.subarray(0, 24)), env);
  assert.equal(response.status, 415);
  assert.equal(database.objects.size, 0);
});

test('enforces the raw image streaming size limit when content length is absent', async () => {
  const { env, database } = makeEnvironment();
  const bytes = new Uint8Array(30 * 1024 * 1024 + 1);
  const request = new Request('https://relay.example.workers.dev/api/relay/media', {
    method: 'POST',
    headers: {
      'cf-connecting-ip': '192.0.2.10',
      'content-type': 'image/png',
    },
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    }),
    duplex: 'half',
  });
  const response = await worker.fetch(request, env);
  assert.equal(response.status, 413);
  assert.equal(database.objects.size, 0);
});

test('enforces the shared relay per-IP rate limit', async () => {
  let rateKey = '';
  const { env, database } = makeEnvironment({
    limiter: {
      limit: async ({ key }) => {
        rateKey = key;
        return { success: false };
      },
    },
  });
  const response = await worker.fetch(await uploadRequest(), env);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('retry-after'), '60');
  assert.equal(rateKey, '192.0.2.10');
  assert.equal(database.objects.size, 0);
});

test('rejects a multipart image over the image limit when content length is absent', async () => {
  const { env, database } = makeEnvironment();
  const boundary = 'sanmao-limit-test';
  const prefixText = '--' + boundary + '\r\nContent-Disposition: form-data; name="kind"\r\n\r\nimage\r\n--' + boundary + '\r\nContent-Disposition: form-data; name="file"; filename="oversized.png"\r\nContent-Type: image/png\r\n\r\n';
  const prefix = new TextEncoder().encode(prefixText);
  const oversizedFile = new Uint8Array(30 * 1024 * 1024 + 1);
  const suffix = new TextEncoder().encode('\r\n--' + boundary + '--\r\n');
  const request = new Request('https://relay.example.workers.dev/api/relay/media', {
    method: 'POST',
    headers: {
      'cf-connecting-ip': '192.0.2.10',
      'content-type': 'multipart/form-data; boundary=' + boundary,
    },
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(prefix);
        controller.enqueue(oversizedFile);
        controller.enqueue(suffix);
        controller.close();
      },
    }),
    duplex: 'half',
  });
  assert.equal(request.headers.get('content-length'), null);
  const response = await worker.fetch(request, env);
  assert.equal(response.status, 413);
  assert.equal(database.objects.size, 0);
});

test('does not read D1 objects when a signed URL token is modified', async () => {
  const { env, database } = makeEnvironment();
  const uploaded = await worker.fetch(await uploadRequest(), env);
  const payload = await uploaded.json();
  const tamperedUrl = payload.url.slice(0, -1) + (payload.url.endsWith('a') ? 'b' : 'a');
  const response = await worker.fetch(new Request(tamperedUrl), env);
  assert.equal(response.status, 404);
  assert.equal(database.reads, 0);
});

test('Cloudflare config binds D1, a unique per-account rate limit, and upload pause switch', async () => {
  const config = JSON.parse(await readFile(new URL('../relay/cloudflare/wrangler.jsonc', import.meta.url), 'utf8'));
  assert.equal(config.d1_databases[0].binding, 'MEDIA_DB');
  assert.equal(config.d1_databases[0].migrations_dir, 'migrations');
  assert.equal(config.r2_buckets, undefined);
  assert.equal(config.ratelimits[0].name, 'UPLOAD_LIMITER');
  assert.match(config.ratelimits[0].namespace_id, /^\d+$/u);
  assert.equal(config.ratelimits[0].simple.period, 60);
  assert.equal(config.vars.MEDIA_UPLOADS_ENABLED, 'true');
  assert.deepEqual(config.triggers.crons, ['*/5 * * * *']);
});

test('streams D1-backed media in bounded chunks and reconstructs the exact file', async () => {
  const { env, database } = makeEnvironment();
  const bytes = new Uint8Array(2_100_000);
  bytes.set(MP4_HEADER);
  for (let index = MP4_HEADER.length; index < bytes.length; index += 1) bytes[index] = index % 251;

  const uploaded = await worker.fetch(await rawVideoUploadRequest(bytes), env);
  assert.equal(uploaded.status, 200);
  const payload = await uploaded.json();
  const storedId = new URL(payload.url).pathname.split('/').at(-1).split('.')[0];
  assert.equal(database.chunks.get(storedId).length, 2);

  const served = await worker.fetch(new Request(payload.url), env);
  assert.equal(served.status, 200);
  assert.deepEqual(new Uint8Array(await served.arrayBuffer()), bytes);
});

test('rejects shared D1 usage after the free rolling window budget is exhausted', async () => {
  const { env, database } = makeEnvironment();
  const windowStart = Math.floor(Date.now() / (15 * 60 * 1000)) * (15 * 60 * 1000);
  database.usage.set(windowStart, { bytes: 300 * 1024 * 1024, uploads: 3_000 });

  const response = await worker.fetch(await rawUploadRequest(), env);
  assert.equal(response.status, 429);
  assert.equal((await response.json()).error, '共享免费中转容量暂时已用完，请稍后重试');
  assert.equal(database.objects.size, 0);
  assert.equal(database.chunks.size, 0);
});

test('scheduled D1 cleanup removes expired media while preserving live media', async () => {
  const { env, database } = makeEnvironment();
  const expired = await worker.fetch(await rawUploadRequest(), env);
  const expiredPayload = await expired.json();
  const expiredId = new URL(expiredPayload.url).pathname.split('/').at(-1).split('.')[0];
  const live = await worker.fetch(await rawUploadRequest(), env);
  const livePayload = await live.json();
  const liveId = new URL(livePayload.url).pathname.split('/').at(-1).split('.')[0];
  const expiredObject = database.objects.get(expiredId);
  expiredObject.expires_at = Date.now() - 1;
  for (const chunk of database.chunks.get(expiredId)) chunk.expires_at = expiredObject.expires_at;

  let cleanup;
  worker.scheduled({}, env, { waitUntil(promise) { cleanup = promise; } });
  await cleanup;

  assert.equal(database.objects.has(expiredId), false);
  assert.equal(database.chunks.has(expiredId), false);
  assert.equal(database.objects.has(liveId), true);
  assert.ok((database.chunks.get(liveId) || []).length > 0);
  const preserved = await worker.fetch(new Request(livePayload.url), env);
  assert.equal(preserved.status, 200);
  assert.deepEqual(new Uint8Array(await preserved.arrayBuffer()), new Uint8Array(PNG_1X1));
});
test('can pause public uploads without disabling reads of existing media', async () => {
  const { env } = makeEnvironment();
  const uploaded = await worker.fetch(await rawUploadRequest(), env);
  const payload = await uploaded.json();
  env.MEDIA_UPLOADS_ENABLED = 'false';

  const health = await worker.fetch(new Request('https://relay.example.workers.dev/api/health'), env);
  const upload = await worker.fetch(await rawUploadRequest(), env);
  const read = await worker.fetch(new Request(payload.url), env);

  assert.equal(health.status, 503);
  assert.equal(upload.status, 503);
  assert.equal(read.status, 200);
});
