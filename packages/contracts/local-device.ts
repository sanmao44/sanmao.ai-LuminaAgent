/** Server-owned native operations. No host command line or arbitrary path. */
export type LocalDeviceRequest =
  | { kind: 'disk'; drive?: string }
  | { kind: 'system'; detail: 'cpu' | 'memory' | 'os' | 'uptime' | 'all' }
  | { kind: 'package'; packageId: string; install: boolean };

export type LocalDeviceBinding = { origin: string; owner: string };
export type LocalPackageApproval = { packageId: string; version: string; binding: LocalDeviceBinding };
export type LocalPackageState = { installed: string | null; available: string | null };
export type LocalDevicePort = {
  disk(drive: string | undefined, signal: AbortSignal): Promise<{ root: string; available: number; free: number; total: number }>;
  system(): { cpu: string; threads: number; os: string; uptime: number; memory: number; freeMemory: number };
  inspect(packageId: string, signal: AbortSignal): Promise<LocalPackageState>;
  install(packageId: string, version: string, signal: AbortSignal): Promise<'completed' | 'failed' | 'unknown'>;
};
