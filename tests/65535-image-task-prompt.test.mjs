import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd(), { '@/components/SelectMenu': { __esModule: true, default: () => null } });
const { banana3LayeringInstruction, update65535ImageTaskPrompt } = load('./lib/65535-image-task-prompt');
const ImageModel65535Options = load('./components/65535ImageModelOptions').default;

function buttonFor(tree, label) {
  const pending = [tree];
  while (pending.length) {
    const current = pending.pop();
    if (!current || typeof current !== 'object') continue;
    if (current.type === 'button' && current.props?.children === label) return current;
    const children = current.props?.children;
    if (Array.isArray(children)) pending.push(...children);
    else if (children) pending.push(children);
  }
  throw new Error(`Missing ${label} mode button`);
}

test('Banana 3 prompt mode preserves the description and changes only the selected instruction', () => {
  assert.equal(banana3LayeringInstruction('RASTER_LAYERING'), '将画面拆成多张独立的光栅图层，按从后往前的顺序逐张输出。第一张为移除前景并补全遮挡区域的不透明背景。再将不同主体、装饰和文字分别输出为带真实透明通道的 PNG。每张保持相同画布尺寸、原始位置和比例，叠加后还原构图。不要拼图或额外的合成预览。');
  assert.equal(banana3LayeringInstruction('SVG_LAYERING'), '将画面制作成分层 SVG，保持构图，将背景、主体和文字分别放入独立的命名组，文字尽可能使用可编辑的 text 元素。');
  const description = 'A geometric logo';
  const svgPrompt = update65535ImageTaskPrompt(description, undefined, 'SVG_LAYERING');
  assert.ok(svgPrompt.startsWith(description));
  assert.equal(update65535ImageTaskPrompt(svgPrompt, 'SVG_LAYERING', 'SVG_LAYERING'), svgPrompt);
  const rasterPrompt = update65535ImageTaskPrompt(svgPrompt, 'SVG_LAYERING', 'RASTER_LAYERING');
  assert.ok(rasterPrompt.startsWith(description));
  assert.equal(update65535ImageTaskPrompt(rasterPrompt, 'RASTER_LAYERING'), description);
});

test('Banana 3 mode instruction lookup is model task scoped', () => {
  assert.ok(banana3LayeringInstruction('RASTER_LAYERING'));
  assert.ok(banana3LayeringInstruction('SVG_LAYERING'));
  assert.equal(banana3LayeringInstruction(undefined), '');
});

test('Banana 3 mode buttons write, replace and remove the visible prompt instruction', () => {
  const description = 'A geometric logo';
  let prompt = description;
  let settings = { imageTask: undefined, outputFormat: 'png', sizeMode: 'system', resolution: '2K', count: 1 };
  const render = () => ImageModel65535Options({
    banana3: true, image2n: false, complexity: false, referenceCount: 0, portalZIndex: 1,
    settings, prompt, onPromptChange: (value) => { prompt = value; }, onChange: (value) => { settings = value; },
  });
  buttonFor(render(), '光栅分层').props.onClick();
  assert.equal(settings.imageTask, 'RASTER_LAYERING');
  assert.equal(settings.thinkingLevel, 'high');
  assert.equal(settings.resolution, '2K');
  assert.ok(prompt.endsWith(banana3LayeringInstruction('RASTER_LAYERING')));
  buttonFor(render(), '分层 SVG').props.onClick();
  assert.equal(settings.imageTask, 'SVG_LAYERING');
  assert.ok(prompt.endsWith(banana3LayeringInstruction('SVG_LAYERING')));
  assert.equal(prompt.includes(banana3LayeringInstruction('RASTER_LAYERING')), false);
  buttonFor(render(), '普通生图').props.onClick();
  assert.equal(settings.imageTask, undefined);
  assert.equal(prompt, description);
});
