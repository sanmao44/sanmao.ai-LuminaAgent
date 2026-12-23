import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd(), {
  './CangyuanVideoModelParameters.module.css': {
    panel: 'panel', heading: 'heading', grid: 'grid', field: 'field', booleanField: 'booleanField', wideField: 'wideField',
  },
  './CangyuanSuggestionInput.module.css': { control: 'suggestion-control', open: 'open', menu: 'suggestion-menu', option: 'suggestion-option', active: 'active', selected: 'selected', empty: 'empty' },
  '@/components/cangyuan/CangyuanSuggestionInput': {
    __esModule: true,
    default: ({ value, options, ariaLabel }) => {
      const selected = options.find((option) => option.value === value);
      return createElement('div', { 'aria-label': ariaLabel },
        createElement('input', { value: selected?.label ?? value, readOnly: true }),
        ...options.map((option) => createElement('span', { key: option.value }, option.label)),
      );
    },
  },
  '@/components/SelectMenu': {
    __esModule: true,
    default: ({ value, options, ariaLabel }) => createElement('select', { 'aria-label': ariaLabel, value: String(value), onChange: () => undefined },
      ...options.map((option) => createElement('option', { key: String(option.value), value: String(option.value) }, option.label))),
  },
  '@/components/canvas/overlay-events': {
    CANVAS_NODE_EDITOR_OVERLAY_POSITION_EVENT: 'canvas-node-editor:overlay-position-change',
  },
});
const CangyuanVideoModelParameters = load('./components/cangyuan/CangyuanVideoModelParameters').default;
const { getCangyuanVideoParameterSuggestions, cangyuanVideoParameterValueLabel, getCangyuanVideoAdvancedParameters } = load('./lib/cangyuan-video-model-catalog');
const { getCangyuanSuggestionWireValue } = load('./components/cangyuan/CangyuanSuggestionInput');

test('video model settings render documented field types with localized labels', () => {
  const spec = {
    publicModel: 'sample-video',
    params: [
      { name: 'model', type: 'string' },
      { name: 'prompt', type: 'string' },
      { name: 'duration', type: 'number' },
      { name: 'camera_movement', type: 'string', description: '可直接描述镜头运动。' },
      { name: 'mute_voice', type: 'string', description: 'true 时人物不出声。' },
      { name: 'shot_count', type: 'number', minimum: 0, maximum: 999 },
      { name: 'storyboard', type: 'string' },
    ],
  };
  const markup = renderToStaticMarkup(createElement(CangyuanVideoModelParameters, {
    spec,
    values: { camera_movement: '向左摇镜', mute_voice: 'true', shot_count: 123, storyboard: '镜头一' },
    onChange: () => undefined,
  }));

  assert.match(markup, /更多设置/);
  assert.match(markup, /只显示当前型号文档支持的选项/);
  assert.match(markup, /镜头运镜/);
  assert.match(markup, /人物静音/);
  assert.match(markup, /正常配音（默认）/);
  assert.match(markup, /value="true" selected/);
  assert.match(markup, /type="number"[^>]*min="0"[^>]*max="999"/);
  assert.match(markup, /textarea[^>]*aria-label="分镜表"/);
  assert.doesNotMatch(markup, /name="model"|name="prompt"|name="duration"/);
});

test('video model settings stay hidden when the current model has no advanced fields', () => {
  const markup = renderToStaticMarkup(createElement(CangyuanVideoModelParameters, {
    spec: { publicModel: 'plain-video', params: [{ name: 'prompt', type: 'string' }, { name: 'duration', type: 'number' }] },
    values: {},
    onChange: () => undefined,
  }));
  assert.match(markup, /官方文档暂未列出额外可调参数/);
  assert.match(markup, /此型号没有额外可调参数/);
});

test('video model settings expose official material and parameter constraints in Chinese', () => {
  const markup = renderToStaticMarkup(createElement(CangyuanVideoModelParameters, {
    spec: {
      publicModel: 'documented-video',
      params: [{ name: 'prompt', type: 'string' }],
      sections: [{
        title: '参数组合与素材要求',
        variant: 'list',
        items: [
          '可以只提供首帧；提供尾帧时必须同时提供首帧。',
          '首尾帧不能与参考图、参考视频或参考音频同时使用。',
          'resolution 不支持 4k。',
        ],
      }],
    },
    values: {},
    onChange: () => undefined,
  }));

  assert.match(markup, /素材与参数限制/);
  assert.match(markup, /可以只提供首帧；若提供尾帧，必须同时提供首帧/);
  assert.match(markup, /首尾帧模式与参考图、参考视频、参考音频互斥/);
  assert.match(markup, /不支持以下画面清晰度：4K/);
  assert.doesNotMatch(markup, /resolution 不支持 4k/);
});

test('video model help text hides raw API keys and presents localized guidance', () => {
  const spec = {
    publicModel: 'documented-video',
    params: [
      { name: 'duration', type: 'number', description: 'duration。' },
      { name: 'camera_movement', type: 'string', description: '运镜。例如 pan_left、zoom_in、orbit。' },
      { name: 'face_mode', type: 'string', description: '仅当素材接口拿不到 asset_id 时才开；已有 Active 的 asset:// 不要开。' },
    ],
  };
  const markup = renderToStaticMarkup(createElement(CangyuanVideoModelParameters, {
    spec,
    values: {},
    onChange: () => undefined,
  }));

  assert.match(markup, /自由文本，不是固定选项列表/);
  assert.match(markup, /素材编号/);
  assert.doesNotMatch(markup, /duration。|pan_left|zoom_in/);
});

