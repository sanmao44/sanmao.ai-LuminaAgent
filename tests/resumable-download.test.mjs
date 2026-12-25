import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { downloadResumable } = load('./lib/agent/resumable-download');
const data = await mkdtemp(path.join(os.tmpdir(), 'sanmao-resumable-download-'));
test.after(() => rm(data, { recursive: true, force: true, maxRetries: 3 }));

function rangedResponse(bytes, from, to) {
  return new Response(bytes.subarray(from, to + 1), {
    status: 206,
    headers: { 'Content-Range': `bytes ${from}-${to}/${bytes.length}` },
  });
}

test('resumes an interrupted partial file, retries one transient range failure, and verifies the whole artifact', async () => {
  const content = Buffer.from('a verified installer split into reliable ranges');
  const destination = path.join(data, 'installer.exe');
  const partial = destination + '.partial';
  const initial = 9;
  await writeFile(partial, content.subarray(0, initial));
  const requests = [];
  let interruptedOnce = false;
  const receipt = await downloadResumable({
    url: 'https://downloads.example.test/installer.exe',
    destination,
    expectedSha256: createHash('sha256').update(content).digest('hex'),
    expectedBytes: content.length,
    chunkBytes: 8,
    attempts: 2,
    signal: new AbortController().signal,
    fetch: async (_url, init) => {
      const range = new Headers(init?.headers).get('range');
      requests.push(range);
      const match = /^bytes=(\d+)-(\d+)$/u.exec(range || '');
      assert.ok(match, 'every request is bounded to one explicit range');
      const from = Number(match[1]);
      const to = Number(match[2]);
      if (from === initial && !interruptedOnce) {
        interruptedOnce = true;
        throw new Error('simulated network reset');
      }
      return rangedResponse(content, from, to);
    },
  });
  assert.equal(receipt.resumed, true);
  assert.equal(receipt.sha256, createHash('sha256').update(content).digest('hex'));
  assert.deepEqual(await readFile(destination), content);
  await assert.rejects(stat(partial), { code: 'ENOENT' });
  assert.ok(requests.filter(range => range === `bytes=${initial}-${initial + 7}`).length === 2);
});

test('a stalled range request times out and retries from the same verified offset', async () => {
  const content = Buffer.from('range timeout recovery');
  const destination = path.join(data, 'range-timeout.exe');
  let calls = 0;
  const receipt = await downloadResumable({
    url: 'https://downloads.example.test/installer.exe',
    destination,
    expectedSha256: createHash('sha256').update(content).digest('hex'),
    expectedBytes: content.length,
    requestTimeoutMs: 1_000,
    attempts: 2,
    chunkBytes: content.length,
    signal: new AbortController().signal,
    fetch: async (_url, init) => {
      calls++;
      if (calls === 1) return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new DOMException('request timed out', 'AbortError')), { once: true });
      });
      return rangedResponse(content, 0, content.length - 1);
    },
  });
  assert.equal(calls, 2);
  assert.equal(receipt.sha256, createHash('sha256').update(content).digest('hex'));
  assert.deepEqual(await readFile(destination), content);
});

test('a server that ignores the size probe Range and returns HTTP 200 can still deliver a verified installer', async () => {
  const content = Buffer.from('complete installer returned by a CDN without range support');
  const destination = path.join(data, 'range-ignored.exe');
  const requests = [];
  const receipt = await downloadResumable({
    url: 'https://downloads.example.test/installer.exe',
    destination,
    expectedSha256: createHash('sha256').update(content).digest('hex'),
    maxBytes: content.length,
    signal: new AbortController().signal,
    fetch: async (_url, init) => {
      requests.push(new Headers(init?.headers).get('range'));
      return new Response(content, { status: 200, headers: { 'Content-Length': String(content.length) } });
    },
  });
  assert.deepEqual(requests, ['bytes=0-0']);
  assert.equal(receipt.size, content.length);
  assert.equal(receipt.sha256, createHash('sha256').update(content).digest('hex'));
  assert.deepEqual(await readFile(destination), content);
});

