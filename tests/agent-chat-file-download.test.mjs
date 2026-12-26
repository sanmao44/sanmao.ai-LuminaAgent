import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const downloader = createTsRequire(process.cwd())('./lib/agent/chat-file-download');

function installBrowserFakes() {
  const original = {
    fetch: globalThis.fetch,
    document: globalThis.document,
    URL: globalThis.URL,
    window: globalThis.window,
  };
  const anchors = [];
  const revoked = [];
  const revokeDelays = [];
  globalThis.document = {
    body: { appendChild() {} },
    createElement(tag) {
      assert.equal(tag, 'a');
      const anchor = { click() { this.clicked = true; }, remove() {} };
      anchors.push(anchor);
      return anchor;
    },
  };
  globalThis.URL = { createObjectURL(value) { return `blob:${value.type || 'file'}`; }, revokeObjectURL(value) { revoked.push(value); } };
  globalThis.window = { setTimeout(callback, delay) { revokeDelays.push(delay); callback(); } };
  return { original, anchors, revoked, revokeDelays };
}

function restoreBrowserFakes(original) {
  globalThis.fetch = original.fetch;
  globalThis.document = original.document;
  globalThis.URL = original.URL;
  globalThis.window = original.window;
}

test('downloads inline base64 chat files with the persisted filename and mime type', async () => {
  const { original, anchors, revokeDelays } = installBrowserFakes();
  try {
    await downloader.downloadChatFile({ id: 'file-1', name: 'hello.txt', mimeType: 'text/plain', encoding: 'base64', content: 'aGVsbG8=' });
    assert.equal(anchors[0].download, 'hello.txt');
    assert.equal(anchors[0].href, 'blob:text/plain');
    assert.equal(anchors[0].clicked, true);
    assert.deepEqual(revokeDelays, [0, 60_000]);
  } finally {
    restoreBrowserFakes(original);
  }
});

test('downloads remote artifacts and maps missing files to the existing error', async () => {
  const { original, anchors } = installBrowserFakes();
  try {
    globalThis.fetch = async () => ({ ok: true, blob: async () => new Blob(['data'], { type: 'application/pdf' }) });
    await downloader.downloadChatFile({ id: 'file-2', name: 'report.pdf', mimeType: 'application/pdf', downloadUrl: '/api/artifacts/file-2' });
    assert.equal(anchors[0].download, 'report.pdf');
    assert.equal(anchors[0].href, 'blob:application/pdf');

    globalThis.fetch = async () => ({ ok: true, blob: async () => new Blob([]) });
    await assert.rejects(
      downloader.downloadChatFile({ id: 'file-empty', name: 'empty.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', downloadUrl: '/api/artifacts/file-empty' }),
      /.+/u,
    );
    assert.equal(anchors.length, 1, 'empty downloads must not create a zero-byte file');

    globalThis.fetch = async () => ({ ok: false, status: 404 });
    await assert.rejects(
      downloader.downloadChatFile({ id: 'file-3', name: 'expired.docx', mimeType: 'application/docx', downloadUrl: '/api/artifacts/file-3' }),
      /文件已过期或被清理，请重新生成/,
    );
  } finally {
    restoreBrowserFakes(original);
  }
});

test('streams a local delivered artifact through its authenticated download URL without buffering it', async () => {
  const { original, anchors } = installBrowserFakes();
  try {
    globalThis.fetch = async () => assert.fail('stream downloads must not buffer the complete installer');
    await downloader.downloadChatFile({
      id: 'local-installer', name: 'bilibili-setup.exe', mimeType: 'application/octet-stream', size: 12,
      downloadUrl: '/api/agent/download?path=opaque', streamDownload: true,
    });
    assert.equal(anchors[0].href, '/api/agent/download?path=opaque');
    assert.equal(anchors[0].download, 'bilibili-setup.exe');
    assert.equal(anchors[0].clicked, true);
  } finally {
    restoreBrowserFakes(original);
  }
});