test('Muse controls present documented recommendations in Chinese and keep official wire values', () => {
  const spec = {
    publicModel: 'mu1-muse-video',
    params: [
      { name: 'style_preset', type: 'string', description: 'cinematic_realistic、2d_anime、3d_xianxia。' },
      { name: 'camera_movement', type: 'string', description: '例如 pan_left、zoom_in、orbit、tracking_shot、static。' },
      { name: 'language', type: 'string', description: '例如 zh 中文、en 英文。' },
      { name: 'voices', type: 'string', description: 'alloy、aria、coral 是清亮女声，nova、shimmer、sage 是温暖女声，echo、helio、onyx 是沉稳男声，fable 是叙事男声。' },
    ],
  };
  const values = { style_preset: 'cinematic_realistic', camera_movement: 'pan_left', language: 'zh', voices: 'alloy' };
  const markup = renderToStaticMarkup(createElement(CangyuanVideoModelParameters, { spec, values, onChange: () => undefined }));

  for (const label of ['电影写实', '向左摇镜', '中文', '艾洛伊（清亮女声）']) assert.match(markup, new RegExp(label));
  assert.match(markup, /value="电影写实"/);
  assert.doesNotMatch(markup, /cinematic_realistic|pan_left|alloy/);
  assert.equal(getCangyuanSuggestionWireValue(getCangyuanVideoParameterSuggestions(spec.params[0]), '电影写实'), 'cinematic_realistic');
  assert.equal(getCangyuanSuggestionWireValue(getCangyuanVideoParameterSuggestions(spec.params[1]), '向左摇镜'), 'pan_left');
  assert.equal(getCangyuanSuggestionWireValue(getCangyuanVideoParameterSuggestions(spec.params[2]), '中文'), 'zh');
  assert.equal(getCangyuanSuggestionWireValue(getCangyuanVideoParameterSuggestions(spec.params[3]), '艾洛伊（清亮女声）'), 'alloy');
  assert.equal(getCangyuanSuggestionWireValue(getCangyuanVideoParameterSuggestions(spec.params[3]), '艾洛伊（清亮女声），费布尔（叙事男声）', true), 'alloy,fable');
  assert.equal(getCangyuanSuggestionWireValue(getCangyuanVideoParameterSuggestions(spec.params[0]), '我的自定义画风'), '我的自定义画风');
});

test('video ratio and resolution values have Chinese hints while retaining documented wire values', () => {
  assert.equal(cangyuanVideoParameterValueLabel('aspect_ratio', 'auto'), '自动');
  assert.equal(cangyuanVideoParameterValueLabel('aspect_ratio', 'adaptive'), '自适应');
  assert.equal(cangyuanVideoParameterValueLabel('aspect_ratio', '16:9'), '16:9（横屏）');
  assert.equal(cangyuanVideoParameterValueLabel('resolution', '480P'), '480p（标清）');
  assert.equal(cangyuanVideoParameterValueLabel('resolution', '720p'), '720p（高清）');
  assert.equal(cangyuanVideoParameterValueLabel('aspect_ratio', 'custom-ratio'), 'custom-ratio');
});

test('unknown documented enum values are marked for official verification instead of being silently translated', () => {
  const { cangyuanVideoParameterEnumLabel } = load('./lib/cangyuan-video-model-catalog');
  assert.equal(cangyuanVideoParameterEnumLabel('style_preset', 'vendor_style_x'), '待按官方说明核实（vendor_style_x）');
});

test('official enumLabels are rendered while the original enum values remain the wire values', () => {
  const parameter = {
    name: 'capture_mode',
    type: 'string',
    enum: ['16:9', '9:16'],
    enumLabels: ['横屏', '竖屏'],
  };
  const { cangyuanVideoParameterEnumLabel } = load('./lib/cangyuan-video-model-catalog');
  assert.equal(cangyuanVideoParameterEnumLabel(parameter.name, '9:16', parameter), '竖屏');

  const markup = renderToStaticMarkup(createElement(CangyuanVideoModelParameters, {
    spec: { publicModel: 'labeled-video', params: [parameter] },
    values: { capture_mode: '9:16' },
    onChange: () => undefined,
  }));
  assert.match(markup, /竖屏/);
  assert.match(markup, /value="9:16"/);
});

test('untyped generate_audio fields stay hidden until the wire contract is documented', () => {
  const stringSpec = {
    publicModel: 'seedance-string-audio',
    params: [
      { name: 'generate_audio', type: 'string', description: 'generate_audio。' },
      { name: 'style', type: 'string', description: '画面风格。' },
    ],
  };
  const booleanSpec = {
    publicModel: 'seedance-boolean-audio',
    params: [
      { name: 'generate_audio', type: 'boolean', description: '是否生成声音。' },
      { name: 'style', type: 'string', description: '画面风格。' },
    ],
  };
  assert.deepEqual(getCangyuanVideoAdvancedParameters(stringSpec).map((parameter) => parameter.name), ['style']);
  assert.deepEqual(getCangyuanVideoAdvancedParameters(booleanSpec).map((parameter) => parameter.name), ['style']);
});
