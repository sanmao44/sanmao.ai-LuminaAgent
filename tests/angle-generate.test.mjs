import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
import { createTsRequire } from './ts-require.mjs';

const angleSource = await readFile(new URL('../lib/angle-control.ts', import.meta.url), 'utf8');
const modelSelectionSource = await readFile(new URL('../lib/model-selection.ts', import.meta.url), 'utf8');
const routeSource = await readFile(new URL('../app/api/generate/route.ts', import.meta.url), 'utf8');
const creativeContract = createTsRequire(process.cwd())('./packages/contracts/creative');
const cangyuanImageCapabilities = createTsRequire(process.cwd())('./lib/cangyuan-image-capabilities');
const image65535Capabilities = createTsRequire(process.cwd())('./lib/65535-image-capabilities');
function load(source, dependencies = {}) {
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', compiled)(name => {
    assert.ok(name in dependencies, `Unexpected dependency ${name}`);
    return dependencies[name];
  }, module, module.exports);
  return module.exports;
}
const angle = load(angleSource);
const modelSelection = load(modelSelectionSource);

test('model capability matching requires every capability and rejects incomplete reference models', () => {
  const required = ['generate', 'reference'];
  assert.equal(modelSelection.modelSupportsCapabilities({ capabilities: ['generate', 'reference', 'edit'] }, required), true);
  assert.equal(modelSelection.modelSupportsCapabilities({ capabilities: ['generate', 'edit'] }, required), false);
  assert.equal(modelSelection.modelSupportsCapabilities({ capabilities: ['reference'] }, required), false);
});

function harness(options = {}) {
  const calls = { edits: [], generations: [], generationSubmissions: [], composites: [], layerCompositions: [], logs: [], finishes: [], persisted: [], releases: 0, modelLookups: [], generationLookups: [], capabilityLookups: [], candidateLookups: [], intentInputs: [] };
  const runtime = options.runtime || { provider: { id: 'test-provider', name: 'Test' }, model: { id: 'test-edit', rawId: 'gpt-image-2', displayName: 'Test Edit', capabilities: ['generate', 'edit', 'reference'] } };
  const route = load(routeSource, {
    '@/lib/angle-control': angle,
    '@/apps/api/agent-connect-models': { resolveConnectModel: async () => options.connectChoice },
    '@/lib/cangyuan-image-capabilities': cangyuanImageCapabilities,
    '@/lib/65535-image-capabilities': image65535Capabilities,
    '@/lib/65535-image-layer-results': {
      compose65535LayeredImage: async (images, task) => {
        calls.layerCompositions.push({ images, task });
        if (options.layerCompositionError) throw options.layerCompositionError;
        return options.layeredOutput
          ? options.layeredOutput(images, task)
          : {
              url: 'data:image/png;base64,Y29tcG9zaXRl',
              layerSet: { task, width: 2, height: 2, layers: images.map((image, index) => ({
                id: `layer-${index + 1}`, name: `图层 ${index + 1}`, url: image.url, mimeType: 'image/png',
              })) },
            };
      },
    },
    '@/apps/api/image-intent-composition': {
      resolveCanvasImageRequestIntent: async input => {
        calls.intentInputs.push(input);
        return input.hasMask
          ? { operation: 'edit' }
          : { operation: input.imageReferenceCount ? 'reference-generate' : 'generate' };
      },
    },
    '@/lib/providers': {
      editImage: async (_provider, _model, input) => {
        calls.edits.push(input);
        if (options.editError) throw options.editError;
        return options.editImages || [];
      },
      generateImage: async (_provider, _model, input, _signal, submission) => { calls.generations.push(input); calls.generationSubmissions.push(submission); return options.generationImages || []; },
      imageDownloadAuth: () => undefined,
      is65535Provider: provider => provider?.platform === "65535" || /65535\.space/i.test(provider?.baseUrl || "") || /65535\.space/i.test(provider?.videoBaseUrl || ""),
      isProviderEndpointNotFound: error => error?.providerFailureKind === 'http' && error?.providerStatus === 404,
    },
    '@/lib/store': {
      getRuntimeImageModelForCapability: async (id, capability) => {
        calls.modelLookups.push(id);
        if (id === 'missing' || (id === options.incompatibleModelId && capability === options.incompatibleCapability)) return null;
        return runtime;
      },
      getRuntimeImageModelForCapabilities: async (id, capabilities) => {
        calls.capabilityLookups.push({ id, capabilities });
        if (options.noReferenceModel) return null;
        return id === 'missing' ? null : runtime;
      },
      getRuntimeImageGenerationModel: async id => { calls.generationLookups.push(id); return runtime; },
      getRuntimeImageModelCandidates: async (id, capabilities) => {
        calls.candidateLookups.push({ id, capabilities });
        return [runtime];
      },
      getPublicState: async () => ({ settings: {} }),
      markProviderCredentialFailure: async () => {},
    },
    '@/lib/generation-log': {
      startGenerationLog: async (input, requestedId) => { calls.logs.push(input); return requestedId || 'test-log'; },
      finishGenerationLog: async (_id, patch) => { calls.finishes.push(patch); },
      appendGenerationLog: async () => {},
    },
    '@/lib/generation-persistence': { persistGenerationResult: async ({ images }) => { calls.persisted.push(images); return { images }; } },
    '@/lib/angle-image': { renderAngleOutput: () => assert.fail('No real image processing expected') },
    '@/lib/auth': { isTrustedAppRequest: () => true },
    '@/lib/reference-images': { referenceRecordsForLog: value => value || [] },
    '@/lib/generation-source': { normalizeGenerationSource: value => value || 'workspace' },
    '@/lib/local-edit-composite': {
      enforceLocalEditMask: async (images, sourceReference, maskReference, compositeOptions) => {
        calls.composites.push({ sourceReference, maskReference, options: compositeOptions });
        if (options.localEditError) throw options.localEditError;
        return images;
      },
    },
    '@/lib/runtime-operation': {
      beginRuntimeRequest: async () => async () => { calls.releases++; },
      RuntimeDrainingError: class extends Error {},
    },
    '@/lib/image-orientation': {
      normalizeStarApiLandscapePrompt: (_provider, _model, prompt) => prompt,
      normalizeStarApiLandscapeImages: async (_provider, _model, _input, images) => {
        if (options.normalizeError) throw options.normalizeError;
        return images;
      },
    },
    '@/packages/model-runtime/media': {
      invokeMediaModelCandidates: async (initial, loadFallbacks, operation) => {
        await loadFallbacks();
        return operation(initial);
      },
    },
    '@/packages/contracts/creative': {
      MAX_IMAGE_REFERENCES: 16,
      parseImageModelParameters: creativeContract.parseImageModelParameters,
    },
  });
  return {
    calls,
    post: body => route.POST(new Request('http://localhost/api/generate', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(options.connectChoice ? { 'x-sanmao-agent-connect': 'stdio' } : {}) }, body: JSON.stringify(body),
    })),
  };
}
test('external image pins cannot switch to an unrelated runtime or load failover candidates', async () => {
  const blocked = harness({ connectChoice: { error: 'disabled' } });
  assert.equal((await blocked.post({ prompt: 'demo' })).status, 403);
  assert.equal(blocked.calls.modelLookups.length, 0);
  const wrong = harness({ connectChoice: { id: 'missing-model', exact: true } });
  assert.ok((await wrong.post({ prompt: 'demo' })).status >= 400);
  assert.equal(wrong.calls.generations.length, 0);
  const pinned = harness({ connectChoice: { id: 'test-edit', exact: true }, generationImages: [{ url: 'https://example.test/result.png' }] });
  assert.equal((await pinned.post({ prompt: 'demo', model: 'auto' })).status, 200);
  assert.equal(pinned.calls.generations.length, 1);
  assert.ok(pinned.calls.modelLookups.every(id => id === 'test-edit'));
  assert.deepEqual(pinned.calls.candidateLookups, []);
});

