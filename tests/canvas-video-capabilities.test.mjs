import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const capabilities = createTsRequire(process.cwd(), {
  '../creation/settings': {
    resolveAvailableCreationModel: (settings, runtime) => ({
      model: runtime?.models?.find((model) => model.id === settings.model) || null,
    }),
  },
})('./lib/canvas/video-capabilities');
const canvasReferences = createTsRequire(process.cwd())('./lib/canvas/references');
const cangyuanVideoCatalog = createTsRequire(process.cwd())('./lib/cangyuan-video-model-catalog.generated');

test("projects model capability names into the canvas input contract", () => {
  const runtime = {
    models: [{
      id: "video-model",
      capabilities: ["video-generate", "video-reference", "video-first-frame", "video-audio"],
    }],
  };
  const result = capabilities.canvasVideoInputCapabilities(
    { kind: "video", model: "video-model" },
    runtime,
  );

  assert.equal(result.supportsReference, true);
  assert.equal(result.supportsFirstFrame, true);
  // A single-frame capability must not be guessed as two-frame support.
  assert.equal(result.supportsFrames, false);
  assert.equal(result.supportsAudio, true);
  assert.equal(result.model.id, "video-model");
});

test("keeps unsupported optional capabilities disabled", () => {
  const runtime = {
    models: [{ id: "text-only-video", capabilities: ["video-reference"] }],
  };
  const result = capabilities.canvasVideoInputCapabilities(
    { kind: "video", model: "text-only-video" },
    runtime,
  );

  assert.equal(result.supportsReference, true);
  assert.equal(result.supportsFirstFrame, false);
  assert.equal(result.supportsFrames, false);
  assert.equal(result.supportsAudio, false);
});

test("does not infer media input support from video generation alone", () => {
  const runtime = {
    models: [{ id: "text-only-video", capabilities: ["video-generate"] }],
  };
  const result = capabilities.canvasVideoInputCapabilities(
    { kind: "video", model: "text-only-video" },
    runtime,
  );

  assert.equal(result.supportsReference, false);
  assert.equal(result.supportsReferenceImages, false);
  assert.equal(result.supportsFirstFrame, false);
  assert.equal(result.supportsFrames, false);
  assert.equal(canvasReferences.preferredCanvasVideoInputModeForImageCount(1, result), undefined);
});

test("treats an unavailable model as capability-neutral", () => {
  const result = capabilities.canvasVideoInputCapabilities(
    { kind: "video", model: "missing" },
    { models: [] },
  );

  assert.equal(result.model, null);
  assert.equal(result.supportsReference, true);
  assert.equal(result.supportsFirstFrame, true);
  assert.equal(result.supportsFrames, true);
  assert.equal(result.supportsAudio, true);
});

test('official video profiles govern first frames and media slots for historical configurations', () => {
  const project = (rawId) => capabilities.canvasVideoInputCapabilities(
    {kind: 'video', model: 'selected'},
    {models: [{id: 'selected', rawId, providerId: 'provider', capabilities: ['video-generate', 'video-audio']}],
     providers: [{id: 'provider', platform: 'custom', baseUrl: 'https://ai.cangyuansuanli.cn/v1', videoTransport: 'openai-videos'}]},
  );
  const gemini = project('gf1-gemini-omni-1.2-flash');
  assert.equal(gemini.supportsFirstFrame, true);
  assert.equal(gemini.supportsFrames, true);
  assert.equal(gemini.supportsAudio, false);
  assert.equal(gemini.preferReferenceImages, true);
  const muse = project('mu1-muse-video');
  assert.equal(muse.supportsReference, true);
  assert.equal(muse.supportsFirstFrame, true);
  assert.equal(muse.supportsFrames, true);
  assert.equal(muse.preferReferenceImages, true);
  const veo = project('veo-3.1-fast');
  assert.equal(veo.supportsReference, false);
  assert.equal(veo.supportsFirstFrame, true);
  assert.equal(veo.supportsFrames, true);
  assert.equal(veo.preferReferenceImages, false);
  const undocumented = project('unknown-video');
  assert.equal(undocumented.supportsFirstFrame, false);
  assert.equal(undocumented.supportsAudio, false);
});

