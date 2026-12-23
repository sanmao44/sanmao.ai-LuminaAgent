import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { createArtifactStore } = load('./lib/artifacts/storage');
const { createAgentFileDownloadPort, AgentFileDownloadError } = load('./lib/agent/file-download');

const payload = Buffer.from('SANMAO public download fixture\n', 'utf8');

function response(body = payload, headers = { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="fixture.bin"' }) {
  return new Response(body, { status: 200, headers });
}

test('public file download stores bytes, infers name and returns sha256', async () => {
  const store = createArtifactStore({ root: mkdtempSync(path.join(os.tmpdir(), 'sanmao-file-download-test-')), cleanup: false });
  const port = createAgentFileDownloadPort(store, {
    resolveAddresses: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchAsset: async () => response(),
  });
  const result = await port.download({ url: 'https://downloads.example/fixture.bin', signal: new AbortController().signal });
  assert.equal(result.artifact.name, 'fixture.bin');
  assert.equal(result.artifact.size, payload.length);
  assert.equal(result.sha256, createHash('sha256').update(payload).digest('hex'));
  const stored = await store.read(result.artifact.id, { requireMetadata: true });
  assert.ok(stored);
});

test('public file download rejects private resolved addresses before fetch', async () => {
  const store = createArtifactStore({ root: mkdtempSync(path.join(os.tmpdir(), 'sanmao-file-download-private-')), cleanup: false });
  let fetched = false;
  const port = createAgentFileDownloadPort(store, {
    resolveAddresses: async () => [{ address: '127.0.0.1', family: 4 }],
    fetchAsset: async () => { fetched = true; return response(); },
  });
  await assert.rejects(() => port.download({ url: 'https://downloads.example/fixture.bin', signal: new AbortController().signal }), AgentFileDownloadError);
  assert.equal(fetched, false);
});

test('public file download follows bounded public redirects', async () => {
  const store = createArtifactStore({ root: mkdtempSync(path.join(os.tmpdir(), 'sanmao-file-download-redirect-')), cleanup: false });
  let calls = 0;
  const port = createAgentFileDownloadPort(store, {
    resolveAddresses: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchAsset: async () => {
      calls += 1;
      return calls === 1 ? new Response(null, { status: 302, headers: { location: 'https://downloads.example/fixture.bin' } }) : response();
    },
  });
  const result = await port.download({ url: 'https://downloads.example/start', signal: new AbortController().signal });
  assert.equal(calls, 2);
  assert.equal(result.artifact.name, 'fixture.bin');
});

