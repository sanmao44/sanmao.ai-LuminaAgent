import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLibModules } from './lib-build.mjs';

const { main: application } = await buildLibModules(
  ['apps/api/image-intent-application'],
  'image-intent-application',
);

test('auto image operation follows node inputs without semantic classification', () => {
  const plain = application.resolveCanvasImageIntent({
    requestedMode: 'auto', imageReferenceCount: 0, hasMask: false,
  });
  const referenced = application.resolveCanvasImageIntent({
    requestedMode: 'auto', imageReferenceCount: 2, hasMask: false,
  });
  const masked = application.resolveCanvasImageIntent({
    requestedMode: 'auto', imageReferenceCount: 1, hasMask: true,
  });
  assert.deepEqual([plain.operation, referenced.operation, masked.operation], [
    'generate', 'reference-generate', 'edit',
  ]);
});

test('explicit operations bypass node input defaults', () => {
  for (const operation of ['generate', 'edit', 'reference-generate']) {
    const result = application.resolveCanvasImageIntent({
      requestedMode: operation, imageReferenceCount: 1, hasMask: false,
    });
    assert.equal(result.operation, operation);
  }
});
