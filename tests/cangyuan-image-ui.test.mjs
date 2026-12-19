import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const noop = () => null;
const loader = createTsRequire(process.cwd(), {
  './VideoDurationField.css': {},
  '@/components/cangyuan/CangyuanImageModelOptions': { __esModule: true, default: noop },
  '@/components/cangyuan/CangyuanVideoModelParameters': { __esModule: true, default: noop },
  './EditableSuggestionField.css': {},
  './ModelPicker': { __esModule: true, default: noop },
  './SelectMenu': {
    __esModule: true,
    default: ({ options, ariaLabel }) => createElement('div', { 'aria-label': ariaLabel },
      ...options.map((option) => createElement('span', { key: String(option.value) }, option.label))),
  },
});
const CreationParameterEditor = loader('./components/CreationParameterEditor').default;
const { defaultImageCreationSettings, imageModelParametersFromSettings, normalizeImageCreationSettings } = loader('./lib/creation/settings');

function createRuntime({ rawId = 'nano-banana2.1', provider = { id: 'cangyuan', name: '沧元算力', platform: 'cangyuan' } } = {}) {
  const model = {
    id: `${provider.id}-image`,
    providerId: provider.id,
    providerName: provider.name,
    rawId,
    displayName: rawId,
    kind: 'image',
    enabled: true,
    published: true,
    capabilities: ['generate', 'reference'],
  };
  return {
    providers: [provider],
    models: [model],
    settings: { defaultProviderId: provider.id, defaultImageModelId: model.id },
  };
}

function renderEditor(runtime, settings) {
  return renderToStaticMarkup(createElement(CreationParameterEditor, {
    settings,
    runtime,
    onChange: () => undefined,
  }));
}

test('65535 Banana 3 settings preserve layering and thinking controls through request parameters', () => {
  const runtime = createRuntime({
    rawId: 'gemini-nano-banana-3',
    provider: { id: '65535', name: '65535', platform: '65535', baseUrl: 'https://api2.65535.space/v1' },
  });
  const settings = normalizeImageCreationSettings({
    ...defaultImageCreationSettings(runtime),
    model: runtime.models[0].id,
    imageTask: 'SVG_LAYERING',
    includeThoughts: true,
    thinkingLevel: 'high',
    resolution: '8K',
    sizeMode: 'custom',
    width: 4096,
    height: 4096,
  }, runtime);
  const parameters = imageModelParametersFromSettings(settings);
  assert.equal(settings.imageTask, 'SVG_LAYERING');
  assert.equal(settings.resolution, '2K');
  assert.equal(settings.count, 1);
  assert.equal(settings.width, 2048);
  assert.equal(settings.height, 2048);
  assert.equal(parameters.imageTask, 'SVG_LAYERING');
  assert.equal(parameters.thinkingLevel, 'high');
  assert.equal(parameters.includeThoughts, true);
  const markup = renderEditor(runtime, settings);
  assert.match(markup, /回传思考摘要/);
});

test('65535 Banana 3 ordinary generation keeps the documented four image maximum', () => {
  const runtime = createRuntime({
    rawId: 'gemini-nano-banana-3',
    provider: { id: '65535', name: '65535', platform: '65535', baseUrl: 'https://api2.65535.space/v1' },
  });
  const settings = normalizeImageCreationSettings({
    ...defaultImageCreationSettings(runtime),
    model: runtime.models[0].id,
    count: 8,
  }, runtime);
  const parameters = imageModelParametersFromSettings(settings);
  assert.equal(settings.count, 4);
  assert.equal(parameters.count, 4);
});

test('Cangyuan image settings retain documented sizes and allow the model n maximum', () => {
  const runtime = createRuntime();
  const modelId = runtime.models[0].id;
  const settings = normalizeImageCreationSettings({
    ...defaultImageCreationSettings(runtime),
    model: modelId,
    aspect: '1:4',
    count: 10,
  }, runtime);

  assert.equal(settings.aspect, '1:4');
  assert.equal(settings.count, 10);
  const markup = renderEditor(runtime, settings);
  assert.match(markup, /10 张/);
  assert.match(markup, /模型建议尺寸/);
});

test('Cangyuan image counts follow each documented model limit while other providers retain eight', () => {
  const unknownRuntime = createRuntime({ rawId: 'unlisted-image-model' });
  const unknown = normalizeImageCreationSettings({
    ...defaultImageCreationSettings(unknownRuntime),
    model: unknownRuntime.models[0].id,
    count: 10,
  }, unknownRuntime);
  assert.equal(unknown.count, 1);
  assert.doesNotMatch(renderEditor(unknownRuntime, unknown), /10 张/);

  const genericRuntime = createRuntime({
    rawId: 'generic-image-model',
    provider: { id: 'generic', name: 'Generic', platform: 'openai' },
  });
  const generic = normalizeImageCreationSettings({
    ...defaultImageCreationSettings(genericRuntime),
    model: genericRuntime.models[0].id,
    count: 10,
  }, genericRuntime);
  assert.equal(generic.count, 8);
  assert.doesNotMatch(renderEditor(genericRuntime, generic), /10 张/);
});

