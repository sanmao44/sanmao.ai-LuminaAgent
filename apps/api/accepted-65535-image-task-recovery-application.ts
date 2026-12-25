import type { ImageLayerSet, ImageTask } from '@/packages/contracts/creative';

type Accepted65535RecoveryLog = {
  id: string;
  createdAt: string;
  status: 'pending' | 'success' | 'error';
  mode: 'generate' | 'edit' | 'upscale' | 'agent' | 'llm' | 'video' | 'audio';
  modelId?: string;
  providerPlatform?: string;
  providerName?: string;
  providerTaskId?: string;
  imageTask?: 'RASTER_LAYERING' | 'SVG_LAYERING';
  errorCode?: string;
  error?: string;
  durationMs?: number;
  imageCount?: number;
  imageUrls?: string[];
  imageLayerSets?: Array<ImageLayerSet | null>;
  storagePath?: string;
  costUsd?: number;
  imageSizeTier?: string;
  resolution?: string;
  outputSize?: string;
  imageExpiresAt?: string;
};

type Accepted65535RecoveryLogPatch = Partial<Pick<Accepted65535RecoveryLog,
  'status' | 'errorCode' | 'error' | 'durationMs' | 'imageCount' | 'imageUrls' | 'imageLayerSets' | 'storagePath'
  | 'providerTaskId' | 'costUsd' | 'imageSizeTier' | 'resolution' | 'outputSize' | 'imageExpiresAt'
>>;

type Accepted65535RecoveryMedia = {
  imageCount: number;
  imageUrls: string[];
  imageLayerSets?: Array<ImageLayerSet | null>;
  storagePath: string;
  metadataPatch?: Pick<Accepted65535RecoveryLogPatch, 'costUsd' | 'imageSizeTier' | 'resolution' | 'outputSize' | 'imageExpiresAt'>;
};

export type Accepted65535TaskRecoveryOutcome =
  | { status: 'pending'; message?: string }
  | { status: 'error'; error: string }
  | { status: 'unavailable'; message: string }
  | { status: 'persistence_pending'; message: string }
  | ({ status: 'success' } & Accepted65535RecoveryMedia);

type Dependencies = {
  findLog: (id: string) => Promise<Accepted65535RecoveryLog | null | undefined>;
  finishLog: (id: string, patch: Accepted65535RecoveryLogPatch) => Promise<void>;
  recoverTask: (input: {
    logId: string;
    createdAt: string;
    mode: 'generate' | 'edit';
    modelId: string;
    taskId: string;
    imageTask?: ImageTask;
    providerResultUrls?: string[];
    storagePath?: string;
    deferLogPersistence: boolean;
    allowSvgOutput: boolean;
    signal?: AbortSignal;
  }) => Promise<Accepted65535TaskRecoveryOutcome>;
};

export type Accepted65535ImageRecoveryResult =
  | { status: 'pending'; message: string; log: Accepted65535RecoveryLog }
  | { status: 'success'; message: string; log: Accepted65535RecoveryLog }
  | { status: 'error'; message: string; log?: Accepted65535RecoveryLog };

function isKnown65535RasterResultBundle(taskId: string, urls: string[]): boolean {
  if (urls.length < 2 || urls.length > 32) return false;
  return urls.every((value, index) => {
    try {
      const url = new URL(value);
      const filename = index === 0 ? '0.jpg' : `${index}.png`;
      return url.protocol === 'https:'
        && url.hostname === 'result-2-cn.65536.space'
        && !url.port
        && !url.username
        && !url.password
        && !url.search
        && !url.hash
        && url.pathname === `/jobs/${encodeURIComponent(taskId)}/${filename}`;
    } catch {
      return false;
    }
  });
}

function canManuallyRecoverLayerLog(log: Accepted65535RecoveryLog | null | undefined, override: string): boolean {
  return Boolean(log
    && override
    && !log.providerTaskId
    && (log.status === 'pending' || log.status === 'error')
    && log.imageTask
    && !log.imageUrls?.some((url) => String(url || '').trim()));
}

function hasUsableLayerSet(log: Accepted65535RecoveryLog): boolean {
  return Boolean(log.imageLayerSets?.some((layerSet) => layerSet?.layers?.length));
}

