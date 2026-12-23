import type { ImageTask } from '@/packages/contracts/creative';

export function banana3LayeringInstruction(task?: ImageTask): string {
  return task === 'RASTER_LAYERING'
    ? '将画面拆成多张独立的光栅图层，按从后往前的顺序逐张输出。第一张为移除前景并补全遮挡区域的不透明背景。再将不同主体、装饰和文字分别输出为带真实透明通道的 PNG。每张保持相同画布尺寸、原始位置和比例，叠加后还原构图。不要拼图或额外的合成预览。'
    : task === 'SVG_LAYERING'
      ? '将画面制作成分层 SVG，保持构图，将背景、主体和文字分别放入独立的命名组，文字尽可能使用可编辑的 text 元素。'
      : '';
}

export function update65535ImageTaskPrompt(prompt: string, previousTask?: ImageTask, task?: ImageTask): string {
  let description = String(prompt || '').trimEnd();
  for (const candidate of ['RASTER_LAYERING', 'SVG_LAYERING'] as const) {
    const instruction = banana3LayeringInstruction(candidate);
    const suffix = '\n\n' + instruction;
    if (previousTask === candidate && description.endsWith(suffix)) {
      description = description.slice(0, -suffix.length).trimEnd();
    }
  }
  const instruction = banana3LayeringInstruction(task);
  if (!instruction) return description;
  if (description.endsWith(instruction)) return description;
  return [description, instruction].filter(Boolean).join('\n\n');
}
