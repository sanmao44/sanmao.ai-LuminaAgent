export type LocalDownloadDestination = 'downloads' | 'desktop';
/** Server-owned native operations. No host command line or arbitrary path. */
export type LocalDeviceRequest =
  | { kind: 'disk'; drive?: string; drives?: string[] }
  | { kind: 'applications'; detail: 'count' | 'list' }
  | { kind: 'system'; detail: 'cpu' | 'memory' | 'os' | 'uptime' | 'all' }
  | { kind: 'package'; packageId: string; action: 'inspect' | 'install' }
  | { kind: 'package'; packageId: string; action: 'download'; destination?: LocalDownloadDestination };

export type LocalDeviceBinding = { origin: string; owner: string };
export type LocalPackageApproval = { packageId: string; version: string; binding: LocalDeviceBinding };
export type LocalPackageState = { installed: string | null; available: string | null };
export const LOCAL_PACKAGE_DOWNLOAD_MAX_FILES = 128;
export const LOCAL_PACKAGE_DOWNLOAD_MAX_BYTES = 2 * 1024 * 1024 * 1024;
export type LocalPackageDownload = {
  status: 'completed' | 'failed' | 'unknown';
  directory: string;
  files: Array<{ path: string; size: number; sha256: string }>;
};
export type LocalDevicePort = {
  disk(drive: string | undefined, signal: AbortSignal): Promise<{ root: string; available: number; free: number; total: number }>;
  applications(signal: AbortSignal): Promise<string[]>;
  system(): { cpu: string; threads: number; os: string; uptime: number; memory: number; freeMemory: number };
  inspect(packageId: string, signal: AbortSignal, purpose?: 'inspect' | 'install' | 'download'): Promise<LocalPackageState>;
  install(packageId: string, version: string, signal: AbortSignal): Promise<'completed' | 'failed' | 'unknown'>;
  download(packageId: string, version: string, signal: AbortSignal, destination?: LocalDownloadDestination): Promise<LocalPackageDownload>;
};
