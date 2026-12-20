import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { createTsRequire } from './ts-require.mjs';

async function loadTypeScript(path, dependencies) {
  const sourceUrl = new URL(path, import.meta.url);
  const source = await readFile(sourceUrl, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: sourceUrl.pathname,
  }).outputText;
  const loaded = { exports: {} };
  new Function('require', 'module', 'exports', compiled)(name => {
    assert.ok(name in dependencies, `Unexpected dependency ${name}`);
    return dependencies[name];
  }, loaded, loaded.exports);
  return loaded.exports;
}

const intentClassifier = await loadTypeScript('../lib/intent-classifier.ts', {});
const modelPicker = await loadTypeScript('../lib/model-picker.ts', {
  './intent-classifier': intentClassifier,
});
const imageRequest = await loadTypeScript('../lib/canvas/image-reference-request.ts', {
  '../creative-references': {
    appendTextReferenceContext: value => value,
    replaceNaturalReferenceLabels: value => ({ value }),
    resolveCreativeReferenceRoles: () => ({ references: [], invalidNumbers: [] }),
  },
  '@/packages/contracts/creative': { MAX_IMAGE_REFERENCES: 16 },
  '@/lib/model-picker': modelPicker,
});
const taskRecovery = createTsRequire(fileURLToPath(new URL('../lib/', import.meta.url)))('./canvas/task-recovery.ts');

test('Canvas image preflight picks reference generation locally without calling JEV', async () => {
  const result = await imageRequest.resolveCanvasImageIntentForSubmit({
    requestMode: 'auto',
    prompt: 'Use the connected image as a visual reference',
    imageReferenceCount: 1,
    hasMask: false,
    modelId: 'auto',
  });

  assert.equal(result.operation, 'reference-generate');
});

test('Canvas preserves the source image for explicit style conversions while keeping new compositions in reference mode', async () => {
  const illustration = await imageRequest.resolveCanvasImageIntentForSubmit({
    requestMode: 'auto',
    prompt: '变成插画风',
    imageReferenceCount: 1,
    hasMask: false,
    modelId: 'auto',
  });
  const render = await imageRequest.resolveCanvasImageIntentForSubmit({
    requestMode: 'auto',
    prompt: '变成三维写实渲染风格',
    imageReferenceCount: 1,
    hasMask: false,
    modelId: 'auto',
  });
  const newComposition = await imageRequest.resolveCanvasImageIntentForSubmit({
    requestMode: 'auto',
    prompt: '以参考图为灵感，生成一张新的夏日海报',
    imageReferenceCount: 1,
    hasMask: false,
    modelId: 'auto',
  });

  assert.equal(illustration.operation, 'edit');
  assert.equal(render.operation, 'edit');
  assert.equal(newComposition.operation, 'reference-generate');
});

test('Canvas image preflight resolves explicit operations, masks, references, and text-only generation locally', async () => {
  const explicit = await imageRequest.resolveCanvasImageIntentForSubmit({
    requestMode: 'reference-generate', prompt: 'new image', imageReferenceCount: 1,
    hasMask: false, modelId: 'auto',
  });
  const masked = await imageRequest.resolveCanvasImageIntentForSubmit({
    requestMode: 'auto', prompt: 'edit', imageReferenceCount: 1,
    hasMask: true, modelId: 'auto',
  });
  const textOnly = await imageRequest.resolveCanvasImageIntentForSubmit({
    requestMode: 'auto', prompt: 'new image', imageReferenceCount: 0,
    hasMask: false, modelId: 'auto',
  });

  assert.equal(explicit.operation, 'reference-generate');
  assert.equal(masked.operation, 'edit');
  assert.equal(textOnly.operation, 'generate');
});

test('a saved local-edit mask enables the current source image unless the user chose otherwise', () => {
  const preference = imageRequest.canvasCurrentImageReferenceDefault;

  assert.equal(preference(undefined, true), true);
  assert.equal(preference(undefined, false), false);
  assert.equal(preference(false, true), false);
  assert.equal(preference(true, false), true);
});

test('Canvas image preflight validates an explicitly selected node operation', async () => {
  await assert.rejects(imageRequest.resolveCanvasImageIntentForSubmit({
    requestMode: 'edit', prompt: 'Modify this reference', imageReferenceCount: 1,
    hasMask: false,
    modelId: 'reference-only',
    models: [{ id: 'reference-only', displayName: 'Reference only', kind: 'image', capabilities: ['generate', 'reference'] }],
  }), /当前节点操作为改图/);
});

test('Canvas task recovery matches task identity before duplicate prompt text', () => {
  const earlier = {
    id: 'earlier', type: 'media', data: { kind: 'image', generation: { taskId: 'task-earlier', prompt: 'same prompt' } },
  };
  const exact = {
    id: 'exact', type: 'media', data: { kind: 'image', generation: { taskId: 'task-current', prompt: 'same prompt' } },
  };
  const document = { nodes: [earlier, exact] };

  assert.equal(taskRecovery.canvasNodeForGenerationLog(document, {
    id: 'task-current', taskId: 'task-current', prompt: 'same prompt', mode: 'generate',
  }), exact);
});

test('Canvas task recovery maps an in-flight variant image task to its generator', () => {
  const generator = {
    id: 'generator-1',
    type: 'generator',
    data: { variantStates: [{ id: 'variant-1', taskIds: ['variant-task-1'] }] },
  };

  assert.equal(taskRecovery.canvasNodeForGenerationLog({ nodes: [generator] }, {
    id: 'variant-task-1', taskId: 'variant-task-1', prompt: 'variant prompt', mode: 'generate',
  }), generator);
});