test('a full response to the size probe remains bounded by the package download limit', async () => {
  const destination = path.join(data, 'range-ignored-oversized.exe');
  const partial = destination + '.partial';
  await assert.rejects(downloadResumable({
    url: 'https://downloads.example.test/installer.exe',
    destination,
    expectedSha256: 'a'.repeat(64),
    maxBytes: 8,
    signal: new AbortController().signal,
    fetch: async () => new Response(Buffer.alloc(9), { status: 200, headers: { 'Content-Length': '9' } }),
  }), /DOWNLOAD_SIZE_LIMIT_EXCEEDED/u);
  await assert.rejects(stat(destination), { code: 'ENOENT' });
  await assert.rejects(stat(partial), { code: 'ENOENT' });
});
test('a range mismatch leaves the existing partial intact and never publishes an installer', async () => {
  const destination = path.join(data, 'mismatched.exe');
  const partial = destination + '.partial';
  const bytes = Buffer.from('prefix');
  await writeFile(partial, bytes);
  await assert.rejects(downloadResumable({
    url: 'https://downloads.example.test/installer.exe',
    destination,
    expectedSha256: createHash('sha256').update('different bytes').digest('hex'),
    expectedBytes: 20,
    chunkBytes: 8,
    attempts: 1,
    signal: new AbortController().signal,
    fetch: async () => rangedResponse(Buffer.alloc(20), 8, 15),
  }), /DOWNLOAD_RANGE_UNCONFIRMED/u);
  assert.deepEqual(await readFile(partial), bytes);
  await assert.rejects(stat(destination), { code: 'ENOENT' });
});

test('a range body larger than its declared byte interval is rejected while streaming', async () => {
  const destination = path.join(data, 'range-body-overrun.exe');
  await assert.rejects(downloadResumable({
    url: 'https://downloads.example.test/installer.exe',
    destination,
    expectedSha256: createHash('sha256').update('not published').digest('hex'),
    expectedBytes: 8,
    chunkBytes: 8,
    attempts: 1,
    signal: new AbortController().signal,
    fetch: async () => new Response(Buffer.alloc(1024 * 1024), { status: 206,
      headers: { 'Content-Range': 'bytes 0-7/8' } }),
  }), /DOWNLOAD_RANGE_LENGTH_MISMATCH/u);
  await assert.rejects(stat(destination), { code: 'ENOENT' });
});
test('a complete partial with a bad manifest hash is reset once and recovered from the official bytes', async () => {
  const content = Buffer.from('correct official installer bytes');
  const destination = path.join(data, 'recover-integrity.exe');
  await writeFile(destination + '.partial', Buffer.alloc(content.length, 33));
  const ranges = [];
  const receipt = await downloadResumable({
    url: 'https://downloads.example.test/installer.exe',
    destination,
    expectedSha256: createHash('sha256').update(content).digest('hex'),
    expectedBytes: content.length,
    chunkBytes: 9,
    signal: new AbortController().signal,
    fetch: async (_url, init) => {
      const match = /^bytes=(\d+)-(\d+)$/u.exec(new Headers(init?.headers).get('range') || '');
      assert.ok(match);
      const from = Number(match[1]);
      const to = Number(match[2]);
      ranges.push([from, to]);
      return rangedResponse(content, from, to);
    },
  });
  assert.equal(receipt.sha256, createHash('sha256').update(content).digest('hex'));
  assert.equal(receipt.resumed, true);
  assert.deepEqual(await readFile(destination), content);
  assert.equal(ranges[0][0], 0, 'bad complete bytes are not resumed as valid data');
});

test('manifest total size is bounded before any installer range is fetched', async () => {
  let chunkCalls = 0;
  await assert.rejects(downloadResumable({
    url: 'https://downloads.example.test/oversize.exe',
    destination: path.join(data, 'oversize.exe'),
    expectedSha256: 'a'.repeat(64),
    maxBytes: 10,
    signal: new AbortController().signal,
    fetch: async (_url, init) => {
      const range = new Headers(init?.headers).get('range');
      if (range === 'bytes=0-0') return new Response(new Uint8Array([0]), { status: 206,
        headers: { 'Content-Range': 'bytes 0-0/11' } });
      chunkCalls++;
      return new Response();
    },
  }), /DOWNLOAD_SIZE_LIMIT_EXCEEDED/u);
  assert.equal(chunkCalls, 0);
});

test('refuses private URLs, redirects, and invalid digest metadata before writing', async () => {
  let calls = 0;
  for (const [url, destination, expectedSha256] of [
    ['http://127.0.0.1/file', path.join(data, 'private.exe'), 'a'.repeat(64)],
    ['https://localhost/file', path.join(data, 'localhost.exe'), 'a'.repeat(64)],
    ['https://downloads.example.test/file', path.join(data, 'invalid-hash.exe'), 'no-hash'],
  ]) {
    await assert.rejects(downloadResumable({ url, destination, expectedSha256, signal: new AbortController().signal,
      fetch: async () => { calls += 1; return new Response(); } }), /INVALID_RESUMABLE_DOWNLOAD/u);
  }
  assert.equal(calls, 0);
});
