import { createAccepted65535ImageTaskRecoveryApplication, type Accepted65535TaskRecoveryOutcome } from './accepted-65535-image-task-recovery-application';
import { imageDownloadAuth, is65535Provider, query65535ImageTask } from '@/lib/providers';
import { getRuntimeImageModelForCapability } from '@/lib/store';
import { findGenerationLog, finishGenerationLog } from '@/lib/generation-log';
import { persistGenerationResult } from '@/lib/generation-persistence';
import { compose65535LayeredImage } from '@/lib/65535-image-layer-results';
import type { GeneratedImage } from '@/lib/types';

const recoverAccepted65535ImageTaskApplication = createAccepted65535ImageTaskRecoveryApplication({
  findLog: findGenerationLog,
  finishLog: finishGenerationLog,
  async recoverTask(input): Promise<Accepted65535TaskRecoveryOutcome> {
    let runtime;
    if (!input.deferLogPersistence) {
      try {
        runtime = await getRuntimeImageModelForCapability(input.modelId, input.mode === 'edit' ? 'edit' : 'generate');
      } catch (error) {
        return { status: 'unavailable', message: '读取原 65535 接口配置失败：' + (error instanceof Error ? error.message : '未知错误') };
      }
      if (!runtime || !is65535Provider(runtime.provider)) {
        return { status: 'unavailable', message: '找不到原 65535 接口配置或凭据。请检查接口和模型配置后再查询。' };
      }
    }
    const provider = runtime?.provider;
    const downloadAuth = provider ? imageDownloadAuth(provider) : undefined;

    let providerImages: GeneratedImage[];
    if (input.providerResultUrls) {
      providerImages = input.providerResultUrls.map((url) => ({ url }));
    } else {
      if (!provider) return { status: 'unavailable', message: '找不到原 65535 接口配置或凭据。请检查接口和模型配置后再查询。' };
      let result;
      try {
        result = await query65535ImageTask(provider, input.taskId, {
          allowSvgOutput: input.allowSvgOutput,
          signal: input.signal,
        });
      } catch (error) {
        return { status: 'pending', message: '查询已接受任务暂时失败，可稍后重试：' + (error instanceof Error ? error.message : '未知错误') };
      }
      if (result.status !== 'success') return result;
      providerImages = result.images;
    }

    const recoveredImages = input.imageTask
      ? [await compose65535LayeredImage(providerImages, input.imageTask, downloadAuth)]
      : providerImages;
    let stored;
    try {
      stored = await persistGenerationResult({
        images: recoveredImages,
        storagePath: provider?.imageStoragePath || input.storagePath,
        startedAt: Date.parse(input.createdAt) || Date.now(),
        providerFinishedAt: Date.now(),
        ...(input.deferLogPersistence ? {} : { logId: input.logId }),
        downloadAuth,
      });
    } catch (error) {
      return { status: 'persistence_pending', message: '服务商已返回结果，但本地保存失败，可再次查询原任务恢复：' + (error instanceof Error ? error.message : '未知错误') };
    }
    const metadata = providerImages.find((image) => image.providerTaskMetadata)?.providerTaskMetadata;
    const metadataPatch = {
      ...(metadata?.costUsd !== undefined ? { costUsd: metadata.costUsd } : {}),
      ...(metadata?.imageSizeTier ? { imageSizeTier: metadata.imageSizeTier, resolution: metadata.imageSizeTier } : {}),
      ...(metadata?.size ? { outputSize: metadata.size } : {}),
      ...(metadata?.expiresAt ? { imageExpiresAt: metadata.expiresAt } : {}),
    };
    return {
      status: 'success',
      imageCount: stored.images.length,
      imageUrls: stored.images.map((image) => image.url),
      ...(stored.images.some((image) => image.layerSet)
        ? { imageLayerSets: stored.images.map((image) => image.layerSet || null) }
        : {}),
      storagePath: stored.path,
      ...(Object.keys(metadataPatch).length ? { metadataPatch } : {}),
    };
  },
});

export function recoverAccepted65535ImageTask(input: {
  logId: string;
  providerTaskId?: string;
  providerResultUrls?: string[];
  signal?: AbortSignal;
}) {
  return recoverAccepted65535ImageTaskApplication(input);
}
