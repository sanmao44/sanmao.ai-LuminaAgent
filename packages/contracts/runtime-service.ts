export type RuntimeNetworkMode = 'local' | 'lan';

export type RuntimePresenceRequest = { clientId: string };
export type RuntimePresenceStatus = { connectedDevices: number };

export type RuntimeRestartState =
  | 'starting'
  | 'stopping'
  | 'building'
  | 'rolling-back'
  | 'completed'
  | 'failed'
  | 'failed-rolled-back';

export type RuntimeRestartStatus = {
  operationId?: string;
  state?: RuntimeRestartState;
  targetMode?: RuntimeNetworkMode;
  startedAt?: string;
  updatedAt?: string;
  progressPercent?: number;
  progressMessage?: string;
  activeRequests?: number;
  helperPid?: number;
  error?: string;
  rolledBack?: boolean;
};

export type RuntimeServiceStatus = {
  ok: boolean;
  version?: string;
  buildId?: string;
  builtFingerprint?: string;
  sourceFingerprint?: string;
  sourceStale?: boolean;
  dependenciesChanged?: boolean;
  pid?: number;
  networkMode?: RuntimeNetworkMode;
  lifecycleEnabled?: boolean;
  draining?: boolean;
  activeRequests?: number;
  requestIds?: string[];
  restartStatus?: RuntimeRestartStatus | null;
  port?: number;
  lanUrls?: string[];
  canSwitchNetworkMode?: boolean;
};
