export type AssetDiscoveryKind = 'image' | 'video' | 'other' | 'directory';
export type AssetDiscoveryEntryKind = 'file' | 'directory';
export type AssetDiscoveryMetadataStatus = 'complete' | 'partial' | 'unknown';

export type AssetDiscoveryReasonCode =
  | 'IMAGE_DECODED'
  | 'VIDEO_PROBED'
  | 'UNSUPPORTED_FORMAT'
  | 'SENSITIVE_PATH'
  | 'SYMLINK_NOT_FOLLOWED'
  | 'PATH_REJECTED'
  | 'FILE_TOO_LARGE'
  | 'SCAN_DEPTH_LIMIT'
  | 'SCAN_LIMIT'
  | 'MEDIA_DECODE_FAILED'
  | 'MEDIA_METADATA_UNKNOWN'
  | 'READ_FAILED';

export type AssetDiscoveryReason = {
  code: AssetDiscoveryReasonCode;
  message: string;
};

export type AssetDiscoveryItem = {
  path: string;
  relativePath: string;
  name: string;
  entryKind: AssetDiscoveryEntryKind;
  kind: AssetDiscoveryKind;
  sizeBytes?: number;
  modifiedAtMs?: number;
  mimeType?: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
  metadataStatus: AssetDiscoveryMetadataStatus;
  reason: AssetDiscoveryReason;
};

export type AssetDiscoveryResult = {
  ok: boolean;
  directory: string;
  selected: AssetDiscoveryItem[];
  excluded: AssetDiscoveryItem[];
  unknown: AssetDiscoveryItem[];
  scannedFiles: number;
  scannedDirectories: number;
  bytesInspected: number;
  truncated: boolean;
  cancelled: boolean;
  stoppedReason?: string;
  error?: string;
  errorCode?: string;
};

export type AssetDiscoveryDirectorySelection =
  | { ok: true; directory: string }
  | { ok: false; reason: string; errorCode: 'ASSET_DIRECTORY_REJECTED' | 'ASSET_DIRECTORY_AMBIGUOUS' };

export type AssetVideoMetadata = {
  durationSeconds?: number;
  width?: number;
  height?: number;
};

/** Read-only local asset discovery port. It never grants filesystem access. */
export interface AgentAssetDiscoveryPort {
  listAuthorizedRoots(): readonly string[];
  selectDirectory(input: {
    instruction: string;
    cwd: string;
    authorizedRoots: readonly string[];
  }): AssetDiscoveryDirectorySelection;
  scan(input: {
    directory: string;
    signal?: AbortSignal;
  }): Promise<AssetDiscoveryResult>;
}