test('all reference-image-capable Cangyuan models prefer the reference wire field automatically', () => {
  const cangyuanCapabilities = createTsRequire(process.cwd(), {
    '../creation/settings': {
      resolveAvailableCreationModel: (settings, runtime) => ({
        model: runtime?.models?.find((model) => model.id === settings.model) || null,
      }),
    },
  })('./lib/canvas/video-capabilities');
  const result = cangyuanCapabilities.canvasVideoInputCapabilities(
    { kind: 'video', model: 'cangyuan-seedance' },
    {
      models: [{
        id: 'cangyuan-seedance',
        rawId: 'sd10-seedance-2.0',
        providerId: 'cangyuan',
        capabilities: ['video-generate'],
      }],
      providers: [{ id: 'cangyuan', platform: 'cangyuan', videoTransport: 'cangyuan-videos' }],
    },
  );

  assert.equal(result.supportsReference, true);
  assert.equal(result.supportsFirstFrame, false);
  assert.equal(result.preferReferenceImages, true);
});

test('every cataloged Cangyuan model with a reference-image wire parameter selects reference mode automatically', () => {
  const imageModels = cangyuanVideoCatalog.CANGYUAN_VIDEO_MODEL_CATALOG
    .filter((entry) => entry.spec.params.some((parameter) => parameter.name === 'reference_image_urls'));
  assert.ok(imageModels.length > 1);

  for (const entry of imageModels) {
    const result = capabilities.canvasVideoInputCapabilities(
      { kind: 'video', model: entry.publicModel },
      {
        models: [{ id: entry.publicModel, rawId: entry.publicModel, providerId: 'cangyuan', capabilities: ['video-generate'] }],
        providers: [{ id: 'cangyuan', platform: 'cangyuan', videoTransport: 'cangyuan-videos' }],
      },
    );
    assert.equal(result.preferReferenceImages, true, entry.publicModel);
    assert.equal(canvasReferences.preferredCanvasVideoInputModeForImageCount(1, result), 'reference', entry.publicModel);
  }
});

test('generic models use their declared reference-image capability for automatic image routing', () => {
  const runtime = {
    models: [{
      id: 'reference-video',
      capabilities: ['video-generate', 'video-reference'],
    }],
  };
  const result = capabilities.canvasVideoInputCapabilities(
    { kind: 'video', model: 'reference-video' },
    runtime,
  );

  assert.equal(result.preferReferenceImages, true);
});

test('audio-only reference capability retains the reference-material input mode', () => {
  const audioOnlyCapabilities = createTsRequire(process.cwd(), {
    '../creation/settings': {
      resolveAvailableCreationModel: () => ({ model: { id: 'audio-driven', rawId: 'audio-driven', providerId: 'provider', capabilities: ['video-generate'] } }),
    },
    '../cangyuan-video-capabilities': {
      getCangyuanVideoModelProfile: () => ({ supportsReferenceImages: false, supportsReferenceVideos: false, supportsReferenceAudios: true }),
    },
  })('./lib/canvas/video-capabilities');
  const result = audioOnlyCapabilities.canvasVideoInputCapabilities(
    { kind: 'video', model: 'audio-driven' },
    { providers: [{ id: 'provider', platform: 'cangyuan', videoTransport: 'cangyuan-videos' }] },
  );
  assert.equal(result.supportsReference, true);
  assert.equal(result.supportsAudio, true);
  assert.equal(result.supportsFirstFrame, false);
  assert.equal(result.supportsFrames, false);
  assert.equal(result.supportsReferenceImages, false);
  assert.equal(canvasReferences.preferredCanvasVideoInputModeForImageCount(1, result), undefined);
});