const reference = 'data:image/png;base64,b3JpZ2luYWw=';
const guide = 'data:image/png;base64,Z3VpZGU=';
const camera = (values = {}, view = {}) => ({
  ...angle.createViewpointCamera(), ...values,
  viewpoint: angle.normalizeViewpointOptions(view),
});

test('single-reference viewpoint request reaches editImage with the original and compiled lighting', async () => {
  const api = harness();
  const state = camera({ yaw: -45 }, { subjectType: 'product', lighting: { enabled: true, azimuth: 60, temperature: 3200 } });
  const response = await api.post({ camera: state, references: [reference], angleNote: '保留品牌标志' });
  assert.equal(response.status, 200);
  assert.equal(api.calls.generations.length, 0);
  assert.equal(api.calls.edits.length, 1);
  const input = api.calls.edits[0];
  assert.deepEqual(input.references, [reference]);
  assert.equal(input.fidelity, 'high');
  assert.match(input.prompt, /45 degrees to the LEFT/);
  assert.match(input.prompt, /60 degrees right/);
  assert.match(input.prompt, /3200K/);
  assert.match(input.prompt, /保留品牌标志/);
  assert.doesNotMatch(input.prompt, /Image 2/);
  assert.equal(api.calls.logs[0].angle.camera.coordinate_system, 'reference-relative-v2');
  assert.equal(api.calls.logs[0].angle.camera.viewpoint.lighting.temperature, 3200);
  assert.equal(api.calls.releases, 1);
});

test('text-guided move edits send the original image and source mask without a synthetic guide', async () => {
  const api = harness({ editImages: [{ url: 'https://example.test/result.png' }] });
  const mask = 'data:image/png;base64,bWFzaw==';
  const moveSourceMask = 'data:image/png;base64,c291cmNlLW1hc2s=';
  const response = await api.post({
    imageOperation: 'edit',
    references: [reference],
    mask,
    moveSourceMask,
    prompt: 'Move the object from source box [10%, 20%]-[30%, 40%] to target box [60%, 20%]-[80%, 40%].',
  });

  assert.equal(response.status, 200);
  assert.deepEqual(api.calls.edits[0].references, [reference]);
  assert.equal(api.calls.edits[0].mask, mask);
  assert.equal(api.calls.composites[0].sourceReference, reference);
  assert.equal(api.calls.composites[0].maskReference, mask);
  assert.equal(api.calls.composites[0].options.moveSourceMaskReference, moveSourceMask);
  assert.equal(api.calls.composites[0].options.moveSourceOriginalReference, reference);
});

