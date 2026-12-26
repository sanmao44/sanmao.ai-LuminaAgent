export type LocalDownloadDestination = 'downloads' | 'desktop' | 'project';
export type LocalPackageCandidate = { packageId: string; name: string };
export type LocalPackageLookup = { matches: LocalPackageCandidate[]; complete: boolean };
export type LocalFileDownload = { path: string; size: number; sha256: string };
export const LOCAL_FILE_DOWNLOAD_MAX_BYTES = 2 * 1024 * 1024 * 1024;
/** Server-owned native operations. No host command line or arbitrary path. */
export type LocalDeviceRequest =
  | { kind: 'disk'; drive?: string; drives?: string[] }
  | { kind: 'applications'; detail: 'count' | 'list' }
  | { kind: 'system'; detail: 'cpu' | 'memory' | 'os' | 'uptime' | 'all' }
  | { kind: 'file'; url: string; destination?: LocalDownloadDestination }
  | { kind: 'package'; packageId: string; action: 'inspect' | 'install' }
  | { kind: 'package'; packageId: string; action: 'download'; destination?: LocalDownloadDestination }
  | { kind: 'package'; packageQuery: string; action: 'install' | 'download'; destination?: LocalDownloadDestination };

export type LocalDeviceBinding = { origin: string; owner: string };
export type LocalPackageManager = 'winget' | 'apt' | 'homebrew';
export type LocalPackageApproval = { packageId: string; version: string; binding: LocalDeviceBinding; displayName?: string };
export type LocalPackageState = { installed: string | null; available: string | null };
export const LOCAL_PACKAGE_DOWNLOAD_MAX_FILES = 128;
export const LOCAL_PACKAGE_DOWNLOAD_MAX_BYTES = 2 * 1024 * 1024 * 1024;
export type LocalPackageDownload = {
  status: 'completed' | 'failed' | 'unknown';
  directory: string;
  files: Array<{ path: string; size: number; sha256: string }>;
  /** True only when WinGet returned a definite nonzero exit code. */
  retryable?: boolean;
  /** Cleanup outcome for an unambiguous failed transfer in its fresh staging directory. */
  cleanup?: 'removed' | 'failed';
};
export type LocalInstallerReceipt = { path: string; size: number; sha256: string };
export type LocalInstallerDownloader = (packageId: string, version: string, directory: string, signal: AbortSignal) => Promise<LocalInstallerReceipt>;

export type LocalDevicePort = {
  /** Identifies the host-native package adapter used by package operations. */
  packageManager?: LocalPackageManager;
  disk(drive: string | undefined, signal: AbortSignal): Promise<{ root: string; available: number; free: number; total: number }>;
  applications(signal: AbortSignal): Promise<string[]>;
  system(): { cpu: string; threads: number; os: string; uptime: number; memory: number; freeMemory: number };
  preparePackageManager?(signal: AbortSignal): Promise<void>;
  resolvePackage?(query: string, signal: AbortSignal): Promise<LocalPackageLookup>;
  inspect(packageId: string, signal: AbortSignal, purpose?: 'inspect' | 'install' | 'download'): Promise<LocalPackageState>;
  install(packageId: string, version: string, signal: AbortSignal): Promise<'completed' | 'failed' | 'unknown'>;
  /** Omit version to let the verified WinGet source resolve the current package version during download. */
  download(packageId: string, version: string | undefined, signal: AbortSignal, destination?: LocalDownloadDestination, projectDirectory?: string): Promise<LocalPackageDownload>;
  downloadFile(url: string, signal: AbortSignal, destination?: LocalDownloadDestination, projectDirectory?: string): Promise<LocalFileDownload>;
};
