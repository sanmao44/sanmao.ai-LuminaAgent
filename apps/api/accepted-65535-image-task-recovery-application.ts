import type { GenerationLog } from '@/lib/generation-log';
import { imageDownloadAuth, is65535Provider, query65535ImageTask, type Accepted65535ImageTaskResult, type RuntimeProvider } from '@/lib/providers';
import { getRuntimeImageModelForCapability } from '@/lib/store';
import { findGenerationLog, finishGenerationLog } from '@/lib/generation-log';
import { persistGenerationResult } from '@/lib/generation-persistence';

export type Accepted65535ImageRecoveryResult =
  | { status: 'pending'; message: string; log: GenerationLog }
  | { status: 'success'; message: string; log: GenerationLog }
  | { status: 'error'; message: string; log?: GenerationLog };

export function canRecoverAccepted65535ImageLog(log: GenerationLog | null | undefined) {
  return Boolean(log
    && (log.mode === 'generate' || log.mode === 'edit')
    && log.providerTaskId
    && log.modelId
    && (log.providerPlatform === '65535' || log.providerName?.trim() === '65535')
    && (log.status === 'pending' || log.errorCode === 'provider_result_unconfirmed'));
}

type Dependencies = {
  findLog: typeof findGenerationLog;
  finishLog: typeof finishGenerationLog;
  getRuntime: typeof getRuntimeImageModelForCapability;
  queryTask: (provider: RuntimeProvider, taskId: string, options: { allowSvgOutput?: boolean; signal?: AbortSignal }) => Promise<Accepted65535ImageTaskResult>;
  persistResult: typeof persistGenerationResult;
  getDownloadAuth: typeof imageDownloadAuth;
};

const defaultDependencies: Dependencies = {
  findLog: findGenerationLog,
  finishLog: finishGenerationLog,
  getRuntime: getRuntimeImageModelForCapability,
  queryTask: query65535ImageTask,
  persistResult: persistGenerationResult,
  getDownloadAuth: imageDownloadAuth,
};

export function createAccepted65535ImageTaskRecoveryApplication(dependencies: Dependencies = defaultDependencies) {
  return async function recoverAccepted65535ImageTask(input: { logId: string; signal?: AbortSignal }): Promise<Accepted65535ImageRecoveryResult> {
    const id = String(input.logId || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) return { status: 'error', message: '任务记录编号无效。' };
    const log = await dependencies.findLog(id);
    if (!log) return { status: 'error', message: '没有找到这条生成记录。' };
    if (!canRecoverAccepted65535ImageLog(log)) {
      return { status: 'error', message: '这条记录没有可恢复的 65535 图片任务。', log };
    }

    const runtime = await dependencies.getRuntime(log.modelId, log.mode === 'edit' ? 'edit' : 'generate');
    if (!runtime || !is65535Provider(runtime.provider)) {
      return { status: 'error', message: '找不到原 65535 接口配置或凭据。请检查接口和模型配置后再查询。', log };
    }

    let result: Accepted65535ImageTaskResult;
    try {
      result = await dependencies.queryTask(runtime.provider, log.providerTaskId!, {
        allowSvgOutput: log.imageTask === 'SVG_LAYERING',
        signal: input.signal,
      });
    } catch (error) {
      result = { status: 'pending', message: error instanceof Error ? error.message : '查询服务商任务失败，请稍后重试。' };
    }

    if (result.status === 'pending') {
      const message = result.message || '65535 图片任务仍在处理中，请稍后再次查询。';
      const updated = { ...log, status: 'pending' as const, errorCode: 'provider_result_pending', error: message };
      await dependencies.finishLog(log.id, { status: 'pending', errorCode: 'provider_result_pending', error: message });
      return { status: 'pending', message, log: updated };
    }
    if (result.status === 'error') {
      await dependencies.finishLog(log.id, { status: 'error', errorCode: 'provider_task_failed', error: result.error, durationMs: Date.now() - Date.parse(log.createdAt) });
      return { status: 'error', message: result.error, log: { ...log, status: 'error', errorCode: 'provider_task_failed', error: result.error } };
    }

    try {
      const stored = await dependencies.persistResult({
        images: result.images,
        storagePath: runtime.provider.imageStoragePath,
        startedAt: Date.parse(log.createdAt) || Date.now(),
        providerFinishedAt: Date.now(),
        logId: log.id,
        downloadAuth: dependencies.getDownloadAuth(runtime.provider),
      });
      const metadata = result.images.find((image) => image.providerTaskMetadata)?.providerTaskMetadata;
      const metadataPatch = {
        ...(metadata?.costUsd !== undefined ? { costUsd: metadata.costUsd } : {}),
        ...(metadata?.imageSizeTier ? { imageSizeTier: metadata.imageSizeTier, resolution: metadata.imageSizeTier } : {}),
        ...(metadata?.size ? { outputSize: metadata.size } : {}),
        ...(metadata?.expiresAt ? { imageExpiresAt: metadata.expiresAt } : {}),
      };
      if (Object.keys(metadataPatch).length) await dependencies.finishLog(log.id, metadataPatch);
      return {
        status: 'success',
        message: '已取回 65535 图片任务结果并保存到生成记录。',
        log: { ...log, ...metadataPatch, status: 'success', imageCount: stored.images.length, imageUrls: stored.images.map((image) => image.url), storagePath: stored.path, error: undefined, errorCode: undefined },
      };
    } catch (error) {
      const message = '服务商已返回结果，但本地保存失败：' + (error instanceof Error ? error.message : '未知错误');
      await dependencies.finishLog(log.id, { status: 'pending', errorCode: 'provider_result_pending', error: message });
      return { status: 'pending', message, log: { ...log, status: 'pending', errorCode: 'provider_result_pending', error: message } };
    }
  };
}

export const recoverAccepted65535ImageTask = createAccepted65535ImageTaskRecoveryApplication();