test('optional guide preserves original-first ordering and original-light instructions', async () => {
  const api = harness();
  const response = await api.post({ camera: camera({}, { guide: true }), references: [reference, guide], width: 1024, height: 1024 });
  assert.equal(response.status, 200);
  assert.deepEqual(api.calls.edits[0].references, [reference, guide]);
  assert.match(api.calls.edits[0].prompt, /Image 2 is an OPTIONAL/);
  assert.match(api.calls.edits[0].prompt, /Preserve the original world-space illumination/);
});

test('lighting-only ignores stored camera changes and never requires or mentions a guide', async () => {
  const api = harness();
  const response = await api.post({
    camera: camera({ yaw: 135, pitch: -40, roll: 20, distance: 4.4 }, { changeView: false, guide: true, lighting: { enabled: true } }),
    references: [reference], angleGuide: true,
  });
  assert.equal(response.status, 200);
  assert.match(api.calls.edits[0].prompt, /Do not level, rotate or crop/);
  assert.doesNotMatch(api.calls.edits[0].prompt, /Image 2|135 degrees|20°/);
  assert.equal(api.calls.logs[0].angle.camera.yaw_deg, 0);
  assert.equal(api.calls.logs[0].angle.camera.semantic_target.roll.postprocess_degrees, 0);
});

test('invalid references, modes and out-of-range numbers fail before a model call', async () => {
  const defaultCamera = camera();
  const requests = [
    { camera: defaultCamera },
    { camera: defaultCamera, references: [reference, guide] },
    { camera: camera({}, { guide: true }), references: [reference] },
    { camera: camera({}, { guide: true }), references: [reference, guide] },
    { camera: { ...defaultCamera, viewpoint: { version: 2, mode: 'invalid' } }, references: [reference] },
    { camera: { ...defaultCamera, viewpoint: { version: 3 } }, references: [reference] },
    { camera: { ...defaultCamera, viewpoint: { version: 2, lighting: { azimuth: 200 } } }, references: [reference] },
    { camera: { ...defaultCamera, subjectYaw: 30 }, references: [reference] },
    ...Object.entries(angle.VIEWPOINT_LIMITS).flatMap(([field, [min, max]]) => [min - 1, max + 1, 'bad'].map(value => ({
      camera: { ...defaultCamera, [field]: value }, references: [reference],
    }))),
    ...[0, 8193, 256.5, 'Infinity'].map(width => ({ camera: defaultCamera, references: [reference], width, height: 1024 })),
  ];
  for (const request of requests) {
    const api = harness();
    const response = await api.post(request);
    assert.equal(response.status, 400, JSON.stringify(request));
    assert.equal(api.calls.edits.length + api.calls.generations.length, 0);
    assert.equal(api.calls.releases, 1);
  }
});

test('missing manual model is not silently replaced and plain prompt is kept without angleNote', async () => {
  const api = harness();
  assert.equal((await api.post({ camera: camera(), model: 'missing', references: [reference] })).status, 400);
  assert.deepEqual(api.calls.modelLookups, ['missing', 'missing']);
  assert.deepEqual(api.calls.candidateLookups, []);
  const valid = harness();
  await valid.post({ camera: camera(), references: [reference], prompt: '保留窗户位置' });
  assert.match(valid.calls.edits[0].prompt, /USER REQUEST\n保留窗户位置/);
});

test('legacy camera and ordinary generation keep their existing paths', async () => {
  const legacy = harness();
  assert.equal((await legacy.post({ camera: { yaw: 270, pitch: -80 }, references: [reference] })).status, 200);
  assert.equal(legacy.calls.edits[0].fidelity, 'low');
  const ordinary = harness();
  assert.equal((await ordinary.post({ prompt: 'A landscape' })).status, 200);
  assert.equal(ordinary.calls.generations.length, 1);
  assert.equal(ordinary.calls.edits.length, 0);
});

test('Canvas auto operation routes linked references to generation without JEV metadata', async () => {
  const api = harness({ generationImages: [{ url: '/generated-shandong.png' }] });
  const response = await api.post({
    source: 'canvas',
    imageOperation: 'auto',
    prompt: '保持参考图的构图风格，生成山东主题并替换全部地域元素',
    references: [reference],
    referenceImages: [{ name: '河南参考', url: '/henan.png' }],
  });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.mode, 'generate');
  assert.equal(body.operation, 'reference-generate');
  assert.equal(api.calls.edits.length, 0);
  assert.equal(api.calls.generations.length, 1);
  assert.deepEqual(api.calls.generations[0].references, [reference]);
  assert.deepEqual(api.calls.intentInputs.map(input => input.imageReferenceCount), [1]);
  assert.deepEqual(api.calls.capabilityLookups, [{ id: 'auto', capabilities: ['generate', 'reference'] }]);
  assert.deepEqual(api.calls.candidateLookups, [{ id: 'auto', capabilities: ['generate', 'reference'] }]);
  assert.deepEqual(api.calls.modelLookups, []);
  assert.equal(api.calls.logs[0].mode, 'generate');
  assert.equal(api.calls.logs[0].operation, 'reference-generate');
  assert.equal(api.calls.logs[0].intentClassifierStatus, undefined);
  assert.equal(api.calls.logs[0].intentClassifierModelId, undefined);
});

