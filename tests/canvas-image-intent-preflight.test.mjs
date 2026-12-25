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

test('Canvas auto mode uses model capability for one connected image, independent of prompt wording', async () => {
  const editModel = {
    id: 'edit-model', displayName: 'Edit model', kind: 'image',
    capabilities: ['generate', 'edit', 'reference'],
  };
  const prompts = ['变成插画风', '把光线改得更柔和', 'Turn this into a detailed 3D render'];
  const results = await Promise.all(prompts.map((prompt) => imageRequest.resolveCanvasImageIntentForSubmit({
    prompt,
    requestMode: 'auto', imageReferenceCount: 1, hasMask: false,
    modelId: 'edit-model', models: [editModel],
  })));

  assert.deepEqual(results.map((result) => result.operation), ['edit', 'edit', 'edit']);
});

test('Canvas auto mode uses reference generation when the selected model has no edit capability', async () => {
  const referenceModel = {
    id: 'reference-model', displayName: 'Reference model', kind: 'image',
    capabilities: ['generate', 'reference'],
  };
  const result = await imageRequest.resolveCanvasImageIntentForSubmit({
    requestMode: 'auto', imageReferenceCount: 1, hasMask: false,
    modelId: 'reference-model', models: [referenceModel],
  });

  assert.equal(result.operation, 'reference-generate');
});

test('Canvas image preflight resolves explicit operations, masks, references, and text-only generation locally', async () => {
  const explicit = await imageRequest.resolveCanvasImageIntentForSubmit({
    requestMode: 'reference-generate', imageReferenceCount: 1,
    hasMask: false, modelId: 'auto',
  });
  const masked = await imageRequest.resolveCanvasImageIntentForSubmit({
    requestMode: 'auto', imageReferenceCount: 1,
    hasMask: true, modelId: 'auto',
  });
  const explicitlySelectedReferenceOperation = await imageRequest.resolveCanvasImageIntentForSubmit({
    requestMode: 'reference-generate', imageReferenceCount: 1,
    hasMask: true, modelId: 'auto',
  });
  const referenceGenerationOnAnEditCapableModel = await imageRequest.resolveCanvasImageIntentForSubmit({
    requestMode: 'reference-generate', imageReferenceCount: 1,
    hasMask: false, modelId: 'edit-model',
    models: [{ id: 'edit-model', displayName: 'Edit model', kind: 'image', capabilities: ['generate', 'edit', 'reference'] }],
  });
  const textOnly = await imageRequest.resolveCanvasImageIntentForSubmit({
    requestMode: 'auto', imageReferenceCount: 0,
    hasMask: false, modelId: 'auto',
  });
  const multipleReferences = await imageRequest.resolveCanvasImageIntentForSubmit({
    requestMode: 'auto', imageReferenceCount: 2, hasMask: false,
    modelId: 'auto',
  });

  assert.equal(explicit.operation, 'reference-generate');
  assert.equal(masked.operation, 'edit');
  assert.equal(explicitlySelectedReferenceOperation.operation, 'reference-generate');
  assert.equal(referenceGenerationOnAnEditCapableModel.operation, 'reference-generate');
  assert.equal(textOnly.operation, 'generate');
  assert.equal(multipleReferences.operation, 'reference-generate');
});

test('current image and local-edit mask enable reference by default unless the user chose otherwise', () => {
  const preference = imageRequest.canvasCurrentImageReferenceDefault;

  assert.equal(preference(undefined, true, false), true);
  assert.equal(preference(undefined, false, false), false);
  assert.equal(preference(undefined, false, true), true);
  assert.equal(preference(false, true, true), false);
  assert.equal(preference(true, false, false), true);
});

test('Canvas image preflight validates an explicitly selected node operation', async () => {
  await assert.rejects(imageRequest.resolveCanvasImageIntentForSubmit({
    requestMode: 'edit', imageReferenceCount: 1,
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
