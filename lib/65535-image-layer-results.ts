import sharp from 'sharp';
import type { ImageLayerSet, ImageTask } from '@/packages/contracts/creative';
import type { GeneratedImage } from './types';
import { imageMimeFromBytes, loadGeneratedImageBuffer, type ImageDownloadAuth } from './image-storage';

const MAX_LAYER_COUNT = 32;

/**
 * Turn 65535's ordered layer URLs into one gallery/canvas deliverable while
 * retaining each source file for the workbench and lossless exports.
 */
export async function compose65535LayeredImage(
  images: GeneratedImage[],
  task: ImageTask,
  downloadAuth?: ImageDownloadAuth,
): Promise<GeneratedImage> {
  if (!images.length) throw new Error('65535 分层任务没有返回图层。');
  if (images.length > MAX_LAYER_COUNT) throw new Error(`65535 分层任务返回了 ${images.length} 层，超过平台支持的 ${MAX_LAYER_COUNT} 层。`);

  const layers = await Promise.all(images.map(async (image, index) => {
    const loaded = await loadGeneratedImageBuffer(image.url, downloadAuth, 120_000);
    const metadata = await sharp(loaded.buffer, { limitInputPixels: 100_000_000 }).metadata();
    if (!metadata.width || !metadata.height) throw new Error(`无法读取第 ${index + 1} 个图层的画布尺寸。`);
    return { image, ...loaded, width: metadata.width, height: metadata.height };
  }));
  const width = layers[0].width;
  const height = layers[0].height;
  // 65535 returns a background JPG plus four PNGs for a five-layer result.
  // A six-file bundle has a flattened JPG preview followed by five PNG layers.
  const hasProviderCompositePreview = layers.length === 6
    && imageMimeFromBytes(layers[0].buffer) === 'image/jpeg'
    && layers.slice(1).every((layer) => imageMimeFromBytes(layer.buffer) === 'image/png')
    && layers.every((layer) => layer.width === width && layer.height === height);
  const deliverableLayers = hasProviderCompositePreview ? layers.slice(1) : layers;
  let composite: Buffer;
  if (hasProviderCompositePreview) {
    composite = layers[0].buffer;
  } else {
    const compositeInputs = await Promise.all(layers.slice(1).map(async (layer, index) => {
      let input = layer.buffer;
      if (layer.width !== width || layer.height !== height) {
        input = await sharp(input, { limitInputPixels: 100_000_000 })
          .resize(width, height, { fit: 'fill' })
          .png()
          .toBuffer();
      }
      return { input, left: 0, top: 0, blend: 'over' as const, index: index + 1 };
    }));
    composite = await sharp(layers[0].buffer, { limitInputPixels: 100_000_000 })
      .resize(width, height, { fit: 'fill' })
      .png()
      .composite(compositeInputs.map(({ input, left, top }) => ({ input, left, top })))
      .png()
      .toBuffer();
  }

  const layerSet: ImageLayerSet = {
    task,
    width,
    height,
    layers: deliverableLayers.map((layer, index) => ({
      id: `layer-${index + 1}`,
      name: task === 'SVG_LAYERING'
        ? `SVG 图层 ${index + 1}`
        : index === 0 ? '背景' : `前景 ${index}`,
      url: 'data:' + layer.mime + ';base64,' + layer.buffer.toString('base64'),
      mimeType: imageMimeFromBytes(layer.buffer) || layer.mime,
    })),
  };

  return {
    url: hasProviderCompositePreview
      ? `data:${layers[0].mime};base64,${composite.toString('base64')}`
      : `data:image/png;base64,${composite.toString('base64')}`,
    ...(images[0].revisedPrompt ? { revisedPrompt: images[0].revisedPrompt } : {}),
    ...(images.find((image) => image.thoughtSummary)?.thoughtSummary
      ? { thoughtSummary: images.find((image) => image.thoughtSummary)!.thoughtSummary }
      : {}),
    ...(images[0].providerTaskMetadata ? { providerTaskMetadata: images[0].providerTaskMetadata } : {}),
    layerSet,
  };
}