test('Canvas generation ignores stale preflight JEV metadata', async () => {
  const api = harness({ generationImages: [{ url: '/generated-from-reference.png' }] });
  const response = await api.post({
    source: 'canvas',
    imageOperation: 'reference-generate',
    imageIntentPreview: {
      operation: 'reference-generate',
      classifierStatus: 'used',
      classifierModelId: 'jev-runtime',
      classifierMs: 21,
    },
    prompt: 'Create a new scene using the linked image',
    references: [reference],
  });
  const body = await response.json();

  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.operation, 'reference-generate');
  assert.equal(api.calls.intentInputs.length, 0);
  assert.equal(api.calls.generations.length, 1);
  assert.deepEqual(api.calls.generations[0].references, [reference]);
  assert.equal(api.calls.logs[0].intentClassifierStatus, undefined);
  assert.equal(api.calls.logs[0].intentClassifierModelId, undefined);
  assert.equal(api.calls.logs[0].intentClassifierMs, undefined);
});

test('Canvas node prompt uses reference generation even when its wording sounds like an edit', async () => {
  const api = harness({ generationImages: [{ url: '/generated-from-reference.png' }] });
  const response = await api.post({
    source: 'canvas',
    imageOperation: 'auto',
    prompt: '只调整原图光线',
    references: [reference],
  });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.operation, 'reference-generate');
  assert.equal(api.calls.generations.length, 1);
  assert.equal(api.calls.edits.length, 0);
  assert.deepEqual(api.calls.capabilityLookups, [{ id: 'auto', capabilities: ['generate', 'reference'] }]);
  assert.equal(api.calls.logs[0].operation, 'reference-generate');
  assert.equal(api.calls.logs[0].intentClassifierStatus, undefined);
});

test('Canvas outpaint routes padded reference generation to generate and never to edit', async () => {
  const api = harness({ generationImages: [{ url: '/generated-outpaint.png' }] });
  const response = await api.post({
    source: 'canvas',
    imageOperation: 'reference-generate',
    prompt: '把参考图中新增白色区域填成和已有画面连续的场景',
    references: [reference],
  });
  const body = await response.json();

  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.mode, 'generate');
  assert.equal(body.operation, 'reference-generate');
  assert.equal(api.calls.edits.length, 0);
  assert.equal(api.calls.generations.length, 1);
  assert.deepEqual(api.calls.generations[0].references, [reference]);
  assert.deepEqual(api.calls.capabilityLookups, [{ id: 'auto', capabilities: ['generate', 'reference'] }]);
  assert.deepEqual(api.calls.candidateLookups, [{ id: 'auto', capabilities: ['generate', 'reference'] }]);
});

test('automatic image operation treats a Cangyuan transparent markup image as an edit input', async () => {
  const cangyuanRuntime = {
    provider: { id: 'cangyuan', name: '沧元算力', platform: 'cangyuan' },
    model: { id: 'cangyuan-image', rawId: 'gpt-image-2.5-flare-o', displayName: 'GPT Image', capabilities: ['generate', 'edit', 'reference'] },
  };
  const api = harness({ runtime: cangyuanRuntime, editImages: [{ url: '/marked-edit.png' }] });
  const markupImage = 'data:image/png;base64,bWFya3Vw';
  const response = await api.post({
    source: 'canvas', imageOperation: 'auto', prompt: '在标记区域增加物体',
    references: [reference], markupImage,
  });
  const body = await response.json();

  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.operation, 'edit');
  assert.equal(api.calls.intentInputs[0].hasMask, true);
  assert.equal(api.calls.edits[0].markupImage, markupImage);
  assert.equal(api.calls.generations.length, 0);
});

test('image generation forwards parsed Cangyuan-only controls to the provider boundary', async () => {
  const cangyuanRuntime = {
    provider: { id: 'cangyuan', name: '沧元算力', platform: 'cangyuan' },
    model: { id: 'cangyuan-image', rawId: 'muse-image-2.0', displayName: 'Muse Image', capabilities: ['generate', 'edit', 'reference'] },
  };
  const api = harness({ runtime: cangyuanRuntime, generationImages: [{ url: '/generated.png' }] });
  const response = await api.post({
    imageOperation: 'generate', prompt: '暖色窗台', model: 'cangyuan-image',
    seed: '42', style: '柔和电影光', negativePrompt: '文字、水印',
  });

  assert.equal(response.status, 200);
  assert.deepEqual({
    seed: api.calls.generations[0].seed,
    style: api.calls.generations[0].style,
    negativePrompt: api.calls.generations[0].negativePrompt,
  }, { seed: '42', style: '柔和电影光', negativePrompt: '文字、水印' });
});