test('Cangyuan image options preserve model-specific resolution and tier fields in the shared editor', () => {
  const runtime = createRuntime({ rawId: 'gpt-image-2.5-x' });
  const settings = normalizeImageCreationSettings({
    ...defaultImageCreationSettings(runtime),
    model: runtime.models[0].id,
    resolution: '2k',
    tier: '4k',
  }, runtime);

  assert.equal(settings.resolution, '2K');
  assert.equal(settings.tier, '4k');
  assert.equal(settings.series, 'flare');
  const markup = renderEditor(runtime, settings);
  assert.match(markup, /生成系列/);
  assert.match(markup, /Flare 系列/);
});

test('Cangyuan resolution controls retain exact documented enum spellings', () => {
  const runtime = createRuntime({ rawId: 'doubao-seedream-5-5' });
  const settings = normalizeImageCreationSettings({
    ...defaultImageCreationSettings(runtime),
    model: runtime.models[0].id,
    resolution: '2K',
  }, runtime);

  assert.equal(settings.resolution, '2k');
  const markup = renderEditor(runtime, settings);
  assert.match(markup, /模型清晰度/);
  assert.match(markup, /2K/);
});

test('MiniMax H3 image settings show documented quality and generation mode controls', () => {
  const runtime = createRuntime({ rawId: 'minimax-h3-image' });
  const modelId = runtime.models[0].id;
  const settings = normalizeImageCreationSettings({
    ...defaultImageCreationSettings(runtime),
    model: modelId,
    count: 8,
    quality: 'high',
    variant: 'invalid',
    sizeMode: 'custom',
    width: 1920,
    height: 1080,
  }, runtime);

  assert.equal(settings.count, 4);
  assert.equal(settings.quality, '1k');
  assert.equal(settings.variant, 'standard');
  assert.equal(settings.sizeMode, 'system');
  assert.equal(imageModelParametersFromSettings(settings).variant, 'standard');
  const markup = renderEditor(runtime, settings);
  assert.match(markup, /生成模式/);
  assert.match(markup, /标准/);
  assert.match(markup, /高速/);
  assert.match(markup, /质量、格式与背景/);
  assert.match(markup, /aria-expanded="false"/);
  assert.doesNotMatch(markup, /自定义像素/);
  assert.doesNotMatch(markup, /aria-label="图片尺寸方式"/);
});

test('Flux 3 Klein image settings retain prompt expansion and a reproducible seed', () => {
  const runtime = createRuntime({ rawId: 'flux-3-klein' });
  const settings = normalizeImageCreationSettings({
    ...defaultImageCreationSettings(runtime),
    model: runtime.models[0].id,
    seed: '  seed-42  ',
    enablePromptExpansion: false,
  }, runtime);

  assert.equal(settings.seed, 'seed-42');
  assert.equal(settings.enablePromptExpansion, false);
});

test('GIF and SVG output never retain JPEG/WebP compression settings', () => {
  const runtime = createRuntime({ rawId: 'gpt-image-2.6-flare-o' });
  const settings = normalizeImageCreationSettings({
    ...defaultImageCreationSettings(runtime),
    model: runtime.models[0].id,
    outputFormat: 'gif',
    outputCompression: 72,
    frameCount: 8,
    frameDurationMs: 120,
  }, runtime);

  assert.equal(settings.outputCompression, undefined);
  assert.equal(settings.frameCount, 8);
  assert.equal(settings.frameDurationMs, 120);
});

test('switching Cangyuan models clears controls that the new profile does not support', () => {
  const sourceRuntime = createRuntime({ rawId: 'gpt-image-2.6-flare-o' });
  const sourceModel = sourceRuntime.models[0];
  const targetModel = { ...sourceModel, id: 'cangyuan-flux', rawId: 'flux-3-image', displayName: 'Flux 3 Image' };
  const runtime = {
    ...sourceRuntime,
    models: [sourceModel, targetModel],
    settings: { ...sourceRuntime.settings, defaultImageModelId: sourceModel.id },
  };
  const sourceSettings = normalizeImageCreationSettings({
    ...defaultImageCreationSettings(runtime),
    model: sourceModel.id,
    outputFormat: 'gif',
    outputCompression: 72,
    frameCount: 8,
    frameDurationMs: 120,
    complexity: 'medium',
    safetyIdentifier: 'user-42',
    markupImage: 'data:image/png;base64,bWFya3Vw',
  }, runtime);
  const switched = normalizeImageCreationSettings({ ...sourceSettings, model: targetModel.id }, runtime);

  assert.equal(switched.model, targetModel.id);
  assert.equal(switched.outputCompression, undefined);
  assert.equal(switched.frameCount, undefined);
  assert.equal(switched.frameDurationMs, undefined);
  assert.equal(switched.complexity, undefined);
  assert.equal(switched.safetyIdentifier, undefined);
  assert.equal(switched.markupImage, undefined);
});
