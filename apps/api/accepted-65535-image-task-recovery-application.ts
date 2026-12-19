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
  | 'costUsd' | 'imageSizeTier' | 'resolution' | 'outputSize' | 'imageExpiresAt'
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
    allowSvgOutput: boolean;
    signal?: AbortSignal;
  }) => Promise<Accepted65535TaskRecoveryOutcome>;
};

export type Accepted65535ImageRecoveryResult =
  | { status: 'pending'; message: string; log: Accepted65535RecoveryLog }
  | { status: 'success'; message: string; log: Accepted65535RecoveryLog }
  | { status: 'error'; message: string; log?: Accepted65535RecoveryLog };

/** A bounded check for a provider task that was already accepted; never resubmits generation. */
export function canRecoverAccepted65535ImageLog(log: Accepted65535RecoveryLog | null | undefined) {
  return Boolean(log
    && (log.mode === 'generate' || log.mode === 'edit')
    && log.providerTaskId
    && log.modelId
    && (log.providerPlatform === '65535' || log.providerName?.trim() === '65535')
    && (log.status === 'pending' || log.errorCode === 'provider_result_unconfirmed'));
}

export function createAccepted65535ImageTaskRecoveryApplication(dependencies: Dependencies) {
  return async function recoverAccepted65535ImageTask(input: { logId: string; signal?: AbortSignal }): Promise<Accepted65535ImageRecoveryResult> {
    const id = String(input.logId || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) return { status: 'error', message: '任务记录编号无效。' };
    const log = await dependencies.findLog(id);
    if (!log) return { status: 'error', message: '没有找到这条生成记录。' };
    if (!canRecoverAccepted65535ImageLog(log)) {
      return { status: 'error', message: '这条记录没有可恢复的 65535 图片任务。', log };
    }

    let outcome: Accepted65535TaskRecoveryOutcome;
    try {
      outcome = await dependencies.recoverTask({
        logId: log.id,
        createdAt: log.createdAt,
        mode: log.mode as 'generate' | 'edit',
        modelId: log.modelId!,
        taskId: log.providerTaskId!,
        imageTask: log.imageTask,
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
      await dependencies.finishLog(log.id, { status: 'pending', errorCode: 'provider_result_pending', error: message });
      return { status: 'pending', message, log: { ...log, status: 'pending', errorCode: 'provider_result_pending', error: message } };
    }
    if (outcome.status === 'error') {
      await dependencies.finishLog(log.id, {
        status: 'error', errorCode: 'provider_task_failed', error: outcome.error,
        durationMs: Date.now() - Date.parse(log.createdAt),
      });
      return {
        status: 'error', message: outcome.error,
        log: { ...log, status: 'error', errorCode: 'provider_task_failed', error: outcome.error },
      };
    }

    if (outcome.metadataPatch && Object.keys(outcome.metadataPatch).length) {
      await dependencies.finishLog(log.id, outcome.metadataPatch);
    }
    const updatedLog: Accepted65535RecoveryLog = {
      ...log,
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