test('Canvas auto operation uses references without an uncertainty fallback', async () => {
  const api = harness({ generationImages: [{ url: '/fallback-reference.png' }] });
  const response = await api.post({ source: 'canvas', imageOperation: 'auto', prompt: 'Create a new scene', references: [reference] });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.operation, 'reference-generate');
  assert.equal(api.calls.generations.length, 1);
  assert.deepEqual(api.calls.generations[0].references, [reference]);
  assert.equal(api.calls.logs[0].intentClassifierStatus, undefined);
});

test('reference-generation rejects a selected model that lacks the required capabilities', async () => {
  const api = harness({ noReferenceModel: true });
  const response = await api.post({
    source: 'canvas', imageOperation: 'reference-generate', model: 'selected-model',
    prompt: 'Use the linked image as reference', references: [reference],
  });
  const body = await response.json();
  assert.equal(response.status, 400);
  assert.match(body.error, /generate 和 reference/);
  assert.equal(api.calls.generations.length + api.calls.edits.length, 0);
  assert.deepEqual(api.calls.capabilityLookups, [{ id: 'selected-model', capabilities: ['generate', 'reference'] }]);
});

test('explicit canvas edits keep the edit capability and endpoint', async () => {
  const api = harness({ editImages: [{ url: '/edited.png' }] });
  const response = await api.post({
    source: 'canvas',
    imageOperation: 'edit',
    prompt: '只调整原图光线',
    references: [reference],
  });
  assert.equal(response.status, 200);
  assert.equal(api.calls.generations.length, 0);
  assert.equal(api.calls.edits.length, 1);
  assert.deepEqual(api.calls.modelLookups, ['auto']);
  assert.equal(api.calls.logs[0].mode, 'edit');
});

test('invalid canvas image operation fails before selecting or calling a model', async () => {
  const api = harness();
  const response = await api.post({ source: 'canvas', imageOperation: 'unknown', prompt: 'A landscape' });
  assert.equal(response.status, 400);
  assert.equal(api.calls.generations.length + api.calls.edits.length, 0);
  assert.equal(api.calls.generationLookups.length + api.calls.modelLookups.length, 0);
});

test('references without an explicit operation use the reference-generation capability path', async () => {
  const api = harness({ generationImages: [{ url: '/generated.png' }] });
  const response = await api.post({
    prompt: '保持参考图构图，改为山东主题并替换地域元素',
    references: [reference],
    referenceImages: [
      { id: 'reference-1', name: '原图', url: '/source.png' },
      { id: 'unsubmitted', name: '未提交参考', url: '/unused.png' },
    ],
  });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.mode, 'generate');
  assert.equal(body.operation, 'reference-generate');
  assert.equal(api.calls.edits.length, 0);
  assert.deepEqual(api.calls.generations[0].references, [reference]);
  assert.deepEqual(api.calls.capabilityLookups, [{ id: 'auto', capabilities: ['generate', 'reference'] }]);
  assert.deepEqual(api.calls.logs[0].references, [{ id: 'reference-1', name: '原图', url: '/source.png', kind: 'image' }]);
});

test('an explicitly selected model must support the node reference-generation operation', async () => {
  const api = harness({ noReferenceModel: true });
  const response = await api.post({
    source: 'canvas',
    imageOperation: 'auto',
    model: 'selected-model',
    prompt: '只调整原图光线',
    references: [reference],
  });
  const body = await response.json();
  assert.equal(response.status, 400);
  assert.match(body.error, /当前选中的图片模型不支持参考图生成/);
  assert.deepEqual(api.calls.capabilityLookups, [{ id: 'selected-model', capabilities: ['generate', 'reference'] }]);
  assert.deepEqual(api.calls.modelLookups, ['selected-model']);
  assert.deepEqual(api.calls.candidateLookups, []);
  assert.equal(api.calls.edits.length + api.calls.generations.length, 0);
});

test('65535 Banana 3 layer settings reach the selected generation runtime without requiring a reference image', async () => {
  const runtime = {
    provider: { id: '65535', name: '65535', platform: '65535', baseUrl: 'https://api2.65535.space/v1' },
    model: { id: 'banana3', rawId: 'gemini-nano-banana-3', displayName: 'Banana 3', capabilities: ['generate', 'reference'] },
  };
  const api = harness({ runtime, generationImages: [{ url: 'https://provider.example/layer.png' }] });
  const response = await api.post({
    model: 'banana3',
    imageOperation: 'generate',
    prompt: 'A layered scene',
    imageTask: 'RASTER_LAYERING',
    thinkingLevel: 'high',
    includeThoughts: true,
  });
  assert.equal(response.status, 200);
  assert.equal(api.calls.generations.length, 1);
  assert.equal(api.calls.generations[0].imageTask, 'RASTER_LAYERING');
  assert.equal(api.calls.generations[0].thinkingLevel, 'high');
  assert.equal(api.calls.generations[0].includeThoughts, true);
  assert.deepEqual(api.calls.generations[0].references, undefined);
  const result = await response.json();
  assert.equal(result.images.length, 1);
  assert.equal(result.images[0].layerSet.task, 'RASTER_LAYERING');
  assert.equal(result.images[0].layerSet.layers.length, 1);
  assert.equal(api.calls.persisted[0].length, 1);
});

