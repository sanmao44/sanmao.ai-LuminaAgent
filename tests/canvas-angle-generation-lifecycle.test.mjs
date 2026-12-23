import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const {
  CANVAS_ANGLE_OWNER_REMOVED,
  cancelDeletedCanvasAngleGenerations,
  releaseCanvasAngleGeneration,
} = createTsRequire(process.cwd())('./lib/canvas/angle-generation-lifecycle');

test('deleting an angle result aborts its run and releases every busy key for that run', () => {
  const deletedRun = new AbortController();
  const activeRun = new AbortController();
  const controllers = new Map([
    ['angle-image-source-1', deletedRun],
    ['pending-angle-result-1', deletedRun],
    ['angle-image-source-2', activeRun],
    ['pending-angle-result-2', activeRun],
  ]);
  const generationKeys = new Set([
    'angle-image-source-1',
    'angle-image-source-2',
  ]);

  const changed = cancelDeletedCanvasAngleGenerations(
    ['pending-angle-result-1'],
    controllers,
    generationKeys,
  );

  assert.equal(changed, true);
  assert.equal(deletedRun.signal.aborted, true);
  assert.equal(deletedRun.signal.reason, CANVAS_ANGLE_OWNER_REMOVED);
  assert.equal(activeRun.signal.aborted, false);
  assert.deepEqual([...generationKeys], ['angle-image-source-2']);
  assert.deepEqual([...controllers.keys()], ['angle-image-source-2', 'pending-angle-result-2']);
});

test('deleting a node without an owned angle run leaves active work unchanged', () => {
  const activeRun = new AbortController();
  const controllers = new Map([['angle-image-source-2', activeRun]]);
  const generationKeys = new Set(['angle-image-source-2']);

  const changed = cancelDeletedCanvasAngleGenerations(
    ['unrelated-node'],
    controllers,
    generationKeys,
  );

  assert.equal(changed, false);
  assert.equal(activeRun.signal.aborted, false);
  assert.deepEqual([...generationKeys], ['angle-image-source-2']);
});
test('a settled older angle run cannot clear a replacement run for the same image', () => {
  const oldRun = new AbortController();
  const replacementRun = new AbortController();
  const controllers = new Map([
    ['angle-image-source-1', replacementRun],
    ['pending-angle-result-old', oldRun],
  ]);
  const generationKeys = new Set(['angle-image-source-1']);

  releaseCanvasAngleGeneration('angle-image-source-1', oldRun, controllers, generationKeys);

  assert.equal(controllers.get('angle-image-source-1'), replacementRun);
  assert.equal(controllers.has('pending-angle-result-old'), false);
  assert.deepEqual([...generationKeys], ['angle-image-source-1']);
});