function canRepairSuccessfulRasterLayerLog(
  log: Accepted65535RecoveryLog,
  providerTaskId: string,
  providerResultUrls: string[] | undefined,
): boolean {
  const existingProviderUrls = (log.imageUrls || []).filter((url) => /^https:\/\//i.test(String(url || '').trim()));
  const taskMatches = log.providerTaskId === providerTaskId
    || (!log.providerTaskId && existingProviderUrls.length > 0 && existingProviderUrls.every((url) => providerResultUrls?.includes(url)));
  return Boolean(providerResultUrls
    && log.status === 'success'
    && log.imageTask === 'RASTER_LAYERING'
    && taskMatches
    && log.imageUrls?.length
    && !hasUsableLayerSet(log));
}

/** A bounded check for an already accepted provider task; never resubmits generation. */
export function canRecoverAccepted65535ImageLog(
  log: Accepted65535RecoveryLog | null | undefined,
  providerTaskIdOverride = '',
) {
  const override = String(providerTaskIdOverride || '').trim();
  const manualLayerRecovery = canManuallyRecoverLayerLog(log, override);
  return Boolean(log
    && (log.mode === 'generate' || log.mode === 'edit')
    && (log.providerTaskId || manualLayerRecovery)
    && log.modelId
    && (log.providerPlatform === '65535' || log.providerName?.trim() === '65535')
    && (log.status === 'pending' || log.errorCode === 'provider_result_unconfirmed' || manualLayerRecovery));
}

export function createAccepted65535ImageTaskRecoveryApplication(dependencies: Dependencies) {
  return async function recoverAccepted65535ImageTask(input: {
    logId: string;
    providerTaskId?: string;
    providerResultUrls?: string[];
    signal?: AbortSignal;
  }): Promise<Accepted65535ImageRecoveryResult> {
    const id = String(input.logId || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) return { status: 'error', message: '任务记录编号无效。' };
    const requestedProviderTaskId = String(input.providerTaskId || '').trim();
    if (requestedProviderTaskId && !/^[a-zA-Z0-9_-]{1,100}$/.test(requestedProviderTaskId)) {
      return { status: 'error', message: '服务商任务编号无效。' };
    }
    const providerResultUrls = input.providerResultUrls;
    if (providerResultUrls && (!requestedProviderTaskId
      || !isKnown65535RasterResultBundle(requestedProviderTaskId, providerResultUrls))) {
      return { status: 'error', message: '65535 光栅分层结果地址与服务商任务编号不匹配。' };
    }
    const log = await dependencies.findLog(id);
    if (!log) return { status: 'error', message: '没有找到这条生成记录。' };
    if (log.providerTaskId && requestedProviderTaskId && log.providerTaskId !== requestedProviderTaskId) {
      return { status: 'error', message: '服务商任务编号与原任务记录不匹配。', log };
    }
    if (log.status === 'success' && hasUsableLayerSet(log)) {
      return { status: 'success', message: '这条记录已经保存了可编辑图层。', log };
    }
    const manualLayerRecovery = canManuallyRecoverLayerLog(log, requestedProviderTaskId);
    const repairExistingSuccess = canRepairSuccessfulRasterLayerLog(log, requestedProviderTaskId, providerResultUrls);
    const deferLogPersistence = repairExistingSuccess || Boolean(manualLayerRecovery && providerResultUrls);
    if (!repairExistingSuccess && log.status === 'success' && log.imageTask === 'RASTER_LAYERING' && log.imageUrls?.length) {
      return { status: 'error', message: '修复已成功的分层结果需要提供与原任务匹配的 65535 结果地址。', log };
    }
    if (!repairExistingSuccess && !canRecoverAccepted65535ImageLog(log, requestedProviderTaskId)) {
      return { status: 'error', message: '这条记录没有可恢复的 65535 图片任务。', log };
    }
    const providerTaskId = log.providerTaskId || requestedProviderTaskId;

    let outcome: Accepted65535TaskRecoveryOutcome;
    try {
      outcome = await dependencies.recoverTask({
        logId: log.id,
        createdAt: log.createdAt,
        mode: log.mode as 'generate' | 'edit',
        modelId: log.modelId!,
        taskId: providerTaskId,
        imageTask: log.imageTask,
        ...(providerResultUrls ? { providerResultUrls } : {}),
        storagePath: log.storagePath,
        deferLogPersistence,
        allowSvgOutput: log.imageTask === 'SVG_LAYERING',
        signal: input.signal,
      });
    } catch (error) {
      return { status: 'error', message: '恢复已接受的 65535 任务失败：' + (error instanceof Error ? error.message : '未知错误'), log };
    }

    if (outcome.status === 'unavailable') return { status: 'error', message: outcome.message, log };
    if (outcome.status === 'pending' || outcome.status === 'persistence_pending') {
      const message = outcome.status === 'persistence_pending'
        ? outcome.message
        : outcome.message || '65535 图片任务仍在处理中，请稍后再次查询。';
      if (deferLogPersistence) return repairExistingSuccess
        ? { status: 'error', message, log }
        : { status: 'pending', message, log };
      await dependencies.finishLog(log.id, {
        status: 'pending', providerTaskId, errorCode: 'provider_result_pending', error: message,
      });
      return { status: 'pending', message, log: { ...log, status: 'pending', providerTaskId, errorCode: 'provider_result_pending', error: message } };
    }
    if (outcome.status === 'error') {
      if (deferLogPersistence) return { status: 'error', message: outcome.error, log };
      await dependencies.finishLog(log.id, {
        status: 'error', errorCode: 'provider_task_failed', error: outcome.error,
        durationMs: Date.now() - Date.parse(log.createdAt),
      });
      return {
        status: 'error', message: outcome.error,
        log: { ...log, status: 'error', errorCode: 'provider_task_failed', error: outcome.error },
      };
    }

    const finalPatch = {
      ...(requestedProviderTaskId && !log.providerTaskId
        ? { providerTaskId }
        : {}),
      ...(deferLogPersistence ? {
        status: 'success' as const,
        imageCount: outcome.imageCount,
        imageUrls: outcome.imageUrls,
        imageLayerSets: outcome.imageLayerSets,
        storagePath: outcome.storagePath,
      } : {}),
      error: '',
      errorCode: '',
      ...outcome.metadataPatch,
    };
    if (Object.keys(finalPatch).length) await dependencies.finishLog(log.id, finalPatch);
    const updatedLog: Accepted65535RecoveryLog = {
      ...log,
      providerTaskId,
      ...outcome.metadataPatch,
      status: 'success',
      imageCount: outcome.imageCount,
      imageUrls: outcome.imageUrls,
      imageLayerSets: outcome.imageLayerSets,
      storagePath: outcome.storagePath,
      error: undefined,
      errorCode: undefined,
    };
    return { status: 'success', message: '已取回 65535 图片任务结果并保存到生成记录。', log: updatedLog };
  };
}