test('layered image post-processing fallback still returns one composite with editable layers', async () => {
  const runtime = {
    provider: { id: '65535', name: '65535', platform: '65535', baseUrl: 'https://api2.65535.space/v1' },
    model: { id: 'banana3', rawId: 'gemini-nano-banana-3', displayName: 'Banana 3', capabilities: ['generate', 'reference'] },
  };
  const api = harness({
    runtime,
    generationImages: [{ url: 'https://provider.example/background.png' }, { url: 'https://provider.example/foreground.png' }],
    normalizeError: new Error('ordinary image normalization failed'),
  });
  const response = await api.post({
    model: 'banana3', imageOperation: 'generate', prompt: 'Layered scene', imageTask: 'RASTER_LAYERING',
  });

  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(api.calls.layerCompositions.length, 1);
  assert.equal(api.calls.layerCompositions[0].images.length, 2);
  assert.equal(result.images.length, 1);
  assert.equal(result.images[0].layerSet.layers.length, 2);
  assert.equal(api.calls.persisted.at(-1).length, 1);
});

test('a failed layer composition never returns raw provider layers as scattered images', async () => {
  const runtime = {
    provider: { id: '65535', name: '65535', platform: '65535', baseUrl: 'https://api2.65535.space/v1' },
    model: { id: 'banana3', rawId: 'gemini-nano-banana-3', displayName: 'Banana 3', capabilities: ['generate', 'reference'] },
  };
  const api = harness({
    runtime,
    generationImages: [{ url: 'https://provider.example/background.png' }, { url: 'https://provider.example/foreground.png' }],
    layerCompositionError: new Error('layer merge failed'),
  });
  const response = await api.post({
    model: 'banana3', imageOperation: 'generate', prompt: 'Layered scene', imageTask: 'RASTER_LAYERING',
  });

  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /layer merge failed/);
  assert.equal(api.calls.layerCompositions.length, 1);
  assert.equal(api.calls.persisted.length, 0);
});

test('65535 image submissions reuse the generation log id as their persisted idempotency key', async () => {
  const runtime = {
    provider: { id: '65535', name: '65535', platform: '65535', baseUrl: 'https://api2.65535.space/v1' },
    model: { id: 'banana3', rawId: 'gemini-nano-banana-3', displayName: 'Banana 3', capabilities: ['generate', 'reference'] },
  };
  const api = harness({ runtime, generationImages: [{ url: 'https://provider.example/layer.png' }] });
  const response = await api.post({
    taskId: 'canvas-task-stable-01',
    model: 'banana3',
    imageOperation: 'generate',
    prompt: 'A layered scene',
    imageTask: 'RASTER_LAYERING',
  });
  assert.equal(response.status, 200);
  const retriedResponse = await api.post({
    taskId: 'canvas-task-stable-01',
    model: 'banana3',
    imageOperation: 'generate',
    prompt: 'A layered scene',
    imageTask: 'RASTER_LAYERING',
  });
  assert.equal(retriedResponse.status, 200);
  assert.deepEqual(api.calls.generationSubmissions.map(item => item.idempotencyKey), [
    'sanmao-image-canvas-task-stable-01',
    'sanmao-image-canvas-task-stable-01',
  ]);
  assert.ok(api.calls.finishes.some(patch => patch.idempotencyKey === 'sanmao-image-canvas-task-stable-01'));
});

