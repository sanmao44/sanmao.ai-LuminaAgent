import type { RuntimeRestartStatus } from '../packages/contracts/runtime-service';

export const runtimeRestartSteps = ['准备构建', '构建网页', '停止旧服务', '启动服务'] as const;

export type RuntimeRestartProgressView = {
  message: string;
  percent: number | null;
  estimated: boolean;
  activeStep: number;
  showSteps: boolean;
};

export function runtimeRestartProgressView(status?: RuntimeRestartStatus | null, fallbackMessage = ''): RuntimeRestartProgressView {
  const rawPercent = status?.progressPercent;
  const estimated = Boolean(status?.progressMessage?.includes('进度估算'));
  const percent = estimated && typeof rawPercent === 'number' && Number.isFinite(rawPercent)
    ? Math.max(0, Math.min(100, rawPercent))
    : null;
  const stageMessage: Partial<Record<NonNullable<RuntimeRestartStatus['state']>, string>> = {
    starting: status && typeof status.progressPercent !== 'number' && !status.startedAt
      ? '新服务已开始启动，正在等待健康检查…'
      : '正在准备重启任务…',
    stopping: '正在停止当前服务…',
    building: '正在检查环境并构建最新代码…',
    'rolling-back': '新构建启动失败，正在恢复旧版本…',
  };
  const message = status?.progressMessage || (status?.state ? stageMessage[status.state] : undefined) || fallbackMessage || '正在与启动进程同步进度…';
  const activeStep = status?.state === 'building'
    ? 1
    : status?.state === 'stopping'
      ? 2
      : status?.state === 'starting' && typeof rawPercent === 'number' && rawPercent >= 93
        ? 3
        : 0;

  return {
    message,
    percent,
    estimated,
    activeStep,
    showSteps: status?.state !== 'rolling-back',
  };
}

export function formatRuntimeRestartElapsed(startedAt?: string, nowMs = Date.now()) {
  if (!startedAt) return null;
  const startedAtMs = Date.parse(startedAt);
  if (!Number.isFinite(startedAtMs)) return null;

  const elapsedSeconds = Math.max(0, Math.floor((nowMs - startedAtMs) / 1_000));
  const hours = Math.floor(elapsedSeconds / 3_600);
  const minutes = Math.floor((elapsedSeconds % 3_600) / 60);
  const seconds = elapsedSeconds % 60;
  if (hours > 0) return `${hours} 小时 ${minutes} 分`;
  if (minutes > 0) return `${minutes} 分 ${seconds} 秒`;
  return `${seconds} 秒`;
}
