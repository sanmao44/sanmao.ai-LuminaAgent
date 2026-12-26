import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const files = createTsRequire(process.cwd())('./lib/canvas/agent-dock-files');

test('Canvas Agent restores bounded deliverable metadata including stream delivery', () => {
  const result = files.readCanvasAgentDockFiles([
    null,
    { name: ' tool.zip ', artifactId: 'artifact-1', size: '42', downloadUrl: '/api/artifacts/artifact-1' },
    { name: 'installer.exe', streamDownload: true, downloadUrl: '/api/agent/download?path=opaque' },
  ]);
  assert.deepEqual(result, [
    { name: 'tool.zip', mimeType: 'application/octet-stream', size: 42, artifactId: 'artifact-1', downloadUrl: '/api/artifacts/artifact-1' },
    { name: 'installer.exe', mimeType: 'application/octet-stream', size: 0, downloadUrl: '/api/agent/download?path=opaque', streamDownload: true },
  ]);
  assert.equal(files.readCanvasAgentDockFiles(Array.from({ length: 10 }, (_, index) => ({ name: `file-${index}` }))).length, 8);
});

test('Canvas Agent links only same-origin API delivery URLs and derives managed artifact routes', () => {
  const base = { name: 'result.zip', mimeType: 'application/zip', size: 1 };
  assert.equal(files.canvasAgentDockDeliveryUrl({ ...base, artifactId: 'artifact / 1' }), '/api/artifacts/artifact%20%2F%201');
  assert.equal(files.canvasAgentDockDeliveryUrl({ ...base, downloadUrl: '/api/agent/download?path=opaque' }), '/api/agent/download?path=opaque');
  assert.equal(files.canvasAgentDockDeliveryUrl({ ...base, downloadUrl: 'https://example.invalid/file.zip' }), undefined);
  assert.equal(files.canvasAgentDockDeliveryUrl({ ...base, downloadUrl: '//example.invalid/file.zip' }), undefined);
  assert.equal(files.canvasAgentDockDeliveryUrl({ ...base, downloadUrl: '/settings' }), undefined);
});