test('65535 Banana 3 SVG layering rejects sizes above 2K before provider submission', async () => {
  const runtime = {
    provider: { id: '65535', name: '65535', platform: '65535', baseUrl: 'https://api2.65535.space/v1' },
    model: { id: 'banana3', rawId: 'gemini-nano-banana-3', displayName: 'Banana 3', capabilities: ['generate', 'reference'] },
  };
  const api = harness({ runtime });
  const response = await api.post({
    model: 'banana3', imageOperation: 'generate', prompt: 'A layered scene',
    imageTask: 'SVG_LAYERING', resolution: '4K',
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /最高支持 2K/);
  assert.equal(api.calls.generations.length, 0);
});

test('65535 Banana 3 ordinary generation rejects more than four outputs before provider submission', async () => {
  const runtime = {
    provider: { id: '65535', name: '65535', platform: '65535', baseUrl: 'https://api2.65535.space/v1' },
    model: { id: 'banana3', rawId: 'gemini-nano-banana-3', displayName: 'Banana 3', capabilities: ['generate', 'reference'] },
  };
  const api = harness({ runtime });
  const response = await api.post({
    model: 'banana3', imageOperation: 'generate', prompt: 'A scene', count: 5,
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /最多生成 4 张/);
  assert.equal(api.calls.generations.length, 0);
});

test('65535 GPT Image 2.6 planning complexity reaches its selected provider runtime', async () => {
  const runtime = {
    provider: { id: '65535', name: '65535', platform: '65535', baseUrl: 'https://api2.65535.space/v1' },
    model: { id: 'gpt26', rawId: 'gpt-image-2.6', displayName: 'GPT Image 2.6', capabilities: ['generate', 'edit', 'reference'] },
  };
  const api = harness({ runtime, generationImages: [{ url: 'https://provider.example/result.png' }] });
  const response = await api.post({ model: 'gpt26', prompt: 'A detailed cover', complexity: 'high' });
  assert.equal(response.status, 200);
  assert.equal(api.calls.generations.length, 1);
  assert.equal(api.calls.generations[0].complexity, 'high');
});

test('the generate route rejects excess image references instead of truncating their provenance', async () => {
  const api = harness();
  const response = await api.post({
    imageOperation: 'auto',
    prompt: 'too many references',
    references: Array.from({ length: 17 }, (_, index) => `data:image/png;base64,REF${index + 1}`),
  });
  const body = await response.json();
  assert.equal(response.status, 400);
  assert.match(body.error, /最多 16 张/);
  assert.equal(api.calls.intentInputs.length, 0);
  assert.equal(api.calls.capabilityLookups.length + api.calls.modelLookups.length, 0);
});

test('the generate route rejects malformed reference slots instead of shifting provenance order', async () => {
  const api = harness();
  const response = await api.post({
    imageOperation: 'auto',
    prompt: 'preserve source order',
    references: [reference, '', guide],
    referenceImages: [
      { id: 'source', name: '原图', url: '/source.png' },
      { id: 'guide', name: '导引图', url: '/guide.png' },
    ],
  });
  const body = await response.json();
  assert.equal(response.status, 400);
  assert.match(body.error, /参考图数据格式无效/);
  assert.equal(api.calls.capabilityLookups.length + api.calls.modelLookups.length, 0);
});

test('the generate route rejects a non-array reference payload instead of treating it as text-only generation', async () => {
  const api = harness();
  const response = await api.post({
    imageOperation: 'auto',
    prompt: 'preserve the source image',
    references: { url: reference },
  });
  const body = await response.json();
  assert.equal(response.status, 400);
  assert.match(body.error, /参考图数据格式无效/);
  assert.equal(api.calls.intentInputs.length, 0);
  assert.equal(api.calls.capabilityLookups.length + api.calls.modelLookups.length, 0);
});

test('provider image remains successful when local post-processing fails', async () => {
  const api = harness({
    generationImages: [{ url: 'https://provider.example/result.png' }],
    normalizeError: new Error('本地方向处理失败'),
  });
  const response = await api.post({ prompt: 'A landscape' });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.deepEqual(body.images, [{ url: 'https://provider.example/result.png' }]);
  assert.match(body.warning, /图片已生成/);
});

test('image edit keeps a provider image successful when local post-processing fails', async () => {
  const providerImage = { url: 'https://provider.example/edited.png' };
  const persisted = [];
  const editSource = await readFile(new URL('../app/api/edit/route.ts', import.meta.url), 'utf8');
  const editCompiled = ts.transpileModule(editSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const editModule = { exports: {} };
  const editRuntime = {
    provider: { id: 'provider', name: 'Provider' },
    model: { id: 'edit-model', rawId: 'edit-model', displayName: 'Edit model' },
  };
  new Function('require', 'module', 'exports', editCompiled)(name => {
    const dependencies = {
      '@/lib/providers': {
        editImage: async () => [providerImage],
        imageDownloadAuth: () => undefined,
      },
      '@/lib/image-storage': { resolveStoredImageReference: async value => value },
      '@/lib/generation-log': {
        startGenerationLog: async () => 'edit-result-recovery',
        finishGenerationLog: async () => {},
        appendGenerationLog: async () => {},
      },
      '@/lib/generation-persistence': {
        persistGenerationResult: async input => {
          persisted.push(input);
          return { images: input.images, path: input.storagePath || '' };
        },
      },
      '@/lib/store': {
        getPublicState: async () => ({ settings: {} }),
        getRuntimeImageModelForCapability: async () => editRuntime,
        getRuntimeImageModelCandidates: async () => [],
        markProviderCredentialFailure: async () => {},
      },
      '@/lib/auth': { isTrustedAppRequest: () => true },
      '@/lib/reference-images': { referenceRecordsForLog: () => [] },
      '@/lib/local-edit-composite': { enforceLocalEditMask: async images => images },
      '@/lib/runtime-operation': {
        beginRuntimeRequest: async () => async () => {},
        RuntimeDrainingError: class extends Error {},
      },
      '@/lib/image-orientation': {
        normalizeStarApiLandscapePrompt: (_provider, _model, prompt) => prompt,
        normalizeStarApiLandscapeImages: async () => { throw new Error('本地后处理失败'); },
      },
      '@/packages/contracts/creative': {
        parseImageModelParameters: creativeContract.parseImageModelParameters,
      },
      '@/packages/model-runtime/media': {
        invokeMediaModelCandidates: async (initial, _loadFallbacks, operation) => operation(initial),
      },
    };
    assert.ok(name in dependencies, `Unexpected dependency ${name}`);
    return dependencies[name];
  }, editModule, editModule.exports);
  const response = await editModule.exports.POST(new Request('http://localhost/api/edit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: '把背景换成夜晚', references: ['data:image/png;base64,dGVzdA=='] }),
  }));
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.deepEqual(body.images, [providerImage]);
  assert.match(body.warning, /图片已生成/);
  assert.deepEqual(persisted.map(item => item.images), [[providerImage]]);
});

test('image edit does not return or persist an unmasked provider image when mask compositing fails', async () => {
  const providerImage = { url: 'https://provider.example/unmasked.png' };
  const persisted = [];
  const editSource = await readFile(new URL('../app/api/edit/route.ts', import.meta.url), 'utf8');
  const route = load(editSource, {
    '@/lib/providers': {
      editImage: async () => [providerImage],
      imageDownloadAuth: () => undefined,
    },
    '@/lib/image-storage': { resolveStoredImageReference: async value => value },
    '@/lib/generation-log': {
      startGenerationLog: async () => 'masked-edit-result',
      finishGenerationLog: async () => {},
      appendGenerationLog: async () => {},
    },
    '@/lib/generation-persistence': {
      persistGenerationResult: async input => {
        persisted.push(input);
        return { images: input.images, path: input.storagePath || '' };
      },
    },
    '@/lib/store': {
      getPublicState: async () => ({ settings: {} }),
      getRuntimeImageModelForCapability: async () => ({
        provider: { id: 'provider', name: 'Provider' },
        model: { id: 'edit-model', rawId: 'edit-model', displayName: 'Edit model' },
      }),
      getRuntimeImageModelCandidates: async () => [],
      markProviderCredentialFailure: async () => {},
    },
    '@/lib/auth': { isTrustedAppRequest: () => true },
    '@/lib/reference-images': { referenceRecordsForLog: () => [] },
    '@/lib/local-edit-composite': {
      enforceLocalEditMask: async () => { throw new Error('蒙版合成失败'); },
    },
    '@/lib/runtime-operation': {
      beginRuntimeRequest: async () => async () => {},
      RuntimeDrainingError: class extends Error {},
    },
    '@/lib/image-orientation': {
      normalizeStarApiLandscapePrompt: (_provider, _model, prompt) => prompt,
      normalizeStarApiLandscapeImages: async (_provider, _model, _input, images) => images,
    },
    '@/packages/contracts/creative': {
      parseImageModelParameters: creativeContract.parseImageModelParameters,
    },
    '@/packages/model-runtime/media': {
      invokeMediaModelCandidates: async (initial, _loadFallbacks, operation) => operation(initial),
    },
  });
  const response = await route.POST(new Request('http://localhost/api/edit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt: '局部替换',
      references: ['data:image/png;base64,dGVzdA=='],
      mask: 'data:image/png;base64,bWFzaw==',
    }),
  }));
  const body = await response.json();
  assert.equal(response.status, 502, JSON.stringify(body));
  assert.match(body.error, /未返回未受蒙版约束的图片/);
  assert.equal(persisted.length, 0);
});

