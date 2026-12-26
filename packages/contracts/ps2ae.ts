import { photoshopVersion } from './photoshop';

/** The chat tool takes no arguments. Only a confirmed local browser may send design bytes. */
export const PS2AE = {
  id: 'builtin-ps2ae', name: 'ps图层整理', command: '/ps2ae',
  skillPath: '/builtin-skills/ps2ae', page: '/ps2ae', api: '/api/ps2ae', download: '/api/ps2ae/download',
  prepare: 'ps2ae_prepare', launch: 'ps2ae_launch', reveal: 'ps2ae_reveal',
} as const;

export const PS2AE_ASSETS = {
  photoshop: 'PS2AE.jsx',
  navigator: 'PS2AE-Navigator.jsx',
} as const;
export type Ps2AeAsset = keyof typeof PS2AE_ASSETS;
export type Ps2AeStatus = { canLaunch: boolean };
export type Ps2AeLaunch = 'busy' | 'unavailable' | 'starting' | 'invalid' | 'failed' | 'cancelled';
export type Ps2AeOutput = { status: 'optimized' | 'cleanup' | 'backup'; path: string; ticket?: string; detail: string }
  | { status: 'failed'; detail: string; path?: string };
export type Ps2AeReply = {
  status: Ps2AeLaunch | 'blocked' | 'completed' | 'partial' | 'revealed' | 'missing';
  message: string;
  outputs?: Ps2AeOutput[];
};
export type Ps2AeConversationTask = {
  taskId: string;
  status: 'running' | 'completed' | 'partial' | 'failed';
  inputFiles: string[];
  startedAt: number;
  updatedAt: number;
  reply?: Ps2AeReply;
};
export type Ps2AeDownload = { name: string; size: number; body: ReadableStream<Uint8Array> };
export type Ps2AePort = {
  desktop: boolean;
  available: () => Promise<boolean>;
  chooseExecutable: () => Promise<boolean>;
  script: (asset: Ps2AeAsset) => Promise<string>;
  launch: (signal: AbortSignal, batch?: Ps2AeBatch) => Promise<Ps2AeLaunch | Ps2AeOutput[]>;
  reveal: (ticket: string) => Promise<boolean>;
  download: (ticket: string) => Promise<Ps2AeDownload | null>;
};

export type Ps2AeFile = { name: string; size: number };
export type Ps2AeBatch = { files: Ps2AeFile[]; body: ReadableStream<Uint8Array> };
export const PS2AE_LIMIT = { files: 16, bytes: 8 * 1024 ** 3, manifest: 8192 } as const;

// A Blob concatenates the files in order. No multipart buffering or base64 for multi-GB designs.
export function parsePs2AeManifest(value: string | null): Ps2AeFile[] | null {
  if (!value || value.length > PS2AE_LIMIT.manifest) return null;
  try {
    const items: unknown = JSON.parse(decodeURIComponent(value));
    if (!Array.isArray(items) || !items.length || items.length > PS2AE_LIMIT.files) return null;
    let total = 0;
    const files: Ps2AeFile[] = [];
    for (const item of items) {
      if (!item || typeof item !== 'object' || Object.keys(item).length !== 2) return null;
      const { name, size } = item;
      if (typeof name !== 'string' || name.length > 150 || !/^.+\.ps[db]$/iu.test(name)
        || /[\x00-\x1f\\/:*?"<>|]/u.test(name) || /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *\./i.test(name)
        || !Number.isSafeInteger(size) || size < 26 || (total += size) > PS2AE_LIMIT.bytes) return null;
      files.push({ name, size });
    }
    return files;
  } catch { return null; }
}

export function isPs2AeHeader(bytes: Uint8Array, name: string): boolean {
  return photoshopVersion(bytes) === (/\.psb$/i.test(name) ? 2 : 1);
}