test('canvas single-source continuation falls back to generation when the edit route is missing', async () => {
  const api = harness({
    editError: Object.assign(new Error('服务商接口返回 HTTP 404：404 page not found'), { providerFailureKind: 'http', providerStatus: 404 }),
    generationImages: [{ url: '/generated-without-edit.png' }],
  });
  const response = await api.post({
    source: 'canvas',
    imageOperation: 'edit',
    prompt: '换成清晨光线',
    references: [reference],
    fallbackToGenerationOnEdit404: true,
  });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(api.calls.edits.length, 1);
  assert.equal(api.calls.generations.length, 1);
  assert.equal(body.mode, 'generate-fallback');
  assert.equal(body.operation, 'generate');
  assert.deepEqual(api.calls.generations[0].references, [reference]);
  assert.ok(api.calls.finishes.some(patch => patch.mode === 'generate' && patch.operation === 'generate'));
  assert.match(body.warning, /普通生图/);
});

test('post-processing recovery returns the node-selected operation with the preserved image', async () => {
  const api = harness({
    generationImages: [{ url: 'https://provider.example/result.png' }],
    normalizeError: new Error('本地方向处理失败'),
  });
  const response = await api.post({
    source: 'canvas',
    imageOperation: 'auto',
    prompt: '以参考图为基础生成新图',
    references: [reference],
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.operation, 'reference-generate');
  assert.deepEqual(body.images, [{ url: 'https://provider.example/result.png' }]);
});

test('masked canvas edits fail closed when local mask compositing fails', async () => {
  const api = harness({
    editImages: [{ url: 'https://provider.example/unmasked.png' }],
    localEditError: new Error('蒙版合成失败'),
  });
  const response = await api.post({
    source: 'canvas',
    imageOperation: 'edit',
    prompt: '局部替换',
    references: [reference],
    mask: 'data:image/png;base64,bWFzaw==',
  });
  const body = await response.json();
  assert.equal(response.status, 502, JSON.stringify(body));
  assert.match(body.error, /未返回未受蒙版约束的图片/);
  assert.equal(api.calls.persisted.length, 0);
});
